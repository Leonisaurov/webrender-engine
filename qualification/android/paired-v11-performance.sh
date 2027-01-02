#!/usr/bin/env bash
set -euo pipefail
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
dir="$RUNNER_TEMP/paired"; out=qualification-evidence
mkdir -p "$out"
adb shell wm size 320x640
adb shell wm density 160
adb shell cmd uimode night no
for trial in 1-old 1-new 2-new 2-old; do
  kind="${trial#*-}"
  adb uninstall com.aurora.runtime.smoketest >/dev/null 2>&1 || true
  adb uninstall dev.aurora.browser >/dev/null 2>&1 || true
  adb install "$dir/$kind-test.apk"
  adb install "$dir/test.apk"
  adb shell am instrument -w -r -e suite shared-perf com.aurora.runtime.smoketest/.AuroraLabInstrumentation | tee "$out/$trial.log"
  grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/$trial.log"
  grep -Fq 'NATIVE_RULE_PARSER_PERF_OK' "$out/$trial.log"
done
python3 - <<'PY'
import pathlib,re,statistics,json
out=pathlib.Path('qualification-evidence')
rows={}
pattern=r'NATIVE_RULE_PARSER_PERF round=(-?\d+) scene=(\w+) ms=([\d.]+) pssKiB=(\d+) width=(\d+) height=(\d+) red=(\d+) green=(\d+) sha=([0-9a-f]+)'
for p in sorted(out.glob('*.log')):
    obs={}
    for m in re.finditer(pattern,p.read_text()):
        round,scene,ms,pss,w,h,red,green,sha=m.groups();key=(int(round),scene)
        obs[key]={'ms':float(ms),'pss':int(pss),'w':int(w),'h':int(h),'red':int(red),'green':int(green),'sha':sha}
    assert len(obs)==30,(p,len(obs));rows[p.stem]=obs
for trial in ('1','2'):
    for key,old in rows[trial+'-old'].items():
        new=rows[trial+'-new'][key]
        assert all(old[k]==new[k] for k in ('w','h','red','green','sha')),(trial,key,old,new)
result={}
for scene in ('ordinal','siblings','parser','tokens','media'):
    result[scene]={}
    for kind in ('old','new'):
        data=[v for name,obs in rows.items() if name.endswith(kind) for (r,s),v in obs.items() if r>=0 and s==scene]
        assert len(data)==10;result[scene][kind]={'p50ms':statistics.median(x['ms'] for x in data),'p50InstrumentationPssKiB':statistics.median(x['pss'] for x in data),'observations':data}
    print('ACTUAL_ANDROID_PAIRED',scene,result[scene]['old']['p50ms'],result[scene]['new']['p50ms'])
(out/'paired-report.json').write_text(json.dumps(result,indent=2))
print('NATIVE_PAIRED_ABBA_RGB_EXACT',60)
PY
