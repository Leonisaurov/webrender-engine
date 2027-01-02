#!/usr/bin/env python3
"""Physical native scrolling observation, original fixture only."""
import sys,subprocess,threading,time,re,json,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
pages={'/root':"<!doctype html><meta charset=\"utf-8\"><title>Scroll paint edge</title><style>\n*{box-sizing:border-box}\nhtml,body{margin:0;background:#fff;color:#222;font:16px \"DejaVu Sans\",sans-serif}\n.card{position:relative;margin:0 28px;width:560px;height:121px;background:#f0f0f0;overflow:hidden;padding:12px 16px}\n.card h2{color:#b00000;margin:0;font-size:20px;line-height:24px}\n.card p{margin:6px 0 0;line-height:20px}\n.card:nth-child(2n) h2{line-height:19.25px;position:relative;top:.5px;overflow:hidden}\n.card:nth-child(3n){border-radius:9px}\n.card:nth-child(4n) h2{position:absolute;top:7.5px;left:16px;line-height:22px}\n.card:nth-child(4n) p{margin-top:30px}\n.nested{position:absolute;left:35px;top:25px;width:540px;height:320px;overflow:auto;border:3px solid #404040;background:white}\n.space{height:650px}.end{height:350px}.nested h2{margin:0;color:#b00000;font-size:20px;line-height:24px}\n.marker{height:12px;width:30px;background:#00aa99}\n</style><main style=\"padding-top:23px\"><article class=\"card\"><h2>Original sample 1</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 2</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 3</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 4</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 5</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 6</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 7</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 8</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 9</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 10</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 11</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article></main>".encode(),'/nested':"<!doctype html><meta charset=\"utf-8\"><title>Scroll paint edge</title><style>\n*{box-sizing:border-box}\nhtml,body{margin:0;background:#fff;color:#222;font:16px \"DejaVu Sans\",sans-serif}\n.card{position:relative;margin:0 28px;width:560px;height:121px;background:#f0f0f0;overflow:hidden;padding:12px 16px}\n.card h2{color:#b00000;margin:0;font-size:20px;line-height:24px}\n.card p{margin:6px 0 0;line-height:20px}\n.card:nth-child(2n) h2{line-height:19.25px;position:relative;top:.5px;overflow:hidden}\n.card:nth-child(3n){border-radius:9px}\n.card:nth-child(4n) h2{position:absolute;top:7.5px;left:16px;line-height:22px}\n.card:nth-child(4n) p{margin-top:30px}\n.nested{position:absolute;left:35px;top:25px;width:540px;height:320px;overflow:auto;border:3px solid #404040;background:white}\n.space{height:650px}.end{height:350px}.nested h2{margin:0;color:#b00000;font-size:20px;line-height:24px}\n.marker{height:12px;width:30px;background:#00aa99}\n</style><div class=\"nested\"><div class=\"space\"></div><div class=\"marker\"></div><section><h2>Nested original title</h2><p>This text is in a subscroll region and should paint once it enters the viewport.</p></section><div class=\"end\"></div></div>".encode()}
# Same geometry and text, only the heading paint color changes.
pages['/nested-control']=pages['/nested'].replace(b'.nested h2{margin:0;color:#b00000;',b'.nested h2{margin:0;color:transparent;')
assert pages['/nested-control']!=pages['/nested']
class Server(BaseHTTPRequestHandler):
 def log_message(self,*_):pass
 def do_GET(self):
  if self.path not in pages:self.send_error(404);return
  html=pages[self.path]
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(html)));self.end_headers();self.wfile.write(html)
server=ThreadingHTTPServer(('127.0.0.1',0),Server);threading.Thread(target=server.serve_forever,daemon=True).start()
baseurl=f'http://127.0.0.1:{server.server_port}/'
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

def capture(kind,n,f):
 src=caseout/f'frame-{int(f[0]):03}.png';wait(src.exists,'png')
 # Writer emits FRAME after dumping the PNG. Re-read the actual GTK frame.
 dst=out/f'{kind}-{n}-native.png';shutil.copyfile(src,dst)
 with Image.open(dst) as im:
  assert im.size==(640,400),im.size
  im.verify()
def run(kind,steps):
 global proc,log,caseout
 caseout=out/kind;caseout.mkdir(exist_ok=True);log=caseout/'native.log'
 proc=subprocess.Popen([str(binary),str(bundle),baseurl+kind,str(caseout),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT)
 try:
  first=wait(lambda:next((f for f in frames() if f[1]=='navigate'),None),'navigation')
  ax,ay,w,h=map(int,wait(lambda:re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'area').groups());assert (w,h)==(640,400),(w,h)
  wid=xd('search','--name','^Aurora — Scroll paint edge').splitlines()[-1];xd('windowfocus','--sync',wid)
  capture(kind,0,first)
  for i in range(steps):
   prev=max(int(f[0]) for f in frames())
   xd('mousemove','--window',wid,ax+400,ay+180,'click',5)
   f=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>prev and f[1]=='scroll'),None),'physical scroll')
   capture(kind,i+1,f)
 finally:
  proc.terminate()
  try:proc.wait(timeout=5)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
try:
 run('root',10)
 run('nested',9)
 run('nested-control',9)
 subprocess.run(['node','tests/linux-scroll-paint-edge-reference.mjs',baseurl,str(out)],check=True,timeout=120)
finally:
 server.shutdown();server.server_close()
