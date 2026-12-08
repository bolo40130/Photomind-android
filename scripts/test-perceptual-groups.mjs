import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync("src/perceptualGroups.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    strict: true
  }
}).outputText;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
const { buildPerceptualGroups } = await import(moduleUrl);

function hashWithBits(...positions) {
  let value = 0n;
  for (const position of positions) value |= 1n << BigInt(position);
  return value.toString(16).padStart(16, "0");
}
function photo(id, perceptualHash, creationTime = 1) {
  return { id, perceptualHash, creationTime };
}
function sortedIds(group) {
  return [...group.photoIds].sort();
}

// Identical perceptual hashes must form one suggestion group.
{
  const groups = buildPerceptualGroups([
    photo("a", hashWithBits()),
    photo("b", hashWithBits(), 2)
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(sortedIds(groups[0]), ["a", "b"]);
  assert.equal(groups[0].maxRepresentativeDistance, 0);
}

// The default Hamming threshold is inclusive at distance 8.
{
  const groups = buildPerceptualGroups([
    photo("base", hashWithBits()),
    photo("edge", hashWithBits(0, 1, 2, 3, 4, 5, 6, 7))
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].maxRepresentativeDistance, 8);
}

// A distance of 9 must not be suggested as a match by the default threshold.
{
  const groups = buildPerceptualGroups([
    photo("base", hashWithBits()),
    photo("outside", hashWithBits(0, 1, 2, 3, 4, 5, 6, 7, 8))
  ]);
  assert.equal(groups.length, 0);
}

// Malformed hashes and singleton records must never create a group.
{
  const groups = buildPerceptualGroups([
    photo("bad", "not-a-hash"),
    photo("short", "1234"),
    photo("alone", hashWithBits())
  ]);
  assert.equal(groups.length, 0);
}

// Group membership must be unique, and maxGroups must cap returned suggestions.
{
  const groups = buildPerceptualGroups([
    photo("a1", hashWithBits(0)),
    photo("a2", hashWithBits(0)),
    photo("b1", hashWithBits(20)),
    photo("b2", hashWithBits(20)),
    photo("c1", hashWithBits(40)),
    photo("c2", hashWithBits(40))
  ], 0, 2);
  assert.equal(groups.length, 2);
  const allIds = groups.flatMap((group) => group.photoIds);
  assert.equal(new Set(allIds).size, allIds.length);
  assert.ok(groups.every((group) => group.totalCount === group.photoIds.length));
}


// The app default must not silently truncate libraries with more than 200 groups.
{
  const photos = [];
  for (let group = 0; group < 205; group += 1) {
    const bits = [];
    for (let bit = 0; bit < 8; bit += 1) if ((group & (1 << bit)) !== 0) bits.push(bit);
    const hash = hashWithBits(...bits);
    photos.push(photo(`large-${group}-a`, hash), photo(`large-${group}-b`, hash));
  }
  const groups = buildPerceptualGroups(photos, 0);
  assert.equal(groups.length, 205);
}

// Deterministic property check: the BK-tree search must return the same greedy
// groups as a brute-force Hamming-distance scan across clustered 64-bit hashes.
{
  const mask = (1n << 64n) - 1n;
  let seed = 0x6a09e667f3bcc909n;
  const nextRandom = () => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) & mask;
    return seed;
  };
  const photos = [];
  let serial = 0;
  for (let cluster = 0; cluster < 12; cluster += 1) {
    const base = nextRandom();
    for (let variant = 0; variant < 7; variant += 1) {
      let value = base;
      const flips = variant === 0 ? 0 : variant;
      const positions = new Set();
      while (positions.size < flips) positions.add(Number(nextRandom() % 64n));
      for (const bit of positions) value ^= 1n << BigInt(bit);
      photos.push(photo(`random-${serial++}`, value.toString(16).padStart(16, "0"), serial));
    }
  }

  const distance = (left, right) => {
    let bits = BigInt(`0x${left}`) ^ BigInt(`0x${right}`);
    let count = 0;
    while (bits !== 0n) {
      count += Number(bits & 1n);
      bits >>= 1n;
    }
    return count;
  };
  const assigned = new Uint8Array(photos.length);
  const expected = [];
  for (let index = 0; index < photos.length; index += 1) {
    if (assigned[index]) continue;
    const members = [];
    for (let candidate = 0; candidate < photos.length; candidate += 1) {
      if (!assigned[candidate] &&
          distance(photos[index].perceptualHash, photos[candidate].perceptualHash) <= 8) {
        members.push(candidate);
      }
    }
    if (members.length < 2) {
      assigned[index] = 1;
      continue;
    }
    members.sort((left, right) => photos[right].creationTime - photos[left].creationTime);
    for (const member of members) assigned[member] = 1;
    expected.push(members.map((member) => photos[member].id));
  }
  expected.sort((left, right) => right.length - left.length);

  const actual = buildPerceptualGroups(photos);
  assert.deepEqual(actual.map((group) => group.photoIds), expected);
  assert.ok(actual.every((group) => group.maxRepresentativeDistance <= 8));
}

