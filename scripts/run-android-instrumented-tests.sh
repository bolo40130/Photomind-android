#!/usr/bin/env bash
set -euo pipefail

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

echo "Android emulator boot completed. Running real Bitmap instrumentation tests."
cd android
# Print the generated autolinking projects and verify that the expected Expo
# module test task exists before executing it. This keeps path failures explicit.
./gradlew --no-daemon --max-workers=2 projects --console=plain
./gradlew --no-daemon --max-workers=2 :photomind-photo-features:tasks --all --console=plain \
  | grep -Fq connectedDebugAndroidTest
# Run only the native photo module's real Bitmap fixtures. The aggregate
# connectedDebugAndroidTest task also installs unrelated Expo/app test APKs,
# increasing emulator load and causing avoidable ADB install failures.
./gradlew --no-daemon --max-workers=2 --stacktrace :photomind-photo-features:connectedDebugAndroidTest
