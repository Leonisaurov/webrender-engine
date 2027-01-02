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
    '<style>body{margin:0;font:14px sans-serif}.row{height:28px;border-bottom:1px solid #bbb}'
    '#pointer-report,#touch-report,#capture-report{position:fixed;left:0;z-index:9999;background:#fff;color:#000}'
    '#pointer-report{top:0}#touch-report{top:20px}#capture-report{top:40px}'
    '#capture-target{position:fixed;left:40px;top:70px;width:60px;height:40px;background:#ddd;z-index:9998}</style>'
    '</head><body><div id="pointer-report">POINTER_PENDING</div><div id="touch-report">TOUCH_PENDING</div>'
    '<div id="capture-report">CAPTURE_PENDING</div><div id="capture-target"></div>'
    f'{rows}'
    '<script>(function(){let down=false,moved=false;const pointerReport=document.getElementById("pointer-report");'
    'const touchReport=document.getElementById("touch-report");'
    'const captureTarget=document.getElementById("capture-target"),captureReport=document.getElementById("capture-report");'
    'let captureDown=false,captureGot=false,captureMoved=false,captureUp=false,captureLost=false;'
    'const valid=e=>e instanceof PointerEvent&&e.pointerId===1&&e.pointerType==="touch"'
    '&&e.isPrimary&&e.width===1&&e.height===1&&Number.isFinite(e.pressure);'
    'captureTarget.addEventListener("pointerdown",e=>{captureDown=valid(e)&&e.target===captureTarget;'
    'if(captureDown)captureTarget.setPointerCapture(e.pointerId)});'
    'captureTarget.addEventListener("gotpointercapture",e=>{captureGot=e.pointerId===1&&captureTarget.hasPointerCapture(e.pointerId)});'
    'captureTarget.addEventListener("pointermove",e=>{if(captureDown&&captureGot&&e.target===captureTarget&&e.clientX>100)captureMoved=true});'
    'captureTarget.addEventListener("pointerup",e=>{captureUp=captureDown&&e.target===captureTarget&&e.clientX>100});'
    'captureTarget.addEventListener("lostpointercapture",e=>{captureLost=e.pointerId===1;'
    'captureReport.textContent=captureDown&&captureGot&&captureMoved&&captureUp&&captureLost?"AURORA_POINTER_CAPTURE_OK":"AURORA_POINTER_CAPTURE_FAIL"});'
    'document.addEventListener("pointerdown",e=>{down=valid(e);pointerReport.textContent="POINTER_DOWN valid="+down+" id="+e.pointerId+" type="+e.pointerType});'
    'document.addEventListener("pointermove",e=>{if(down&&valid(e)&&!moved){moved=true;pointerReport.textContent="POINTER_MOVE valid=true id="+e.pointerId}});'
    'document.addEventListener("pointerup",e=>{pointerReport.textContent='
    'valid(e)&&down&&moved?"AURORA_POINTER_EVENTS_OK":"POINTER_UP_FAIL down="+down+" moved="+moved+" upValid="+valid(e)+" id="+e.pointerId+" type="+e.pointerType+" primary="+e.isPrimary+" size="+e.width+"x"+e.height+" pressure="+e.pressure});'
    'let touchDown=false,touchMoved=false;const validTouch=e=>e instanceof TouchEvent&&'
    'e.changedTouches instanceof TouchList&&e.changedTouches.length===1&&'
    'e.changedTouches.item(0) instanceof Touch&&e.changedTouches.item(0).identifier===1&&'
    'e.changedTouches.item(0).target===e.target;'
    'document.addEventListener("touchstart",e=>{touchDown=validTouch(e)&&e.touches.length===1;touchReport.textContent="TOUCH_START valid="+touchDown+" touches="+e.touches.length});'
    'document.addEventListener("touchmove",e=>{if(touchDown&&validTouch(e)&&e.touches.length===1&&!touchMoved){touchMoved=true;touchReport.textContent="TOUCH_MOVE valid=true touches="+e.touches.length}});'
    'document.addEventListener("touchend",e=>{touchReport.textContent='
    'validTouch(e)&&touchDown&&touchMoved&&e.touches.length===0?"AURORA_TOUCH_EVENTS_OK":"TOUCH_END_FAIL down="+touchDown+" moved="+touchMoved+" valid="+validTouch(e)+" touches="+e.touches.length});'
    'pointerReport.textContent="POINTER_SCRIPT_READY";touchReport.textContent="TOUCH_SCRIPT_READY";})();</script>'
    '</body></html>',
    encoding='utf-8',
)
PY

