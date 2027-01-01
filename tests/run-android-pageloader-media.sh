#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
mode="${1:-baseline}"
case "$mode" in baseline) worker=false; cp "$out/http-requests.jsonl" "$out/capability-http-requests.jsonl";; worker) worker=true;; *) exit 2;; esac
rm -f "$out/http-requests.jsonl"
python3 tests/serve-android-http-media.py --pageloader > "$out/page-loader-http-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraPageLoaderMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/page-loader-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; tail -n 30 "$out/http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r -e worker "$worker" com.aurora.runtime.smoketest/.PortablePageLoaderMediaInstrumentation > "$out/page-loader-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: pageLoaderScreenshot=' "$out/page-loader-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/page-loader-instrumentation.txt"
python3 - "$out" "$mode" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);lines=(out/'page-loader-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderMedia=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/'normal-pageloader-media-visible.png').write_bytes(image)
assert data['workerMode'] == (sys.argv[2]=='worker') and data['workersAfter']==0
assert len(data['startupLatency']['ownerMs'])==len(data['seekLatency']['ownerMs'])==16
assert data['normalPageLoaderPath'] and data['guestPrivate'] and data['nonOwnedDocumentRefused'] and data['tabClosed']
assert data['staleDocumentDrawRefused'] and data['foreignTabDrawRefused'] and data['staleSeekDrawRefused']
assert data['beforeNavigation']['registryPeak']<=3 and data['beforeNavigation']['nativeResolved']>0 and data['beforeNavigation']['physicalLoadCommand']
assert data['navigationRelease']['released'] and data['navigationRelease']['held']==0 and data['tabHidden']['released'] and data['tabHidden']['held']==0 and data['tabHidden']['canceled']>=1
rows=[json.loads(x) for x in (out/'http-requests.jsonl').read_text().splitlines()]
assert len([x for x in rows if x.get('event')=='client-closed' and x.get('kind')=='1'])>=1,rows
(out/'normal-pageloader-media.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_NORMAL_PAGELOADER_MEDIA_PROOF_OK '+json.dumps(data))
PY

if [ "$mode" = baseline ]; then
  cp "$out/normal-pageloader-media.json" "$out/baseline-pageloader-media.json"
  cp "$out/normal-pageloader-media-visible.png" "$out/baseline-pageloader-media-visible.png"
  cp "$out/http-requests.jsonl" "$out/baseline-pageloader-http.jsonl"
  cp "$out/page-loader-instrumentation.txt" "$out/baseline-pageloader-instrumentation.txt"
else
  python3 - "$out" <<'PY'
import json,pathlib,statistics,math,sys
out=pathlib.Path(sys.argv[1]);base=json.loads((out/'baseline-pageloader-media.json').read_text());worker=json.loads((out/'normal-pageloader-media.json').read_text())
def stats(xs):
    xs=sorted(xs);assert len(xs)==16 and min(xs)>=0
    return {'samples':len(xs),'p50Ms':statistics.median(xs),'p95Ms':xs[math.ceil(len(xs)*.95)-1],'maxMs':xs[-1]}
def report(x):
    return {**{key:x[key] for key in ('startupMs','seekMs','pssBeforeKiB','pssPlayingKiB','pssAfterKiB','workersPlaying','workersAfter')},**{phase:{kind:stats(x[phase][kind]) for kind in ('uiMs','ownerMs')} for phase in ('startupLatency','seekLatency')},'framesPublished':x['beforeNavigation']['framesPublished'],'nativeResolved':x['beforeNavigation']['nativeResolved'],'positionUs':x['beforeNavigation']['positionUs'],'peakFrames':x['tabHidden']['peakFrames'],'peakPcm':x['tabHidden']['peakPcm'],'workerQueuePeak':x['tabHidden']['workerQueuePeak'],'workerReplyPeak':x['tabHidden']['workerReplyPeak'],'workerMaxMs':x['tabHidden']['workerMaxMs'],'supersededSnapshots':x['tabHidden']['supersededSnapshots'],'staleReplayVerified':x['tabHidden']['staleReplayVerified'],'selectedFrameAgeUs':x['beforeNavigation']['selectedFrameAgeUs'],'maxSelectedFrameAgeUs':x['beforeNavigation']['maxSelectedFrameAgeUs']}
comparison={'baseline':report(base),'worker':report(worker),'scope':'same synthetic HTTP fixture, same emulator and instrumentation, sequential runs; owner ping round trip includes main dispatch and actual render-runtime console read; native frame resolution not hardware presentation; no speedup threshold or physical-device claim'}
(out/'pageloader-worker-comparison.json').write_text(json.dumps(comparison,indent=2)+'\n')
print('AURORA_PAGELOADER_WORKER_MATCHED '+json.dumps(comparison))
PY
fi
