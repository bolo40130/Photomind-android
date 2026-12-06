import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { pathToFileURL } from "node:url";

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

console.log("Perceptual grouping unit tests passed (5 scenarios).");
