#!/usr/bin/env bash
set -euo pipefail

output_dir="android/runtime/build/runtime-smoke"
mkdir -p "$output_dir"
fixture_root="$output_dir/http-fixtures"
rm -rf "$fixture_root"
mkdir -p "$fixture_root"
cp -R android/browser/assets/fixtures/. "$fixture_root/"
python3 - "$fixture_root/touch-stress.html" <<'PY'
from pathlib import Path
import sys

rows = "\n".join(
    f'<div class="row">STRESS_ROW_{index:04d}</div>'
    for index in range(900)
)
Path(sys.argv[1]).write_text(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">'
    '<style>body{margin:0;font:14px sans-serif}.row{height:28px;border-bottom:1px solid #bbb}</style>'
    f'</head><body>{rows}</body></html>',
    encoding='utf-8',
)
PY

python3 -m http.server 4174 --bind 0.0.0.0 \
  --directory "$fixture_root" \
  > "$output_dir/local-fixture-server.log" 2>&1 &
fixture_server_pid=$!
device_logcat_pid=
stop_phase_logcat() {
  if [[ -n "$device_logcat_pid" ]]; then
    kill "$device_logcat_pid" 2>/dev/null || true
    wait "$device_logcat_pid" 2>/dev/null || true
    device_logcat_pid=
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
curl --fail --silent http://127.0.0.1:4174/touch-stress.html | grep -Fq STRESS_ROW_0899

timeout 90s adb install -r "$output_dir/aurora-browser-smoke.apk"
timeout 90s adb install -r "$output_dir/aurora-runtime-smoke-test.apk"

adb shell pm list instrumentation > "$output_dir/instrumentation-components.txt"
cat "$output_dir/instrumentation-components.txt"
grep -Eq '^instrumentation:com\.aurora\.runtime\.smoketest/(com\.aurora\.runtime\.smoketest)?\.QuickJsInstrumentation \(target=dev\.aurora\.browser\)$' \
  "$output_dir/instrumentation-components.txt"

adb logcat -v time > "$output_dir/emulator-logcat-live.txt" 2>&1 &
device_logcat_pid=$!
sleep 1
kill -0 "$device_logcat_pid"
echo "Aurora smoke: device logcat streaming (pid $device_logcat_pid)"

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

echo "Aurora smoke: capturing browser memory"
timeout 30s adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/browser-meminfo.txt"

echo "Aurora smoke: welcome page verified, capturing screenshot"
timeout 30s adb exec-out screencap -p > "$output_dir/aurora-welcome-emulator.png"

echo "Aurora smoke: starting instrumentation"
timeout --foreground 240s adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/instrumentation.log"
stop_phase_logcat
grep -Fq "QUICKJS_INSTRUMENTATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_PHASE complete" "$output_dir/emulator-logcat-live.txt"
grep -Fq "AURORA_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_ACTIVITY_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_TOUCH_STRESS_OK" "$output_dir/instrumentation.log"
timeout 30s adb exec-out screencap -p > "$output_dir/aurora-touch-stress-emulator.png"
timeout 30s adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/browser-meminfo-after-touch-stress.txt"
timeout 30s adb logcat -d -t 3000 > "$output_dir/logcat.txt"
grep -Fq "AURORA_ENGINE_RENDER_OK" "$output_dir/logcat.txt"
grep -Fq "SURFACE_FIXTURE_TEST Canvas fixture and path tests passed" "$output_dir/logcat.txt"
