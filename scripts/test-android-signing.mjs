import assert from "node:assert/strict";
import { configureReleaseSigning } from "./configure-android-signing.mjs";

const fixture = [
  "android {",
  "  signingConfigs {",
  "    debug { storeFile file('debug.keystore') }",
  "  }",
  "  buildTypes {",
  "    debug { signingConfig signingConfigs.debug }",
  "    release {",
  "      signingConfig signingConfigs.debug",
  "      minifyEnabled true",
  "    }",
  "  }",
  "}"
].join("\n");

const configured = configureReleaseSigning(fixture);
assert.equal((configured.match(/photomind-release\.keystore/g) || []).length, 1);
assert.match(configured, /storePassword System\.getenv\("ANDROID_KEYSTORE_PASSWORD"\)/);
assert.match(configured, /keyAlias System\.getenv\("ANDROID_KEY_ALIAS"\)/);
assert.match(configured, /keyPassword System\.getenv\("ANDROID_KEY_PASSWORD"\)/);
assert.match(configured, /release\s*\{[\s\S]*?signingConfig signingConfigs\.release[\s\S]*?minifyEnabled true/);
assert.match(configured, /debug\s*\{\s*signingConfig signingConfigs\.debug/);
assert.equal(configureReleaseSigning(configured), configured, "configuration must be idempotent");
assert.throws(() => configureReleaseSigning("android { buildTypes { release {} } }"), /no signingConfigs block/);
console.log("Android persistent-signing configuration tests passed.");