// Guard the real SQLite page query against mismatched bind-parameter counts.
// The cursor branch adds three predicates; the first-page branch adds none.
{
  const databaseSource = fs.readFileSync("src/photoDatabase.ts", "utf8");
  const start = databaseSource.indexOf("export async function getPerceptualHashRecordsPage(");
  const end = databaseSource.indexOf("export async function getPhotosByIds(", start);
  assert.ok(start >= 0 && end > start, "perceptual page query must exist");
  const querySource = databaseSource.slice(start, end);
  const sqlMatch = querySource.match(/return db\.getAllAsync<PerceptualHashRecord>\(\x60([\s\S]*?)\x60, \.\.\.params\);/);
  assert.ok(sqlMatch, "perceptual page SQL must remain parameterized");
  const baseSql = sqlMatch[1].replace(/\$\{cursorClause\}/g, "");
  const basePlaceholderCount = (baseSql.match(/\?/g) ?? []).length;
  const cursorClause = "AND (creation_time < ? OR (creation_time = ? AND asset_id > ?))";
  const cursorPlaceholderCount = (cursorClause.match(/\?/g) ?? []).length;
  const paramsMatch = querySource.match(/const params = cursor\s*\?\s*\[([^\]]*)\]\s*:\s*\[([^\]]*)\];/);
  assert.ok(paramsMatch, "perceptual page query must define both parameter sets");
  const cursorParamCount = paramsMatch[1].split(",").filter((item) => item.trim()).length;
  const firstPageParamCount = paramsMatch[2].split(",").filter((item) => item.trim()).length;
  assert.equal(firstPageParamCount, basePlaceholderCount, "first-page SQLite bind count must match SQL");
  assert.equal(cursorParamCount, basePlaceholderCount + cursorPlaceholderCount, "cursor-page SQLite bind count must match SQL");
}

// Guard the user-facing photo and video duplicate pagination queries too.
{
  const databaseSource = fs.readFileSync("src/photoDatabase.ts", "utf8");
  const checkQuery = (functionName, expectedParameters, dynamicPredicateParameters = 0) => {
    const start = databaseSource.indexOf("export async function " + functionName + "(");
    const next = databaseSource.indexOf("export async function ", start + 1);
    assert.ok(start >= 0 && next > start, functionName + " must exist");
    const functionSource = databaseSource.slice(start, next);
    const callStart = functionSource.indexOf("db.getAllAsync");
    const tick = String.fromCharCode(96);
    const templateStart = functionSource.indexOf(tick, callStart);
    const templateEnd = functionSource.indexOf(tick, templateStart + 1);
    assert.ok(callStart >= 0 && templateStart > callStart && templateEnd > templateStart,
      functionName + " must use a parameterized SQL template");
    const sql = functionSource.slice(templateStart + 1, templateEnd);
    const placeholders = (sql.match(/\?/g) ?? []).length;
    if (dynamicPredicateParameters > 0) {
      const predicate = functionSource.match(/const predicate = kind === "exact"\s*\?\s*"([^"]+)"\s*:\s*"([^"]+)";/);
      assert.ok(predicate, functionName + " must define both dynamic SQL predicates");
      for (const branch of [predicate[1], predicate[2]]) {
        assert.equal((branch.match(/\?/g) ?? []).length, dynamicPredicateParameters,
          functionName + " dynamic predicate bind count");
      }
    }
    assert.equal(placeholders + dynamicPredicateParameters, expectedParameters,
      functionName + " SQL placeholder count including dynamic predicates");
    const args = functionSource.slice(templateEnd + 1).match(/^\s*,([\s\S]*?)\);/);
    assert.ok(args, functionName + " must pass SQL arguments");
    const passed = (() => {
      let depth = 0;
      let quote = null;
      let count = args[1].trim() ? 1 : 0;
      for (let index = 0; index < args[1].length; index += 1) {
        const character = args[1][index];
        if (quote) {
          if (character === quote && args[1][index - 1] !== "\\\\") quote = null;
          continue;
        }
        if (character === "'" || character === '"' || character === "`") {
          quote = character;
        } else if (character === "(" || character === "[" || character === "{") {
          depth += 1;
        } else if (character === ")" || character === "]" || character === "}") {
          depth -= 1;
        } else if (character === "," && depth === 0) {
          count += 1;
        }
      }
      return count;
    })();
    assert.equal(passed, expectedParameters, functionName + " SQL argument count");
  };
  checkQuery("getDuplicateGroupPhotosPage", 4, 1);
  checkQuery("getMoreDuplicateVideoItems", 4);
}

console.log("PhotoMind unit tests passed (8 scenarios, including BK-tree brute-force and photo/video SQLite paging guards).");
