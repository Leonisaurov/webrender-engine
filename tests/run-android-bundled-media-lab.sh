#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
cp "$out/http-requests.jsonl" "$out/browser-host-http-requests.jsonl"
rm -f "$out/http-requests.jsonl"
python3 tests/serve-android-http-media.py --lab-test > "$out/bundled-media-lab-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraBundledMediaLab:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/bundled-media-lab-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; tail -n 30 "$out/http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r com.aurora.runtime.smoketest/.BundledMediaLabInstrumentation > "$out/bundled-media-lab-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: pageLoaderScreenshot=' "$out/bundled-media-lab-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/bundled-media-lab-instrumentation.txt"
python3 - "$out" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);lines=(out/'bundled-media-lab-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: mediaLab=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/'bundled-media-lab-visible.png').write_bytes(image)
assert all(data[x] for x in ('normalPageLoaderPath','guestPrivate','nonOwnedDocumentRefused','typedUrlRefused','ordinaryF00dImagePreserved','malformedTaggedIdsRefused','staleDocumentDrawRefused','foreignTabDrawRefused','staleSeekDrawRefused'))
assert data['assetAndWorkerThreadsAfter']==0
for name in ('navigationRelease','tabHidden','activeTabClosed'):
    row=data[name];assert row['released'] and row['assetReaderTerminated'] and row['held']==0 and not row['workerAlive'] and row['workerQueuePeak']<=1 and row['workerReplyPeak']<=17,row
assert data['beforeNavigation']['registryPeak']<=3 and data['beforeNavigation']['nativeResolved']>0 and data['beforeNavigation']['physicalLoadCommand']
assert data['beforeNavigation']['decodedVideoFrames']>0 and data['beforeNavigation']['decodedAudioSamples']>0
rows=[json.loads(x) for x in (out/'http-requests.jsonl').read_text().splitlines()]
assert any(x.get('kind')=='ordinary-f00d-image' for x in rows),rows
assert not any(x.get('kind')=='unexpected-lab-network' or x.get('path') in ('/media/index.json','/media/program.mp4') for x in rows),rows
(out/'bundled-media-lab.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_BUNDLED_MEDIA_LAB_PROOF_OK '+json.dumps(data))
PY
