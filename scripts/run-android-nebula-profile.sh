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
python3 - "$fixture/font-rich.html" <<'PYSOURCE'
from pathlib import Path
import sys,html
words=['Latin office affine 0123456789 Café Ångström naïve','Español mañana corazón áéíóú','日本語 漢字 かな カナ','العربية مرحبا بالعالم','हिन्दी नमस्ते दुनिया','Emoji 🙂 👩‍💻 🚀 e\u0301 é']
rows=[]
for i in range(72):
    suffix=f' unique-{i:03d}' if i>=24 else ' repeated'
    rows.append(f'<p class="s{i%4}"><b>{i%12:02d}</b> '+html.escape(words[i%len(words)]+suffix)+'</p>')
Path(sys.argv[1]).write_text('<!doctype html><html lang="es"><head><meta charset="utf-8"><style>@font-face{font-family:ProfileNative;src:local("sans-serif")}body{margin:0;padding:12px;background:#101827;color:#eef2ff;font-family:ProfileNative,sans-serif}h1{font-size:18px}p{padding:6px;border-bottom:1px solid #556677;margin:2px 0;line-height:1.4}.s0{font:400 16px sans-serif}.s1{font:700 19px serif}.s2{font:italic 17px ProfileNative,sans-serif;letter-spacing:1px}.s3{font:400 16px monospace;font-variant-numeric:tabular-nums}</style></head><body><h1>TEXT_PROFILE_READY</h1>'+''.join(rows)+'</body></html>')
PYSOURCE
sha256sum "$fixture/font-rich.html" > "$out/nebula-font-rich-sha256.txt"
python3 - "$fixture/nav" <<'PYNAV'
import sys
from pathlib import Path
p=Path(sys.argv[1]);p.mkdir()
for name in ['click','timer','microtask','overwrite','cancel']:
    (p/(name+'.html')).write_text('<!doctype html><html><body><h1>NAV_'+name.upper()+'_OK</h1></body></html>')
(p/'redirect').mkdir()
(p/'redirect/index.html').write_text('<!doctype html><html><body><h1>NAV_REDIRECT_OK</h1></body></html>')
(p/'index.html').write_text("""<!doctype html><html><head><style>body{margin:4px;font:15px sans-serif}h1{font-size:16px;margin:0}a,button{display:block;height:32px;line-height:32px;width:200px;margin:1px 0}#space{height:800px}</style></head><body>
<h1>NAV_INDEX_READY</h1><a id="click" href="click.html">NAV_CLICK</a><a href="#target">NAV_HASH</a><a id="redirect" href="redirect">NAV_REDIRECT</a><button id="timer">NAV_TIMER</button><button id="microtask">NAV_MICROTASK</button><button id="overwrite">NAV_OVERWRITE</button><button id="cancel">NAV_CANCEL</button><div id="space"></div><h2 id="target">NAV_HASH_OK</h2>
<script>
const mode=location.search.indexOf('fast')>=0?'fast':'baseline';const dest=name=>'/nav/'+name+'?mode='+mode;
document.getElementById('click').setAttribute('href',dest('click.html'));
document.getElementById('redirect').setAttribute('href',dest('redirect'));
document.getElementById('timer').onclick=()=>setTimeout(()=>location.assign(dest('timer.html')),150);
document.getElementById('microtask').onclick=()=>Promise.resolve().then(()=>location.assign(dest('microtask.html')));
document.getElementById('overwrite').onclick=()=>setTimeout(()=>{location.assign(dest('click.html'));location.assign(dest('overwrite.html'))},150);
document.getElementById('cancel').onclick=()=>setTimeout(()=>location.assign(dest('cancel.html')),1800);
</script></body></html>""")
PYNAV
(cd "$fixture";find nav -type f -print0 | sort -z | xargs -0 sha256sum) > "$out/nebula-nav-fixture-sha256.txt"

(cd "$fixture";find nebula -type f -print0 | sort -z | xargs -0 sha256sum) > "$out/nebula-fixture-sha256.txt"
python3 -m http.server 4174 --bind 127.0.0.1 --directory "$fixture" > "$out/nebula-server.log" 2>&1 &
server=$!
adb wait-for-device
timeout 5s adb shell input keyevent KEYCODE_WAKEUP || true
timeout 5s adb shell wm dismiss-keyguard || true
adb reverse tcp:4174 tcp:4174
adb install "$out/aurora-browser-smoke.apk"
adb install "$out/aurora-runtime-smoke-test.apk"
timeout 150s adb shell am instrument -w -r -e suite navigation-hint com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation | tee "$out/nebula-native-hint-runtime.log"
grep -Fq AURORA_NATIVE_HINT_RUNTIME_OK "$out/nebula-native-hint-runtime.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/nebula-native-hint-runtime.log"
timeout 180s adb shell am instrument -w -r -e suite navhint com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation | tee "$out/nebula-native-hint-ui.log"
grep -Fq AURORA_NATIVE_HINT_UI_OK "$out/nebula-native-hint-ui.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/nebula-native-hint-ui.log"
for nav_mode in baseline fast;do for action in CLICK HASH REDIRECT TIMER MICROTASK OVERWRITE CANCEL;do grep -Fq "NAVIGATION_HINT_UI_OK:$nav_mode:$action" "$out/nebula-native-hint-ui.log";done;done
adb logcat -G 8M || true
adb logcat -c
timeout 600s adb shell am instrument -w -r -e suite nebula com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation | tee "$out/nebula-instrumentation.log"
for attempt in $(seq 1 15); do
  adb logcat -d -v brief -s AuroraHostEvalFinal:I > "$out/nebula-host-eval-final.log"
  if [[ $(grep -c 'hostEvalSerial' "$out/nebula-host-eval-final.log" || true) -ge 12 ]]; then break; fi
  sleep 1
