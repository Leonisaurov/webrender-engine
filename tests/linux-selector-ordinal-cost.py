import http.server, re, pathlib, subprocess, sys, threading, statistics
from PIL import Image, ImageChops
binary,old,new,out=sys.argv[1:5]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
mode=sys.argv[5] if len(sys.argv)>5 else 'structural'
rules=''.join(('.row:nth-child(2n)' if mode=='structural' else '.a + .b')+' {--test-%d: %d;}'%(i,i) for i in range(24))
doc=('<!doctype html><title>Sibling stress</title><style>html,body{margin:0;scrollbar-width:none}div{height:2px;background:#f00000}'+('.row:nth-child(even)' if mode=='structural' else '.a + .b')+'{background:#00ff00}'+rules+'</style><main>'+''.join('<div class="row '+('a' if i%2==0 else 'b')+'"></div><!--ignored-->\n' for i in range(220 if mode=='structural' else 480))+'</main>').encode()
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  self.send_response(200);self.send_header("Content-Type","text/html");self.send_header("Content-Length",str(len(doc)));self.end_headers();self.wfile.write(doc)
 def log_message(self,*args):pass
srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),Handler);threading.Thread(target=srv.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{srv.server_port}/"
times={'source':[],'optimized':[]}
images={}
try:
 for trial in range(3):
  for label,bundle in ([('source',old),('optimized',new)] if trial%2==0 else [('optimized',new),('source',old)]):
   work=dest/f'{label}-{trial}'
   p=subprocess.run([binary,bundle,url,"--no-update-check","--smoke","--evidence-dir",str(work)],capture_output=True,text=True,timeout=30)
   (dest/f'{label}-{trial}.log').write_text(p.stdout+p.stderr)
   assert p.returncode==0,p.stdout+p.stderr
   match=re.search(r'FRAME \d+ action=navigate .*? ms=(\d+)',p.stdout)
   assert match,p.stdout
   times[label].append(int(match.group(1)))
   images[label,trial]=Image.open(work/'frame-001.png').convert('RGB')
  assert ImageChops.difference(images['source',trial],images['optimized',trial]).getbbox() is None
 for im in images.values():assert im.getpixel((30,0))==(240,0,0) and im.getpixel((30,2))==(0,255,0)
 print('NATIVE_SELECTOR_PAIRED_MS',times,'P50',{k:statistics.median(v) for k,v in times.items()},'RGB_EXACT',3)
 # Source-independent browser reference for the authored deterministic sibling colors.
 chrome=subprocess.run(['google-chrome','--headless','--no-sandbox','--disable-gpu','--hide-scrollbars','--window-size=640,400',f'--screenshot={dest/"chromium.png"}',url],capture_output=True,text=True,timeout=30)
 assert chrome.returncode==0,chrome.stderr
 ref=Image.open(dest/'chromium.png').convert('RGB')
 for y in range(0,360,2):
  expected=(240,0,0) if y%4==0 else (0,255,0)
  assert ref.getpixel((30,y))==expected and images['optimized',0].getpixel((30,y))==expected,(y,ref.getpixel((30,y)))
 print('CHROMIUM_SELECTOR_COLOR_PROBES',180)
finally:srv.shutdown()
