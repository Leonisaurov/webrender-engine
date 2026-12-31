#!/usr/bin/env bash
set -euo pipefail

output_dir="android/runtime/build/runtime-smoke"
mkdir -p "$output_dir"
source_commit="${GITHUB_SHA:-unknown}"
if [[ -n "${GITHUB_EVENT_PATH:-}" && -f "$GITHUB_EVENT_PATH" ]]; then
  pr_head_sha="$(python3 - "$GITHUB_EVENT_PATH" <<'PY'
import json,sys
from pathlib import Path
event=json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
print((event.get("pull_request") or {}).get("head",{}).get("sha", ""))
PY
)"
  [[ -z "$pr_head_sha" ]] || source_commit="$pr_head_sha"
fi
rm -f "$output_dir/aurora-native-json-candidate-ab.json" "$output_dir/aurora-native-json-candidate-ab.csv" \
  "$output_dir/aurora-native-json-candidate-ab-summary.json" "$output_dir/graphics-json-ab-instrumentation.log" \
  "$output_dir/aurora-native-json-candidate-ab.sha256"
finish_json_candidate_artifacts() {
  local status="${1:-$?}"
  python3 - "$output_dir/aurora-native-json-candidate-ab.json" "$output_dir/aurora-native-json-candidate-ab-summary.json" "$status" "$source_commit" \
    "${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-Leonisaurov/webrender-engine}/actions/runs/${GITHUB_RUN_ID:-unknown}" <<'PY'
import json,sys
from pathlib import Path
raw=Path(sys.argv[1]); report=json.loads(raw.read_text(encoding="utf-8")) if raw.exists() else {}
summary={"schema":"aurora-native-json-candidate-ab-summary-v1","sourceCommit":sys.argv[4],"runUrl":sys.argv[5],
 "scene":report.get("sourceScene"),"blockOrder":report.get("blockOrder"),"measuredFramesPerArm":report.get("measuredFramesPerArm"),
 "equivalence":report.get("equivalence"),"armSummary":report.get("armSummary"),
 "qualificationStatus":"passed" if raw.exists() and sys.argv[3]=="0" else "failed",
 "overallJobStatus":"passed" if sys.argv[3]=="0" else "failed"}
Path(sys.argv[2]).write_text(json.dumps(summary,indent=2)+"\n",encoding="utf-8")
PY
  local files=()
  for file in aurora-native-json-candidate-ab.json aurora-native-json-candidate-ab.csv \
      aurora-native-json-candidate-ab-summary.json graphics-json-ab-instrumentation.log; do
    [[ -f "$output_dir/$file" ]] && files+=("$output_dir/$file")
  done
  if ((${#files[@]})); then sha256sum "${files[@]}" > "$output_dir/aurora-native-json-candidate-ab.sha256" || true; fi
  return "$status"
}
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
  finish_json_candidate_artifacts "$status" || true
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

if [[ "${AURORA_REPEAT_G1_BINARY_AB:-0}" == "1" ]]; then
echo "Aurora smoke: running matched native JSON/binary graphics A/B"
if ! timeout --foreground 240s adb shell am instrument -w -r -e mode graphics-ab \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/graphics-ab-instrumentation.log"; then
  python3 - "$output_dir/graphics-ab-instrumentation.log" "$output_dir/aurora-native-graphics-ab-failure.json" "$source_commit" <<'PY'
import csv,json,sys
from pathlib import Path
log=Path(sys.argv[1]).read_text(encoding='utf-8')
failure=next((line.split('INSTRUMENTATION_RESULT: failure=',1)[1] for line in log.splitlines() if 'INSTRUMENTATION_RESULT: failure=' in line),'graphics A/B instrumentation failed before exporting a result')
partial_line=next((line.split('INSTRUMENTATION_RESULT: graphicsAbPartial=',1)[1] for line in log.splitlines() if 'INSTRUMENTATION_RESULT: graphicsAbPartial=' in line),None)
if partial_line is None:
    chunk_count=next((int(line.split('INSTRUMENTATION_RESULT: graphicsAbPartialChunkCount=',1)[1]) for line in log.splitlines() if 'INSTRUMENTATION_RESULT: graphicsAbPartialChunkCount=' in line),0)
    chunks={}
    for line in log.splitlines():
        marker='INSTRUMENTATION_RESULT: graphicsAbPartialChunk'
        if line.startswith(marker) and '=' in line:
            key,value=line[len('INSTRUMENTATION_RESULT: '):].split('=',1)
            if key != 'graphicsAbPartialChunkCount' and key[len('graphicsAbPartialChunk'):].isdigit():
                chunks[int(key[len('graphicsAbPartialChunk'):])]=value
    if chunk_count and len(chunks)==chunk_count:
        partial_line=''.join(chunks[index] for index in range(chunk_count))
partial=json.loads(partial_line) if partial_line else None
Path(sys.argv[2]).write_text(json.dumps({'schema':'aurora-native-graphics-ab-failure-v1','sourceCommit':sys.argv[3],
 'failure':failure,'activityStatus':next((line.split('INSTRUMENTATION_RESULT: activityStatus=',1)[1] for line in log.splitlines() if 'INSTRUMENTATION_RESULT: activityStatus=' in line),None),
 'partialMeasurement':partial,'rawLog':'graphics-ab-instrumentation.log'},indent=2)+'\n',encoding='utf-8')
if partial:
    frames=partial.get('frames',[]); columns=list(dict.fromkeys(key for frame in frames for key in frame.keys()))
    with Path(sys.argv[2]).with_suffix('.csv').open('w',newline='',encoding='utf-8') as out:
        writer=csv.DictWriter(out,fieldnames=columns or ['arm','block','frameId','warmup','reachedCanvas']); writer.writeheader(); writer.writerows(frames)
PY
  exit 1
fi
grep -Fq "AURORA_GRAPHICS_AB_OK" "$output_dir/graphics-ab-instrumentation.log"
python3 - "$output_dir/graphics-ab-instrumentation.log" "$output_dir/aurora-native-graphics-ab.json" "$output_dir/aurora-native-graphics-ab.csv" "$output_dir/aurora-native-graphics-ab-summary.json" "$output_dir/graphics-ab-run-links.txt" "$source_commit" "${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-Leonisaurov/webrender-engine}/actions/runs/${GITHUB_RUN_ID:-unknown}" <<'PY'
import json
import csv
import math
import sys
from pathlib import Path

log = Path(sys.argv[1]).read_text(encoding="utf-8")
prefix = "INSTRUMENTATION_RESULT: graphicsAb="
line = next((line for line in log.splitlines() if prefix in line), None)
if line is None:
    chunk_count=next((int(line.split("INSTRUMENTATION_RESULT: graphicsAbChunkCount=",1)[1]) for line in log.splitlines()
                      if "INSTRUMENTATION_RESULT: graphicsAbChunkCount=" in line),0)
    chunks={}
    for line in log.splitlines():
        marker="INSTRUMENTATION_RESULT: graphicsAbChunk"
        if line.startswith(marker) and "=" in line:
            key,value=line[len("INSTRUMENTATION_RESULT: "):].split("=",1)
            suffix=key[len("graphicsAbChunk"):]
            if suffix.isdigit(): chunks[int(suffix)]=value
    if chunk_count and len(chunks)==chunk_count:
        line=prefix+"".join(chunks[index] for index in range(chunk_count))
if line is None:
    raise SystemExit("graphics A/B instrumentation did not export its measurement")
report = json.loads(line.split(prefix,1)[1])
frames = report.get("frames", [])
report["sourceCommit"] = sys.argv[6]
report["runUrl"] = sys.argv[7]
raw_json = Path(sys.argv[2])
raw_json.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
raw_csv = Path(sys.argv[3])
raw_columns = list(dict.fromkeys(key for frame in frames for key in frame.keys()))
if raw_columns:
    with raw_csv.open("w",newline="",encoding="utf-8") as out:
        writer=csv.DictWriter(out,fieldnames=raw_columns);writer.writeheader();writer.writerows(frames)
Path(sys.argv[5]).write_text(sys.argv[7]+"\n",encoding="utf-8")
if len(frames) != 100 or report.get("measuredFramesPerArm") != 30 or report.get("acceptedFramesPerArm") != 50:
    raise SystemExit("Expected 4 alternating blocks, 20 warmups and 30 measured frames per arm")
if report.get("blockOrder") != ["json","binary","json","binary"]:
    raise SystemExit("A/B arms did not alternate in the requested schedule")
if report.get("refusedFrames") != 0:
    raise SystemExit("A/B frame was refused")
measured = [frame for frame in frames if not frame.get("warmup")]
if any(frame.get("idGapBefore",0) != 0 for frame in measured):
    raise SystemExit("A measured A/B frame ID was dropped or refused")
warmup_unobserved = []
for frame in frames:
    if frame.get("warmup") and frame.get("idGapBefore",0):
        warmup_unobserved.extend(range(frame["frameId"]-frame["idGapBefore"],frame["frameId"]))
if sum(frame.get("portableGuardRejections",0) for frame in frames) != 3:
    raise SystemExit("Malformed/truncated/stale binary guard probes did not all reject")
if len(report.get("equivalence",[])) != 2:
    raise SystemExit("Both matched JSON/binary equivalence checks are required")
if not report.get("portableContractResult","").startswith("AGDL_NATIVE_CANVAS_OK"):
    raise SystemExit("Portable resource lifecycle/pixel guard did not pass")
if any(not frame.get("reachedCanvas") for frame in frames):
    raise SystemExit("A JSON/binary correlated frame did not reach the real Canvas path")
for block in range(4):
    measured = [f for f in frames if f.get("block")==block and not f.get("warmup")]
    if len(measured) != 15 or any(b["frameId"] != a["frameId"]+1 for a,b in zip(measured,measured[1:])):
        raise SystemExit(f"Measured frame ID gap/count in alternating block {block}")
if set(report["viewport"].keys()) != {"widthCssPx","heightCssPx"}:
    raise SystemExit("Viewport identity is incomplete")
keys=("layoutNs","paintNs","encodeNs","quickJsEvaluationNs","quickJsResidualNs","nativeResultExtractionNs",
      "jniAllocationTransferNs","nativeReturnToJavaReceiptNs","bridgeRoundTripNs","parseNs","canvasDrawNs","javaReceiptToParseStartNs",
      "parseEndToCanvasStartNs","payloadBytes","commandCount")
zero_allowed={"quickJsResidualNs","nativeReturnToJavaReceiptNs","javaReceiptToParseStartNs","parseEndToCanvasStartNs"}
for frame in frames:
    for key in keys:
        if frame.get(key) is None and key=="jniAllocationTransferNs" and frame.get("arm")=="json": continue
        minimum=0 if key in zero_allowed else 1
        if not isinstance(frame.get(key),(int,float)) or frame[key] < minimum:
            raise SystemExit(f"Missing valid correlated {frame.get('arm')} measurement: {key}")
    if frame.get("arm")=="binary" and frame.get("jniAllocationTransferNs") is None:
        raise SystemExit("Binary JNI allocation/transfer interval is unavailable")
report["comparisonMethod"] = "4 alternating blocks; same Activity/fixture/viewport and stage boundary; per-arm metrics use 30 measured frames"
report["warmupUnobservedFrameIds"] = warmup_unobserved
report["measuredDroppedFrames"] = sum(f.get("idGapBefore",0) for f in measured)
report["stageNotes"] = {
 "quickJsEvaluationNs":"Native monotonic duration from JS_Eval through promise settlement; contains layoutNs, paintNs and encodeNs",
 "quickJsResidualNs":"quickJsEvaluationNs minus nested layoutNs, paintNs and encodeNs; residual includes other QuickJS/native page work and is not JNI-only",
 "jniAllocationTransferNs":"Binary-only NewByteArray plus SetByteArrayRegion duration; allocation and copy are not separated",
 "nativeResultExtractionNs":"Per-arm raw values are reported; JSON string conversion and binary ArrayBuffer pointer extraction have different operations and are not delta-compared",
 "bridgeRoundTripNs":"Java call start through Java receipt, inclusive of QuickJS evaluation and result return; not pure JNI transfer",
 "javaReceiptToParseStartNs":"Java receipt to start of DisplayList parse",
 "parseEndToCanvasStartNs":"Native parse end to synchronous AuroraSurfaceView Canvas work start; scheduling/idle gap",
 "gpuAndPresentation":"N/A: neither GPU completion nor display presentation is observable at Canvas submission"
}
def percentile(values,p):
    v=sorted(values)
    if p==0.5 and len(v)%2==0: return (v[len(v)//2-1]+v[len(v)//2])/2
    return v[min(len(v)-1,math.ceil(len(v)*p)-1)]
arms={}
for arm in ("json","binary"):
    sample=report["arms"][arm]
    if len(sample)!=30 or any(f.get("arm")!=arm or f.get("warmup") for f in sample):
        raise SystemExit(f"Invalid measured sample for {arm}")
    metrics={}
    for key in keys:
        values=[f[key] for f in sample if isinstance(f.get(key),(int,float))]
        metrics[key]={"p50":percentile(values,.5),"p95":percentile(values,.95)} if values else None
    arms[arm]={"measuredFrames":len(sample),"metrics":metrics}
common=["layoutNs","paintNs","encodeNs","quickJsEvaluationNs","quickJsResidualNs",
        "nativeReturnToJavaReceiptNs","bridgeRoundTripNs","parseNs","canvasDrawNs",
        "javaReceiptToParseStartNs","parseEndToCanvasStartNs","payloadBytes","commandCount"]
deltas={}
for key in common:
    j=arms["json"]["metrics"][key]["p50"]; b=arms["binary"]["metrics"][key]["p50"]
    deltas[key]={"binaryMinusJsonP50":b-j,"percentVsJsonP50":None if j==0 else (b-j)*100/j}
summary={"schema":"aurora-native-graphics-ab-summary-v1","sourceCommit":sys.argv[6],"runUrl":sys.argv[7],
 "device":report["device"],"os":report["os"],"fingerprint":report["fingerprint"],"abi":report["abi"],
 "binaryContract":report.get("binaryContract"),
 "runtime":report["runtime"],"quickJsNgCommit":report["quickJsNgCommit"],"viewport":report["viewport"],
 "surfacePixels":report["surfacePixels"],"blockOrder":report["blockOrder"],"warmupFramesPerArm":report["warmupFramesPerArm"],
 "measuredFramesPerArm":report["measuredFramesPerArm"],"acceptedFramesPerArm":report["acceptedFramesPerArm"],
 "droppedFrames":report["droppedFrames"],"warmupUnobservedFrameIds":report["warmupUnobservedFrameIds"],
 "measuredDroppedFrames":report["measuredDroppedFrames"],"refusedFrames":report["refusedFrames"],"arms":arms,"binaryMinusJsonP50":deltas,
 "memory":report["memory"],"equivalence":report["equivalence"],"portableMalformedRejected":report["portableMalformedRejected"],
 "portableContractResult":report["portableContractResult"],"portableContractTestMode":report["portableContractTestMode"],
 "nonComparableStages":{"nativeResultExtractionNs":"JSON string conversion and binary ArrayBuffer extraction are measured separately; no cross-arm delta."}}
report["summary"]=summary
Path(sys.argv[2]).write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
Path(sys.argv[4]).write_text(json.dumps(summary,indent=2)+"\n",encoding="utf-8")
csv_path=Path(sys.argv[3]); columns=["arm","block","frameId","warmup","reachedCanvas"]+list(keys)
with csv_path.open("w",newline="",encoding="utf-8") as out:
    writer=csv.DictWriter(out,fieldnames=columns);writer.writeheader()
    for f in frames:writer.writerow({key:f.get(key) for key in columns})
Path(sys.argv[5]).write_text(sys.argv[7]+"\n",encoding="utf-8")
PY
fi
echo "Aurora smoke: running counterbalanced production JSON candidate A/B on the animated fixture"
timeout --foreground 240s adb shell am instrument -w -r -e mode graphics-json-ab \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/graphics-json-ab-instrumentation.log"
grep -Fq "AURORA_GRAPHICS_JSON_AB_OK" "$output_dir/graphics-json-ab-instrumentation.log"
python3 - "$output_dir/graphics-json-ab-instrumentation.log" "$output_dir/aurora-native-json-candidate-ab.json" "$output_dir/aurora-native-json-candidate-ab.csv" "$source_commit" "${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-Leonisaurov/webrender-engine}/actions/runs/${GITHUB_RUN_ID:-unknown}" <<'PY'
import csv,json,math,sys
from pathlib import Path
log=Path(sys.argv[1]).read_text(encoding="utf-8")
prefix="INSTRUMENTATION_RESULT: graphicsJsonAb="
line=next((x for x in log.splitlines() if prefix in x),None)
if line is None:
    count=next((int(x.split("INSTRUMENTATION_RESULT: graphicsJsonAbChunkCount=",1)[1]) for x in log.splitlines() if "INSTRUMENTATION_RESULT: graphicsJsonAbChunkCount=" in x),0)
    chunks={}
    for x in log.splitlines():
        marker="INSTRUMENTATION_RESULT: graphicsJsonAbChunk"
        if x.startswith(marker) and "=" in x:
            key,value=x[len("INSTRUMENTATION_RESULT: "):].split("=",1)
            suffix=key[len("graphicsJsonAbChunk"):]
            if suffix.isdigit(): chunks[int(suffix)]=value
    if count and len(chunks)==count: line=prefix+"".join(chunks[i] for i in range(count))
if line is None: raise SystemExit("JSON candidate A/B report was not exported")
report=json.loads(line.split(prefix,1)[1]); frames=report.get("frames",[])
report["sourceCommit"]=sys.argv[4]; report["runUrl"]=sys.argv[5]
if len(frames)!=60 or report.get("measuredFramesPerArm")!=20 or len(report.get("equivalence",[]))!=20:
    raise SystemExit("JSON candidate A/B frame or per-action matched-pixel evidence is incomplete")
if report.get("blockOrder") != ["legacy","candidate","candidate","legacy"]:
    raise SystemExit("JSON candidate A/B order was not counterbalanced")
if "animated" not in report.get("sourceScene","").lower():
    raise SystemExit("Paired measurement did not use the animated scene")
for arm in ("legacy","candidate"):
    values=[f for f in frames if f.get("arm")==arm and not f.get("warmup")]
    if len(values)!=20 or any(not f.get("reachedCanvas") for f in values): raise SystemExit("A measured JSON frame missed native Canvas")
    if any(f.get("idGapBefore",0) for f in values): raise SystemExit("A measured JSON frame ID was skipped")
    for field in ("layoutNs","paintNs","encodeNs","serializedCommandsNs","sceneListAppendNs","sceneListAppendCount","quickJsEvaluationNs","quickJsResidualNs","parseNs","canvasDrawNs","payloadBytes","commandCount"):
        if any(not isinstance(f.get(field),(int,float)) or f[field] < 0 for f in values): raise SystemExit(f"Missing JSON candidate stage: {field}")
    metrics={}
    for field in ("layoutNs","paintNs","encodeNs","serializedCommandsNs","sceneListAppendNs","quickJsEvaluationNs","quickJsResidualNs","parseNs","canvasDrawNs","bridgeRoundTripNs"):
        sample=sorted(f[field] for f in values)
        middle=len(sample)//2
        metrics[field]={"p50":(sample[middle-1]+sample[middle])/2 if len(sample)%2==0 else sample[middle],
                        "p95":sample[math.ceil(.95*len(sample))-1]}
    report.setdefault("armSummary",{})[arm]={"measuredFrames":len(values),"metrics":metrics}
for legacy_block,candidate_block in ((0,1),(3,2)):
    legacy={f["actionIndex"]:f for f in frames if f.get("block")==legacy_block and not f.get("warmup")}
    candidate={f["actionIndex"]:f for f in frames if f.get("block")==candidate_block and not f.get("warmup")}
    if legacy.keys()!=candidate.keys() or len(legacy)!=10:
        raise SystemExit("Counterbalanced arms did not execute identical per-frame actions")
    if any(legacy[i]["commandCount"]!=candidate[i]["commandCount"] for i in legacy):
        raise SystemExit("Paired animated frame command counts differed")
if any("AGDL_ACTIVITY_AB_EQUIVALENT" not in item for item in report["equivalence"]):
    raise SystemExit("At least one paired animated frame did not match commands and visible pixels")
paired={}
for field in ("layoutNs","paintNs","sceneListAppendNs","serializedCommandsNs","encodeNs",
              "quickJsEvaluationNs","quickJsResidualNs","bridgeRoundTripNs","parseNs","canvasDrawNs"):
    repetitions=[]
    for repetition,legacy_block,candidate_block in ((0,0,1),(1,3,2)):
        legacy={f["actionIndex"]:f[field] for f in frames if f.get("block")==legacy_block and not f.get("warmup")}
        candidate={f["actionIndex"]:f[field] for f in frames if f.get("block")==candidate_block and not f.get("warmup")}
        if legacy.keys()!=candidate.keys() or len(legacy)!=10:
            raise SystemExit(f"Unmatched deterministic actions in paired repetition {repetition}")
        deltas=[candidate[index]-legacy[index] for index in sorted(legacy)]
        ordered=sorted(deltas)
        repetitions.append({"repetition":repetition,"pairedActions":len(deltas),
            "candidateMinusLegacyNs":deltas,
            "medianDeltaNs":(ordered[4]+ordered[5])/2,
            "p05DeltaNs":ordered[0],"p95DeltaNs":ordered[-1]})
    paired[field]={"repetitions":repetitions}
report["pairedDeltasNs"]=paired
report["pairedMeasurementMethod"]="Two counterbalanced repetitions: L→C and C→L blocks; pair the same actionIndex reload within each adjacent pair; deltas are candidate minus legacy. Native frame IDs remain unique and are retained individually."
Path(sys.argv[2]).write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
columns=list(dict.fromkeys(k for f in frames for k in f))
with Path(sys.argv[3]).open("w",newline="",encoding="utf-8") as out:
    writer=csv.DictWriter(out,fieldnames=columns);writer.writeheader();writer.writerows(frames)
PY

echo "Aurora smoke: starting instrumentation"
timeout --foreground 240s adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
  2>&1 | tee "$output_dir/instrumentation.log"
grep -Fq "QUICKJS_INSTRUMENTATION_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_RESULT: graphicsMeasurement=" "$output_dir/instrumentation.log"
python3 - "$output_dir/instrumentation.log" "$output_dir/aurora-native-frame-measurement.json" <<'PY'
import json
import sys
from pathlib import Path

log = Path(sys.argv[1]).read_text(encoding="utf-8")
prefix = "INSTRUMENTATION_RESULT: graphicsMeasurement="
line = next((line for line in log.splitlines() if line.startswith(prefix)), None)
if line is None:
    raise SystemExit("Android instrumentation did not export graphicsMeasurement")
report = json.loads(line[len(prefix):])
frames = report.get("frames", [])
if len(frames) != 4 or any(not frame.get("reachedCanvas") for frame in frames):
    raise SystemExit("Expected four measured frames that reached the real Canvas path")
for key in ("layoutNs", "paintNs", "encodeNs", "bridgeRoundTripNs", "parseNs", "canvasDrawNs", "payloadBytes", "commandCount"):
    if any(frame.get(key, 0) <= 0 for frame in frames):
        raise SystemExit(f"Missing nonzero correlated measurement: {key}")
for key in ("layoutNs", "paintNs", "encodeNs", "bridgeRoundTripNs", "parseNs", "canvasDrawNs", "payloadBytes", "commandCount"):
    values = sorted(frame[key] for frame in frames)
    report.setdefault("summaryNs", {})[key] = {
        "p50": values[(len(values) - 1) // 2],
        "p95": values[min(len(values) - 1, int((len(values) - 1) * 0.95 + 0.5))],
    }
report["memory"]["perFrameAttributionAvailable"] = False
report["memory"]["note"] = "Process PSS snapshots are available; per-frame allocation attribution is not exposed by this Android Canvas path"
Path(sys.argv[2]).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
PY
grep -Fq "AURORA_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: webFont=AURORA_WEB_FONT_OK CSS and guest/local FontFace, FontFaceSet events" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: cssom=AURORA_CSSOM_OK sheet/rule mutation, media and replace" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: crypto=AURORA_CRYPTO_OK SecureRandom, getRandomValues, randomUUID and subtle.digest" "$output_dir/instrumentation.log"
grep -Fq "AURORA_ACTIVITY_HTTP_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_TOUCH_STRESS_MEASURED" "$output_dir/instrumentation.log"
grep -Fq "AURORA_TOUCH_REPAINTS_OK frames=" "$output_dir/instrumentation.log"
grep -Fq "AURORA_MEMORY_LIMIT_OK PSS=" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pointerEvents=AURORA_POINTER_EVENTS_OK touch PointerEvent fields reached page script" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pointerCapture=AURORA_POINTER_CAPTURE_OK set/has/got/lost and move/up retargeting" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: multiTouch=AURORA_MULTI_TOUCH_OK two contacts, pointer identifiers and TouchLists" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: touchEvents=AURORA_TOUCH_EVENTS_OK single-contact TouchEvent fields reached page script" "$output_dir/instrumentation.log"
grep -Fq "AURORA_ANDROID_IME_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_ANDROID_IMAGE_OK" "$output_dir/instrumentation.log"
grep -Fq "AURORA_CSS_ANIMATION_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pageFetch=AURORA_PAGE_FETCH_OK, POST_OK:fetch-body, AURORA_BINARY_FETCH_OK, AURORA_BINARY_REQUEST_OK, AURORA_FORMDATA_OK, and AURORA_MANUAL_REDIRECT_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pageXhr=AURORA_XHR_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pageXhrArrayBuffer=AURORA_XHR_ARRAYBUFFER_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pageXhrBlob=AURORA_XHR_BLOB_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pageXhrFormData=AURORA_XHR_FORMDATA_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: pageCors=AURORA_CORS_OK" "$output_dir/instrumentation.log"
grep -Fq "INSTRUMENTATION_STATUS: scriptNavigation=AURORA_SCRIPT_NAVIGATION_OK" "$output_dir/instrumentation.log"
grep -F "AURORA_TOUCH_STRESS_MEASURED" "$output_dir/instrumentation.log" \
  > "$output_dir/browser-memory-after-touch-stress.txt"
timeout 30s adb logcat -d -t 3000 > "$output_dir/logcat.txt"
grep -Fq "AURORA_PHASE complete" "$output_dir/logcat.txt"
grep -Fq "Aurora fixture verified" "$output_dir/activity-window.xml"
grep -Fq "Canvas fixture, paths and curves, immediate transforms, clip, offscreen, gradient, pattern, pixel writeback and readback, filters, shadows, composite, image smoothing, line dash, text metrics, stroke text and maxWidth tests passed" \
  "$output_dir/activity-window.xml"
