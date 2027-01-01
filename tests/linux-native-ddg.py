#!/usr/bin/env python3
"""Observational, non-deterministic live compatibility check. Never retry challenges."""
import hashlib,json,re,subprocess,sys,time,importlib.util
from pathlib import Path
from PIL import Image
spec=importlib.util.spec_from_file_location("live_diff",Path(__file__).with_name("linux-native-live-diff.py"));live_diff=importlib.util.module_from_spec(spec);spec.loader.exec_module(live_diff)

binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
report={"homepage":"https://html.duckduckgo.com/html","native":{"outcome":"not-run"},"reference":{"outcome":"not-run"},"query":{"outcome":"not-run"}}
log=out/"native.log"
process=subprocess.Popen([str(binary),str(bundle),"--evidence-dir",str(out),"--no-update-check"],stdout=log.open("w"),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors="replace")
def frames():return re.findall(r"^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$",logs(),re.M)
def wait(fn,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        r=fn()
        if r:return r
        if process.poll() is not None:return None
        time.sleep(.1)
    return None
def evidence(f):
    n=int(f[0]);file=out/f"frame-{n:03}.json";png=out/f"frame-{n:03}.png"
    rows=json.loads(file.read_text());texts=' '.join(str(x.get("text","")) for x in rows if x.get("op")=="text")
    challenge=bool(re.search(r"captcha|unusual traffic|bots use duckduckgo|complete the following challenge|verify (you are|you're) human|access denied|request blocked",texts,re.I))
    return {"url":f[2],"size":[int(f[3]),int(f[4])],"commands":int(f[5]),"requests":int(f[6]),"images":int(f[7]),"ms":int(f[10]),"challenge":challenge,
            "imageCommands":sum(x.get("op")=="image" for x in rows),"textCommands":sum(x.get("op")=="text" for x in rows),
            "png":png.name,"pngSHA256":hashlib.sha256(png.read_bytes()).hexdigest(),"pixelColors":len(Image.open(png).convert("RGB").getcolors(maxcolors=2**24))}
def xd(*args):return subprocess.check_output(["xdotool",*map(str,args)],text=True).strip()
def full_window(name):
    wid=xd("search","--name","^Aurora — ").splitlines()[-1]
    subprocess.run(["import","-window",wid,str(out/name)],check=True,timeout=8)
    return wid
def native_input_box(frame):
    im=Image.open(out/f"frame-{int(frame[0]):03}.png").convert("RGB")
    w,h=im.size;pix=im.load();runs=[]
    # Locate the actual long near-white input interior against the gray home
    # background. Coordinates are observed from Aurora's own frame, not the
    # Chromium reference or an assumed DOM position.
    for y in range(60,int(h*.75)):
        longest=(0,0);start=None
        for x in range(w+1):
            bright=x<w and min(pix[x,y])>=250
            if bright and start is None:start=x
            elif not bright and start is not None:
                if x-start>longest[1]-longest[0]:longest=(start,x)
                start=None
        if w*.3<=longest[1]-longest[0]<=w*.9:runs.append((y,*longest))
    groups=[]
    for y,left,right in runs:
        if not groups or y!=groups[-1][-1][0]+1:groups.append([])
        groups[-1].append((y,left,right))
    if not groups:return None
    g=max(groups,key=len)
    if len(g)<15:return None
    mid=g[len(g)//2];return {"x":mid[1],"y":g[0][0],"width":mid[2]-mid[1],"height":len(g)}
def count():return max((int(f[0]) for f in frames()),default=0)
def after(n,action):return next((f for f in reversed(frames()) if int(f[0])>n and f[1]==action),None)
def finish():
    (out/"qualification.json").write_text(json.dumps(report,indent=2)+"\n");print("DDG_LIVE_OBSERVATION",json.dumps(report),flush=True)
try:
    first=wait(lambda:next((f for f in frames() if f[1]=="navigate"),None) or ("ERROR" if "ERROR action=navigate" in logs() else None))
    if not first or first=="ERROR":
        errors=re.findall(r"^ERROR action=navigate (.*)$",logs(),re.M)
        report["native"]={"outcome":"live-load-blocked","error":errors[-1] if errors else "no frame before deadline","documentHTTP":re.findall(r"^DOCUMENT_HTTP (.*)$",logs(),re.M),"paintError":re.findall(r"^Unsupported or malformed paint command.*$",logs(),re.M),"imageMetadata":re.findall(r"^Image metadata:.*$",logs(),re.M)}
        try: full_window("native-home-blocked-window.png")
        except (subprocess.SubprocessError,IndexError):pass
        if re.search(r"^DOCUMENT_HTTP .*challenge=1$",logs(),re.M) or any(re.search(r"HTTP status (401|403|429|451)",x) for x in errors):
            report["reference"]["outcome"]="not-retried-after-access-challenge";report["query"]["outcome"]="not-retried-after-access-challenge"
        else:
            subprocess.run(["node","tests/linux-native-ddg-reference.mjs",str(out),"640","400"],timeout=45,check=True)
            report["reference"]=json.loads((out/"reference.json").read_text())
    else:
        area=wait(lambda:re.search(r"^AREA (\d+) (\d+) (\d+) (\d+)$",logs(),re.M))
        current=frames()[-1]
        if area:
            aw,ah=map(int,area.groups()[2:]);current=wait(lambda:next((f for f in reversed(frames()) if int(f[3])==aw and int(f[4])==ah),None),5) or current
        native=evidence(current);report["native"]=native;native["outcome"]="actual-native-frame-observed"
        full_window("native-home-window.png")
        native["challenge"]=native["challenge"] or bool(re.search(r"^DOCUMENT_HTTP .*challenge=1$",logs(),re.M))
        report["native"]["documentHTTP"] = re.findall(r"^DOCUMENT_HTTP (.*)$",logs(),re.M)
        report["native"]["diagnostics"]=[json.loads(x) for x in re.findall(r"^PAGE_DIAGNOSTICS (.*)$",logs(),re.M)]
        if native["challenge"]:
            native["outcome"]="blocked-challenge";report["reference"]["outcome"]="not-retried-after-challenge";report["query"]["outcome"]="not-retried-after-challenge"
        else:
            matched=evidence(first);report["matchedHomeViewport"]=matched
            subprocess.run(["node","tests/linux-native-ddg-reference.mjs",str(out),str(matched["size"][0]),str(matched["size"][1])],timeout=45,check=True)
            ref=json.loads((out/"reference.json").read_text());report["reference"]=ref
            if ref.get("outcome")=="actual-home-observed" and not ref.get("challenge"):
                report["homeViewportDifference"]=live_diff.compare(out/matched["png"],out/"reference-home.png",out)
            if ref.get("challenge"):
                report["query"]["outcome"]="not-retried-after-reference-challenge"
            elif "--home-only" in sys.argv:
                report["query"]["outcome"]="not-repeated-home-only"
                if "--focus-only" in sys.argv and ref.get("outcome")=="actual-home-observed" and area:
                    x,y,w,h=map(int,area.groups());wid=xd("search","--name","^Aurora — ").splitlines()[-1];xd("windowfocus","--sync",wid)
                    box=native_input_box(current);focus={"outcome":"native-field-not-located","box":box,"notSubmitted":True}
                    if box:
                        n=count();xd("mousemove","--window",wid,int(x+box["x"]+min(40,box["width"]/4)),int(y+box["y"]+box["height"]/2),"click",1)
                        focused=wait(lambda:after(n,"tap"),5)
                        if focused:
                            state=json.loads(focused[11]);focus={"outcome":"actual-focus-frame","box":box,"input":state,"notSubmitted":True,"initial":evidence(focused)}
                            if state.get("editable"):
                                settled=wait(lambda:after(int(focused[0]),"settle"),6)
                                latest=settled or focused
                                focus["settled"]=evidence(latest);focus["idleRepaint"]=bool(settled)
                                def image_commands(frame):
                                    rows=json.loads((out/f"frame-{int(frame[0]):03}.json").read_text())
                                    return [{k:c.get(k) for k in ("imageId","x","y","width","height")} for c in rows if c.get("op")=="image"]
                                focus["imagesBefore"]=image_commands(current);focus["imagesAfter"]=image_commands(latest)
                                full_window("native-home-focused-window.png")
                    report["focus"]=focus
            elif ref.get("outcome")=="actual-home-observed" and area:
                x,y,w,h=map(int,area.groups());wid=xd("search","--name","^Aurora — ").splitlines()[-1];xd("windowfocus","--sync",wid)
                box=native_input_box(current);native["observedNativeInputBox"]=box
                if box and box["width"]>0 and box["height"]>0:
                    n=count();xd("mousemove","--window",wid,int(x+box["x"]+min(40,box["width"]/4)),int(y+box["y"]+box["height"]/2),"click",1)
                    focused=wait(lambda:after(n,"tap"),4)
                    if focused:
                        state=json.loads(focused[11]);native["searchInputAtObservedNativePosition"]=state
                        if state.get("editable"):
                            n=count();xd("type","Pango Cairo");typed=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>n and f[1]=="text" and json.loads(f[11]).get("value")=="Pango Cairo"),None),6);native["nativeInputTextVerified"]=bool(typed)
                    else:native["searchInputAtReferencePosition"]="no tap frame"
                native["formSubmission"]={"referenceMethod":(ref.get("form") or {}).get("method"),"nativePostSupported":"same-origin URL-encoded only; loopback fixture qualification","notSubmitted":True}
                n=count();xd("key","ctrl+l");xd("type","--clearmodifiers","? Pango Cairo");xd("key","Return")
                query=wait(lambda:after(n,"navigate") or ("ERROR" if len(re.findall(r"^ERROR action=navigate",logs(),re.M)) else None))
                if not query or query=="ERROR":
                    report["query"]={"outcome":"query-load-blocked","error":logs().splitlines()[-1] if logs() else "no frame"}
                else:
                    q=evidence(query);q["challenge"]=q["challenge"] or bool(re.search(r"^DOCUMENT_HTTP .*challenge=1$",logs(),re.M));q["outcome"]="blocked-challenge" if q["challenge"] else "actual-query-frame-observed";report["query"]=q
                    full_window("native-query-window.png")
                    if not q["challenge"]:
                        n=count();xd("mousemove","--window",wid,x+w//2,y+h//2,"click","--repeat",5,5)
                        scrolled=wait(lambda:after(n,"scroll"),5)
                        if scrolled: q["scroll"]=evidence(scrolled);q["pixelsChangedOnScroll"]=q["scroll"]["pngSHA256"]!=q["pngSHA256"]
                        else:q["scroll"]="no frame";q["scrollErrors"]=re.findall(r"^(?:ERROR action=scroll|Raster |Replay |Unsupported or malformed paint command).*",logs(),re.M)[-15:]
            else:report["query"]["outcome"]="not-run-unverified-home"
finally:
    if process.poll() is None:process.terminate()
    try:process.wait(timeout=5)
    except subprocess.TimeoutExpired:process.kill();process.wait()
    finish()
