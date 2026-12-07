import assert from "node:assert/strict";
import fs from "node:fs";

const hook = fs.readFileSync("src/usePhotoLibrary.ts", "utf8");
const wrapper = fs.readFileSync("modules/photo-features/src/index.ts", "utf8");
const native = fs.readFileSync(
  "modules/photo-features/android/src/main/java/com/photomind/features/PhotoFeaturesModule.kt",
  "utf8"
);

// Photo indexing keeps the fast Expo file path and uses native lookup only
// when the file size is still unavailable.
assert.match(hook, /import \{[^}]*getPhotoFileSize[^}]*\} from "\.\.\/modules\/photo-features\/src"/s);
assert.match(hook, /await Promise\.all\(page\.assets\.map\(async \(asset\) =>/);
assert.match(hook, /new File\(asset\.uri\)/);
assert.match(hook, /if \(fileSize === undefined\)\s*\{\s*try\s*\{\s*const nativeSize = await getPhotoFileSize\(asset\.uri\)/s);
assert.match(hook, /Number\.isFinite\(nativeSize\) && nativeSize > 0/);

// The typed native bridge must expose the same method the scanner calls.
assert.match(wrapper, /getPhotoFileSize\(uri: string\): Promise<number \| null>/);
assert.match(wrapper, /export async function getPhotoFileSize\(uri: string\): Promise<number \| null>/);
assert.match(wrapper, /return nativeModule\.getPhotoFileSize\(uri\)/);

// Android queries the provider's SIZE column and has a file-descriptor fallback.
assert.match(native, /AsyncFunction\("getPhotoFileSize"\)/);
assert.match(native, /arrayOf\(OpenableColumns\.SIZE\)/);
assert.match(native, /openAssetFileDescriptor\(uri, "r"\)/);

console.log("Photo file-size fallback contract verified across scanner, bridge and Android native module.");