python3 scripts/android-fixture-server.py --port 4174 --directory "$fixture_root" \
  > "$output_dir/local-fixture-server.log" 2>&1 &
fixture_server_pid=$!
python3 scripts/android-fixture-server.py --port 4175 --directory "$fixture_root" \
  > "$output_dir/cors-fixture-server.log" 2>&1 &
cors_server_pid=$!
cleanup() {
  status=$?
  trap - EXIT
  timeout 30s adb logcat -d -t 20000 > "$output_dir/logcat-on-exit.txt" 2>&1 || true
  kill "$fixture_server_pid" 2>/dev/null || true
  kill "$cors_server_pid" 2>/dev/null || true
  exit "$status"
}
trap cleanup EXIT
for attempt in $(seq 1 40); do
  if curl --fail --silent http://127.0.0.1:4174/network.html >/dev/null && \
     curl --fail --silent http://127.0.0.1:4175/network.html >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent http://127.0.0.1:4174/network.html >/dev/null
curl --fail --silent http://127.0.0.1:4174/modules.html | grep -Fq 'type="module"'
curl --fail --silent http://127.0.0.1:4174/module-entry.js | grep -Fq 'module-api.js'
curl --fail --silent http://127.0.0.1:4174/module-tla.js | grep -Fq 'await Promise.resolve'
curl --fail --silent http://127.0.0.1:4174/module-simple.js | grep -Fq 'AURORA_MODULE_SIMPLE_OK'
curl --fail --silent http://127.0.0.1:4174/modules.html | grep -Fq 'AURORA_MODULE_INLINE_OK'
curl --fail --silent http://127.0.0.1:4174/module-api.js | grep -Fq 'module-helper.js'
curl --fail --silent http://127.0.0.1:4174/module-entry.js | grep -Fq 'import.meta.url'
curl --fail --silent http://127.0.0.1:4174/module-entry.js | grep -Fq 'AURORA_DYNAMIC_IMPORT_OK'
curl --fail --silent http://127.0.0.1:4174/module-lazy.js | grep -Fq 'lazyValue'
curl --fail --silent http://127.0.0.1:4174/input.html | grep -Fq 'Aurora IME test field'
curl --fail --silent http://127.0.0.1:4174/image.html | grep -Fq 'red pixel fixture'
curl --fail --silent http://127.0.0.1:4174/animation.html | grep -Fq 'aurora-fade'
curl --fail --silent http://127.0.0.1:4174/script-navigation.html | grep -Fq 'location.assign'
curl --fail --silent http://127.0.0.1:4174/script-navigation-destination.html | grep -Fq 'SCRIPT_NAVIGATION_OK'
curl --fail --silent http://127.0.0.1:4174/test-font.ttf | python3 -c 'import sys; data=sys.stdin.buffer.read(); assert data.startswith(bytes.fromhex("00010000")) and len(data) <= 512 * 1024'
curl --fail --silent http://127.0.0.1:4174/pixel.png | python3 -c 'import sys; data=sys.stdin.buffer.read(); assert data.startswith(bytes.fromhex("89504e470d0a1a0a"))'
curl --fail --silent http://127.0.0.1:4174/fetch.json | grep -Fq AURORA_PAGE_FETCH_OK
curl --fail --silent -X POST --data 'smoke-body' http://127.0.0.1:4174/echo | grep -Fq 'POST_OK:smoke-body'
curl --fail --silent -D - http://127.0.0.1:4174/cors.json -o /dev/null | grep -Fiq 'Access-Control-Allow-Origin: *'
curl --fail --silent http://127.0.0.1:4174/touch-stress.html | grep -Fq STRESS_ROW_0899
curl --fail --silent http://127.0.0.1:4174/multi-touch.html | grep -Fq AURORA_MULTI_TOUCH_PENDING
timeout 30s adb reverse tcp:4174 tcp:4174
timeout 30s adb reverse tcp:4175 tcp:4175
adb reverse --list > "$output_dir/adb-reverse.txt"
grep -Fq 'tcp:4174 tcp:4174' "$output_dir/adb-reverse.txt"
grep -Fq 'tcp:4175 tcp:4175' "$output_dir/adb-reverse.txt"

