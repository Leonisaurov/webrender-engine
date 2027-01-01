#!/usr/bin/env python3
"""Exact published APK normal physical UI navigation; one external root visit."""
import json,re,subprocess,time,xml.etree.ElementTree as ET
from pathlib import Path
out=Path("artifacts/android-public-html-ddg");out.mkdir(parents=True,exist_ok=True)
def adb(*a,timeout=25):return subprocess.check_output(['adb',*map(str,a)],timeout=timeout)
def shell(*a,timeout=25):return adb('shell',*a,timeout=timeout)
def tree():
 shell("uiautomator","dump","/sdcard/aurora-ddg-view.xml",timeout=15)
 return ET.fromstring(shell("cat","/sdcard/aurora-ddg-view.xml",timeout=10))
def node(desc):
 for n in tree().iter('node'):
  if n.get('content-desc')==desc:return n
 raise AssertionError("native accessible control missing: "+desc)
def tap(n):
 a=list(map(int,re.findall(r'\d+',n.get('bounds',''))));assert len(a)==4 and a[2]>a[0] and a[3]>a[1],a
 shell("input","tap",(a[0]+a[2])//2,(a[1]+a[3])//2)
def shot(name): (out/(name+'.png')).write_bytes(adb('exec-out','screencap','-p'))
def scrub(s):
 s=re.sub(r'(?i)(https?://[^\s<>\"]+)',lambda m: re.sub(r'[?#].*','',m[0]),s)
 s=re.sub(r'(?i)(\b(?:authorization|password|passwd|cookie|token|api[_-]?key|secret)\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+',r'\1[redacted]',s)
 return s[:12000]
def status():return scrub(node("Aurora status").get("text",""))
shell("am","start","-W","-n","dev.aurora.browser/.MainActivity");time.sleep(3)
tap(node("Open browser controls"));time.sleep(.6)
# Wait for bundled offline initial renderer; no extra external navigation.
initial=status();shot("initial-native-controls")
tap(node("Web address"));shell("input","text","https://html.duckduckgo.com/");time.sleep(.3)
shell("input","keyevent","4");time.sleep(.3)
tap(node("Load the HTTP or HTTPS address with Aurora"))
samples=[];start=time.monotonic();last=""
while time.monotonic()-start<65:
 time.sleep(1.0)
 try:s=status()
 except (AssertionError,subprocess.SubprocessError,ET.ParseError):
  try:tap(node("Open browser controls"));time.sleep(.3);s=status()
  except Exception:continue
 if s!=last:samples.append(s);last=s
 if "toca para detalles" in s or "AURORA_ENGINE_RENDER_FAILED" in s or "HTTP " in s or "IllegalStateException" in s:break
 if re.search(r'(?i)(rendered|renderizado|commands|comandos)',s) and s!=initial and "loading" not in s.lower():break
shot("actual-navigation-result")
detail=""
if "toca para detalles" in last:
 tap(node("Aurora status"));time.sleep(.5)
 for n in tree().iter("node"):
  txt=n.get("text","")
  if len(txt)>len(detail):detail=scrub(txt)
 shot("native-error-details")
# Only retain known app render diagnostics; no arbitrary full log or page source.
raw=adb("logcat","-d","-s","AuroraBrowser:I","AndroidRuntime:E",timeout=15).decode(errors="replace")
lines=[scrub(x) for x in raw.splitlines() if any(tag in x for tag in ("AURORA_ENGINE_RENDER_FAILED","AURORA_ENGINE_RENDER_OK","IllegalStateException","at dev.aurora.browser.","at com.aurora.runtime."))]
report={"apk":"published v5 unchanged","oneNavigation":"https://html.duckduckgo.com/","initial":initial,"statusSamples":samples,"final":last,"errorDetails":detail,"nativeLogs":lines[-40:],"httpStatus":re.findall(r'HTTP\s+([1-5][0-9]{2})',last+" "+detail),"elapsedSeconds":round(time.monotonic()-start,2)}
(out/"report.json").write_text(json.dumps(report,indent=2)+"\n");print("ANDROID_PUBLIC_HTML_DDG_OBSERVED",json.dumps(report),flush=True)
