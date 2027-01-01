#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
# Preserve prior independent HTTP gate's complete socket log.
cp "$out/http-requests.jsonl" "$out/indexed-http-requests.jsonl"
rm -f "$out/http-requests.jsonl"
python3 tests/serve-android-http-media.py --browser > "$out/browser-http-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraBrowserMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/browser-host-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; tail -n 25 "$out/http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r com.aurora.runtime.smoketest/.PortableBrowserMediaInstrumentation > "$out/browser-host-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: browserMediaScreenshot=' "$out/browser-host-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/browser-host-instrumentation.txt"
python3 - "$out" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1])
lines=(out/'browser-host-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: nativeBrowserMedia=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: browserMediaScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/'native-browser-host-visible.png').write_bytes(image)
rows=[json.loads(x) for x in (out/'http-requests.jsonl').read_text().splitlines()]
assert data['syntheticGestureBlocked'] and data['physicalPlayVerified'] and data['unauthorizedDocumentRefused']
assert data['navigation']['released'] and data['tabClose']['released'] and data['navigation']['staleRejected'] and data['tabClose']['canceledTransfers']>=1
assert data['navigation']['visibleDraws']>0 and data['tabClose']['visibleDraws']>0
assert len([r for r in rows if r.get('event')=='client-closed' and r.get('kind')=='1' and r.get('ordinal') in (1,3)])==2,rows
assert not any(r.get('cookie') or r.get('authorization') for r in rows)
(out/'native-browser-host.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_NATIVE_BROWSER_MEDIA_HOST_PROOF_OK '+json.dumps(data))
PY
