import html.parser,http.server,json,os,pathlib,re,shutil,subprocess,sys,tempfile,threading
from PIL import Image
oldbin,oldbundle,newbin,newbundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
cases=[
 ('auto-max','display:grid;max-width:200px;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px',320),
 ('min-wins','display:grid;width:140px;min-width:240px;max-width:180px;grid-template-columns:1fr 1fr;gap:8px',320),
 ('inline-max','display:inline-grid;max-width:100px;grid-template-columns:70px 70px',320),
 ('inline-under-max','display:inline-grid;max-width:200px;grid-template-columns:30px 30px',320),
 ('narrow-max','display:grid;max-width:200px;grid-template-columns:1fr 1fr;gap:8px',180),
]
colors=[(205,32,64),(35,135,89)]
rows=[]
for i,(name,style,width) in enumerate(cases):
 rows.append(f'<div style="position:absolute;left:10px;top:{i*64+10}px;width:{width}px"><div class="grid" id="g{i}" style="{style}"><div class="tile red"></div><div class="tile green"></div></div></div>')
body='<!doctype html><html><head><title>Native grid constraints</title><style>html,body{margin:0;background:#fff}.tile{min-width:0;height:20px;margin:0;padding:0;border:0}.red{background:#cd2040}.green{background:#238759}</style></head><body>'+''.join(rows)
script='<script>document.documentElement.dataset.auroraRects=JSON.stringify([...document.querySelectorAll(".grid")].map(g=>[...g.children].map(c=>{let r=c.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})))</script>'
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  # Only Chromium reference runs a script. Aurora receives exactly the same CSS and authored DOM, without script.
  if self.path not in ['/native','/reference']:
   self.send_error(404);return
  d=(body+(script if self.path=='/reference' else '')+'</body></html>').encode()
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(d)));self.end_headers();self.wfile.write(d)
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}'
class Ref(html.parser.HTMLParser):
 rects=None
 def handle_starttag(self,tag,attrs):
  if tag=='html' and 'data-aurora-rects' in dict(attrs):self.rects=json.loads(dict(attrs)['data-aurora-rects'])
try:
 chrome=next((shutil.which(x) for x in ['google-chrome','chromium','chromium-browser'] if shutil.which(x)),None)
 assert chrome,'Chromium unavailable'
 with tempfile.TemporaryDirectory(prefix='aurora-grid-ref-') as d:
  p=subprocess.run([chrome,'--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--user-data-dir='+d,'--dump-dom',url+'/reference'],capture_output=True,text=True,timeout=45)
 assert p.returncode==0,p.stderr[-1000:]
 r=Ref();r.feed(p.stdout);assert r.rects is not None and len(r.rects)==len(cases),p.stdout[-500:]
 results={}
 for key,binary,bundle in [('baseline',oldbin,oldbundle),('candidate',newbin,newbundle)]:
  where=dest/key;where.mkdir(exist_ok=True)
  p=subprocess.run([binary,bundle,url+'/native','--no-update-check','--smoke','--evidence-dir',str(where)],capture_output=True,text=True,timeout=45)
  log=p.stdout+p.stderr;(where/'native.log').write_text(log)
  assert p.returncode==0 and re.search(r'FRAME \d+ action=navigate .*?commands=\d+',log),log[-500:]
  im=Image.open(where/'frame-001.png').convert('RGB')
  width,height=im.size;assert width>=340 and height>=286,(width,height)
  measured=[]
  for i,rects in enumerate(r.rects):
   y=int(rects[0][1]+10);assert y<height
   # Probe every solid pixel over the viewport, excluding anti-aliased endpoints if any.
   row=[im.getpixel((x,y)) for x in range(width)]
   actual=[[x for x,p in enumerate(row) if p==col] for col in colors]
   expected=[[x for x in range(width) if left<=x+0.5<left+w] for left,top,w,h in rects]
   measured.append(dict(fixture=cases[i][0],row=y,actual=[(min(x),max(x),len(x)) if x else None for x in actual],reference=[(min(x),max(x),len(x)) if x else None for x in expected],exact=actual==expected))
  results[key]=measured
 (dest/'native-grid-reference.json').write_text(json.dumps(dict(rects=r.rects,results=results),indent=2))
 print('NATIVE_GRID_REFERENCE',json.dumps(results),flush=True)
 assert all(x['exact'] for x in results['candidate']),results
 assert any(not x['exact'] for x in results['baseline']),"Expected observed L18 mismatch was not reproduced"
finally: server.shutdown()
