"""Observe authentic unchanged local Nébula in exact native Linux builds.
No external network, no scripts: only fixed checked-out assets served.
"""
import http.server, threading, subprocess, sys, pathlib, time, json, re, hashlib, mimetypes, os
candidate,candidatebundle,out=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
root=pathlib.Path('public/target')
files=['index.html','styles.css','img/hero-dashboard.svg','img/showcase-analytics.svg','img/showcase-flows.svg','img/showcase-collab.svg','fonts/InterVariable.woff2','fonts/SpaceGroteskVariable.woff2']
assets={'/target/'+p:(root/p).read_bytes() for p in files};hits=[]
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  hits.append(self.path)
  if self.path not in assets:self.send_error(404);return
  data=assets[self.path];mime=mimetypes.guess_type(self.path)[0] or 'application/octet-stream'
  if mime in ('text/html','text/css'):mime+='; charset=UTF-8'
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/target/index.html'
report={'fixtureHashes':{name:hashlib.sha256(data).hexdigest() for name,data in assets.items()}}
try:
 for label,binary,bundle in [('candidate',candidate,candidatebundle)]:
  d=out/label;d.mkdir();log=d/'native.log';offset=len(hits)
  with log.open('w') as f:
   p=subprocess.Popen([str(binary),str(bundle),url,str(d),'--smoke','--no-update-check'],stdout=f,stderr=subprocess.STDOUT,env={**os.environ,'GSK_RENDERER':'cairo'})
   start=time.monotonic()
   while p.poll() is None:
    contents=log.read_text(errors='replace')
    # The normal browser reports the real unsupported command before its
    # smoke deadline. Terminate only the isolated test process once observed.
    if re.search(r'^ERROR action=navigate Unsupported paint list',contents,re.M):
     p.terminate();p.wait(timeout=10);break
    if time.monotonic()-start>40:p.kill();p.wait();raise RuntimeError('observation timeout')
    time.sleep(.03)
  contents=log.read_text(errors='replace')
  rows=re.findall(r'^FRAME (\d+) action=navigate .*? size=(\S+)',contents,re.M)
  errors=re.findall(r'^ERROR action=navigate (.*)$',contents,re.M)
  unsupported=re.findall(r'^Unsupported or malformed paint command (.*)$',contents,re.M)
  report[label]={'exit':p.returncode,'frames':rows,'errors':errors,'unsupported':unsupported,'hits':hits[offset:]}
  assert rows and p.returncode==0 and not errors and not unsupported,'original fixture failed actual native render '+contents[-5000:]
  assert any('GTK_NATIVE_DRAW' in line for line in contents.splitlines()),'no actual native window draw'
  assert 'GTK_WIDGET_CAPTURE' in contents and (d/'gtk-widget.png').is_file(),'no actual GTK capture'
  assert rows[0][1]=='640x400' and (d/'frame-001.png').is_file()
  diag=re.search(r'^PAGE_DIAGNOSTICS (.*)$',contents,re.M);assert diag,'missing actual page diagnostics'
  module=json.loads(diag[1])['getModuleDiagnostics'];assert module['scriptEvaluations']==module['moduleEvaluations']==0
  assert all(h in assets for h in hits[offset:]),'fixture unexpectedly requested unallowlisted path'
  report[label]['scriptEvaluations']=module['scriptEvaluations'];report[label]['moduleEvaluations']=module['moduleEvaluations']
  print('NATIVE_ORIGINAL_NEBULA',label,json.dumps(report[label]),flush=True)
finally:
 server.shutdown();(out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
