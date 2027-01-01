#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
cp "$out/http-requests.jsonl" "$out/capability-http-requests.jsonl"
rm -f "$out/http-requests.jsonl"
python3 tests/serve-android-http-media.py --pageloader > "$out/page-loader-http-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraPageLoaderMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/page-loader-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; tail -n 30 "$out/http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r com.aurora.runtime.smoketest/.PortablePageLoaderMediaInstrumentation > "$out/page-loader-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: pageLoaderScreenshot=' "$out/page-loader-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/page-loader-instrumentation.txt"
python3 - "$out" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);lines=(out/'page-loader-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderMedia=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/'normal-pageloader-media-visible.png').write_bytes(image)
assert data['normalPageLoaderPath'] and data['guestPrivate'] and data['nonOwnedDocumentRefused'] and data['tabClosed']
assert data['staleDocumentDrawRefused'] and data['foreignTabDrawRefused'] and data['staleSeekDrawRefused']
assert data['beforeNavigation']['registryPeak']<=3 and data['beforeNavigation']['nativeResolved']>0 and data['beforeNavigation']['physicalLoadCommand']
assert data['navigationRelease']['released'] and data['navigationRelease']['held']==0 and data['tabHidden']['released'] and data['tabHidden']['held']==0 and data['tabHidden']['canceled']>=1
rows=[json.loads(x) for x in (out/'http-requests.jsonl').read_text().splitlines()]
assert len([x for x in rows if x.get('event')=='client-closed' and x.get('kind')=='1'])>=1,rows
(out/'normal-pageloader-media.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_NORMAL_PAGELOADER_MEDIA_PROOF_OK '+json.dumps(data))
PY
