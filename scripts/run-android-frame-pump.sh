#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
adb wait-for-device
timeout 5s adb shell input keyevent KEYCODE_WAKEUP || true
timeout 5s adb shell wm dismiss-keyguard || true
adb shell getprop ro.product.model > "$out/frame-pump-device.txt"
adb shell getprop ro.build.version.sdk >> "$out/frame-pump-device.txt"
adb install -r "$out/aurora-browser-smoke.apk"
adb install -r "$out/aurora-runtime-smoke-test.apk"
timeout 300s adb shell am instrument -w -r -e suite frame-pump com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation | tee "$out/frame-pump.log"
grep -Fq AURORA_FRAME_PUMP_PROFILE_OK "$out/frame-pump.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/frame-pump.log"
python3 - "$out" <<'PY'
import pathlib,re,json,sys,statistics
root=pathlib.Path(sys.argv[1]); log=(root/'frame-pump.log').read_text()
match=re.search(r'INSTRUMENTATION_RESULT: framePumpRows=(\[.*\])',log)
assert match, 'Missing native frame pump results'
rows=json.loads(match[1]);assert len(rows)==10, rows
groups={}
for workload in ['static','active']:
  group=[r for r in rows if r['name'].startswith(workload+'-')]
  assert len(group)==3
  groups[workload]={k:statistics.median(r[k] for r in group) for k in group[0] if k!='name'}
(root/'frame-pump-result.json').write_text(json.dumps({'rows':rows,'groupMedians':groups,'notes':'Native installed Activity; exact clean navigation base ae09af5d; counter-only diagnostic, process CPU includes browser and instrumentation; no candidate or claimed speedup.'},indent=2))
print('FRAME_PUMP_MEASURED', json.dumps(groups))
PY
adb exec-out screencap -p > "$out/frame-pump-end.png"
