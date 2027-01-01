#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
rm -f "$out/http-requests.jsonl"
python3 tests/serve-android-http-media.py > "$out/http-server.log" 2>&1 &
pid=$!
trap 'adb logcat -d -s AuroraHttpMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V | tee "$out/http-logcat.txt" || true; adb reverse --remove tcp:4187 || true; kill "$pid" 2>/dev/null || true' EXIT
for n in $(seq 1 30); do if (echo >/dev/tcp/127.0.0.1/4187) 2>/dev/null; then break; fi; sleep .1; done
adb reverse tcp:4187 tcp:4187
adb logcat -c
adb shell am instrument -w -r com.aurora.runtime.smoketest/.PortableHttpMediaInstrumentation | tee "$out/http-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/http-instrumentation.txt"
python3 - "$out" <<'PY'
import json,pathlib,sys,time
out=pathlib.Path(sys.argv[1])
line=next(x for x in (out/'http-instrumentation.txt').read_text().splitlines() if x.startswith('INSTRUMENTATION_RESULT: httpMedia='))
result=json.loads(line.split('=',1)[1])
rows=[json.loads(x) for x in (out/'http-requests.jsonl').read_text().splitlines()]
requests=[x for x in rows if 'path' in x]
assert [x['kind'] for x in requests if x['kind']!='refusal']==['index','init','0','1','2','3','4','5','0','1','3','4','1','2'],requests
assert all(x['method']=='GET' and not x['cookie'] and not x['authorization'] for x in requests)
assert all(x['status']==206 and x['range'] for x in requests if x['kind'] not in ('index','refusal'))
assert not any(x['kind']=='unexpected' for x in requests)
assert any(x.get('event')=='partial' and x['kind']=='1' and x['ordinal']==2 for x in rows)
assert any(x.get('event')=='client-closed' and x['kind']=='1' and x['ordinal']==2 for x in rows),rows
assert result['partialCancellationRejected'] and result['canceledRequests']==1 and result['completedRequests']==13
assert result['forward']['oracle']['frames']==90 and result['forward']['oracle']['maxPixelDifference']==0 and result['forward']['waits']==2 and result['forward']['resumes']==2
assert result['forwardSeek']['first']==3 and result['forwardSeek']['last']==4 and result['backwardSeek']['first']==1 and result['backwardSeek']['last']==2
(out/'native-http-media.json').write_text(json.dumps(result,indent=2)+'\n')
print('AURORA_NATIVE_HTTP_NETWORK_PROOF_OK '+json.dumps(result))
PY
