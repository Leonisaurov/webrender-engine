#!/usr/bin/env python3
"""Observational, non-deterministic live compatibility check. Never retry challenges."""
import hashlib,json,re,subprocess,sys,time,importlib.util
from pathlib import Path
from PIL import Image
spec=importlib.util.spec_from_file_location("live_diff",Path(__file__).with_name("linux-native-live-diff.py"));live_diff=importlib.util.module_from_spec(spec);spec.loader.exec_module(live_diff)

binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
report={"homepage":"https://html.duckduckgo.com/html","native":{"outcome":"not-run"},"query":{"outcome":"not-run"},"titleStates":[]}
log=out/"native.log"
process=subprocess.Popen([str(binary),str(bundle),"https://html.duckduckgo.com/html/",str(out),"--no-update-check"],stdout=log.open("w"),stderr=subprocess.STDOUT)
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
    print("DDG_NORMAL_NATIVE_POST_OBSERVATION",json.dumps(report),flush=True)

def challenge():
 return bool(re.search(r"^DOCUMENT_HTTP .*challenge=1$",logs(),re.M) or re.search(r"^ERROR action=.*HTTP status (401|403|429|451)",logs(),re.M))
def title_geometry(f):
 n=int(f[0]);rows=json.loads((out/f"frame-{n:03}.json").read_text());im=Image.open(out/f"frame-{n:03}.png").convert("RGB")
 stack=[];clips=[];targets=[]
 for r in rows:
  op=r.get("op")
  if op=="save":stack.append(clips[:])
  elif op=="restore":clips=stack.pop() if stack else []
  elif op=="clip":
   # Clip coordinates are already transformed in CanvasRecorder.
   pts=[]
   for s in r.get("segments",[]):
    if isinstance(s,list):
     for i in range(1,len(s)-1,2):
      if isinstance(s[i],(int,float)) and isinstance(s[i+1],(int,float)):pts.append((s[i],s[i+1]))
   if pts:clips.append([round(min(x for x,y in pts),3),round(min(y for x,y in pts),3),round(max(x for x,y in pts),3),round(max(y for x,y in pts),3)])
  elif op=="text" and r.get("text","").strip()=="GitHub":
   a,b,c,d,e,z=r.get("transform",[1,0,0,1,0,0]);x=r["x"];y=r["y"];xx=a*x+c*y+e;yy=b*x+d*y+z
   # Only the region near the title baseline; no site text or screenshot emitted.
   fsize=r.get("fontSize",16);pts=[]
   for py in range(max(0,int(yy-fsize*1.5)),min(im.height,int(yy+fsize*.5)+1)):
    for px in range(max(0,int(xx)),min(im.width,int(xx+fsize*5))):
     rr,gg,bb=im.getpixel((px,py))
     if max(rr,gg,bb)<120:pts.append((px,py))
   targets.append({"viewportBaseline":[round(xx,3),round(yy,3)],"fontSize":fsize,"fontWeight":r.get("fontWeight"),"clips":clips[:],"darkPixelBounds":[min(x for x,y in pts),min(y for x,y in pts),max(x for x,y in pts),max(y for x,y in pts)] if pts else None})
 return {"frame":n,"action":f[1],"size":[int(f[3]),int(f[4])],"targetTitles":targets}
try:
 first=wait(lambda:next((f for f in frames() if f[1]=="navigate"),None) or ("ERROR" if "ERROR action=navigate" in logs() else None),35)
 report["native"]["documents"]=re.findall(r"^DOCUMENT_HTTP (.*)$",logs(),re.M)
 if not first or first=="ERROR" or challenge() or evidence(first)["challenge"]:
  report["native"]["outcome"]="challenge-or-home-load-unavailable"
 else:
  area=wait(lambda:re.search(r"^AREA (\d+) (\d+) (\d+) (\d+)$",logs(),re.M))
  if not area:raise RuntimeError("native viewport unavailable")
  x,y,w,h=map(int,area.groups());current=wait(lambda:next((f for f in reversed(frames()) if int(f[3])==w and int(f[4])==h),None),8) or first
  box=native_input_box(current);report["native"]["inputBox"]=box
  if box:
   wid=xd("search","--name","^Aurora — ").splitlines()[-1];xd("windowfocus","--sync",wid)
   n=count();xd("mousemove","--window",wid,int(x+box["x"]+min(40,box["width"]/4)),int(y+box["y"]+box["height"]/2),"click",1)
   focused=wait(lambda:after(n,"tap"),8)
   if focused and json.loads(focused[11]).get("editable"):
    n=count();xd("type","GitHub")
    typed=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>n and f[1]=="text" and json.loads(f[11]).get("value")=="GitHub"),None),10)
    if typed:
     n=count();oldpost=len(re.findall(r"^DOCUMENT_ENCODING .*method=POST$",logs(),re.M));xd("key","Return")
     post=wait(lambda:len(re.findall(r"^DOCUMENT_ENCODING .*method=POST$",logs(),re.M))>oldpost or challenge() or ("ERROR action=" in logs()),35)
     report["query"]["documentHTTP"]=re.findall(r"^DOCUMENT_HTTP (.*)$",logs(),re.M)
     report["query"]["methodPOST"]=len(re.findall(r"^DOCUMENT_ENCODING .*method=POST$",logs(),re.M))>oldpost
     if post and report["query"]["methodPOST"] and not challenge():
      frame=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>n and not json.loads(f[11]).get("editable")),None),15)
      if frame and not evidence(frame)["challenge"]:
       report["query"]["outcome"]="actual-result"
       report["titleStates"].append(title_geometry(frame))
       for i in range(9):
        n=count();xd("mousemove","--window",wid,x+w//2,y+h//2,"click",5)
        f=wait(lambda:after(n,"scroll"),5)
        if not f:break
        report["titleStates"].append(title_geometry(f))
      else:report["query"]["outcome"]="result-unavailable-or-challenged"
     else:report["query"]["outcome"]="post-unavailable-or-challenged"
    else:report["query"]["outcome"]="typing-not-verified"
   else:report["query"]["outcome"]="focus-not-verified"
  else:report["query"]["outcome"]="input-not-located"
finally:
 if process.poll() is None:process.terminate()
 try:process.wait(timeout=5)
 except subprocess.TimeoutExpired:process.kill();process.wait()
 finish()
