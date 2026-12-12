#!/usr/bin/env bash
# Builds the Android APK end to end:
#   1. installs the Rust Android targets
#   2. initializes the Tauri Android project (if needed)
#   3. cross-compiles the Go sidecar for every ABI
#   4. runs the Tauri/Gradle release build
#
# Requires ANDROID_HOME (or ANDROID_SDK_ROOT) and JDK 17. The armeabi-v7a and
# x86_64 Go binaries additionally require ANDROID_NDK_HOME.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -z "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ]]; then
  echo "error: set ANDROID_HOME or ANDROID_SDK_ROOT" >&2
  exit 1
fi

rustup target add \
  aarch64-linux-android \
  armv7-linux-androideabi \
  i686-linux-android \
  x86_64-linux-android

if [[ ! -d src-tauri/gen/android ]]; then
  npx tauri android init --ci
fi

node scripts/build-sidecars.mjs --android

npx tauri android build --apk "$@"
