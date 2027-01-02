#!/usr/bin/env bash
set -euo pipefail
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb shell wm size 320x640
adb shell wm density 160
adb shell cmd uimode night yes
if [[ "${1:-}" != --candidate-only ]]; then
  timeout --foreground 300s bash qualification/android/devtools-chrome-baseline.sh android/runtime/build/runtime-smoke/chrome-v11-baseline "$RUNNER_TEMP/v11.apk"
fi
timeout --foreground 360s bash scripts/run-android-lab-emulator-smoke.sh devtools-chrome
out=android/runtime/build/runtime-smoke
grep -Fq DEVTOOLS_OS_NIGHT_MODE=32 "$out/devtools-chrome-instrumentation.log"
mkdir -p "$out/chrome-system-dark"
mv "$out"/devtools-chrome-* "$out/chrome-system-dark/"
adb shell am force-stop dev.aurora.browser
adb shell cmd uimode night no
timeout --foreground 360s bash scripts/run-android-lab-emulator-smoke.sh devtools-chrome
grep -Fq DEVTOOLS_OS_NIGHT_MODE=16 "$out/devtools-chrome-instrumentation.log"
mkdir -p "$out/chrome-system-light"
mv "$out"/devtools-chrome-* "$out/chrome-system-light/"
