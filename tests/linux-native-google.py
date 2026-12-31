
#!/usr/bin/env python3
"""One genuine script-disabled Google homepage comparison. No query, retries or challenge interaction."""
import hashlib,json,re,subprocess,sys,time,importlib.util,shutil
from pathlib import Path
from PIL import Image
spec=importlib.util.spec_from_file_location("live_diff",Path(__file__).with_name("linux-native-live-diff.py"));diff=importlib.util.module_from_spec(spec);spec.loader.exec_module(diff)
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
home="https://www.google.com/"
report={"homepage":home,"viewport":[640,400],"native":{"outcome":"not-run"},"reference":{"outcome":"not-run"},"comparison":"unavailable","querySubmitted":False}
def finish():
    (out/"qualification.json").write_text(json.dumps(report,indent=2)+"\n");print("GOOGLE_LIVE_OBSERVATION",json.dumps(report),flush=True)
subprocess.run(["node","tests/linux-native-google-reference.mjs",str(out)],check=True,timeout=45)
report["reference"]=json.loads((out/"reference.json").read_text())
if report["reference"]["outcome"]!="actual-home-observed":
    report["native"]["outcome"]="not-attempted-after-reference-block-or-unverified-home"
    finish();sys.exit(0)
# Evidence directory is temporary, not uploaded. Only screenshot PNG and reduced diagnostics leave it.
temp=out/"raw-temporary";temp.mkdir(exist_ok=True);log=temp/"native.log"
process=subprocess.Popen([str(binary),str(bundle),home,"--evidence-dir",str(temp)],stdout=log.open("w"),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors="replace")
def frames():return re.findall(r"^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$",logs(),re.M)
def wait(fn,timeout=35):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        r=fn()
        if r:return r
        if process.poll() is not None:return None
        time.sleep(.1)
    return None
def clean_url(s):
    from urllib.parse import urlsplit,urlunsplit
    u=urlsplit(s);return urlunsplit((u.scheme,u.netloc,u.path,"",""))
def reduced_frame(f):
    n=int(f[0]);rows=json.loads((temp/f"frame-{n:03}.json").read_text());png=temp/f"frame-{n:03}.png"
    words=' '.join(str(x.get("text","")) for x in rows if x.get("op")=="text")
    u=clean_url(f[2])
    challenge=bool(re.search(r"unusual traffic|not a robot|verify (?:that )?you(?: are|.re) human|verify your browser|complete (?:the )?captcha",words,re.I) or re.search(r"/sorry(?:/|$)",u))
    consent=bool(re.search(r"consent\.google\.|before you continue to google|antes de ir a google|avant d.accéder à google|bevor sie zu google",u+" "+words,re.I))
    native={"url":u,"size":[int(f[3]),int(f[4])],"commands":int(f[5]),"requests":int(f[6]),"images":int(f[7]),"ms":int(f[10]),"challenge":challenge,"consent":consent,
      "imageCommands":sum(x.get("op")=="image" for x in rows),"textCommands":sum(x.get("op")=="text" for x in rows),
      "png":"native-home.png","pngSHA256":hashlib.sha256(png.read_bytes()).hexdigest(),"pixelColors":len(Image.open(png).convert("RGB").getcolors(maxcolors=2**24))}
    shutil.copyfile(png,out/"native-home.png")
    return native
try:
    first=wait(lambda:next((f for f in frames() if f[1]=="navigate"),None) or ("ERROR" if "ERROR action=navigate" in logs() else None))
    report["native"]["documentHTTP"]=re.findall(r"^DOCUMENT_HTTP (.*)$",logs(),re.M)
    if not first or first=="ERROR":
      errors=re.findall(r"^ERROR action=navigate (.*)$",logs(),re.M)
      report["native"].update({"outcome":"live-load-unavailable","error":errors[-1][:300] if errors else "no frame before deadline",
            "paintError":re.findall(r"^Unsupported or malformed paint command[^\n]*",logs(),re.M)})
    else:
      native=reduced_frame(first)
      native["documentHTTP"]=report["native"]["documentHTTP"]
      native["diagnostics"]=[{k:v.get(k) for k in ("getModuleDiagnostics","getEngineFontDiagnostics")} for v in (json.loads(x) for x in re.findall(r"^PAGE_DIAGNOSTICS (.*)$",logs(),re.M))]
      denied=any(re.search(r"\bstatus=(401|403|429)\b",x) for x in native["documentHTTP"])
      native["outcome"]="blocked-challenge" if native["challenge"] else "blocked-consent" if native["consent"] else "http-access-denied" if denied else "authentication-required" if "accounts.google." in native["url"] else "actual-native-frame-observed"
      report["native"]=native
      if native["outcome"]=="actual-native-frame-observed" and native["size"]==[640,400]:
        report["homeViewportDifference"]=diff.compare(out/"native-home.png",out/"reference-home.png",out)
        report["comparison"]="matched viewport; external responses may differ"
    try:
        wid=subprocess.check_output(["xdotool","search","--name","^Aurora Linux L1$"],text=True).strip().splitlines()[-1]
        subprocess.run(["import","-window",wid,str(out/"native-home-window.png")],check=True,timeout=8)
    except (subprocess.SubprocessError,IndexError):pass
finally:
    if process.poll() is None:process.terminate()
    try:process.wait(timeout=5)
    except subprocess.TimeoutExpired:process.kill();process.wait()
    shutil.rmtree(temp,ignore_errors=True)
    finish()
