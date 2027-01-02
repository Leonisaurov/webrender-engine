import http.server,json,pathlib,re,subprocess,sys,tempfile,threading
from PIL import Image
oldbin,oldbundle,newbin,newbundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def tokens(nodes,count):
 css='html,body{margin:0}header{height:60px;background:#8cc}.item{display:block;height:10px;color:var(--t0,#222)}:root{'+''.join(f'--t{i}:#{i%0xffffff:06x};' for i in range(count))+'--alias:var(--t0);}'
 html='<!doctype html><title>Inherited token pressure</title><style>'+css+'</style><header>Tokens</header><main>'+('<div class="item">x</div>'*nodes)+'</main>'
 return html.encode()
fixtures={'small':tokens(40,200),'tokens-200x1500':tokens(200,1500),'tokens-400x1500':tokens(400,1500),'tokens-400x2500':tokens(400,2500),'tokens-180x6000':tokens(180,6000),'same-nodes-0tokens':tokens(400,0)}
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  d=fixtures.get(self.path.strip('/'),fixtures['small']);self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(d)));self.end_headers();self.wfile.write(d)
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
def run(binary,bundle,key,tmp):
 p=subprocess.run([binary,bundle,f'http://127.0.0.1:{server.server_port}/{key}','--no-update-check','--smoke','--evidence-dir',str(tmp)],capture_output=True,text=True,timeout=40)
 log=p.stdout+p.stderr
 f=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
 e=re.search(r'^ERROR action=navigate ([^\n]{0,180})$',log,re.M)
 mode=re.search(r'BUNDLE_EVAL mode=([^ ]+)',log)
 cause=re.search(r'^  cause-kind: ([a-z]+)$',log,re.M)
 good=re.search(r'ENGINE_SUCCESS_MEMORY memory_used=(\d+) malloc=(\d+) malloc_limit=(\d+)',log)
 bad=re.search(r'ENGINE_FAILURE_LIMITS memory_used=(\d+) malloc=(\d+) malloc_limit=(\d+) deadline_remaining_us=(-?\d+)',log)
 assert mode and mode.group(1)=='trusted-bytecode',log[-500:]
 assert f or e,"Missing navigation terminal evidence"
 mem=good or bad
 assert mem and int(mem.group(3))==201326592,"Memory limit changed or not captured"
 return dict(frame=bool(f),commands=int(f.group(1)) if f else None,ms=int(f.group(2)) if f else None,error=e.group(1) if e else None,cause=cause.group(1) if cause else None,rc=p.returncode,memoryUsed=int(mem.group(1)),malloc=int(mem.group(2)),mallocLimit=int(mem.group(3)),remainingDeadlineUs=int(bad.group(4)) if bad else None)
results=[]
try:
 for key in fixtures:
  with tempfile.TemporaryDirectory(prefix='aurora-token-pair-') as p:
   p=pathlib.Path(p);a=p/'old';b=p/'new';a.mkdir();b.mkdir()
   old=run(oldbin,oldbundle,key,a);new=run(newbin,newbundle,key,b)
   exact=None
   if old['frame'] and new['frame']:
    io=Image.open(a/'frame-001.png').convert('RGB');inow=Image.open(b/'frame-001.png').convert('RGB')
    assert io.size==inow.size
    exact=io.tobytes()==inow.tobytes()
    assert exact and old['commands']==new['commands'],(key,old,new)
   assert new['frame'] and new['rc']==0,(key,old,new)
   if key in ['tokens-400x2500','tokens-180x6000']:
    assert not old['frame'] and old['remainingDeadlineUs']>0 and old['malloc']>=0.95*old['mallocLimit'],(key,old,new)
   results.append(dict(fixture=key,old=old,new=new,exactPixels=exact))
   print('NATIVE_CUSTOM_TOKEN_PAIR',json.dumps(results[-1],sort_keys=True),flush=True)
 (dest/'native-token-pair.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