timeout 90s adb install -r "$output_dir/aurora-browser-smoke.apk"
timeout 90s adb install -r "$output_dir/aurora-runtime-smoke-test.apk"

adb shell pm list instrumentation > "$output_dir/instrumentation-components.txt"
cat "$output_dir/instrumentation-components.txt"
grep -Eq '^instrumentation:com\.aurora\.runtime\.smoketest/(com\.aurora\.runtime\.smoketest)?\.QuickJsInstrumentation \(target=dev\.aurora\.browser\)$' \
  "$output_dir/instrumentation-components.txt"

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
if ! grep -Fq "Aurora fixture verified" "$output_dir/activity-window.xml"; then
  echo "Aurora smoke: initial Activity fixture was not verified; final window state follows"
  cat "$output_dir/activity-window.xml"
  timeout 30s adb logcat -d -t 5000 > "$output_dir/initial-layout-logcat.txt" 2>&1 || true
  timeout 30s adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/initial-layout-meminfo.txt" 2>&1 || true
  echo "Aurora smoke: startup diagnostics from Aurora and AndroidRuntime"
  grep -E "Aurora|AndroidRuntime|FATAL EXCEPTION|OutOfMemoryError|SIGABRT" \
    "$output_dir/initial-layout-logcat.txt" | tail -n 160 || true
  echo "Aurora smoke: initial Activity memory snapshot"
  cat "$output_dir/initial-layout-meminfo.txt"
  exit 1
fi

echo "Aurora smoke: capturing browser memory"
timeout 30s adb shell dumpsys meminfo dev.aurora.browser > "$output_dir/browser-meminfo.txt"

echo "Aurora smoke: welcome page verified, capturing screenshot"
timeout 30s adb exec-out screencap -p > "$output_dir/aurora-welcome-emulator.png"

echo "Aurora smoke: starting instrumentation"
set +e
timeout --foreground 240s adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/instrumentation.log"
instrumentation_status=${PIPESTATUS[0]}
set -e
instrumentation_result_code="$(sed -n 's/^INSTRUMENTATION_CODE: //p' "$output_dir/instrumentation.log" | tail -n 1)"
echo "Android instrumentation command_status=$instrumentation_status result_code=${instrumentation_result_code:-not-reported}"
if grep -Fq "js1dAndroidBenchmark=CLASSLIST_READY | JS1D_NATIVE_CLASSLIST:" "$output_dir/instrumentation.log"; then
  python3 scripts/collect-js1d-android-benchmark.py \
    "$output_dir/instrumentation.log" "$output_dir/js1d-android-native-benchmark.json"
else
  echo "JS-1D benchmark record missing; no benchmark artifact can be collected"
fi
aggregate_status=$instrumentation_status
if [[ "$aggregate_status" -eq 0 ]] && ! grep -Fq "QUICKJS_INSTRUMENTATION_OK" "$output_dir/instrumentation.log"; then
  aggregate_status=1
fi
if [[ "$aggregate_status" -ne 0 ]]; then
  echo "Android aggregate instrumentation did not pass (process status $instrumentation_status); retaining its failure and continuing to independent paired evidence"
