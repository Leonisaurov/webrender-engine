#!/usr/bin/env python3
"""Physical native scrolling observation, original fixture only."""
import sys,subprocess,threading,time,re,json,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
html=b'''<!doctype html><title>Scroll title clip probe</title><style>
html,body{margin:0;background:#fff;color:#222;font:16px "DejaVu Sans",sans-serif}
.spacer{height:330px} article{background:#eee;border-top:1px solid #aaa;border-bottom:1px solid #aaa;padding:16px 30px 22px 75px;height:220px;box-sizing:border-box}
.marker{background:#00d0ae;width:30px;height:4px}
h2{margin:10px 0 8px;font-size:20px;line-height:24px;overflow:hidden;color:#b00000} .compact{position:absolute;top:31px;left:260px;margin:0;font-size:18px;line-height:1.1;width:150px}.tight{position:absolute;top:31px;left:445px;margin:0;font-size:18px;line-height:1;width:150px}article{position:relative}
p{margin:0;line-height:21px}
.footer{height:750px}
</style><div class="spacer"></div><article><div class="marker"></div><h2 id="title">Example title</h2><h2 id="compact" class="compact">Example title</h2><h2 id="tight" class="tight">Example title</h2><p>This is an original sample of a description in a search result information card. It is deliberately long enough for several lines of text. The card contains no scripting, assets, or external dependencies.</p></article><div class="footer"></div>'''
class Server(BaseHTTPRequestHandler):
 def log_message(self,*_):pass
 def do_GET(self):
  if self.path!='/':self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(html)));self.end_headers();self.wfile.write(html)
server=ThreadingHTTPServer(('127.0.0.1',0),Server);threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/';log=out/'native.log';proc=subprocess.Popen([str(binary),str(bundle),url,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors='replace')
def frames():return re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',logs(),re.M)
def wait(pred,label,timeout=25):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  val=pred()
  if val:return val
  if proc.poll() is not None:raise RuntimeError('native exited '+logs())
  time.sleep(.08)
 raise RuntimeError('timeout '+label+' '+logs())
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
report=[]
def observe(f,name):
 src=out/f'frame-{int(f[0]):03}.png';wait(src.exists,'png');dst=out/(name+'.png');shutil.copyfile(src,dst);im=Image.open(dst).convert('RGB');coords=[];markers=[]
 for y in range(im.height):
  for x in range(75,275):
   r,g,b=im.getpixel((x,y))
   if (r,g,b)==(0,208,174):markers.append((x,y))
   if r>120 and g<70 and b<70:coords.append((x,y))
 marker=min((y for x,y in markers),default=None)
 coords=[(x,y) for x,y in coords if marker is not None and marker+14<=y<marker+38 and x<240]
 box=[min(x for x,y in coords),min(y for x,y in coords),max(x for x,y in coords),max(y for x,y in coords)] if coords else None
 variants=[]
 if marker is not None:
  for left,right in [(260,420),(445,610)]:
   pts=[(x,y) for y in range(max(0,marker+10),min(im.height,marker+40)) for x in range(left,right) if (lambda c:c[0]>100 and c[0]>c[1]+45 and c[0]>c[2]+45)(im.getpixel((x,y)))]
   variants.append({'x':left,'pixels':len(pts),'relativeTop':min((y-marker for x,y in pts),default=None),'relativeBottom':max((y-marker for x,y in pts),default=None)})
 row={'frame':name,'marker':marker,'scrollY':347-marker if marker is not None else None,'titlePixels':len(coords),'titleBounds':box,'compactVariants':variants,'size':list(im.size)}
 report.append(row);return row
try:
 first=wait(lambda:next((f for f in frames() if f[1]=='navigate'),None),'navigation')
 ax,ay,w,h=map(int,wait(lambda:re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'area').groups());assert (w,h)==(640,400)
 wid=xd('search','--name','^Aurora — Scroll title clip probe').splitlines()[-1];xd('windowfocus','--sync',wid)
 observe(first,'initial')
 for i in range(5):
  n=max(int(f[0]) for f in frames());xd('mousemove','--window',wid,ax+500,ay+300,'click',5)
  f=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>n and f[1]=='scroll'),None),'physical scroll');observe(f,f'scroll-{i+1}')
 (out/'native.json').write_text(json.dumps(report,indent=2));print('TITLE_NATIVE',json.dumps(report))
 subprocess.run(['node','tests/linux-scroll-title-reference.mjs',url,str(out)],check=True,timeout=60)
 full=[r for r in report if r['marker'] is not None and 0<=r['marker']<=340 and r['titleBounds']]
 assert len(full)>=2,'insufficient fully visible markers'
 assert len({(r['titlePixels'],r['titleBounds'][1]-r['marker'],r['titleBounds'][3]-r['marker']) for r in full})==1,'title shape moved relative to its own card while scrolling'
 print('TITLE_SCROLL_RELATIVE_INVARIANT_OK')
finally:
 proc.terminate()
 try:proc.wait(timeout=5)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
 server.shutdown();server.server_close()
