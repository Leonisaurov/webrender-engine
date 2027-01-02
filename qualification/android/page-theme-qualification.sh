#!/usr/bin/env bash
set -euo pipefail
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb shell wm size 320x640
adb shell wm density 160
out=android/runtime/build/runtime-smoke
for mode in dark light; do
  if [[ "$mode" == dark ]]; then night=yes; value=32; expected=Claro; else night=no; value=16; expected=Oscuro; fi
  adb shell cmd uimode night "$night"
  timeout --foreground 480s bash scripts/run-android-lab-emulator-smoke.sh page-theme
  grep -Fq "PAGE_THEME_SYSTEM_MODE=$value" "$out/page-theme-instrumentation.log"
  mkdir -p "$out/page-theme-system-$mode"
  mv "$out"/page-theme-*.* "$out/page-theme-system-$mode/"
  timeout --foreground 180s bash qualification/android/page-theme-persistence.sh "$out/page-theme-system-$mode/cold" "$expected"
done
