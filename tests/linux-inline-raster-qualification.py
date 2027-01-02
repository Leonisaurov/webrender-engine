#!/usr/bin/env python3
"""Original localhost ordinary inline image fixtures; native GTK actual pixels."""
import io,sys,os,json,time,re,subprocess,threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
background=(224,220,202);colour=(245,0,180);second=(0,110,245)
def square(c,size=(32,32)):
 im=Image.new('RGBA',size,(0,0,0,0))
 for y in range(5,min(27,size[1])):
  for x in range(5,min(27,size[0])):im.putpixel((x,y),(*c,255))
 return im
def encode(im,fmt,**opts):
 b=io.BytesIO();im.save(b,format=fmt,**opts);return b.getvalue()
base=square(colour);other=square(second)
png=encode(base,'PNG');ico=encode(base,'ICO',sizes=[(32,32)]);jpeg=encode(base.convert('RGB'),'JPEG',quality=95);gif=encode(base,'GIF')
webp=encode(base,'WEBP',lossless=True)
animatedGif=encode(base,'GIF',save_all=True,append_images=[other],duration=[10000,10000],loop=0)
animatedWebp=encode(base,'WEBP',save_all=True,append_images=[other],duration=[10000,10000],loop=0,lossless=True)
oversize=Image.new('RGB',(1025,32),colour)
fixtures={
 'png':(png,'image/png','exact'),'ico':(ico,'image/x-icon','exact'),
 'svg':(b'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="5" y="5" width="22" height="22" fill="#f500b4"/></svg>','image/svg+xml','exact'),
 'jpeg':(jpeg,'image/jpeg','matched'),'gif':(gif,'image/gif','exact'),'webp':(webp,'image/webp','exact'),
 'animated-gif':(animatedGif,'image/gif','exact'),'animated-webp':(animatedWebp,'image/webp','refuse'),
 'oversize-jpeg':(encode(oversize,'JPEG'),'image/jpeg','refuse'),
 'oversize-gif':(encode(oversize,'GIF'),'image/gif','refuse'),
 'oversize-webp':(encode(oversize,'WEBP',lossless=True),'image/webp','refuse'),
 'truncated-jpeg':(jpeg[:20],'image/jpeg','refuse'),
 'truncated-gif':(gif[:20],'image/gif','refuse'),
 'truncated-webp':(webp[:18],'image/webp','refuse'),
 'transparent':(encode(Image.new('RGBA',(32,32)),'PNG'),'image/png','transparent'),
 'unknown':(b'not image','application/octet-stream','refuse'),
 'redirect':(b'','image/jpeg','matched')
}
records=[]
body=[]
for i,(name,(_,mime,mode)) in enumerate(fixtures.items()):
 x=20+(i%9)*60;y=100+(i//9)*65;records.append({'name':name,'mode':mode,'x':x,'y':y})
 body.append(f'<img id="{name}" src="/{name}" style="position:absolute;left:{x}px;top:{y}px;width:32px;height:32px" alt="">')
html=('<!doctype html><html><head><title>Raster codec fixture</title></head><body style="margin:0;background:#e0dcca">'+''.join(body)+'</body></html>').encode()
hits=[]
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  hits.append(self.path)
  if self.path=='/':data=html;mime='text/html'
  elif self.path=='/redirect':
   self.send_response(302);self.send_header('Location','/jpeg');self.end_headers();return
  elif self.path[1:] in fixtures:data,mime,_=fixtures[self.path[1:]]
  else:self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
env=dict(os.environ,XDG_DATA_HOME=str(out/'data'),XDG_CONFIG_HOME=str(out/'config'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'window-manager.log').open('w'),stderr=subprocess.STDOUT,env=env);time.sleep(.5)
log=out/'native.log';proc=subprocess.Popen([str(binary),str(bundle),origin+'/',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
try:
 deadline=time.monotonic()+30
 while time.monotonic()<deadline:
  if re.search(r'^FRAME \d+ action=navigate ',log.read_text(errors='replace'),re.M):break
  if proc.poll() is not None:raise RuntimeError('native exited '+log.read_text(errors='replace'))
  time.sleep(.05)
 else:raise RuntimeError('native frame unavailable')
 wid=subprocess.check_output(['xdotool','search','--name','^Aurora — Raster codec fixture$'],text=True).strip().splitlines()[-1]
 time.sleep(.6);subprocess.run(['import','-window',wid,str(out/'native.png')],check=True,timeout=10)
 initial=Image.open(out/'native.png').convert('RGB');assert initial.size==(640,400)
 # The native GIF output is a stable first frame, not an unbounded animation.
 time.sleep(2);subprocess.run(['import','-window',wid,str(out/'native-settled.png')],check=True,timeout=10)
 settled=Image.open(out/'native-settled.png').convert('RGB')
 for record in records:
  x,y=record['x'],record['y'];record['nativeCenter']=initial.getpixel((x+16,y+16));record['nativeCorner']=initial.getpixel((x+1,y+1));record['stable']=initial.crop((x,y,x+32,y+32)).tobytes()==settled.crop((x,y,x+32,y+32)).tobytes()
 (out/'native.json').write_text(json.dumps(records,indent=2));print('RASTER_NATIVE',json.dumps(records))
 subprocess.run(['node','tests/linux-inline-raster-reference.mjs',origin,str(out)],check=True,timeout=90)
finally:
 proc.terminate()
 try:proc.wait(timeout=5)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
 wm.terminate();wm.wait(timeout=5);server.shutdown()