done
adb logcat -d -v brief -s AuroraNebulaProbe:I > "$out/nebula-frames.log"
for fixture_id in 1 2;do for repeat in 0 1 2;do for mode in 0 1;do adb pull "/data/local/tmp/aurora-dark-text-profile-$fixture_id-$repeat-$mode.png" "$out/nebula-text-profile-$fixture_id-$repeat-$mode.png";done;done;done
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/nebula-instrumentation.log"
grep -Fq 'AURORA_TEXT_PROFILE_OK' "$out/nebula-instrumentation.log"
for fixture_id in 1 2;do for repeat in 0 1 2;do for mode in 0 1;do python3 scripts/verify-android-theme-png.py "$out/nebula-text-profile-$fixture_id-$repeat-$mode.png";done;done;done
python3 - "$out" <<'PY'
import json,sys,re,statistics,pathlib
root=pathlib.Path(sys.argv[1]);samples={};rendered={};groups={}
for line in (root/'nebula-frames.log').read_text().splitlines():
    if '{' not in line: continue
    row=json.loads(line[line.index('{'):])
    if row['reachedCanvas']: rendered[row['id']]=row
    else: samples[row['id']]=row
assert all(k in samples for k in rendered)
for row in rendered.values():
    assert row['bridgeNs']>0 and row['parseNs']>0 and row['drawNs']>0 and row['commands']>0
    assert row['textFixture'] in (1,2),row
    assert row['textJsQueries']==row['textJsHits']+row['textJsMisses'],row
    assert row['textNativeCalls']<=row['textJsMisses'],row
    assert row['textJniCalls']==row['textNativeCalls'],row
    assert row['textJniJavaCalls']==row['textJavaCalls'],row
    assert row['textJavaCalls']==row['textJavaCacheHits']+row['textJavaPaintMeasurements']+row['textJavaFailures'],row
    assert row['textJniTotalNs']>=row['textJniJavaNs']>=row['textJavaMeasureNs'],row
    assert row['textJsPeakEntries']<=2048 and row['textJsPeakKeyChars']<=256*1024,row
    assert row['textJavaCacheEntries']<=512 and row['textJavaCacheChars']<=128*1024,row
    groups.setdefault((row['textFixture'],row['navigationFast'],row['kind']),[]).append(row)
for fixture in (1,2):
  for mode in (0,1):
    assert len(groups.get((fixture,mode,'load'),[]))==3,(fixture,mode,groups.keys())
    assert len(groups.get((fixture,mode,'scroll'),[]))>=6,(fixture,mode,groups.keys())
    for row in groups[(fixture,mode,'load')]:
        assert row['textJsQueries']>0 and row['textNativeCalls']>0 and row['textJavaPaintMeasurements']>0,row
        row['textJniFractionOfLoadBridge']=row['textJniTotalNs']/row['bridgeNs']
        row['textJavaFractionOfLoadBridge']=row['textJavaMeasureNs']/row['bridgeNs']
        row['textNonJavaJniNs']=row['textJniTotalNs']-row['textJniJavaNs']
summary={}
for (fixture,mode,kind),rows in groups.items():
    summ={'count':len(rows)}
    names=set().union(*(row.keys() for row in rows))
    for name in sorted(names):
        if name.startswith('hostEval') or name.startswith('text') and name!='textFixture' or name in ('bridgeNs','parseNs','drawNs','initialStyleMs','initialLayoutMs','layoutMs','gcBoundaryMs','gcCollections','commands'):
            values=sorted(r[name] for r in rows if name in r)
            if values:summ[name]={'p50':statistics.median(values),'p95':values[max(0,int(.95*len(values)+.999)-1)]}
    summary[str(fixture)+'/'+str(mode)+'/'+kind]=summ
metadata=re.search(r'INSTRUMENTATION_RESULT: profileMetadata=(\{.*\})',(root/'nebula-instrumentation.log').read_text())
assert metadata
data={'fixtureCommit':'cc973f15517fd8142350bc81ff9ea72fb8d9356f','frames':list(rendered.values()),'emittedNotObservedCanvas':sorted(set(samples)-set(rendered)),'meta':json.loads(metadata.group(1)),'summary':summary,'gpuPresentation':None,'notes':'Counters cumulative per document; load ratios measured from same actual load. Java timing inside monitor; native total includes conversion and Java roundtrip. No raw text or requests retained.'}
finals={}
for line in (root/'nebula-host-eval-final.log').read_text().splitlines():
    if '{"textJavaCalls"' not in line:continue
    row=json.loads(line[line.index('{'):])
    key=row['hostEvalSerial']
    assert key not in finals,key
    finals[key]=row
