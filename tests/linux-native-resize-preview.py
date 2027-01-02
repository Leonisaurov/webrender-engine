#!/usr/bin/env python3
"""Matched native viewport response, actual GTK/Openbox maximize; no remote content."""
import json,os,re,subprocess,sys,threading,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image,ImageChops
base,cand,basebundle,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:6]);out.mkdir(parents=True,exist_ok=True)
BG=(12,123,137)
def fixture(complexity):
 n=260 if complexity=='complex' else 4
 return ('<!doctype html><title>Resize '+complexity+'</title><style>html,body{margin:0;background:#0c7b89;color:#fff;font:14px sans-serif}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(142px,1fr));gap:6px;padding:8px 38px 42px 8px}article{background:#155b6b;padding:7px;border-radius:3px}h3,p{margin:2px}input{position:fixed;right:30px;bottom:30px;width:95px;height:30px;background:#fff;color:#000;border:1px solid #222;box-sizing:border-box}@media(min-width:1000px){article{padding:10px}}</style><section>'+''.join(f'<article><h3>Card {i:03d}</h3><p>Viewport geometry and wrapping remain responsive.</p></article>' for i in range(n))+'</section><input id="target" value="edit">').encode()
hits=[]
class H(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  path=self.path.strip('/')
  if path not in ('small','complex'):self.send_error(404);return
  hits.append(path);data=fixture(path)
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
server=ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}'
if '--serve' in sys.argv:
 print(url,flush=True)
 try:
  while True:time.sleep(1)
 finally:server.shutdown()
 sys.exit()
env={**os.environ,'GSK_RENDERER':'cairo','XDG_DATA_HOME':str(out/'data'),'XDG_CONFIG_HOME':str(out/'config')}
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'openbox.log').open('w'),stderr=subprocess.STDOUT,env=env);time.sleep(.5)
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def rows(log):return [(int(m[1]),m[2],int(m[3]),int(m[4]),int(m[5])) for m in re.finditer(r'^FRAME (\d+) action=(\w+) .*? size=(\d+)x(\d+) .*? ms=(\d+) ',log,re.M)]
def maximize(wid,on):
 subprocess.run(['wmctrl','-i','-r',hex(int(wid)), '-b',('add' if on else 'remove')+',maximized_vert,maximized_horz'],check=True,timeout=5)
def geom(wid):
 s=xd('getwindowgeometry','--shell',wid);d=dict(re.findall(r'^([A-Z]+)=(\d+)$',s,re.M));return int(d['WIDTH']),int(d['HEIGHT'])
