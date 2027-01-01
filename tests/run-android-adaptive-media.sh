#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
mode="${1:-hls}"
case "$mode" in hls|dash) :;; *) exit 2;; esac
rm -f "$out/adaptive-http-requests.jsonl"
python3 tests/serve-android-adaptive-media.py > "$out/adaptive-$mode-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraAdaptiveMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/adaptive-$mode-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; tail -n 30 "$out/adaptive-http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r -e format "$mode" com.aurora.runtime.smoketest/.NativeAdaptiveMediaInstrumentation > "$out/adaptive-$mode-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: adaptiveScreenshot=' "$out/adaptive-$mode-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/adaptive-$mode-instrumentation.txt"
python3 - "$out" "$mode" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);mode=sys.argv[2];lines=(out/f'adaptive-{mode}-instrumentation.txt').read_text().splitlines()
d=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: adaptive=')))
png=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: adaptiveScreenshot=')),validate=True)
assert png.startswith(b'\x89PNG\r\n\x1a\n') and len(png)>1000
(out/f'adaptive-{mode}-visible.png').write_bytes(png)
assert d['format']==mode and d['videoEpochs']==3 and d['videoRollovers']==2 and d['audioAndTrackIdentityUnchanged'] and d['oracle']['frames']==90 and d['oracle']['maxPixelDifference']==0
assert d['oracle']['pcmCorrelation']>.995 and all(d[k] for k in ('manifestMisalignmentRefused','manifestCodecMismatchRefused','defaultAVCChangeRefused','actualMisalignedFragmentRefused','actualDifferentAudioRefused','partialCanceled','resourcesReleased','transportTerminated'))
assert [x['rendition'] for x in d['decisions']]==['low','high','low','low','low','low']
for n,x in enumerate(d['decisions'][1:],1):assert x['rendition']==('high' if x['previousMeasuredBps']>=x['thresholdBps'] else 'low')
rows=[json.loads(x) for x in (out/'adaptive-http-requests.jsonl').read_text().splitlines()]
assert not any(x.get('event') in ('unexpected','unexpected-range') or x.get('cookie') not in (None,'') or x.get('authorization') is not None for x in rows),rows
assert any(x.get('event')=='client-closed' and x.get('probe') for x in rows),rows
segments=[x for x in rows if x.get('event')=='range' and x.get('segment',-1)>=0]
assert [(x['rendition'],x['segment']) for x in segments[:6]]==[(x['rendition'],x['segment']) for x in d['decisions']],segments
assert segments[0]['delay']<segments[1]['delay'] and segments[1]['delay']>=1.8
(out/f'adaptive-{mode}-requests.jsonl').write_text((out/'adaptive-http-requests.jsonl').read_text())
(out/f'adaptive-{mode}.json').write_text(json.dumps(d,indent=2)+'\n')
print('AURORA_NATIVE_ADAPTIVE_ROLLOVER_PROOF_OK '+json.dumps(d))
PY
