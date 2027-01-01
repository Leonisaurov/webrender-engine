#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
mode="${1:-indexed}"
case "$mode" in indexed) cp "$out/http-requests.jsonl" "$out/browser-host-http-requests.jsonl";; hls|dash|http-hls|http-dash) :;; *) exit 2;; esac
rm -f "$out/http-requests.jsonl"
serverMode=--lab-test
case "$mode" in http-*) serverMode=--manifest-http-lab;; esac
python3 tests/serve-android-http-media.py "$serverMode" > "$out/bundled-media-lab-$mode-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraBundledMediaLab:I AuroraBrowser:D AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/bundled-media-lab-$mode-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; tail -n 30 "$out/http-requests.jsonl" || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r -e format "$mode" com.aurora.runtime.smoketest/.BundledMediaLabInstrumentation > "$out/bundled-media-lab-$mode-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: pageLoaderScreenshot=' "$out/bundled-media-lab-$mode-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/bundled-media-lab-$mode-instrumentation.txt"
python3 - "$out" "$mode" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1]);mode=sys.argv[2];lines=(out/f'bundled-media-lab-{mode}-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: mediaLab=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: pageLoaderScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/f'bundled-media-lab-{mode}-visible.png').write_bytes(image)
assert all(data[x] for x in ('normalPageLoaderPath','guestPrivate','nonOwnedDocumentRefused','typedUrlRefused','ordinaryF00dImagePreserved','malformedTaggedIdsRefused','staleDocumentDrawRefused','foreignTabDrawRefused','staleSeekDrawRefused'))
assert data['assetAndWorkerThreadsAfter']==0 and data['format']==mode
if mode!='indexed':
    assert data['manifestRefusals']==15 and len(data['exactOracles'])==4 and data['beforeNavigation']['preflightFragments']==(0 if mode.startswith('http-') else 6)
    assert data['beforeNavigation']['manifestReads']==(2 if mode.endswith('hls') else 1)
    for oracle in data['exactOracles']: assert oracle['maxPixelDifference']==0 and oracle['pcmCorrelation']>.995 and oracle['pcmRmsError']<.002
for name in ('navigationRelease','tabHidden','activeTabClosed'):
    row=data[name];assert row['released'] and row['assetReaderTerminated'] and row['held']==0 and not row['workerAlive'] and row['workerQueuePeak']<=1 and row['workerReplyPeak']<=17,row
assert data['beforeNavigation']['registryPeak']<=3 and data['beforeNavigation']['nativeResolved']>0 and data['beforeNavigation']['physicalLoadCommand']
assert data['beforeNavigation']['decodedVideoFrames']>0 and data['beforeNavigation']['decodedAudioSamples']>0
rows=[json.loads(x) for x in (out/'http-requests.jsonl').read_text().splitlines()]
assert any(x.get('kind')=='ordinary-f00d-image' for x in rows),rows
assert not any(x.get('kind')=='unexpected-lab-network' or x.get('path')=='/media/index.json' for x in rows),rows
if mode.startswith('http-'):
    assert data['httpRefusals']==8 and data['firstPlayback']['knownAtFirstPlay']==1 and data['firstPlayback']['firstPlaybackReads']==(4 if mode=='http-hls' else 3)
    assert data['beforeNavigation']['waits']>=2 and data['beforeNavigation']['resumes']>=2
    assert data['remoteEnd']['exactEnd'] and data['remoteEnd']['positionUs']==6023220
    assert any(x.get('kind')=='manifest-redirect' for x in rows) and any(x.get('kind')=='range-redirect' and x.get('range') for x in rows),rows
    assert any(x.get('kind')=='actual-manifest' for x in rows)
    completed=[x for x in rows if x.get('kind') in ('init','0','1','2','3','4','5') and x.get('status')==206]
    assert completed[0]['path']=='/media/program-alt.mp4' and completed[0]['kind']=='init' and completed[1]['kind']=='0',completed
    assert len([x for x in rows if x.get('event')=='client-closed' and x.get('kind')=='1'])>=2 and any(x.get('event')=='probe-client-closed' for x in rows),rows
    assert len([x for x in rows if x.get('delayed')])>=2 and all(x.get('authorization') is None and x.get('cookie') in (None,'') for x in rows),rows
else:
    assert not any(x.get('path') in ('/media/program.mp4','/media/program-alt.mp4','/media/master.m3u8','/media/manifest.mpd') for x in rows),rows
(out/f'bundled-media-lab-{mode}.json').write_text(json.dumps(data,indent=2)+'\n')
(out/f'bundled-media-lab-{mode}-requests.jsonl').write_text((out/'http-requests.jsonl').read_text())
print('AURORA_BUNDLED_MEDIA_LAB_PROOF_OK '+json.dumps(data))
PY
