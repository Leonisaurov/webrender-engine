#!/usr/bin/env bash
set -euo pipefail

output_dir="android/runtime/build/runtime-smoke"
mkdir -p "$output_dir"

python3 -m http.server 4174 --bind 0.0.0.0 \
  --directory android/browser/assets/fixtures \
  > "$output_dir/local-fixture-server.log" 2>&1 &
fixture_server_pid=$!
phase_logcat_pid=
stop_phase_logcat() {
  if [[ -n "$phase_logcat_pid" ]]; then
    kill "$phase_logcat_pid" 2>/dev/null || true
    wait "$phase_logcat_pid" 2>/dev/null || true
    phase_logcat_pid=
  fi
}
cleanup() {
  status=$?
  trap - EXIT
  stop_phase_logcat
  timeout 30s adb logcat -d -t 5000 > "$output_dir/logcat-on-exit.txt" 2>&1 || true
  kill "$fixture_server_pid" 2>/dev/null || true
  exit "$status"
}
trap cleanup EXIT
for attempt in $(seq 1 40); do
  if curl --fail --silent http://127.0.0.1:4174/network.html >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent http://127.0.0.1:4174/network.html >/dev/null

timeout 90s adb install -r "$output_dir/aurora-browser-smoke.apk"
timeout 90s adb install -r "$output_dir/aurora-runtime-smoke-test.apk"

adb logcat -v time -s AuroraInstrumentation:I \
  > "$output_dir/instrumentation-phases.log" 2>&1 &
phase_logcat_pid=$!

timeout 60s adb shell am start -W -n dev.aurora.browser/.MainActivity \
  | tee "$output_dir/activity-start.log"
for attempt in $(seq 1 40); do
  timeout 10s adb shell uiautomator dump /sdcard/aurora-window.xml >/dev/null 2>&1 || true
  timeout 10s adb shell cat /sdcard/aurora-window.xml > "$output_dir/activity-window.xml" 2>/dev/null || true
  if grep -Fq "Aurora fixture verified" "$output_dir/activity-window.xml"; then
    break
  fi
  if grep -Fq "Aurora fixture load failed:" "$output_dir/activity-window.xml"; then
    cat "$output_dir/activity-window.xml"
    exit 1
  fi
  sleep 2
done
grep -Fq "Aurora fixture verified" "$output_dir/activity-window.xml"

timeout 30s adb exec-out screencap -p > "$output_dir/aurora-welcome-emulator.png"

timeout --foreground 240s adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/instrumentation.log"
stop_phase_logcat
grep -Fq "QUICKJS_INSTRUMENTATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_PHASE complete" "$output_dir/instrumentation-phases.log"
grep -Fq "AURORA_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_ACTIVITY_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
timeout 30s adb exec-out screencap -p > "$output_dir/aurora-http-page-emulator.png"
timeout 30s adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/browser-meminfo.txt"
timeout 30s adb logcat -d -t 3000 > "$output_dir/logcat.txt"
grep -Fq "AURORA_ENGINE_RENDER_OK" "$output_dir/logcat.txt"
grep -Fq "SURFACE_FIXTURE_TEST Canvas fixture and path tests passed" "$output_dir/logcat.txt"
