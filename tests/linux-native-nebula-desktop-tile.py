"""Actual original native Nébula desktop resize: prior padded refusal vs tiled candidate.
Dark is explicit diagnostic HTML class only; unchanged site CSS and assets.
"""
import http.server, threading, subprocess, sys, pathlib, time, json, re, hashlib, mimetypes, os
base,candidate,bundle,out=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:5]);out.mkdir(parents=True,exist_ok=True)
root=pathlib.Path('public/target')
files=['index.html','styles.css','app.js','img/hero-dashboard.svg','img/showcase-analytics.svg','img/showcase-flows.svg','img/showcase-collab.svg','fonts/InterVariable.woff2','fonts/SpaceGroteskVariable.woff2']
assets={'/target/'+p:(root/p).read_bytes() for p in files};raw=assets['/target/index.html'];assert raw.count(b'<html lang="es">')==1
assets['/target/dark-diagnostic.html']=raw.replace(b'<html lang="es">',b'<html lang="es" class="theme-dark">',1)
hits=[]
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  hits.append(self.path)
  if self.path not in assets:self.send_error(404);return
  data=assets[self.path];mime=mimetypes.guess_type(self.path)[0] or 'application/octet-stream'
  if mime in ('text/html','text/css'):mime+='; charset=UTF-8'
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def pss(pid):
 try:return int(re.search(r'^Pss:\s+(\d+) kB$',pathlib.Path(f'/proc/{pid}/smaps_rollup').read_text(),re.M)[1])
 except (OSError,TypeError):return 0
report={'fixtureHashes':{name:hashlib.sha256(data).hexdigest() for name,data in assets.items()},'dark':'only root class inserted, not native theming capability'}
try:
 for theme,route in [('light','/target/index.html'),('dark-diagnostic','/target/dark-diagnostic.html')]:
  report[theme]={}
  for label,binary in [('prior',base),('candidate',candidate)]:
   d=out/(theme+'-'+label);d.mkdir();lp=d/'native.log';offset=len(hits);samples=[]
   p=subprocess.Popen([str(binary),str(bundle),origin+route,str(d),'--no-update-check'],stdout=lp.open('w'),stderr=subprocess.STDOUT,env={**os.environ,'GSK_RENDERER':'cairo'})
   def read():return lp.read_text(errors='replace')
   def wait(pattern,off=0,timeout=30):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
     samples.append(pss(p.pid));m=re.search(pattern,read()[off:],re.M)
     if m:return m
     if p.poll() is not None:raise AssertionError('browser exited '+read()[-5000:])
     time.sleep(.025)
    raise AssertionError('timeout '+pattern+' '+read()[-5000:])
   try:
    wait(r'^FRAME \d+ action=navigate .*?size=640x400')
    wait(r'^AREA \d+ \d+ \d+ \d+$')
    wid=xd('search','--name','^Aurora — ').splitlines()[-1];xd('windowfocus','--sync',wid)
    off=len(read());xd('windowsize','--sync',wid,1100,700)
    result=wait(r'^(FRAME \d+ action=resize .*?size=1100x700.*|ERROR action=resize .*)$',off)
    content=read()[off:]
    row={'resizeResult':result[1],'peakSampledPssKiB':max(samples,default=0),'hits':hits[offset:],'unsupported':re.findall(r'^Unsupported or malformed paint command (.*)$',content,re.M),'blurBudget':re.findall(r'^Native blur (.*budget.*)$',content,re.M)}
    report[theme][label]=row;print('NATIVE_NEBULA_DESKTOP',theme,label,json.dumps(row),flush=True)
    if label=='prior':
     assert result[1].startswith('ERROR') and 'Native blur padded surface budget width=1436 height=1036' in content,content[-5000:]
    else:
     assert not row['blurBudget'],'tiled blur still refused by scratch/work cap '+content[-5000:]
     row['desktopRendered']=result[1].startswith('FRAME')
     if not row['desktopRendered']:
      row['nextBlocker']=re.findall(r'^Native nested image admission refused (.*)$',content,re.M)
      assert row['nextBlocker'] and row['unsupported'],'unexpected desktop refusal '+content[-5000:]
      print('NATIVE_NEBULA_DESKTOP_NEXT_BLOCKER',theme,json.dumps(row['nextBlocker']),flush=True)
      continue
     assert not row['unsupported'],content[-5000:]
     frame=int(re.search(r'^FRAME (\d+)',result[1])[1]);assert (d/f'frame-{frame:03}.png').is_file()
     subprocess.run(['import','-window',wid,str(d/'desktop-real-window.png')],check=True,timeout=10)
     # A first real wheel event only. The independent whole-page agent owns
     # deeper nested snapshot diagnostics; never claim full scroll coverage.
     off=len(read());xd('mousemove','--window',wid,800,520,'click',5)
     scroll=wait(r'^(FRAME \d+ action=scroll .*|ERROR action=scroll .*)$',off,timeout=25)
     row['firstWheel']=scroll[1]
     print('NATIVE_NEBULA_FIRST_WHEEL',theme,scroll[1],flush=True)
   finally:
    if p.poll() is None:p.terminate();p.wait(timeout=10)
finally:
 server.shutdown();(out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