assert sorted(finals)==list(range(1,13)),sorted(finals)
static_digests={r['commandDigest'] for mode in (0,1) for r in groups[(2,mode,'load')]}
assert len(static_digests)==1,static_digests
print('STATIC_COMMAND_DIGEST_OK',next(iter(static_digests)))
buckets=['Load','Scroll','Frame','Timer','Navigation','RootScroll','TextInput','Other']
for serial,row in finals.items():
    assert row['textFixture']==(1 if serial<=6 else 2),row
    assert row['hostEvalLoadCalls']==1 and row['hostEvalScrollCalls']>=4,row
    assert row['hostEvalTextInputCalls']>=1,row
    if row['navigationFast']:
        assert row['navigationHintChecks']==row['navigationHintSkipped']+row['navigationHintPending']+row['navigationHintUnknown'],row
        assert row['navigationHintSkipped']>0 and row['hostEvalNavigationCalls']==row['navigationHintPending']+row['navigationHintUnknown'],row
    else:
        assert row['hostEvalNavigationCalls']>=row['hostEvalScrollCalls'] and row['navigationHintChecks']==0,row
    for bucket in buckets:
        p='hostEval'+bucket
        assert row[p+'TotalNs']>=row[p+'PrepareNs']>=0 and row[p+'Gc']<=row[p+'Calls'],row
    host=['Navigation','RootScroll','TextInput']
    for suffix in ['Calls','TotalNs','PrepareNs','Gc']:
        row['hostEvalControl'+suffix]=sum(row['hostEval'+b+suffix] for b in host)
        row['hostEvalAll'+suffix]=sum(row['hostEval'+b+suffix] for b in buckets)
    row['hostEvalControlFraction']=row['hostEvalControlTotalNs']/row['hostEvalAllTotalNs']
    row['hostEvalControlPrepFraction']=row['hostEvalControlPrepareNs']/max(1,row['hostEvalControlTotalNs'])
def stats(values):
    values=sorted(values);return {'p50':statistics.median(values),'p95':values[-1],'n':len(values)}
hostsummary={}
for fixture in (1,2):
  for mode in (0,1):
    rows=[r for r in finals.values() if r['textFixture']==fixture and r['navigationFast']==mode]
    assert len(rows)==3
    hostsummary[str(fixture)+'/'+str(mode)]={k:stats([r[k] for r in rows]) for k in rows[0] if (k.startswith('hostEval') and k!='hostEvalSerial') or k.startswith('navigationHint')}
    wall=[];pss=[];checkpoints=[];advances=[]
    for m in re.finditer(r'text-profile-done:(\d+):(\d+):(\d+):wallNs=(\d+):pssKb=(\d+):rootAdvances=(\d+):rootCheckpoints=([\d,]+)',(root/'nebula-instrumentation.log').read_text()):
        if int(m[1])==fixture and int(m[3])==mode:wall.append(int(m[4]));pss.append(int(m[5]));advances.append(int(m[6]));checkpoints.append(m[7])
    # Instrumentation records each status once in the captured stream.
    assert len(wall)==3,(fixture,mode,wall)
    hostsummary[str(fixture)+'/'+str(mode)]['physicalWallNs']=stats(wall)
    hostsummary[str(fixture)+'/'+str(mode)]['processPssKb']=stats(pss)
    hostsummary[str(fixture)+'/'+str(mode)]['achievedRootAdvances']=advances
    hostsummary[str(fixture)+'/'+str(mode)]['achievedRootCheckpointsHundredths']=checkpoints
raw_static=re.search(r'INSTRUMENTATION_RESULT: staticAB=(\[.*\])',(root/'nebula-native-hint-runtime.log').read_text())
assert raw_static
static_ab=json.loads(raw_static.group(1));assert len(static_ab)==6 and len({r['digest'] for r in static_ab})==1 and all(r['frames']==120 for r in static_ab)
for mode in (0,1):
    rows=[r for r in static_ab if r['mode']==mode];assert len(rows)==3
    summary_static={k:stats([r[k] for r in rows]) for k in ['frames','skipped','consumed','hintNs','wallNs','pssKb']}
    for key in ['hostEvalFrameTotalNs','hostEvalFramePrepareNs','hostEvalFrameGc','hostEvalNavigationTotalNs','hostEvalNavigationPrepareNs','hostEvalNavigationGc']:
        summary_static[key]=stats([r['profile'][key] for r in rows])
    print('MATCHED_STATIC_HINT',mode,json.dumps(summary_static))
data['staticAB']=static_ab
data['completeHostEvalProfiles']=list(finals.values())
data['hostEvalSummary']=hostsummary
print('HOST_EVAL_PROFILE_OK',json.dumps(hostsummary))
(root/'nebula-text-profile.json').write_text(json.dumps(data,indent=2))
print('TEXT_PROFILE_OK',json.dumps(summary))
PY
