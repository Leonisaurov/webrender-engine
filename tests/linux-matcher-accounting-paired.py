import http.server,json,pathlib,re,subprocess,sys,tempfile,threading
binary,old,new,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def make(n,rules):
 css=['html,body{margin:0}.item{display:block;height:10px;width:160px;background:#8cc}']
 for j in range(rules):
  k=j%41
  choices=['.item[data-k="'+str(k)+'"]','.group > .item[data-k="'+str(k)+'"]:not(.skip)','.item.row[data-k="'+str(k)+'"]::before','.item:is([data-k="'+str(k)+'"],.never)', '.group .item.row[data-k="'+str(k)+'"]::after']
  css.append(choices[j%len(choices)]+'{background-color:rgb('+str(j%251)+',33,55);padding-left:'+str(j%4)+'px'+(';content:""' if j%len(choices) in [2,4] else '')+'}')
 body='<main class="group">'+''.join('<div class="item row" data-k="'+str(i%41)+'"></div>' for i in range(n))+'</main>'
 return ('<!doctype html><title>Matcher charge profile</title><style>'+''.join(css)+'</style>'+body).encode()
fixtures={'small':make(40,120),'medium':make(120,300),'large':make(240,600)}
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  d=fixtures.get(self.path.strip('/'))
  if d is None:self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(d)));self.end_headers();self.wfile.write(d)
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
from PIL import Image,ImageChops
import statistics
results={}
try:
 for key in fixtures:
  times={'source':[],'optimized':[]};counts={'source':[],'optimized':[]}
  for trial in range(2):
   images={}
   order=[('source',old),('optimized',new)] if trial%2==0 else [('optimized',new),('source',old)]
   for name,bundle in order:
    with tempfile.TemporaryDirectory(prefix='aurora-matcher-paired-') as tmp:
     url=f'http://127.0.0.1:{server.server_port}/{key}'
     p=subprocess.run([binary,bundle,url,'--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=40)
     log=p.stdout+p.stderr
     (dest/(key+'-'+str(trial)+'-'+name+'.log')).write_text(log)
     frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
     assert p.returncode==0 and frame,log[-1200:]
     counts[name].append(int(frame.group(1)));times[name].append(int(frame.group(2)))
     images[name]=Image.open(pathlib.Path(tmp)/'frame-001.png').convert('RGB').copy()
   assert counts['source'][-1]==counts['optimized'][-1],key
   assert ImageChops.difference(images['source'],images['optimized']).getbbox() is None,key
   if trial==0:
    images['source'].save(dest/(key+'-source.png'));images['optimized'].save(dest/(key+'-optimized.png'))
  result={'times':times,'commands':counts,'medianMs':{k:statistics.median(v) for k,v in times.items()},'rgbExactPairs':2}
  results[key]=result;print('NATIVE_MATCHER_PAIRED',key,json.dumps(result,sort_keys=True),flush=True)
 (dest/'paired.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