def run(binary,label,complexity,storm=False):
 d=out/label;d.mkdir();lp=d/'browser.log';start_hits=len(hits)
 p=subprocess.Popen([str(binary),str(basebundle if binary==base else bundle),url+'/'+complexity,str(d),'--no-update-check'],stdout=lp.open('w'),stderr=subprocess.STDOUT,env=env)
 def log():return lp.read_text(errors='replace')
 def wait(fn,label,timeout=30):
  end=time.monotonic()+timeout
  while time.monotonic()<end:
   x=fn()
   if x:return x
   if p.poll() is not None:raise AssertionError('browser exited '+log()[-3000:])
   time.sleep(.015)
  raise AssertionError('timeout '+label+' '+log()[-4000:])
 def nframe():return max([x[0] for x in rows(log())],default=0)
 def getframe(n,w,h):return next((q for q in reversed(rows(log())) if q[0]>n and q[2:4]==(w,h) and q[1]=='resize'),None)
 def shot(name,w,h):
  file=d/(name+'.png')
  subprocess.run(['import','-window',wid,str(file)],check=True,timeout=5)
  im=Image.open(file).convert('RGB')
  return im.size==(w,h) and all(im.getpixel((w-x,h-y))==BG for x,y in [(8,8),(8,20),(20,8)]),file
 try:
  first=wait(lambda:next((q for q in rows(log()) if q[1]=='navigate' and q[2:4]==(640,400)),None),'initial')
  wid=xd('search','--name','^Aurora — Resize '+complexity+'$').splitlines()[-1];xd('windowactivate','--sync',wid);xd('mousemove','--window',wid,300,200)
  offset=len(log());n=nframe();t0=time.monotonic()
  if storm:
   for i in range(54):
    xd('windowsize','--sync',wid,660+i%42*8,430+i%25*10);time.sleep(.014)
   xd('windowsize','--sync',wid,1130,770);w,h=1130,770
  else:
   maximize(wid,True)
   w,h=wait(lambda:geom(wid) if geom(wid)[0]>640 and geom(wid)[1]>400 else None,'WM maximize')
  allocation=time.monotonic()
  first_cover=None;first_shot=None;cover_shot=None;settled=None
  end=time.monotonic()+30
  i=0
  while time.monotonic()<end:
   ok,file=shot(f'window-sample-{i:03}',w,h);i+=1
   if first_shot is None:first_shot=str(file)
   if ok and first_cover is None:first_cover=time.monotonic();cover_shot=str(file)
   final=getframe(n,w,h)
   if final and settled is None:settled=time.monotonic()
   if final and first_cover is not None:break
   time.sleep(.025)
  else:raise AssertionError('no full viewport/final frame '+log()[-3000:])
  final=wait(lambda:getframe(n,w,h),'settled frame');fp=d/f'frame-{final[0]:03}.png';wait(fp.exists,'final image')
  rec={'size':[w,h],'allocationAckMs':round((allocation-t0)*1000,1),'firstCoverMs':round((first_cover-allocation)*1000,1),'settledMs':round((settled-allocation)*1000,1),'workerFinalMs':final[4],'resizeFrames':sum(q[1]=='resize' and q[0]>n for q in rows(log())),'allocations':log()[offset:].count('RESIZE_ALLOCATION'),'queued':log()[offset:].count('RESIZE_QUEUED'),'coalesced':log()[offset:].count('RESIZE_COALESCED'),'previewDraws':re.findall(r'^GTK_VIEWPORT_DRAW size=(\d+x\d+) surface=(\d+x\d+) preview=(\d) elapsed_us=(\d+)$',log()[offset:],re.M),'burstAdmissions':re.findall(r'^RESIZE_BURST_ADMIT stage=(\w+) size=(\d+x\d+) time_us=(\d+) first_us=(\d+) latest_us=(\d+)(r'^RESIZE_WORK size=(\d+x\d+) engine_us=(\d+) replay_us=(\d+)$',log()[offset:],re.M),'final':str(fp),'firstWindow':first_shot,'coverWindow':cover_shot}
  assert len(hits)==start_hits+1,'unexpected document refetch on resize'
  if binary==cand and complexity=='complex' and not storm:
   # Return to normal size. A pointer attempt during the provisional viewport
   # is explicitly refused, not dispatched against a stale layout.
   off=len(log());old=nframe();maximize(wid,False)
   wait(lambda:'RESIZE_ALLOCATION' in log()[off:],'unmaximize allocation')
   xd('mousemove','--window',wid,300,200,'click',1)
   refused=wait(lambda:'RESIZE_PREVIEW_INPUT_REFUSED action=tap' in log()[off:] or getframe(old,640,400),'preview input state')
   rec['previewTapRefused']='RESIZE_PREVIEW_INPUT_REFUSED action=tap' in log()[off:]
   if rec['previewTapRefused']:assert not any(q[1]=='tap' for q in rows(log()[off:])),'provisional tap reached page'
   if os.environ.get('AURORA_INTEGRATED_CONTEXT')=='1':
    assert rec['previewTapRefused'],'no provisional input window'
    xd('mousemove','--window',wid,300,200,'click',3)
    wait(lambda:'RESIZE_PREVIEW_INPUT_REFUSED action=context-menu' in log()[off:],'provisional context refusal')
    assert 'WEB_CONTEXT_MENU' not in log()[off:],'stale context menu opened'
    rec['previewContextRefused']=True
   wait(lambda:getframe(old,640,400),'restore exact viewport')
   before=nframe();xd('mousemove','--window',wid,570,350,'click',1)
   state=wait(lambda:re.search(r'^FRAME (\d+) action=tap .*? input=(\{[^\n]+\})$',log(),re.M) if nframe()>before else None,'focused input')
   # Find latest tap after the known frame; earlier clicks must not match.
   current=wait(lambda:next((m for m in reversed(list(re.finditer(r'^FRAME (\d+) action=tap .*? input=(\{[^\n]+\})$',log(),re.M))) if int(m[1])>before),None),'actual tap')
   assert json.loads(current[2]).get('focusedId')=='target',current[2]
   before=nframe();xd('mousemove','--window',wid,300,200,'click',5);wait(lambda:any(q[0]>before and q[1]=='scroll' for q in rows(log())),'scroll after exact viewport')
   off=len(log());xd('key','ctrl+t');wait(lambda:'TAB_ACTIVATED id=2' in log()[off:],'new tab');xd('key','ctrl+Tab');wait(lambda:'TAB_ACTIVATED id=1' in log()[off:],'return tab')
   rec['exactInputScrollTab']=True
  print('NATIVE_RESIZE_CASE',label,json.dumps(rec),flush=True)
  return rec
 finally:
  p.terminate()
  try:p.wait(timeout=8)
  except subprocess.TimeoutExpired:p.kill();p.wait()
if '--oversize' in sys.argv:
 d=out/'oversize';d.mkdir();lp=d/'browser.log';p=subprocess.Popen([str(cand),str(bundle),url+'/small',str(d),'--no-update-check'],stdout=lp.open('w'),stderr=subprocess.STDOUT,env=env)
 try:
  def wait_text(pattern,timeout=20):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    m=re.search(pattern,lp.read_text(errors='replace'),re.M)
    if m:return m
    time.sleep(.025)
   raise AssertionError('oversize timeout '+pattern)
  wait_text(r'^FRAME \d+ action=navigate .*size=640x400')
  wid=xd('search','--name','^Aurora — Resize small$').splitlines()[-1];xd('windowactivate','--sync',wid);maximize(wid,True)
  over=wait_text(r'^RESIZE_UNSUPPORTED size=(\d+)x(\d+) max=2048');assert int(over[1])>2048 or int(over[2])>2048
  time.sleep(.15);subprocess.run(['import','-window',wid,str(d/'unsupported-window.png')],check=True,timeout=5)
  assert all(q[2]<=2048 and q[3]<=2048 for q in rows(lp.read_text(errors='replace')))
  maximize(wid,False);time.sleep(.4);assert geom(wid)==(640,400),geom(wid)
  subprocess.run(['import','-window',wid,str(d/'restored-window.png')],check=True,timeout=5)
  print('OVERSIZE_GUARD_OBSERVED',over[0],flush=True)
 finally:
  p.terminate();p.wait(timeout=8);server.shutdown();wm.terminate();wm.wait(timeout=8)
 sys.exit()
try:
 report={}
 for complexity in ('small','complex'):
  a=run(base,'baseline-'+complexity,complexity);b=run(cand,'candidate-'+complexity,complexity)
  report[complexity]={'baseline':a,'candidate':b};assert a['size']==b['size'];assert ImageChops.difference(Image.open(a['final']).convert('RGB'),Image.open(b['final']).convert('RGB')).getbbox() is None,'final pixel drift'
 a=run(base,'baseline-storm','complex',True);b=run(cand,'candidate-storm','complex',True);report['storm']={'baseline':a,'candidate':b}
 assert ImageChops.difference(Image.open(a['final']).convert('RGB'),Image.open(b['final']).convert('RGB')).getbbox() is None,'storm final pixel drift'
 assert b['resizeFrames']<=a['resizeFrames'],'candidate increased expensive viewport frames'
 # A burst has a maximum of two expensive admissions (first and final), even
 # if the owner finishes a prior result while GTK is still allocating.
 times=b['allocationTimesUs'];assert len(times)>=45,'missing actual physical allocations'
 gaps=[y-x for x,y in zip(times,times[1:])];burst_count=1+sum(g>=120000 for g in gaps)
 stages=b['burstAdmissions'];assert stages and len(stages)<=2*burst_count,(burst_count,stages)
 assert b['resizeFrames']<=2*burst_count,(burst_count,b['resizeFrames'])
 report['storm']['candidate']['observedBurstCount']=burst_count
 report['storm']['candidate']['maxAllocationGapUs']=max(gaps,default=0)
 report['storm']['candidate']['admissionDelaysUs']=[int(t)-int(first if stage=='first' else latest) for stage,size,t,first,latest in stages if stage in ('first','final')]
 assert all(stage in ('first','final') for stage,*_ in stages),'unexpected input barrier during resize-only storm'
 assert any(x[2]=='1' for x in report['complex']['candidate']['previewDraws']),'no genuine GTK preview callback'
 assert any(x[2]=='0' and x[0]==x[1] for x in report['complex']['candidate']['previewDraws']),'no final exact GTK draw'
 (out/'report.json').write_text(json.dumps(report,indent=2));print('NATIVE_VIEWPORT_RESPONSE',json.dumps(report),flush=True)
finally:
 server.shutdown();wm.terminate();wm.wait(timeout=8)
,log()[offset:],re.M),'burstReplacements':log()[offset:].count('RESIZE_BURST_REPLACE'),'allocationTimesUs':[int(t) for t in re.findall(r'^RESIZE_ALLOCATION .* time_us=(\d+)(r'^RESIZE_WORK size=(\d+x\d+) engine_us=(\d+) replay_us=(\d+)$',log()[offset:],re.M),'final':str(fp),'firstWindow':first_shot,'coverWindow':cover_shot}
  assert len(hits)==start_hits+1,'unexpected document refetch on resize'
  if binary==cand and complexity=='complex' and not storm:
   # Return to normal size. A pointer attempt during the provisional viewport
   # is explicitly refused, not dispatched against a stale layout.
   off=len(log());old=nframe();maximize(wid,False)
   wait(lambda:'RESIZE_ALLOCATION' in log()[off:],'unmaximize allocation')
   xd('mousemove','--window',wid,300,200,'click',1)
   refused=wait(lambda:'RESIZE_PREVIEW_INPUT_REFUSED action=tap' in log()[off:] or getframe(old,640,400),'preview input state')
   rec['previewTapRefused']='RESIZE_PREVIEW_INPUT_REFUSED action=tap' in log()[off:]
   if rec['previewTapRefused']:assert not any(q[1]=='tap' for q in rows(log()[off:])),'provisional tap reached page'
   if os.environ.get('AURORA_INTEGRATED_CONTEXT')=='1':
    assert rec['previewTapRefused'],'no provisional input window'
    xd('mousemove','--window',wid,300,200,'click',3)
    wait(lambda:'RESIZE_PREVIEW_INPUT_REFUSED action=context-menu' in log()[off:],'provisional context refusal')
    assert 'WEB_CONTEXT_MENU' not in log()[off:],'stale context menu opened'
    rec['previewContextRefused']=True
   wait(lambda:getframe(old,640,400),'restore exact viewport')
   before=nframe();xd('mousemove','--window',wid,570,350,'click',1)
   state=wait(lambda:re.search(r'^FRAME (\d+) action=tap .*? input=(\{[^\n]+\})$',log(),re.M) if nframe()>before else None,'focused input')
   # Find latest tap after the known frame; earlier clicks must not match.
   current=wait(lambda:next((m for m in reversed(list(re.finditer(r'^FRAME (\d+) action=tap .*? input=(\{[^\n]+\})$',log(),re.M))) if int(m[1])>before),None),'actual tap')
   assert json.loads(current[2]).get('focusedId')=='target',current[2]
   before=nframe();xd('mousemove','--window',wid,300,200,'click',5);wait(lambda:any(q[0]>before and q[1]=='scroll' for q in rows(log())),'scroll after exact viewport')
   off=len(log());xd('key','ctrl+t');wait(lambda:'TAB_ACTIVATED id=2' in log()[off:],'new tab');xd('key','ctrl+Tab');wait(lambda:'TAB_ACTIVATED id=1' in log()[off:],'return tab')
   rec['exactInputScrollTab']=True
  print('NATIVE_RESIZE_CASE',label,json.dumps(rec),flush=True)
  return rec
 finally:
  p.terminate()
  try:p.wait(timeout=8)
  except subprocess.TimeoutExpired:p.kill();p.wait()
if '--oversize' in sys.argv:
 d=out/'oversize';d.mkdir();lp=d/'browser.log';p=subprocess.Popen([str(cand),str(bundle),url+'/small',str(d),'--no-update-check'],stdout=lp.open('w'),stderr=subprocess.STDOUT,env=env)
 try:
  def wait_text(pattern,timeout=20):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    m=re.search(pattern,lp.read_text(errors='replace'),re.M)
    if m:return m
    time.sleep(.025)
   raise AssertionError('oversize timeout '+pattern)
  wait_text(r'^FRAME \d+ action=navigate .*size=640x400')
  wid=xd('search','--name','^Aurora — Resize small$').splitlines()[-1];xd('windowactivate','--sync',wid);maximize(wid,True)
  over=wait_text(r'^RESIZE_UNSUPPORTED size=(\d+)x(\d+) max=2048');assert int(over[1])>2048 or int(over[2])>2048
  time.sleep(.15);subprocess.run(['import','-window',wid,str(d/'unsupported-window.png')],check=True,timeout=5)
  assert all(q[2]<=2048 and q[3]<=2048 for q in rows(lp.read_text(errors='replace')))
  maximize(wid,False);time.sleep(.4);assert geom(wid)==(640,400),geom(wid)
  subprocess.run(['import','-window',wid,str(d/'restored-window.png')],check=True,timeout=5)
  print('OVERSIZE_GUARD_OBSERVED',over[0],flush=True)
 finally:
  p.terminate();p.wait(timeout=8);server.shutdown();wm.terminate();wm.wait(timeout=8)
 sys.exit()
try:
 report={}
 for complexity in ('small','complex'):
  a=run(base,'baseline-'+complexity,complexity);b=run(cand,'candidate-'+complexity,complexity)
  report[complexity]={'baseline':a,'candidate':b};assert a['size']==b['size'];assert ImageChops.difference(Image.open(a['final']).convert('RGB'),Image.open(b['final']).convert('RGB')).getbbox() is None,'final pixel drift'
 a=run(base,'baseline-storm','complex',True);b=run(cand,'candidate-storm','complex',True);report['storm']={'baseline':a,'candidate':b}
 assert ImageChops.difference(Image.open(a['final']).convert('RGB'),Image.open(b['final']).convert('RGB')).getbbox() is None,'storm final pixel drift'
 assert b['resizeFrames']<=a['resizeFrames'],'candidate increased expensive viewport frames'
 assert any(x[2]=='1' for x in report['complex']['candidate']['previewDraws']),'no genuine GTK preview callback'
 assert any(x[2]=='0' and x[0]==x[1] for x in report['complex']['candidate']['previewDraws']),'no final exact GTK draw'
 (out/'report.json').write_text(json.dumps(report,indent=2));print('NATIVE_VIEWPORT_RESPONSE',json.dumps(report),flush=True)
finally:
 server.shutdown();wm.terminate();wm.wait(timeout=8)
,log()[offset:],re.M)],'workerStages':re.findall(r'^RESIZE_WORK size=(\d+x\d+) engine_us=(\d+) replay_us=(\d+)$',log()[offset:],re.M),'final':str(fp),'firstWindow':first_shot,'coverWindow':cover_shot}
  assert len(hits)==start_hits+1,'unexpected document refetch on resize'
  if binary==cand and complexity=='complex' and not storm:
   # Return to normal size. A pointer attempt during the provisional viewport
   # is explicitly refused, not dispatched against a stale layout.
   off=len(log());old=nframe();maximize(wid,False)
   wait(lambda:'RESIZE_ALLOCATION' in log()[off:],'unmaximize allocation')
   xd('mousemove','--window',wid,300,200,'click',1)
   refused=wait(lambda:'RESIZE_PREVIEW_INPUT_REFUSED action=tap' in log()[off:] or getframe(old,640,400),'preview input state')
   rec['previewTapRefused']='RESIZE_PREVIEW_INPUT_REFUSED action=tap' in log()[off:]
   if rec['previewTapRefused']:assert not any(q[1]=='tap' for q in rows(log()[off:])),'provisional tap reached page'
   if os.environ.get('AURORA_INTEGRATED_CONTEXT')=='1':
    assert rec['previewTapRefused'],'no provisional input window'
    xd('mousemove','--window',wid,300,200,'click',3)
    wait(lambda:'RESIZE_PREVIEW_INPUT_REFUSED action=context-menu' in log()[off:],'provisional context refusal')
    assert 'WEB_CONTEXT_MENU' not in log()[off:],'stale context menu opened'
    rec['previewContextRefused']=True
   wait(lambda:getframe(old,640,400),'restore exact viewport')
   before=nframe();xd('mousemove','--window',wid,570,350,'click',1)
   state=wait(lambda:re.search(r'^FRAME (\d+) action=tap .*? input=(\{[^\n]+\})$',log(),re.M) if nframe()>before else None,'focused input')
   # Find latest tap after the known frame; earlier clicks must not match.
   current=wait(lambda:next((m for m in reversed(list(re.finditer(r'^FRAME (\d+) action=tap .*? input=(\{[^\n]+\})$',log(),re.M))) if int(m[1])>before),None),'actual tap')
   assert json.loads(current[2]).get('focusedId')=='target',current[2]
   before=nframe();xd('mousemove','--window',wid,300,200,'click',5);wait(lambda:any(q[0]>before and q[1]=='scroll' for q in rows(log())),'scroll after exact viewport')
   off=len(log());xd('key','ctrl+t');wait(lambda:'TAB_ACTIVATED id=2' in log()[off:],'new tab');xd('key','ctrl+Tab');wait(lambda:'TAB_ACTIVATED id=1' in log()[off:],'return tab')
   rec['exactInputScrollTab']=True
  print('NATIVE_RESIZE_CASE',label,json.dumps(rec),flush=True)
  return rec
 finally:
  p.terminate()
  try:p.wait(timeout=8)
  except subprocess.TimeoutExpired:p.kill();p.wait()
