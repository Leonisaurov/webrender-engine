#!/usr/bin/env bash
set -euo pipefail
root=android/runtime/build/runtime-smoke
before=artifacts/android-css-before
after=artifacts/android-css-after
for stage in "$before" "$after"; do
  cp "$stage/aurora-browser-smoke.apk" "$stage/aurora-runtime-smoke-test.apk" "$root/"
  bash scripts/run-android-lab-emulator-smoke.sh shared-css-performance
  cp "$root"/shared-css-performance-*.png "$root"/shared-css-performance-instrumentation.log "$stage/"
  if [ "$stage" = "$before" ]; then
    adb uninstall com.aurora.runtime.smoketest
    adb uninstall dev.aurora.browser
  fi
done
python3 tests/android-shared-css-performance-compare.py "$before" "$after" artifacts/android-css-report
# Candidate-only actual local regressions, each with fresh app state.
for suite in ordinary-form-ownership ordinary-preference-hit nested-scroll-culling paint-recovery-ui; do
  adb shell am force-stop dev.aurora.browser
  adb shell pm clear dev.aurora.browser | grep -F Success
  bash scripts/run-android-lab-emulator-smoke.sh "$suite"
done
