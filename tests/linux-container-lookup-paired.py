import http.server,json,pathlib,re,subprocess,sys,tempfile,threading
binary,old,new,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def make(n,rules):
 css=['html,body{margin:0}.outer{container-type:size;container-name:outer;width:500px;height:360px;--token:yes}.inner{container-type:inline-size;container-name:near;width:250px}.vertical{writing-mode:vertical-rl;container-type:inline-size;container-name:near;width:180px;height:250px}.item{display:block;height:10px;width:80px;background:#8cc}']
 queries=['outer (width > 100px)','near (inline-size > 100px)','outer (height > 100px)','outer style(--token: yes)','outer (width > 100px) and style(--token: yes)','outer (height > 100px) or style(--token: no)','near not (inline-size < 20px)','missing (width > 1px)','outer (orientation: landscape)','outer (200px < width < 800px)']
 for j in range(rules):
  css.append('@container '+queries[j%len(queries)]+'{.item[data-k="'+str(j%19)+'"]{background-color:rgb('+str(j%251)+',33,55);padding-left:'+str(j%4)+'px}}')
 items=[]
 for i in range(n):
  items.append('<div class="inner '+('vertical' if i%2 else '')+'">'+('<section>'*7)+'<div class="item" data-k="'+str(i%19)+'"></div>'+('</section>'*7)+'</div>')
 return ('<!doctype html><title>Container lookup profile</title><style>'+''.join(css)+'</style><main class="outer">'+''.join(items)+'</main>').encode()
fixtures={'small':make(20,20),'medium':make(48,50),'large':make(60,75),'pressure':make(96,100)}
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
 for key in ('small','medium','large'):
  times={'source':[],'optimized':[]};counts={'source':[],'optimized':[]}
  for trial in range(2):
   images={}
   order=[('source',old),('optimized',new)] if trial%2==0 else [('optimized',new),('source',old)]
   for name,bundle in order:
    with tempfile.TemporaryDirectory(prefix='aurora-container-paired-') as tmp:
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
  results[key]=result;print('NATIVE_CONTAINER_PAIRED',key,json.dumps(result,sort_keys=True),flush=True)
 pressure={}
 for name,bundle in [('source',old),('optimized',new)]:
  with tempfile.TemporaryDirectory(prefix='aurora-container-pressure-') as tmp:
   url=f'http://127.0.0.1:{server.server_port}/pressure'
   p=subprocess.run([binary,bundle,url,'--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=40)
   log=p.stdout+p.stderr
   (dest/('pressure-'+name+'.log')).write_text(log)
   frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
   error=re.search(r'^ERROR action=navigate (.*)$',log,re.M)
   assert (p.returncode==0 and frame) or (p.returncode!=0 and error),log[-1400:]
   pressure[name]={'frame':bool(frame),'commands':int(frame.group(1)) if frame else None,'ms':int(frame.group(2)) if frame else None,'error':error.group(1) if error else None,'exit':p.returncode}
   if frame:Image.open(pathlib.Path(tmp)/'frame-001.png').convert('RGB').save(dest/('pressure-'+name+'.png'))
 if all(v['frame'] for v in pressure.values()):
  assert pressure['source']['commands']==pressure['optimized']['commands']
  assert ImageChops.difference(Image.open(dest/'pressure-source.png'),Image.open(dest/'pressure-optimized.png')).getbbox() is None
  pressure['rgbExactPairs']=1
 else:pressure['rgbExactPairs']=0
 print('NATIVE_CONTAINER_PRESSURE',json.dumps(pressure,sort_keys=True),flush=True)
 results['pressure']=pressure
 (dest/'paired.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
