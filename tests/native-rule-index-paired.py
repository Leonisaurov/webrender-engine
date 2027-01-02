import http.server, json, os, pathlib, re, subprocess, sys, threading, tempfile
binary,old,new,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def document(cards,rules):
 css=['html,body{margin:0}main{display:block}section.card{display:block;background:#eeeeee;height:36px}.row{display:inline-block;width:16px;height:16px;background:#ee1111}.row + .row{background:#11ee11}']
 # Replicate broad utility-class CSS, namespace-independent generic buckets,
 # sibling selectors and author declarations across many components.
 for i in range(rules):
  css.append(f'.utility-{i} {{ color:rgb({i%255},{(i*13)%255},{(i*19)%255}); padding:{i%4}px; }}')
  if i%13==0:css.append(f'[data-state="state-{i}"] > span {{ border-color:transparent; }}')
  if i%31==0:css.append(f'.utility-{i}::after {{ content:""; display:none; }}')
 body=''.join(f'<section class="card utility-{i%rules}" data-state="state-{i%rules}"><span class="row"></span><span class="row"></span><span class="row"></span></section>' for i in range(cards))
 return ('<!doctype html><title>Representative CSS candidate profile</title><style>'+''.join(css)+'</style><main>'+body+'</main>').encode()
fixtures={'small':(40,300),'medium':(100,600),'large':(150,900)}
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  key=self.path.strip('/')
  if key not in fixtures:self.send_error(404);return
  data=document(*fixtures[key]);self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
from PIL import Image,ImageChops
import statistics
results={}
try:
 for key,(cards,rules) in fixtures.items():
  times={'source':[],'optimized':[]};pairs=0
  for trial in range(3):
   images={}
   order=[('source',old),('optimized',new)] if trial%2==0 else [('optimized',new),('source',old)]
   for name,bundle in order:
    with tempfile.TemporaryDirectory(prefix='aurora-rule-index-') as tmp:
     url=f'http://127.0.0.1:{server.server_port}/{key}'
     p=subprocess.run([binary,bundle,url,'--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=35)
     log=p.stdout+p.stderr
     frame=re.search(r'FRAME \d+ action=navigate .*? ms=(\d+)',log)
     assert p.returncode==0 and frame,log
     times[name].append(int(frame.group(1)))
     images[name]=Image.open(pathlib.Path(tmp)/'frame-001.png').convert('RGB').copy()
   assert ImageChops.difference(images['source'],images['optimized']).getbbox() is None,key
   if trial==0:images['optimized'].save(dest/(key+'.png'))
   pairs+=1
  result={'cards':cards,'utilityRules':rules,'times':times,'medianMs':{k:statistics.median(v) for k,v in times.items()},'rgbExactPairs':pairs}
  results[key]=result;print('NATIVE_RULE_INDEX_PAIRED',key,json.dumps(result,sort_keys=True),flush=True)
 (dest/'paired.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