if '--oversize' in sys.argv:
 d=out/'oversize';d.mkdir();lp=d/'browser.log';p=subprocess.Popen([str(cand),str(bundle),url+'/small',str(d),'--no-update-check'],stdout=lp.open('w'),stderr=subprocess.STDOUT,env=env)
 try:
  def wait_text(pattern,timeout=20):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    m=re.search(pattern,lp.read_text(errors='replace'),re.M)
    if m:return m
    time.sleep(.025)
   raise AssertionError('oversize timeout '+pattern)
  wait_text(r'^FRAME \d+ action=navigate .*size=640x400')
  wid=xd('search','--name','^Aurora — Resize small$').splitlines()[-1];xd('windowactivate','--sync',wid);maximize(wid,True)
  over=wait_text(r'^RESIZE_UNSUPPORTED size=(\d+)x(\d+) max=2048');assert int(over[1])>2048 or int(over[2])>2048
  time.sleep(.15);subprocess.run(['import','-window',wid,str(d/'unsupported-window.png')],check=True,timeout=5)
  assert all(q[2]<=2048 and q[3]<=2048 for q in rows(lp.read_text(errors='replace')))
  maximize(wid,False);time.sleep(.4);assert geom(wid)==(640,400),geom(wid)
  subprocess.run(['import','-window',wid,str(d/'restored-window.png')],check=True,timeout=5)
  print('OVERSIZE_GUARD_OBSERVED',over[0],flush=True)
 finally:
  p.terminate();p.wait(timeout=8);server.shutdown();wm.terminate();wm.wait(timeout=8)
 sys.exit()
