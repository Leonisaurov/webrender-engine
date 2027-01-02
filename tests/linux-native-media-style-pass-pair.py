import http.server,json,pathlib,re,subprocess,sys,tempfile,threading
from PIL import Image
oldbin,oldbundle,newbin,newbundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def make(n,groups,rules):
 features=['(width >= 400px) and (resolution >= 1dppx)','(width < 400px) or (prefers-color-scheme: dark)','(any-pointer: coarse) and (hover: none)','not (prefers-reduced-motion: reduce)','(400px <= width < 1000px)','(orientation: portrait) or (display-mode: standalone)','(min-resolution: 2dppx)','(pointer: fine) and (color: 8)']
 css='html,body{margin:0}.item{display:block;width:160px;height:12px;background:#8cc}'+''.join('@media '+features[i%len(features)]+'{'+''.join('.item[data-i="'+str((i+j)%23)+'"]{padding-left:'+str(j%6)+'px;background-color:rgb('+str(i)+','+str(j)+',34)}' for j in range(rules))+'}' for i in range(groups))
 return ('<!doctype html><title>Repeated media groups</title><style>'+css+'</style><main>'+''.join('<div class="item" data-i="'+str(i%23)+'"></div>' for i in range(n))+'</main>').encode()
fixtures={'small':make(40,12,12),'medium':make(160,24,16),'large':make(300,40,20)}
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
 good=re.search(r'ENGINE_SUCCESS_MEMORY memory_used=(\d+) malloc=(\d+) malloc_limit=(\d+)',log)
 bad=re.search(r'ENGINE_FAILURE_LIMITS memory_used=(\d+) malloc=(\d+) malloc_limit=(\d+) deadline_remaining_us=(-?\d+)',log)
 assert mode and mode.group(1)=='trusted-bytecode',log[-500:]
 assert f or e,"Missing navigation terminal evidence"
 mem=good or bad
 assert mem and int(mem.group(3))==201326592
 return dict(frame=bool(f),commands=int(f.group(1)) if f else None,ms=int(f.group(2)) if f else None,error=e.group(1) if e else None,rc=p.returncode,malloc=int(mem.group(2)),remainingDeadlineUs=int(bad.group(4)) if bad else None)
results=[]
try:
 for key in fixtures:
  for iteration in range(2):
   with tempfile.TemporaryDirectory(prefix='aurora-media-pass-pair-') as p:
    p=pathlib.Path(p);a=p/'old';b=p/'new';a.mkdir();b.mkdir()
    if iteration==0:
     old=run(oldbin,oldbundle,key,a);new=run(newbin,newbundle,key,b)
    else:
     new=run(newbin,newbundle,key,b);old=run(oldbin,oldbundle,key,a)
    exact=None
    if old['frame'] and new['frame']:
     io=Image.open(a/'frame-001.png').convert('RGB');inow=Image.open(b/'frame-001.png').convert('RGB')
     assert io.size==inow.size
     exact=io.tobytes()==inow.tobytes()
     assert exact and old['commands']==new['commands'],(key,old,new)
    if key in ['small','medium']:assert old['frame'] and new['frame'] and exact,(key,old,new)
    assert new['frame'] and new['rc']==0,(key,old,new)
    results.append(dict(fixture=key,iteration=iteration,old=old,new=new,exactPixels=exact))
    print('NATIVE_MEDIA_STYLE_PASS_PAIR',json.dumps(results[-1],sort_keys=True),flush=True)
 (dest/'native-media-style-pass-pair.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
