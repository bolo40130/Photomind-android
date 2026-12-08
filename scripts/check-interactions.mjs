import fs from "node:fs";
import ts from "typescript";

const fileName = "App.tsx";
const sourceText = fs.readFileSync(fileName, "utf8");
const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const videoHookText = fs.readFileSync("src/useVideoLibrary.ts", "utf8");
const photoHookText = fs.readFileSync("src/usePhotoLibrary.ts", "utf8");
const failures = [];
let pressableCount = 0;
let switchCount = 0;

function unwrap(expression) {
  let current = expression;
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isTypeAssertionExpression(current))) {
    current = current.expression;
  }
  return current;
}

function visit(node) {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const tagName = ts.isIdentifier(node.tagName) ? node.tagName.text : "";
    const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
    const getAttribute = (name) => attributes.find((item) => ts.isIdentifier(item.name) && item.name.text === name);

    if (tagName === "Pressable") {
      pressableCount += 1;
      const handler = getAttribute("onPress");
      if (!handler || !handler.initializer || !ts.isJsxExpression(handler.initializer) || !handler.initializer.expression) {
        failures.push("Pressable is missing an executable onPress handler.");
      } else {
        const expression = unwrap(handler.initializer.expression);
        if (ts.isArrowFunction(expression) && ts.isBlock(expression.body) && expression.body.statements.length === 0) {
          failures.push("Pressable has an empty onPress callback.");
        }
      }
    }

    if (tagName === "Switch") {
      switchCount += 1;
      if (!getAttribute("value") || !getAttribute("onValueChange")) {
        failures.push("Switch must be controlled by value and onValueChange.");
      }
    }
  }

  ts.forEachChild(node, visit);
}

visit(source);

if (pressableCount === 0) failures.push("No Pressable controls were found in App.tsx.");
if (switchCount === 0) failures.push("No functional settings switches were found in App.tsx.");

if ((sourceText.match(/if \(scanning \|\| hashing\) \{/g) || []).length < 2) {
  failures.push("Photo and video trash operations must be blocked while a scan or hash pass is active.");
}
if ((sourceText.match(/disabled=\{scanning\|\|hashing\}/g) || []).length < 2) {
  failures.push("Trash action buttons must be disabled while a scan or hash pass is active.");
}
// Selection state must be cleared during a new scan, and deletion must be
// constrained to currently displayed, hash-confirmed duplicate groups.
if ((sourceText.match(/if \(scanning \|\| hashing\) setSelectedIds\(\[\]\);/g) || []).length < 2) {
  failures.push("Photo and video selections must be cleared when scanning or hashing starts.");
}
for (const required of [
  "const eligibleIds = new Set([",
  "exactDuplicateGroups.flatMap((group) => group.photos.map((photo) => photo.id))",
  "similarityGroups.flatMap((group) => group.photoIds)",
  "const eligibleIds = new Set(groups.flatMap((group) => group.videos.map((video) => video.id)));",
  "selectedIds.some((id) => !eligibleIds.has(id))"
]) {
  if (!sourceText.includes(required)) failures.push("Trash selection must be limited to confirmed duplicates or manually reviewed similarity candidates: " + required);
}

if (!sourceText.includes('onPress={(scanning||hashing)?onCancel:onScan}')) {
  failures.push("Home scan control must allow canceling both enumeration and hash verification.");
}

for (const [label, hookText] of [["photo", photoHookText], ["video", videoHookText]]) {
  if (!hookText.includes("const requestRunId = scanRun.current;")
      || !hookText.includes("requestRunId !== scanRun.current || !recoveryReady.current")) {
    failures.push(label + " duplicate pagination must ignore stale results after a new scan starts.");
  }
}
if (!photoHookText.includes("if (requestRunId !== scanRun.current || !recoveryReady.current) return;")) {
  failures.push("Photo similarity pagination must ignore stale results after a new scan starts.");
}

for (const required of [
  'onPress={active?onCancel:onScan}',
  'onPress={visualAnalyzing?onCancelAnalyze:onAnalyze}',
  'onPress={scanning||hashing?onCancel:onScan}',
  'onPress={confirmTrash}',
  'onPress={onToggle}',
  'onPress={onScanPhotos}',
  'onPress={onScanVideos}',
  'onPress={onAnalyzeSimilarity}'
]) {
  if (!sourceText.includes(required)) failures.push(`Required interaction wiring is missing: ${required}`);
}

// A canceled video scan must finish its rollback before another scan can start.
for (const required of [
  'recoveryReady.current = false;',
  'await recoverVideoScanBackup();',
  'recoveryReady.current = recoverySucceeded;',
  'let startupRecoverySucceeded = false;',
  'startupRecoverySucceeded = true;',
  'recoveryReady.current = startupRecoverySucceeded;'
]) {
  if (!videoHookText.includes(required)) failures.push(`Video scan recovery lock is missing: ${required}`);
}

for (const required of [
  'recoveryReady.current = false;',
  'recoveryReady.current = true;',
  'let startupRecoverySucceeded = false;',
  'recoveryReady.current = startupRecoverySucceeded;',
  'if (!recoveryReady.current || scanning || hashing)'
]) {
  if (!photoHookText.includes(required)) failures.push(`Photo scan recovery lock is missing: ${required}`);
}

if (failures.length) {
  console.error("Interaction wiring check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Interaction wiring check passed: ${pressableCount} Pressable controls and ${switchCount} controlled settings switches.`);
