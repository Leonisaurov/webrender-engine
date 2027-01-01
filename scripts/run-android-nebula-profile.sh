#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
fixture=$(mktemp -d)
cleanup(){ if [[ -n "${server:-}" ]];then kill "$server" || true;fi; adb reverse --remove tcp:4174 || true; rm -rf "$fixture"; }
trap cleanup EXIT
source=cc973f15517fd8142350bc81ff9ea72fb8d9356f
git fetch --no-tags --depth=1 origin "$source"
test "$(git rev-parse "$source^{commit}")" = "$source"
git archive "$source" public/target | tar -x -C "$fixture"
mv "$fixture/public/target" "$fixture/nebula"
printf '%s\n' '<!doctype html><html><body>PROFILE_RESET_READY</body></html>' > "$fixture/reset.html"
(cd "$fixture";find nebula -type f -print0 | sort -z | xargs -0 sha256sum) > "$out/nebula-fixture-sha256.txt"
python3 -m http.server 4174 --bind 127.0.0.1 --directory "$fixture" > "$out/nebula-server.log" 2>&1 &
server=$!
adb wait-for-device
timeout 5s adb shell input keyevent KEYCODE_WAKEUP || true
timeout 5s adb shell wm dismiss-keyguard || true
adb reverse tcp:4174 tcp:4174
adb install "$out/aurora-browser-smoke.apk"
adb install "$out/aurora-runtime-smoke-test.apk"
adb logcat -c
timeout 240s adb shell am instrument -w -r -e suite nebula com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation | tee "$out/nebula-instrumentation.log"
adb logcat -d -v brief -s AuroraNebulaProbe:I > "$out/nebula-frames.log"
for repeat in 0 1 2;do adb pull "/data/local/tmp/aurora-dark-nebula-profile-$repeat.png" "$out/nebula-profile-$repeat.png" || true;done
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/nebula-instrumentation.log"
grep -Fq 'AURORA_NEBULA_PROFILE_OK' "$out/nebula-instrumentation.log"
for repeat in 0 1 2;do python3 scripts/verify-android-theme-png.py "$out/nebula-profile-$repeat.png";done
python3 - "$out" <<'PY'
import json,sys,re,statistics,pathlib
root=pathlib.Path(sys.argv[1]);samples={};rendered={};groups={}
for line in (root/'nebula-frames.log').read_text().splitlines():
    if '{' not in line: continue
    row=json.loads(line[line.index('{'):])
    if row['reachedCanvas']: rendered[row['id']]=row
    else: samples[row['id']]=row
assert len(samples)>=18 and len(rendered)>=15,(len(samples),len(rendered))
assert all(k in samples for k in rendered)
assert all(v.get('combinedSerialization')==1 for v in rendered.values()), 'A real frame did not select the combined serializer'
for row in rendered.values():
    assert row['bridgeNs']>0 and row['parseNs']>0 and row['drawNs']>0 and row['commands']>0
    groups.setdefault(row['kind'],[]).append(row)
assert len(groups.get('load',[]))==3 and len(groups.get('scroll',[]))>=12, {k:len(v) for k,v in groups.items()}
summary={}
for kind,rows in groups.items():
    summ={'count':len(rows)}
    for name in ('documentRequestParseMs','documentNetworkMs','domParseMs','postParseMs','stylesheetsMs','fontsMs','initialStyleMs','initialLayoutMs','postLayoutMs','scriptExecutionAndReadyMs','imagesMs','layoutMs','paintMs','callbackMs','encodeMs','bridgeNs','parseNs','drawNs','payloadBytes','commands','flatList','combinedSerialization','gcBoundaryCalls','gcBoundaryMs','gcCollections','gcReclaimedBytes','styleVisited','styleComputed'):
        values=sorted(r[name] for r in rows if name in r)
        if values:summ[name]={'p50':statistics.median(values),'p95':values[max(0,int(.95*len(values)+.999)-1)]}
    summary[kind]=summ
metadata=re.search(r'INSTRUMENTATION_RESULT: profileMetadata=(\{.*\})',(root/'nebula-instrumentation.log').read_text())
assert metadata
data={'fixtureCommit':'cc973f15517fd8142350bc81ff9ea72fb8d9356f','frames':list(rendered.values()),'emittedNotObservedCanvas':sorted(set(samples)-set(rendered)),'meta':json.loads(metadata.group(1)),'summary':summary,'gpuPresentation':None,'notes':'JS performance.now millisecond clock; callback aggregates scheduled engine/guest work; bridge includes evaluation and extra trace envelope; parse includes JSON envelope; synchronous Canvas not GPU presentation'}
(root/'nebula-profile.json').write_text(json.dumps(data,indent=2))
print(json.dumps(summary,indent=2))
PY