try:
 report={}
 for complexity in ('small','complex'):
  a=run(base,'baseline-'+complexity,complexity);b=run(cand,'candidate-'+complexity,complexity)
  report[complexity]={'baseline':a,'candidate':b};assert a['size']==b['size'];assert ImageChops.difference(Image.open(a['final']).convert('RGB'),Image.open(b['final']).convert('RGB')).getbbox() is None,'final pixel drift'
 a=run(base,'baseline-storm','complex',True);b=run(cand,'candidate-storm','complex',True);report['storm']={'baseline':a,'candidate':b}
 assert ImageChops.difference(Image.open(a['final']).convert('RGB'),Image.open(b['final']).convert('RGB')).getbbox() is None,'storm final pixel drift'
 assert b['resizeFrames']<=a['resizeFrames'],'candidate increased expensive viewport frames'
 assert any(x[2]=='1' for x in report['complex']['candidate']['previewDraws']),'no genuine GTK preview callback'
 assert any(x[2]=='0' and x[0]==x[1] for x in report['complex']['candidate']['previewDraws']),'no final exact GTK draw'
 (out/'report.json').write_text(json.dumps(report,indent=2));print('NATIVE_VIEWPORT_RESPONSE',json.dumps(report),flush=True)
finally:
 server.shutdown();wm.terminate();wm.wait(timeout=8)
