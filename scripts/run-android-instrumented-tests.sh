#!/usr/bin/env bash
set -euo pipefail

# Fetch pinned, openly licensed real-camera photographs so the Android Bitmap suite
# exercises actual JPEG pixels rather than only procedurally drawn test scenes.
TEST_ASSET_DIR="modules/photo-features/android/src/androidTest/assets"
mkdir -p "$TEST_ASSET_DIR"
curl --fail --location --retry 3 --retry-all-errors --connect-timeout 20 --max-time 180 \
  -A "PhotoMind-Android-Test/1.0" \
  "https://upload.wikimedia.org/wikipedia/commons/7/75/Lake_Mountain_Landscape.jpg" \
  -o "$TEST_ASSET_DIR/real-landscape.jpg"
curl --fail --location --retry 3 --retry-all-errors --connect-timeout 20 --max-time 180 \
  -A "PhotoMind-Android-Test/1.0" \
  "https://upload.wikimedia.org/wikipedia/commons/8/85/City_street.jpg" \
  -o "$TEST_ASSET_DIR/real-city-street.jpg"
(
  cd "$TEST_ASSET_DIR"
  printf '%s  %s\n' \
    "60eab74e7704db6375f1426fb11421ba29d7603e" "real-landscape.jpg" \
    "78c5c620c923e1ca682d51852730c558b30b5324" "real-city-street.jpg" \
    | sha1sum --check --strict
)

# The emulator runner can occasionally expose an ADB transport as "offline"
# even after its boot action returns. Recover the transport before Gradle
# attempts to install the instrumentation APK.
ADB_BIN="${ADB:-adb}"
MAX_ATTEMPTS="${ADB_RECOVERY_ATTEMPTS:-8}"
SLEEP_SECONDS="${ADB_RECOVERY_SLEEP_SECONDS:-5}"

echo "Waiting for an online Android emulator (attempts=$MAX_ATTEMPTS)..."
serial=""
for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
  devices="$("$ADB_BIN" devices | awk 'NR > 1 && $1 ~ /^emulator-/ { print $1 " " $2 }')"
  serial="$(printf '%s\n' "$devices" | awk '$2 == "device" { print $1; exit }')"

  if [[ -n "$serial" ]]; then
    echo "ADB emulator transport is online: $serial"
    break
  fi

  if printf '%s\n' "$devices" | grep -q 'offline'; then
    echo "ADB reports an offline emulator; restarting the ADB server."
    "$ADB_BIN" kill-server || true
    "$ADB_BIN" start-server
    "$ADB_BIN" reconnect offline || true
  else
    echo "No online emulator yet. Current transports:"
    "$ADB_BIN" devices -l || true
  fi

  sleep "$SLEEP_SECONDS"
done

if [[ -z "$serial" ]]; then
  echo "::error::Android emulator did not become online after $MAX_ATTEMPTS attempts."
  "$ADB_BIN" devices -l || true
  exit 1
fi

echo "Waiting for Android boot completion on $serial..."
"$ADB_BIN" -s "$serial" wait-for-device
boot_complete=""
for ((attempt = 1; attempt <= 36; attempt++)); do
  boot_complete="$("$ADB_BIN" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [[ "$boot_complete" == "1" ]]; then
    break
  fi
  sleep 5
done

if [[ "$boot_complete" != "1" ]]; then
  echo "::error::ADB transport is online, but Android boot did not complete."
  "$ADB_BIN" -s "$serial" shell getprop sys.boot_completed || true
  exit 1
fi

echo "Android emulator boot completed. Checking device storage and test APK installation."
"$ADB_BIN" -s "$serial" shell df -h /data || true
"$ADB_BIN" -s "$serial" shell getprop ro.product.cpu.abilist || true
"$ADB_BIN" -s "$serial" logcat -c || true

cd android
# Compile the module test APK separately so we can run a direct Package Manager
# installation preflight. The previous UTP failure reported only "Failed to
# install APK" and ran zero tests; adb gives the underlying INSTALL_FAILED_* reason.
./gradlew --no-daemon --max-workers=2 :photomind-photo-features:assembleDebugAndroidTest
TEST_APK="../modules/photo-features/android/build/outputs/apk/androidTest/debug/photomind-photo-features-debug-androidTest.apk"
if [[ ! -s "$TEST_APK" ]]; then
  echo "::error::Expected Android instrumentation APK was not generated: $TEST_APK"
  exit 1
fi
BUILD_TOOLS="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"
AAPT="$BUILD_TOOLS/aapt"
TEST_PACKAGE="$("$AAPT" dump badging "$TEST_APK" | sed -n "s/^package: name='\([^']*\)'.*/\1/p" | head -n 1)"
if [[ -z "$TEST_PACKAGE" ]]; then
  echo "::error::Could not read the instrumentation APK package name."
  exit 1
fi

echo "Directly installing test APK package $TEST_PACKAGE to expose Package Manager errors."
if ! "$ADB_BIN" -s "$serial" install -r -t "$TEST_APK"; then
  echo "::error::Direct test APK installation failed; collecting Package Manager diagnostics."
  "$ADB_BIN" -s "$serial" logcat -d -t 1200 | grep -Ei 'PackageManager|PackageInstaller|INSTALL_FAILED|avc: denied|FATAL EXCEPTION' | tail -n 180 || true
  "$ADB_BIN" -s "$serial" shell df -h /data || true
  exit 1
fi

echo "Direct test APK installation succeeded. Running Gradle's connected instrumentation task."
# Run only the native photo module's real Bitmap fixtures. The aggregate
# connectedDebugAndroidTest task also installs unrelated Expo/app test APKs.
./gradlew --no-daemon --max-workers=2 --stacktrace :photomind-photo-features:connectedDebugAndroidTest
