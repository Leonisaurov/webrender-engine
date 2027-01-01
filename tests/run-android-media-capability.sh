#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
cp "$out/http-requests.jsonl" "$out/browser-host-http-requests.jsonl"
rm -f "$out/http-requests.jsonl"
python3 tests/serve-android-http-media.py --browser > "$out/capability-http-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraMediaCapability:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/capability-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; tail -n 25 "$out/http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r com.aurora.runtime.smoketest/.PortableMediaCapabilityInstrumentation > "$out/capability-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: mediaCapabilityScreenshot=' "$out/capability-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/capability-instrumentation.txt"
python3 - "$out" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);lines=(out/'capability-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: mediaCapability=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: mediaCapabilityScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/'native-html-media-capability-visible.png').write_bytes(image)
assert data['htmlTag']=='video' and data['nativeResolved']>0 and data['nativeRejected']>=3 and data['registryPeak']<=3 and data['registryHeldAfterClose']==0
assert data['foreignViewRejected'] and data['staleSeekRejected'] and data['staleDocumentRejected'] and data['physicalGesture'] and data['syntheticGestureBlocked'] and data['tabClosed']
assert all(x['maxPixelDifference']==0 for x in data['oracles'])
(out/'native-html-media-capability.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_NATIVE_MEDIA_CAPABILITY_PROOF_OK '+json.dumps(data))
PY
