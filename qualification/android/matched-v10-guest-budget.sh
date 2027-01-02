#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
evidence=qualification-evidence
mkdir -p "$evidence"
printf 'iteration\tvariant\tshell_status\tinstrumentation_code\tfile_probes\n' > "$evidence/summary.tsv"
failed=0
iteration=0
for variant in old new new old; do
  iteration=$((iteration+1)); target="$evidence/$iteration-$variant"
  mkdir -p "$target"
  adb shell am force-stop dev.aurora.browser || true
  adb uninstall com.aurora.runtime.smoketest || true
  adb uninstall dev.aurora.browser || true
  adb logcat -c
  rm -rf "$out"; mkdir -p "$out"
  cp "$RUNNER_TEMP/paired/$variant-test.apk" "$out/aurora-browser-smoke.apk"
  cp "$RUNNER_TEMP/paired/test.apk" "$out/aurora-runtime-smoke-test.apk"
  adb shell dumpsys cpuinfo > "$target/cpu-before.txt"
  adb shell getprop ro.build.fingerprint > "$target/device.txt"
  free -m > "$target/host-before.txt"
  set +e
  timeout --foreground 480s bash scripts/run-android-emulator-smoke.sh > "$target/full-run.txt" 2>&1
  status=$?
  set -e
  cp "$out/"*.txt "$out/"*.xml "$out/"*.log "$out/"*.png "$target/" 2>/dev/null || true
  adb shell dumpsys cpuinfo > "$target/cpu-after.txt" || true
  free -m > "$target/host-after.txt"
  code=$(grep -E '^INSTRUMENTATION_CODE:' "$target/instrumentation.log" 2>/dev/null|tail -1|awk '{print $2}' || true)
  probe=$(grep '^INSTRUMENTATION_RESULT: fileApiProbes=' "$target/instrumentation.log" 2>/dev/null|tail -1|cut -c1-100 || true)
  printf '%s\t%s\t%s\t%s\t%s\n' "$iteration" "$variant" "$status" "$code" "$probe" | tee -a "$evidence/summary.tsv"
  grep -E 'FILE_BUDGET_(LOAD|SCHEDULER)|INSTRUMENTATION_RESULT: failure=|INSTRUMENTATION_CODE:' "$target/instrumentation.log" || true
  if [[ "$status" != 0 || "$code" != -1 ]]; then failed=1; fi
done
exit "$failed"
