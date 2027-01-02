import http.server,json,pathlib,re,subprocess,sys,tempfile,threading
from PIL import Image
oldbin,oldbundle,newbin,newbundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def make_html(n):
 return ('<!doctype html><title>Parser comparison</title><style>html,body{margin:0}header{width:640px;height:120px;background:#8dcc88}section{display:none}</style><header><h1>Parser check</h1></header><section>'+('<div><span>x</span></div>'*n)+'</section>').encode()
fixtures={str(n):make_html(n) for n in [100,1200,6000]}
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  d=fixtures.get(self.path.strip('/'),fixtures['100']);self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(d)));self.end_headers();self.wfile.write(d)
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
def run(binary,bundle,n,tmp):
 p=subprocess.run([binary,bundle,f'http://127.0.0.1:{server.server_port}/{n}','--no-update-check','--smoke','--evidence-dir',str(tmp)],capture_output=True,text=True,timeout=40)
 log=p.stdout+p.stderr
 f=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
 e=re.search(r'^ERROR action=navigate ([^\n]{0,180})$',log,re.M)
 mode=re.search(r'BUNDLE_EVAL mode=([^ ]+)',log)
 assert mode and mode.group(1)=='trusted-bytecode',log[-500:]
 assert f or e,"Missing navigation terminal evidence"
 return dict(frame=bool(f),commands=int(f.group(1)) if f else None,ms=int(f.group(2)) if f else None,error=e.group(1) if e else None,rc=p.returncode)
results=[]
try:
 for n in fixtures:
  with tempfile.TemporaryDirectory(prefix='aurora-parser-pair-') as p:
   p=pathlib.Path(p);a=p/'old';b=p/'new';a.mkdir();b.mkdir()
   old=run(oldbin,oldbundle,n,a);new=run(newbin,newbundle,n,b)
   exact=None
   if old['frame'] and new['frame']:
    io=Image.open(a/'frame-001.png').convert('RGB');inow=Image.open(b/'frame-001.png').convert('RGB')
    assert io.size==inow.size
    exact=io.tobytes()==inow.tobytes()
    assert exact and old['commands']==new['commands'],(n,old,new)
   if n in ['100','1200']:
    assert old['frame'] and new['frame'] and exact,(n,old,new)
   results.append(dict(nodesPerSection=int(n),old=old,new=new,exactPixels=exact))
   print('NATIVE_PARSER_PAIR',json.dumps(results[-1],sort_keys=True),flush=True)
 (dest/'native-parser-pair.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
