#!/usr/bin/env bash
set -euo pipefail
root=android/runtime/build/runtime-smoke
before=artifacts/android-css-before
after=artifacts/android-css-after
# ADB can transiently lose its transport when a prior suite stops logging.
# Real device/package readiness must be re-established before the next suite.
wait_for_ready(){
  local deadline=$((SECONDS+90)) stable=0
  while (( SECONDS < deadline )); do
    if timeout 5s adb get-state | grep -Fxq device && timeout 5s adb shell getprop sys.boot_completed | tr -d "\\r" | grep -Fxq 1 && timeout 5s adb shell service check activity | grep -Fq found && timeout 5s adb shell cmd package path android | grep -Fq package:; then
      stable=$((stable+1));if ((stable>=3)); then return 0; fi
    else stable=0; fi
    sleep 2
  done
  echo "Emulator failed to recover stable Activity/Package readiness between suites" >&2; return 1
}
for stage in "$before" "$after"; do
  cp "$stage/aurora-browser-smoke.apk" "$stage/aurora-runtime-smoke-test.apk" "$root/"
  bash scripts/run-android-lab-emulator-smoke.sh shared-css-performance
  cp "$root"/shared-css-performance-*.png "$root"/shared-css-performance-instrumentation.log "$stage/"
  if [ "$stage" = "$before" ]; then
    wait_for_ready
    timeout 30s adb uninstall com.aurora.runtime.smoketest
    timeout 30s adb uninstall dev.aurora.browser
  fi
done
python3 tests/android-shared-css-performance-compare.py "$before" "$after" artifacts/android-css-report
# Candidate-only actual local regressions, each with fresh app state.
for suite in ordinary-form-ownership ordinary-preference-hit nested-scroll-culling paint-recovery-ui; do
  wait_for_ready
  timeout 15s adb shell am force-stop dev.aurora.browser
  timeout 15s adb shell pm clear dev.aurora.browser | grep -F Success
  bash scripts/run-android-lab-emulator-smoke.sh "$suite"
done
