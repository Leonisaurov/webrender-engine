#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
fixture=$(mktemp -d)
cleanup(){ if [[ -n "${server:-}" ]];then kill "$server" || true;fi; adb reverse --remove tcp:4174 || true; rm -rf "$fixture"; }
trap cleanup EXIT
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
sha256sum "$fixture/font-rich.html" > "$out/navigation-hint-font-rich-sha256.txt"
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
const mode=location.search.indexOf('candidate-2')>=0?'candidate-2':'candidate-1';const dest=name=>'/nav/'+name+'?mode='+mode;
document.getElementById('click').setAttribute('href',dest('click.html'));
document.getElementById('redirect').setAttribute('href',dest('redirect'));
document.getElementById('timer').onclick=()=>setTimeout(()=>location.assign(dest('timer.html')),150);
document.getElementById('microtask').onclick=()=>Promise.resolve().then(()=>location.assign(dest('microtask.html')));
document.getElementById('overwrite').onclick=()=>setTimeout(()=>{location.assign(dest('click.html'));location.assign(dest('overwrite.html'))},150);
document.getElementById('cancel').onclick=()=>setTimeout(()=>location.assign(dest('cancel.html')),1800);
</script></body></html>""")
PYNAV
(cd "$fixture";find nav -type f -print0 | sort -z | xargs -0 sha256sum) > "$out/navigation-hint-nav-sha256.txt"


python3 -m http.server 4174 --bind 127.0.0.1 --directory "$fixture" > "$out/navigation-hint-server.log" 2>&1 &
server=$!
for attempt in $(seq 1 20);do if curl -fsS http://127.0.0.1:4174/font-rich.html >/dev/null;then break;fi;sleep 1;done
curl -fsS http://127.0.0.1:4174/font-rich.html | grep -Fq TEXT_PROFILE_READY
adb wait-for-device
timeout 5s adb shell input keyevent KEYCODE_WAKEUP || true
timeout 5s adb shell wm dismiss-keyguard || true
adb reverse tcp:4174 tcp:4174
adb install -r "$out/aurora-browser-smoke.apk"
adb install -r "$out/aurora-runtime-smoke-test.apk"
timeout 150s adb shell am instrument -w -r -e suite navigation-hint com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation | tee "$out/navigation-hint-runtime.log"
grep -Fq AURORA_NATIVE_HINT_RUNTIME_OK "$out/navigation-hint-runtime.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/navigation-hint-runtime.log"
timeout 180s adb shell am instrument -w -r -e suite navhint-clean com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation | tee "$out/navigation-hint-ui.log"
grep -Fq AURORA_NATIVE_HINT_UI_OK "$out/navigation-hint-ui.log"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/navigation-hint-ui.log"
for nav_mode in candidate-1 candidate-2;do for action in CLICK HASH REDIRECT TIMER MICROTASK OVERWRITE CANCEL;do grep -Fq "NAVIGATION_HINT_UI_OK:$nav_mode:$action" "$out/navigation-hint-ui.log";done;done
adb exec-out screencap -p > "$out/navigation-hint-end.png"
python3 - "$out" <<'PY'
import json,re,statistics,sys,pathlib
root=pathlib.Path(sys.argv[1]);log=(root/'navigation-hint-runtime.log').read_text()
match=re.search(r'INSTRUMENTATION_RESULT: staticAB=(\[.*\])',log)
assert match, 'missing exact matched frame result'
rows=json.loads(match[1]);assert len(rows)==6
assert len({r['digest'] for r in rows})==1
assert all(r['frames']==120 for r in rows)
for mode in (0,1):
    group=[r for r in rows if r['mode']==mode];assert len(group)==3
    assert all(r['skipped']==(120 if mode else 0) and r['consumed']==(0 if mode else 120) for r in group)
    print('CLEAN_STATIC_HINT',mode,json.dumps({k:{'p50':statistics.median(r[k] for r in group),'p95':max(r[k] for r in group),'n':3} for k in ['wallNs','frameNs','consumeNs','hintNs','pssKb']}))
server=(root/'navigation-hint-server.log').read_text()
for mode in ['candidate-1','candidate-2']:
    assert server.count('GET /nav/click.html?mode='+mode+' HTTP/1.1')==1,server
    assert server.count('GET /nav/overwrite.html?mode='+mode+' HTTP/1.1')==1,server
    assert 'GET /nav/cancel.html?mode='+mode+' HTTP/1.1' not in server,server
(root/'navigation-hint-result.json').write_text(json.dumps({'rows':rows,'digest':rows[0]['digest'],'physicalUiChecks':14,'cancelledRequestsObserved':0,'notes':'exact local static native runtime scheduled frames, clean production source; no Nebula speed claim'},indent=2))
print('CLEAN_NAVIGATION_HINT_OK',rows[0]['digest'])
PY
