#!/usr/bin/env bash
set -euo pipefail

output_dir="android/runtime/build/runtime-smoke"
mkdir -p "$output_dir"
logcat_pid=""
watchdog_pid=""
screenshot_pid=""

cleanup() {
  status=$?
  trap - EXIT
  if [[ -n "$watchdog_pid" ]]; then kill "$watchdog_pid" 2>/dev/null || true; fi
  if [[ -n "$screenshot_pid" ]]; then kill "$screenshot_pid" 2>/dev/null || true; fi
  if [[ -n "$logcat_pid" ]]; then kill "$logcat_pid" 2>/dev/null || true; fi
  # Preserve diagnostics when a timeout/disconnect happens. A disconnected
  # emulator must never turn this test into a success.
  timeout 10s adb get-state > "$output_dir/lab-adb-final-state.txt" 2>&1 || true
  timeout 10s adb logcat -d -t 5000 > "$output_dir/lab-logcat-final.txt" 2>&1 || true
  timeout 10s adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/lab-meminfo-final.txt" 2>&1 || true
  timeout 10s adb exec-out screencap -p > "$output_dir/lab-final-window.png" 2>/dev/null || true
  [[ -s "$output_dir/lab-final-window.png" ]] || rm -f "$output_dir/lab-final-window.png"
  find "$output_dir" -maxdepth 1 -name 'lab-popup-*.png' -size 0 -delete
  { date -u; free -m; ps -eo pid,rss,comm | grep -E 'qemu-system|emulator|adb' || true; } \
    > "$output_dir/lab-host-final.txt"
  printf 'Native lab script exit status=%d\n' "$status"
  exit "$status"
}
trap cleanup EXIT

echo "Aurora native lab: verifying cold emulator"
timeout 20s adb get-state | grep -Fxq device
timeout 20s adb shell getprop sys.boot_completed | tr -d '\r' | grep -Fxq 1
# Stream logs concurrently, rather than assuming adb will still be connected
# after an emulator crash. Restrict tags and cap file size to 64 MiB.
(
  ulimit -f 65536
  exec timeout --foreground 360s adb logcat -v threadtime -b main -b system -b crash \
    AuroraLabSmoke:V AuroraLab:V AuroraPreview:V AuroraBrowser:V AndroidRuntime:V ActivityManager:I ActivityTaskManager:I \
    lowmemorykiller:V libc:F DEBUG:V '*:S'
) > "$output_dir/lab-logcat-live.txt" 2>&1 &
logcat_pid=$!
(
  for attempt in $(seq 1 30); do
    date -u
    timeout 5s adb get-state 2>&1 || true
    timeout 5s adb shell dumpsys meminfo dev.aurora.browser 2>&1 || true
    free -m
    ps -eo pid,rss,comm | grep -E 'qemu-system|emulator|adb' || true
    sleep 10
  done
) > "$output_dir/lab-watchdog.txt" 2>&1 &
watchdog_pid=$!

echo "Aurora native lab: installing exact built APKs"
timeout 60s adb install -r "$output_dir/aurora-browser-smoke.apk"
timeout 60s adb install -r "$output_dir/aurora-runtime-smoke-test.apk"
timeout 15s adb shell pm list instrumentation > "$output_dir/lab-instrumentation-components.txt"
grep -Eq '^instrumentation:com\.aurora\.runtime\.smoketest/(com\.aurora\.runtime\.smoketest)?\.AuroraLabInstrumentation \(target=dev\.aurora\.browser\)$' \
  "$output_dir/lab-instrumentation-components.txt"
echo "Aurora native lab: invoking native entry-point instrumentation"
# Capture the real popup and failure screen while it still exists. The test
# emits a phase marker and briefly pauses; no global accessibility service is
# needed for screenshots and cleanup cannot race away the popup.
: > "$output_dir/lab-instrumentation.log"
(
  for attempt in $(seq 1 500); do
    for activity in DevTools LabActivity ComparisonActivity; do
      for phase in popup-ready failure; do
        image="$output_dir/lab-popup-${activity}-${phase}.png"
        if [[ ! -e "$image" ]] && grep -Fq "AURORA_ANDROID_LAB_PHASE overflow-${phase}:dev.aurora.browser.${activity}" \
          "$output_dir/lab-instrumentation.log" "$output_dir/lab-logcat-live.txt"; then
          timeout 4s adb exec-out screencap -p > "$image" 2>/dev/null || true
        fi
      done
    done
    sleep 0.5
  done
) &
screenshot_pid=$!
timeout --foreground 250s adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation \
  2>&1 | tee "$output_dir/lab-instrumentation.log"
# Require the final native result code and every independent behavioral marker;
# partial phase status or a killed emulator is never sufficient.
grep -Fxq 'INSTRUMENTATION_CODE: -1' "$output_dir/lab-instrumentation.log"
for marker in AURORA_ANDROID_CATALOG_RENDER_OK AURORA_ANDROID_BUILTIN_RUNE_TOUCH_OK AURORA_ANDROID_LAB_LUA_OK AURORA_ANDROID_COMPARISON_OK AURORA_ANDROID_COMPARISON_MODES_OK AURORA_ANDROID_DEVTOOLS_OK AURORA_ANDROID_LAB_INSTRUMENTATION_OK; do
  grep -Fq "$marker" "$output_dir/lab-instrumentation.log"
done
echo "Aurora native lab: all entry-point evidence confirmed"
