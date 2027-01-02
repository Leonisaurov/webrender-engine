import http.server, json, os, pathlib, re, subprocess, sys, threading, tempfile
binary,bundle,out=sys.argv[1:]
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
results={}
try:
 for key,(cards,rules) in fixtures.items():
  with tempfile.TemporaryDirectory(prefix='aurora-profile-') as tmp:
   url=f'http://127.0.0.1:{server.server_port}/{key}'
   p=subprocess.run([binary,bundle,url,'--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=35)
   log=p.stdout+p.stderr
   profile=re.search(r'NATIVE_STYLE_PROFILE (\{[^\n]+\})',log)
   frame=re.search(r'FRAME \d+ action=navigate .*? ms=(\d+)',log)
   error=re.search(r'ERROR action=navigate ([^\n]{0,180})',log)
   report={'cards':cards,'utilityRules':rules,'returncode':p.returncode,'frameMs':int(frame.group(1)) if frame else None,'profile':json.loads(profile.group(1)) if profile else None,'error':error.group(1) if error else None}
   results[key]=report; print('NATIVE_STYLE_PROFILE_RESULT',key,json.dumps(report,sort_keys=True),flush=True)
 (dest/'profile.json').write_text(json.dumps(results,indent=2))
 assert results['small']['profile'] and results['small']['frameMs'] is not None
finally:server.shutdown()
