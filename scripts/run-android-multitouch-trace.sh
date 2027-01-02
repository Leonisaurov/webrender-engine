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
    'let captureDown=false,captureGot=false,captureMoved=false,captureUp=false,captureLost=false;const captureNote=t=>{captureReport.textContent=captureReport.textContent+" "+t};'
    'const valid=e=>e instanceof PointerEvent&&e.pointerId===1&&e.pointerType==="touch"'
    '&&e.isPrimary&&e.width===1&&e.height===1&&Number.isFinite(e.pressure);'
    'captureTarget.addEventListener("pointerdown",e=>{captureDown=valid(e)&&e.target===captureTarget;'
    'captureNote("down="+captureDown);if(captureDown)captureTarget.setPointerCapture(e.pointerId)});'
    'captureTarget.addEventListener("gotpointercapture",e=>{captureGot=e.pointerId===1&&captureTarget.hasPointerCapture(e.pointerId);captureNote("got="+captureGot)});'
    'captureTarget.addEventListener("pointermove",e=>{if(captureDown&&captureGot&&e.target===captureTarget&&e.clientX>100&&!captureMoved){captureMoved=true;captureNote("move=true")}});'
    'captureTarget.addEventListener("pointerup",e=>{captureUp=captureDown&&e.target===captureTarget&&e.clientX>100;captureNote("up="+captureUp)});'
    'captureTarget.addEventListener("lostpointercapture",e=>{captureLost=e.pointerId===1;'
    'captureReport.textContent=captureDown&&captureGot&&captureMoved&&captureUp&&captureLost?"AURORA_POINTER_CAPTURE_OK":"AURORA_POINTER_CAPTURE_FAIL down="+captureDown+" got="+captureGot+" moved="+captureMoved+" up="+captureUp+" lost="+captureLost});'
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

python3 scripts/android-fixture-server.py --port 4174 --directory "$fixture_root" > "$output_dir/pointer-trace-fixture.log" 2>&1 &
server=$!
trap 'rc=$?; timeout 20s adb logcat -d -s AuroraTouchTrace:I AuroraSmoke:I "*:S" > "$output_dir/pointer-trace-logcat.txt" 2>&1 || true; kill "$server" 2>/dev/null || true; exit "$rc"' EXIT
for i in $(seq 1 40); do if curl --fail --silent http://127.0.0.1:4174/multi-touch.html | grep -q AURORA_MULTI_TOUCH_READY; then break; fi; sleep 1; done
curl --fail --silent http://127.0.0.1:4174/multi-touch.html | grep -q AURORA_MULTI_TOUCH_READY
adb reverse tcp:4174 tcp:4174
adb install -r "$output_dir/aurora-browser-smoke.apk"
adb install -r "$output_dir/aurora-runtime-smoke-test.apk"
adb shell wm size 320x640
adb shell wm density 160
timeout --foreground 240s adb shell am instrument -w -r -e suite multi-touch-trace com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation 2>&1 | tee "$output_dir/pointer-trace-instrumentation.log"
grep -Fq 'AURORA_MULTI_TOUCH_DIAGNOSTIC 5/5' "$output_dir/pointer-trace-instrumentation.log"
grep -Fq 'AURORA_POINTER_CAPTURE_OK' "$output_dir/pointer-trace-instrumentation.log"
grep -Fq 'AURORA_SINGLE_TOUCH_REGRESSION_OK' "$output_dir/pointer-trace-instrumentation.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$output_dir/pointer-trace-instrumentation.log"