fi
if [[ "$aggregate_status" -eq 0 ]]; then
  require_aggregate_marker() {
    local source_file="$1"
    local marker="$2"
    local description="$3"
    if ! grep -Fq -- "$marker" "$source_file"; then
      echo "Android aggregate marker missing ($description): $marker"
      aggregate_status=1
    fi
  }
  require_aggregate_marker "$output_dir/instrumentation.log" "QUICKJS_INSTRUMENTATION_OK" "instrumentation completion"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_HTTP_NAVIGATION_OK" "HTTP navigation"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: webFont=AURORA_WEB_FONT_OK CSS and guest/local FontFace, FontFaceSet events" "Web Font"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: cssom=AURORA_CSSOM_OK sheet/rule mutation, media and replace" "CSSOM"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: crypto=AURORA_CRYPTO_OK SecureRandom, getRandomValues, randomUUID and subtle.digest" "crypto"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_ACTIVITY_HTTP_NAVIGATION_OK" "Activity HTTP navigation"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_TOUCH_STRESS_MEASURED" "touch stress"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_TOUCH_REPAINTS_OK frames=" "touch repaint"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_MEMORY_LIMIT_OK PSS=" "memory limit"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pointerEvents=AURORA_POINTER_EVENTS_OK touch PointerEvent fields reached page script" "pointer events"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pointerCapture=AURORA_POINTER_CAPTURE_OK set/has/got/lost and move/up retargeting" "pointer capture"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: multiTouch=AURORA_MULTI_TOUCH_OK two contacts, pointer identifiers and TouchLists" "multi-touch"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: touchEvents=AURORA_TOUCH_EVENTS_OK single-contact TouchEvent fields reached page script" "single-touch events"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_ANDROID_IME_OK" "IME"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_ANDROID_IMAGE_OK" "image"
  require_aggregate_marker "$output_dir/instrumentation.log" "AURORA_CSS_ANIMATION_OK" "animation"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pageFetch=AURORA_PAGE_FETCH_OK, POST_OK:fetch-body, AURORA_BINARY_FETCH_OK, AURORA_BINARY_REQUEST_OK, AURORA_FORMDATA_OK, and AURORA_MANUAL_REDIRECT_OK" "Fetch"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pageXhr=AURORA_XHR_OK" "XHR"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pageXhrArrayBuffer=AURORA_XHR_ARRAYBUFFER_OK" "XHR ArrayBuffer"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pageXhrBlob=AURORA_XHR_BLOB_OK" "XHR Blob"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pageXhrFormData=AURORA_XHR_FORMDATA_OK" "XHR FormData"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: pageCors=AURORA_CORS_OK" "CORS"
  require_aggregate_marker "$output_dir/instrumentation.log" "INSTRUMENTATION_STATUS: scriptNavigation=AURORA_SCRIPT_NAVIGATION_OK" "script navigation"
  if ! grep -F "AURORA_TOUCH_STRESS_MEASURED" "$output_dir/instrumentation.log" \
      > "$output_dir/browser-memory-after-touch-stress.txt"; then
    echo "Android touch-stress memory evidence is missing"
    aggregate_status=1
  fi
  set +e
  timeout 30s adb logcat -d -t 20000 > "$output_dir/logcat.txt" 2> "$output_dir/logcat-command.err"
  logcat_status=$?
  set -e
  if [[ "$logcat_status" -ne 0 ]]; then
    echo "Android aggregate logcat collection failed with status $logcat_status"
    aggregate_status=1
  elif ! grep -Fq "AURORA_PHASE complete" "$output_dir/logcat.txt"; then
    echo "Android aggregate completion phase was absent from the bounded 20000-line logcat snapshot"
    aggregate_status=1
  fi
  require_aggregate_marker "$output_dir/activity-window.xml" "Aurora fixture verified" "Activity fixture"
  require_aggregate_marker "$output_dir/activity-window.xml" "Canvas fixture, paths and curves, immediate transforms, clip, offscreen, gradient, pattern, pixel writeback and readback, filters, shadows, composite, image smoothing, line dash, text metrics, stroke text and maxWidth tests passed" "Canvas fixture"
fi

if [[ "${AURORA_SKIP_JS1D_PAIRED_BENCHMARK:-false}" == "true" ]]; then
  echo "JS-1D paired benchmark skipped by trusted workflow dispatch input; previously accepted paired artifacts are preserved"
  paired_status=0
else
  echo "Aurora smoke: running counterbalanced same-emulator legacy/shared JS-1D pair"
  set +e
  bash scripts/run-js1d-android-paired-benchmark.sh "$output_dir"
  paired_status=$?
  set -e
fi
if [[ "$aggregate_status" -ne 0 ]]; then
  exit "$aggregate_status"
fi
if [[ "$paired_status" -ne 0 ]]; then
  exit "$paired_status"
fi
