#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
mode="${1:-hls}"
case "$mode" in hls|dash) :;; *) exit 2;; esac
rm -f "$out/adaptive-http-requests.jsonl"
python3 tests/serve-android-adaptive-media.py > "$out/browser-adaptive-$mode-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraBundledMediaLab:I AuroraBrowser:D AndroidRuntime:E MediaCodec:I AudioTrack:V > "$out/browser-adaptive-$mode-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r -e format "http-adaptive-$mode" com.aurora.runtime.smoketest/.BundledMediaLabInstrumentation > "$out/browser-adaptive-$mode-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: pageLoaderScreenshot=' "$out/browser-adaptive-$mode-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/browser-adaptive-$mode-instrumentation.txt"
for n in $(seq 1 40); do if grep -Fq '"event": "client-closed"' "$out/adaptive-http-requests.jsonl"; then break; fi; sleep .1; done
python3 - "$out" "$mode" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);mode=sys.argv[2];lines=(out/f'browser-adaptive-{mode}-instrumentation.txt').read_text().splitlines()
d=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: adaptiveBrowser=')))
png=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderScreenshot=')),validate=True)
assert png.startswith(b'\x89PNG\r\n\x1a\n') and len(png)>1000
(out/f'browser-adaptive-{mode}-visible.png').write_bytes(png)
assert d['format']=='http-adaptive-'+mode and d['ended']['videoEpochs']==3 and d['ended']['videoRollovers']==2 and d['oracle']['frames']==90 and d['oracle']['maxPixelDifference']==0 and d['oracle']['pcmCorrelation']>.995
for k in ('hidden','closed'):assert d[k]['released'] and not d[k]['workerAlive'] and d[k]['assetReaderTerminated'] and d[k]['held']==0
rows=[json.loads(x) for x in (out/'adaptive-http-requests.jsonl').read_text().splitlines()]
assert not any(x.get('event') in ('unexpected','unexpected-range') or x.get('rendition')=='bad' or x.get('cookie') not in (None,'') or x.get('authorization') is not None for x in rows),rows
segments=[x for x in rows if x.get('event')=='range' and x.get('segment',-1)>=0]
assert [(x['rendition'],x['segment']) for x in segments[:6]]==[('low',0),('high',1),('low',2),('low',3),('low',4),('low',5)]
assert any(x.get('event')=='client-closed' and x.get('segment')==1 and x.get('phase')=='partial' for x in rows),rows
(out/f'browser-adaptive-{mode}.json').write_text(json.dumps(d,indent=2)+'\n')
(out/f'browser-adaptive-{mode}-requests.jsonl').write_text((out/'adaptive-http-requests.jsonl').read_text())
print('AURORA_BROWSER_ADAPTIVE_LOOPBACK_OK',json.dumps(d))
PY
