#!/usr/bin/env python3
"""Actual original local Nébula native GTK scroll/controls, pinned bytes, no external traffic."""
import http.server,threading,subprocess,sys,pathlib,time,json,re,hashlib,mimetypes,os,shutil,collections
from PIL import Image
binary,bundle,out=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
root=pathlib.Path('public/target')
files=['index.html','styles.css','app.js','img/hero-dashboard.svg','img/showcase-analytics.svg','img/showcase-flows.svg','img/showcase-collab.svg','fonts/InterVariable.woff2','fonts/SpaceGroteskVariable.woff2']
assets={'/target/'+p:(root/p).read_bytes() for p in files}
assert assets['/target/index.html'].count(b'<html lang="es">')==1
assets['/target/dark-diagnostic.html']=assets['/target/index.html'].replace(b'<html lang="es">',b'<html lang="es" class="theme-dark">')
# Separate synthetic media probe identifies native guest media state; never presented as Nébula.
assets['/target/media-diagnostic.html']=b'<!doctype html><title>Native media probe</title><style>html,body{background:white;color:black}#d{display:none}@media(prefers-color-scheme:dark){html,body{background:#101018;color:white}#l{display:none}#d{display:block}}</style><h1 id=l>GUEST MEDIA LIGHT</h1><h1 id=d>GUEST MEDIA DARK</h1>'
hits=[]
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  hits.append(self.path);key=self.path.split('?',1)[0]
  if key not in assets:self.send_error(404);return
  data=assets[key];mime=mimetypes.guess_type(key)[0] or 'application/octet-stream'
  if mime in ('text/html','text/css','text/javascript','application/javascript'):mime+='; charset=UTF-8'
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(data)
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
report={'fixtureHashes':{p:hashlib.sha256(b).hexdigest() for p,b in assets.items()},'originalAssets':files,'darkVariant':'only html class=theme-dark; script not executed; authored label remains Claro','native':[],'mediaProbe':[]}
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True,timeout=12).strip()
class Native:
 def __init__(self,label,url,w,h,theme='Adwaita'):
  self.d=out/label;self.d.mkdir();self.log=self.d/'native.log';self.w=w;self.h=h;self.url=url;self.keep=set();self.startHits=len(hits);self.peakPssKiB=0
  self.p=subprocess.Popen([str(binary),str(bundle),url,str(self.d),'--no-update-check'],stdout=self.log.open('w'),stderr=subprocess.STDOUT,env={**os.environ,'GSK_RENDERER':'cairo','GTK_THEME':theme})
 def start(self):
  w,h=self.w,self.h
  self.wait(lambda:self.latest('navigate'),'native initial navigation',45)
  self.wid=xd('search','--name','^Aurora — ').splitlines()[-1];xd('windowfocus','--sync',self.wid)
  if (w,h)!=(640,400):
   before=self.count();xd('windowsize','--sync',self.wid,w,h)
   self.wait(lambda:next((f for f in reversed(self.frames()) if int(f[0])>before and f[1]=='resize' and (int(f[3]),int(f[4]))==(w,h)),None),'exact native desktop resize',40)
  self.wait(lambda:self.area() and self.area()[2:]==(w,h),'actual native content viewport',15)
  self.settle()
 def logs(self):return self.log.read_text(errors='replace')
 def frames(self):return re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',self.logs(),re.M)
 def count(self):return max((int(f[0]) for f in self.frames()),default=0)
 def latest(self,action=None,after=0):return next((f for f in reversed(self.frames()) if int(f[0])>after and (action is None or f[1]==action)),None)
 def area(self):
  # AREA is emitted only on the first real GTK draw. Later dimensions
  # come from production GTK DrawingArea::resize -> RESIZE_QUEUED/COALESCED
  # and are independently cross-checked against the live X11 window.
  logs=self.logs();a=re.findall(r'^AREA (\d+) (\d+) (\d+) (\d+)
 def wait(self,fn,label,timeout=20):
  until=time.monotonic()+timeout
  while time.monotonic()<until:
   try:
    pss=re.search(r'^Pss:\s+(\d+) kB   if v:return v
   if self.p.poll() is not None:raise RuntimeError('native process exited '+label)
   if re.search(r'^ERROR action=(navigate|scroll|resize) Unsupported paint list',self.logs(),re.M):raise RuntimeError('native paint failure '+label+' '+self.logs()[-2000:])
   time.sleep(.08)
  raise RuntimeError('timeout '+label+' '+self.logs()[-1500:])
 def settle(self):
  last=self.count();stable=time.monotonic()
  for _ in range(150):
   time.sleep(.1);n=self.count()
   if n!=last:last=n;stable=time.monotonic()
   if time.monotonic()-stable>.5:return
  raise RuntimeError('native frames never settled')
 def frame_paths(self,f):
  n=int(f[0]);return self.d/f'frame-{n:03}.json',self.d/f'frame-{n:03}.png'
 def rows(self,f):
  j,p=self.frame_paths(f);self.wait(lambda:j.exists() and p.exists(),'actual frame files',10);return json.loads(j.read_text())
 def scroll_offset(self,f,at_top=False):
  rows=self.rows(f)
  # Native painter applies root translation (-scrollX,-scrollY) before the
  # root stacking context. Recorder text/rect/image immediate commands
  # retain the exact matrix. Fixed/sticky chrome may remain at zero.
  hist=collections.Counter()
  for c in rows:
   t=c.get('transform')
   if c.get('op') in ('text','rect','image') and isinstance(t,list) and len(t)==6 and all(abs(t[i]-[1,0,0,1,0][i])<1e-7 for i in range(5)):
    y=t[5]
    if isinstance(y,(int,float)) and y<=0:hist[round(-y,5)]+=1
  nonzero=[(y,n) for y,n in hist.most_common() if y>0]
  if at_top:
   return {'y':0,'method':'fresh navigation or verified return','matrixCandidates':hist.most_common(10),'confidence':'top' if hist.get(0,0)>1 else 'unmatched'}
  if not nonzero:return {'y':0,'method':'unit-root matrix','matrixCandidates':hist.most_common(10),'confidence':'zero-candidate' if hist.get(0,0)>1 else 'unmatched'}
  y,n=nonzero[0]
  return {'y':y,'method':'dominant nonfixed unit root matrix','matrixCandidates':hist.most_common(10),'confidence':'matrix' if n>=3 and (len(nonzero)==1 or n>nonzero[1][1]) else 'ambiguous'}
 def capture(self,name,at_top=False):
  self.settle();f=self.latest();j,p=self.frame_paths(f);rows=self.rows(f);scroll=self.scroll_offset(f,at_top)
  self.keep.update([j.name,p.name])
  dest=self.d/(name+'-native.png');shutil.copy2(p,dest)
  assert Image.open(p).size==(self.w,self.h),'committed native raster viewport mismatch'
  # Whole window is useful user-visible evidence; comparison uses the real
  # exact engine viewport raster, never a hand-cropped/estimated viewport.
  subprocess.run(['import','-window',self.wid,str(self.d/(name+'-gtk.png'))],check=True,timeout=10)
  whole=Image.open(self.d/(name+'-gtk.png'))
  ax,ay,aw,ah=self.area()
  assert whole.size==(ax+aw,ay+ah) and (aw,ah)==(self.w,self.h),'actual GTK/X11 capture dimensions mismatch'
  texts=[str(c.get('text','')) for c in rows if c.get('op')=='text']
  return {'name':name,'frame':int(f[0]),'action':f[1],'size':[int(f[3]),int(f[4])],'commands':int(f[5]),'requests':int(f[6]),'images':int(f[7]),'ms':int(f[10]),'scroll':scroll,'visibleText':texts[:220],'opCounts':dict(collections.Counter(c.get('op') for c in rows)),'nativePNG':str(dest.relative_to(out))}
 def wheel(self,direction,count):
  x,y,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click','--repeat',count,'--delay',45,5 if direction>0 else 4)
  self.wait(lambda:len([f for f in self.frames() if int(f[0])>before and f[1]=='scroll'])>=count,'all physical wheel frames',45);self.settle()
 def move_to(self,target):
  # Physical 80px discrete wheel pulses, with actual observed frame transforms
  # and bounded batches so queue pressure cannot silently simulate scroll.
  for _ in range(35):
   f=self.latest();y=self.scroll_offset(f)['y']
   if abs(y-target)<=79:return
   d=1 if target>y else -1;n=max(1,min(6,int(abs(target-y)/80)))
   self.wheel(d,n);new=self.scroll_offset(self.latest())['y']
   if new==y:return
  raise RuntimeError('bounded target scroll exhausted')
 def click_at(self,x,y,label):
  ax,ay,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,ax+int(x),ay+int(y),'click',1)
  try:self.wait(lambda:self.latest('tap',before),'native physical '+label+' tap',8)
  except RuntimeError:pass
  self.settle()
  return self.capture('interaction-'+label)
 def locate_text(self,marker):
  for c in self.rows(self.latest()):
   if c.get('op')=='text' and marker in str(c.get('text','')):
    t=c.get('transform',[1,0,0,1,0,0]);x=c.get('x',0);y=c.get('y',0)
    xx=t[0]*x+t[2]*y+t[4];yy=t[1]*x+t[3]*y+t[5]-c.get('fontSize',16)/3
    if 0<=xx<self.w and 0<=yy<self.h:return xx+3,yy
  return None
 def close(self):
  if self.p.poll() is None:self.p.terminate()
  try:self.p.wait(timeout=10)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
  # Retain selected actual frames and all logs; discard repetitive intermediate
  # reproducible evidence frames only, keeping screenshot names and report.
  for p in self.d.glob('frame-*'):
   if p.name not in self.keep:p.unlink()
try:
 for theme in ['Adwaita','Adwaita:dark']:
  n=None
  try:
   n=Native('media-'+theme.replace(':','-'),base+'/target/media-diagnostic.html',640,400,theme);n.start()
   ev=n.capture('media-top',True);report['mediaProbe'].append({'gtkThemeEnv':theme,'evidence':ev})
  finally:
   if n:n.close()
 for mode in ['light','dark-diagnostic']:
  for w,h in [(640,400),(1100,700)]:
   n=None;label=f'{mode}-{w}x{h}';states=[];interactions=[];error=None
   try:
    url=base+'/target/'+('index.html' if mode=='light' else 'dark-diagnostic.html')
    n=Native(label,url,w,h);n.start()
    top=n.capture('top',True);states.append(top)
    # Near top, multiple midpoints and below-fold. Exact physical checkpoints
    # are chosen by observed root matrices, not reference document estimates.
    for index,target in enumerate([800,1600,2800,4400,6000,8000]):
     n.move_to(target);ev=n.capture(f'scroll-{index+1:02}')
     if states[-1]['scroll']['y']==ev['scroll']['y']:
      ev['reachedBottomByNoProgress']=True;states.append(ev);break
     states.append(ev)
    # Continue physical wheel batches until actual native offset clamps, bounded.
    for attempt in range(30):
     before=n.scroll_offset(n.latest())['y'];n.wheel(1,6);after=n.scroll_offset(n.latest())['y']
     if after==before:
      ev=n.capture('bottom');ev['reachedBottomByNoProgress']=True;states.append(ev);break
    else:states.append(n.capture('lower-bounded-not-bottom'))
    n.move_to(0);back=n.capture('back-top');back['returnedTopObserved']=back['scroll']['y']==0
    back['sameAsTopPNG']=hashlib.sha256((out/back['nativePNG']).read_bytes()).digest()==hashlib.sha256((out/top['nativePNG']).read_bytes()).digest()
    states.append(back)
    # Real website control taps after uncontaminated visual screenshots.
    if mode=='light':
     point=n.locate_text('Claro')
     if point:interactions.append(n.click_at(*point,'theme-toggle'))
     if w<900:interactions.append(n.click_at(w-42,32,'mobile-menu'))
     point=n.locate_text('Ver demo')
     if point:interactions.append(n.click_at(*point,'demo-modal'))
     point=n.locate_text('Empezar gratis')
     if point:interactions.append(n.click_at(*point,'local-contact-anchor'))
     for marker,name in [('Herramientas','tabs-tools'),('¿Cuánto tarda','faq-first'),('Anual','pricing-yearly')]:
      state=next((st for st in states if any(marker in text for text in st['visibleText'])),None)
      if state:
       n.move_to(state['scroll']['y']);point=n.locate_text(marker)
       if point:interactions.append(n.click_at(*point,name))
   except Exception as e:error=str(e)[:2500]
   finally:
    if n:
     row={'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error,'requests':hits[n.startHits:],'nativePageScripts':'disabled (source host policy)','peakSampledPssKiB':n.peakPssKiB,'actualErrors':re.findall(r'^ERROR action=.*$',n.logs(),re.M),'unsupported':re.findall(r'^Unsupported or malformed paint command.*$',n.logs(),re.M),'pageDiagnostics':[json.loads(x) for x in re.findall(r'^PAGE_DIAGNOSTICS (.*)$',n.logs(),re.M)]}
     report['native'].append(row);n.close()
    else:report['native'].append({'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error})
    (out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 # Keep the same loopback fixture alive for independent Chromium comparison.
 subprocess.run(['node','tests/linux-native-nebula-full-reference.mjs',str(out),base],check=True,timeout=180)
finally:
 server.shutdown();(out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('NATIVE_NEBULA_FULL_OBSERVATION',json.dumps({'states':[(r['label'],len(r['states']),r['error']) for r in report['native']]}),flush=True)
,logs,re.M)
  if not a:return None
  x,y,w,h=map(int,a[0]);r=re.findall(r'^RESIZE_(?:QUEUED|COALESCED) id=\d+ size=(\d+)x(\d+)
 def wait(self,fn,label,timeout=20):
  until=time.monotonic()+timeout
  while time.monotonic()<until:
   v=fn()
   if v:return v
   if self.p.poll() is not None:raise RuntimeError('native process exited '+label)
   if re.search(r'^ERROR action=(navigate|scroll|resize) Unsupported paint list',self.logs(),re.M):raise RuntimeError('native paint failure '+label+' '+self.logs()[-2000:])
   time.sleep(.08)
  raise RuntimeError('timeout '+label+' '+self.logs()[-1500:])
 def settle(self):
  last=self.count();stable=time.monotonic()
  for _ in range(150):
   time.sleep(.1);n=self.count()
   if n!=last:last=n;stable=time.monotonic()
   if time.monotonic()-stable>.5:return
  raise RuntimeError('native frames never settled')
 def frame_paths(self,f):
  n=int(f[0]);return self.d/f'frame-{n:03}.json',self.d/f'frame-{n:03}.png'
 def rows(self,f):
  j,p=self.frame_paths(f);self.wait(lambda:j.exists() and p.exists(),'actual frame files',10);return json.loads(j.read_text())
 def scroll_offset(self,f,at_top=False):
  rows=self.rows(f)
  # Native painter applies root translation (-scrollX,-scrollY) before the
  # root stacking context. Recorder text/rect/image immediate commands
  # retain the exact matrix. Fixed/sticky chrome may remain at zero.
  hist=collections.Counter()
  for c in rows:
   t=c.get('transform')
   if c.get('op') in ('text','rect','image') and isinstance(t,list) and len(t)==6 and all(abs(t[i]-[1,0,0,1,0][i])<1e-7 for i in range(5)):
    y=t[5]
    if isinstance(y,(int,float)) and y<=0:hist[round(-y,5)]+=1
  nonzero=[(y,n) for y,n in hist.most_common() if y>0]
  if at_top:
   return {'y':0,'method':'fresh navigation or verified return','matrixCandidates':hist.most_common(10),'confidence':'top' if hist.get(0,0)>1 else 'unmatched'}
  if not nonzero:return {'y':0,'method':'unit-root matrix','matrixCandidates':hist.most_common(10),'confidence':'zero-candidate' if hist.get(0,0)>1 else 'unmatched'}
  y,n=nonzero[0]
  return {'y':y,'method':'dominant nonfixed unit root matrix','matrixCandidates':hist.most_common(10),'confidence':'matrix' if n>=3 and (len(nonzero)==1 or n>nonzero[1][1]) else 'ambiguous'}
 def capture(self,name,at_top=False):
  self.settle();f=self.latest();j,p=self.frame_paths(f);rows=self.rows(f);scroll=self.scroll_offset(f,at_top)
  self.keep.update([j.name,p.name])
  dest=self.d/(name+'-native.png');shutil.copy2(p,dest)
  # Whole window is useful user-visible evidence; comparison uses the real
  # exact engine viewport raster, never a hand-cropped/estimated viewport.
  subprocess.run(['import','-window',self.wid,str(self.d/(name+'-gtk.png'))],check=True,timeout=10)
  texts=[str(c.get('text','')) for c in rows if c.get('op')=='text']
  return {'name':name,'frame':int(f[0]),'action':f[1],'size':[int(f[3]),int(f[4])],'commands':int(f[5]),'requests':int(f[6]),'images':int(f[7]),'ms':int(f[10]),'scroll':scroll,'visibleText':texts[:220],'opCounts':dict(collections.Counter(c.get('op') for c in rows)),'nativePNG':str(dest.relative_to(out))}
 def wheel(self,direction,count):
  x,y,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click','--repeat',count,'--delay',45,5 if direction>0 else 4)
  self.wait(lambda:len([f for f in self.frames() if int(f[0])>before and f[1]=='scroll'])>=count,'all physical wheel frames',45);self.settle()
 def move_to(self,target):
  # Physical 80px discrete wheel pulses, with actual observed frame transforms
  # and bounded batches so queue pressure cannot silently simulate scroll.
  for _ in range(35):
   f=self.latest();y=self.scroll_offset(f)['y']
   if abs(y-target)<=79:return
   d=1 if target>y else -1;n=max(1,min(6,int(abs(target-y)/80)))
   self.wheel(d,n);new=self.scroll_offset(self.latest())['y']
   if new==y:return
  raise RuntimeError('bounded target scroll exhausted')
 def click_at(self,x,y,label):
  ax,ay,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,ax+int(x),ay+int(y),'click',1)
  try:self.wait(lambda:self.latest('tap',before),'native physical '+label+' tap',8)
  except RuntimeError:pass
  self.settle()
  return self.capture('interaction-'+label)
 def locate_text(self,marker):
  for c in self.rows(self.latest()):
   if c.get('op')=='text' and marker in str(c.get('text','')):
    t=c.get('transform',[1,0,0,1,0,0]);x=c.get('x',0);y=c.get('y',0)
    xx=t[0]*x+t[2]*y+t[4];yy=t[1]*x+t[3]*y+t[5]-c.get('fontSize',16)/3
    if 0<=xx<self.w and 0<=yy<self.h:return xx+3,yy
  return None
 def close(self):
  if self.p.poll() is None:self.p.terminate()
  try:self.p.wait(timeout=10)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
  # Retain selected actual frames and all logs; discard repetitive intermediate
  # reproducible evidence frames only, keeping screenshot names and report.
  for p in self.d.glob('frame-*'):
   if p.name not in self.keep:p.unlink()
try:
 for theme in ['Adwaita','Adwaita:dark']:
  n=None
  try:
   n=Native('media-'+theme.replace(':','-'),base+'/target/media-diagnostic.html',640,400,theme);n.start()
   ev=n.capture('media-top',True);report['mediaProbe'].append({'gtkThemeEnv':theme,'evidence':ev})
  finally:
   if n:n.close()
 for mode in ['light','dark-diagnostic']:
  for w,h in [(640,400),(1100,700)]:
   n=None;label=f'{mode}-{w}x{h}';states=[];interactions=[];error=None
   try:
    url=base+'/target/'+('index.html' if mode=='light' else 'dark-diagnostic.html')
    n=Native(label,url,w,h);n.start()
    top=n.capture('top',True);states.append(top)
    # Near top, multiple midpoints and below-fold. Exact physical checkpoints
    # are chosen by observed root matrices, not reference document estimates.
    for index,target in enumerate([800,1600,2800,4400,6000,8000]):
     n.move_to(target);ev=n.capture(f'scroll-{index+1:02}')
     if states[-1]['scroll']['y']==ev['scroll']['y']:
      ev['reachedBottomByNoProgress']=True;states.append(ev);break
     states.append(ev)
    # Continue physical wheel batches until actual native offset clamps, bounded.
    for attempt in range(30):
     before=n.scroll_offset(n.latest())['y'];n.wheel(1,6);after=n.scroll_offset(n.latest())['y']
     if after==before:
      ev=n.capture('bottom');ev['reachedBottomByNoProgress']=True;states.append(ev);break
    else:states.append(n.capture('lower-bounded-not-bottom'))
    n.move_to(0);back=n.capture('back-top');back['returnedTopObserved']=back['scroll']['y']==0
    back['sameAsTopPNG']=hashlib.sha256((out/back['nativePNG']).read_bytes()).digest()==hashlib.sha256((out/top['nativePNG']).read_bytes()).digest()
    states.append(back)
    # Real website control taps after uncontaminated visual screenshots.
    if mode=='light':
     point=n.locate_text('Claro')
     if point:interactions.append(n.click_at(*point,'theme-toggle'))
     if w<900:interactions.append(n.click_at(w-42,32,'mobile-menu'))
     point=n.locate_text('Ver demo')
     if point:interactions.append(n.click_at(*point,'demo-modal'))
     point=n.locate_text('Empezar gratis')
     if point:interactions.append(n.click_at(*point,'local-contact-anchor'))
     for marker,name in [('Herramientas','tabs-tools'),('¿Cuánto tarda','faq-first'),('Anual','pricing-yearly')]:
      state=next((st for st in states if any(marker in text for text in st['visibleText'])),None)
      if state:
       n.move_to(state['scroll']['y']);point=n.locate_text(marker)
       if point:interactions.append(n.click_at(*point,name))
   except Exception as e:error=str(e)[:2500]
   finally:
    if n:
     row={'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error,'requests':hits[n.startHits:],'nativePageScripts':'disabled (source host policy)','actualErrors':re.findall(r'^ERROR action=.*$',n.logs(),re.M),'unsupported':re.findall(r'^Unsupported or malformed paint command.*$',n.logs(),re.M),'pageDiagnostics':[json.loads(x) for x in re.findall(r'^PAGE_DIAGNOSTICS (.*)$',n.logs(),re.M)]}
     report['native'].append(row);n.close()
    else:report['native'].append({'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error})
    (out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 # Keep the same loopback fixture alive for independent Chromium comparison.
 subprocess.run(['node','tests/linux-native-nebula-full-reference.mjs',str(out),base],check=True,timeout=180)
finally:
 server.shutdown();(out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('NATIVE_NEBULA_FULL_OBSERVATION',json.dumps({'states':[(r['label'],len(r['states']),r['error']) for r in report['native']]}),flush=True)
,logs,re.M)
  if r:w,h=map(int,r[-1])
  if hasattr(self,'wid'):
   g=dict(line.split('=',1) for line in xd('getwindowgeometry','--shell',self.wid).splitlines() if '=' in line)
   if (int(g['WIDTH']),int(g['HEIGHT']))!=(x+w,y+h):return None
  return x,y,w,h
 def wait(self,fn,label,timeout=20):
  until=time.monotonic()+timeout
  while time.monotonic()<until:
   v=fn()
   if v:return v
   if self.p.poll() is not None:raise RuntimeError('native process exited '+label)
   if re.search(r'^ERROR action=(navigate|scroll|resize) Unsupported paint list',self.logs(),re.M):raise RuntimeError('native paint failure '+label+' '+self.logs()[-2000:])
   time.sleep(.08)
  raise RuntimeError('timeout '+label+' '+self.logs()[-1500:])
 def settle(self):
  last=self.count();stable=time.monotonic()
  for _ in range(150):
   time.sleep(.1);n=self.count()
   if n!=last:last=n;stable=time.monotonic()
   if time.monotonic()-stable>.5:return
  raise RuntimeError('native frames never settled')
 def frame_paths(self,f):
  n=int(f[0]);return self.d/f'frame-{n:03}.json',self.d/f'frame-{n:03}.png'
 def rows(self,f):
  j,p=self.frame_paths(f);self.wait(lambda:j.exists() and p.exists(),'actual frame files',10);return json.loads(j.read_text())
 def scroll_offset(self,f,at_top=False):
  rows=self.rows(f)
  # Native painter applies root translation (-scrollX,-scrollY) before the
  # root stacking context. Recorder text/rect/image immediate commands
  # retain the exact matrix. Fixed/sticky chrome may remain at zero.
  hist=collections.Counter()
  for c in rows:
   t=c.get('transform')
   if c.get('op') in ('text','rect','image') and isinstance(t,list) and len(t)==6 and all(abs(t[i]-[1,0,0,1,0][i])<1e-7 for i in range(5)):
    y=t[5]
    if isinstance(y,(int,float)) and y<=0:hist[round(-y,5)]+=1
  nonzero=[(y,n) for y,n in hist.most_common() if y>0]
  if at_top:
   return {'y':0,'method':'fresh navigation or verified return','matrixCandidates':hist.most_common(10),'confidence':'top' if hist.get(0,0)>1 else 'unmatched'}
  if not nonzero:return {'y':0,'method':'unit-root matrix','matrixCandidates':hist.most_common(10),'confidence':'zero-candidate' if hist.get(0,0)>1 else 'unmatched'}
  y,n=nonzero[0]
  return {'y':y,'method':'dominant nonfixed unit root matrix','matrixCandidates':hist.most_common(10),'confidence':'matrix' if n>=3 and (len(nonzero)==1 or n>nonzero[1][1]) else 'ambiguous'}
 def capture(self,name,at_top=False):
  self.settle();f=self.latest();j,p=self.frame_paths(f);rows=self.rows(f);scroll=self.scroll_offset(f,at_top)
  self.keep.update([j.name,p.name])
  dest=self.d/(name+'-native.png');shutil.copy2(p,dest)
  # Whole window is useful user-visible evidence; comparison uses the real
  # exact engine viewport raster, never a hand-cropped/estimated viewport.
  subprocess.run(['import','-window',self.wid,str(self.d/(name+'-gtk.png'))],check=True,timeout=10)
  texts=[str(c.get('text','')) for c in rows if c.get('op')=='text']
  return {'name':name,'frame':int(f[0]),'action':f[1],'size':[int(f[3]),int(f[4])],'commands':int(f[5]),'requests':int(f[6]),'images':int(f[7]),'ms':int(f[10]),'scroll':scroll,'visibleText':texts[:220],'opCounts':dict(collections.Counter(c.get('op') for c in rows)),'nativePNG':str(dest.relative_to(out))}
 def wheel(self,direction,count):
  x,y,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click','--repeat',count,'--delay',45,5 if direction>0 else 4)
  self.wait(lambda:len([f for f in self.frames() if int(f[0])>before and f[1]=='scroll'])>=count,'all physical wheel frames',45);self.settle()
 def move_to(self,target):
  # Physical 80px discrete wheel pulses, with actual observed frame transforms
  # and bounded batches so queue pressure cannot silently simulate scroll.
  for _ in range(35):
   f=self.latest();y=self.scroll_offset(f)['y']
   if abs(y-target)<=79:return
   d=1 if target>y else -1;n=max(1,min(6,int(abs(target-y)/80)))
   self.wheel(d,n);new=self.scroll_offset(self.latest())['y']
   if new==y:return
  raise RuntimeError('bounded target scroll exhausted')
 def click_at(self,x,y,label):
  ax,ay,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,ax+int(x),ay+int(y),'click',1)
  try:self.wait(lambda:self.latest('tap',before),'native physical '+label+' tap',8)
  except RuntimeError:pass
  self.settle()
  return self.capture('interaction-'+label)
 def locate_text(self,marker):
  for c in self.rows(self.latest()):
   if c.get('op')=='text' and marker in str(c.get('text','')):
    t=c.get('transform',[1,0,0,1,0,0]);x=c.get('x',0);y=c.get('y',0)
    xx=t[0]*x+t[2]*y+t[4];yy=t[1]*x+t[3]*y+t[5]-c.get('fontSize',16)/3
    if 0<=xx<self.w and 0<=yy<self.h:return xx+3,yy
  return None
 def close(self):
  if self.p.poll() is None:self.p.terminate()
  try:self.p.wait(timeout=10)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
  # Retain selected actual frames and all logs; discard repetitive intermediate
  # reproducible evidence frames only, keeping screenshot names and report.
  for p in self.d.glob('frame-*'):
   if p.name not in self.keep:p.unlink()
try:
 for theme in ['Adwaita','Adwaita:dark']:
  n=None
  try:
   n=Native('media-'+theme.replace(':','-'),base+'/target/media-diagnostic.html',640,400,theme);n.start()
   ev=n.capture('media-top',True);report['mediaProbe'].append({'gtkThemeEnv':theme,'evidence':ev})
  finally:
   if n:n.close()
 for mode in ['light','dark-diagnostic']:
  for w,h in [(640,400),(1100,700)]:
   n=None;label=f'{mode}-{w}x{h}';states=[];interactions=[];error=None
   try:
    url=base+'/target/'+('index.html' if mode=='light' else 'dark-diagnostic.html')
    n=Native(label,url,w,h);n.start()
    top=n.capture('top',True);states.append(top)
    # Near top, multiple midpoints and below-fold. Exact physical checkpoints
    # are chosen by observed root matrices, not reference document estimates.
    for index,target in enumerate([800,1600,2800,4400,6000,8000]):
     n.move_to(target);ev=n.capture(f'scroll-{index+1:02}')
     if states[-1]['scroll']['y']==ev['scroll']['y']:
      ev['reachedBottomByNoProgress']=True;states.append(ev);break
     states.append(ev)
    # Continue physical wheel batches until actual native offset clamps, bounded.
    for attempt in range(30):
     before=n.scroll_offset(n.latest())['y'];n.wheel(1,6);after=n.scroll_offset(n.latest())['y']
     if after==before:
      ev=n.capture('bottom');ev['reachedBottomByNoProgress']=True;states.append(ev);break
    else:states.append(n.capture('lower-bounded-not-bottom'))
    n.move_to(0);back=n.capture('back-top');back['returnedTopObserved']=back['scroll']['y']==0
    back['sameAsTopPNG']=hashlib.sha256((out/back['nativePNG']).read_bytes()).digest()==hashlib.sha256((out/top['nativePNG']).read_bytes()).digest()
    states.append(back)
    # Real website control taps after uncontaminated visual screenshots.
    if mode=='light':
     point=n.locate_text('Claro')
     if point:interactions.append(n.click_at(*point,'theme-toggle'))
     if w<900:interactions.append(n.click_at(w-42,32,'mobile-menu'))
     point=n.locate_text('Ver demo')
     if point:interactions.append(n.click_at(*point,'demo-modal'))
     point=n.locate_text('Empezar gratis')
     if point:interactions.append(n.click_at(*point,'local-contact-anchor'))
     for marker,name in [('Herramientas','tabs-tools'),('¿Cuánto tarda','faq-first'),('Anual','pricing-yearly')]:
      state=next((st for st in states if any(marker in text for text in st['visibleText'])),None)
      if state:
       n.move_to(state['scroll']['y']);point=n.locate_text(marker)
       if point:interactions.append(n.click_at(*point,name))
   except Exception as e:error=str(e)[:2500]
   finally:
    if n:
     row={'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error,'requests':hits[n.startHits:],'nativePageScripts':'disabled (source host policy)','actualErrors':re.findall(r'^ERROR action=.*$',n.logs(),re.M),'unsupported':re.findall(r'^Unsupported or malformed paint command.*$',n.logs(),re.M),'pageDiagnostics':[json.loads(x) for x in re.findall(r'^PAGE_DIAGNOSTICS (.*)$',n.logs(),re.M)]}
     report['native'].append(row);n.close()
    else:report['native'].append({'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error})
    (out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 # Keep the same loopback fixture alive for independent Chromium comparison.
 subprocess.run(['node','tests/linux-native-nebula-full-reference.mjs',str(out),base],check=True,timeout=180)
finally:
 server.shutdown();(out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('NATIVE_NEBULA_FULL_OBSERVATION',json.dumps({'states':[(r['label'],len(r['states']),r['error']) for r in report['native']]}),flush=True)
,pathlib.Path(f'/proc/{self.p.pid}/smaps_rollup').read_text(),re.M)
    if pss:self.peakPssKiB=max(self.peakPssKiB,int(pss[1]))
   except OSError:pass
   v=fn()
   if v:return v
   if self.p.poll() is not None:raise RuntimeError('native process exited '+label)
   if re.search(r'^ERROR action=(navigate|scroll|resize) Unsupported paint list',self.logs(),re.M):raise RuntimeError('native paint failure '+label+' '+self.logs()[-2000:])
   time.sleep(.08)
  raise RuntimeError('timeout '+label+' '+self.logs()[-1500:])
 def settle(self):
  last=self.count();stable=time.monotonic()
  for _ in range(150):
   time.sleep(.1);n=self.count()
   if n!=last:last=n;stable=time.monotonic()
   if time.monotonic()-stable>.5:return
  raise RuntimeError('native frames never settled')
 def frame_paths(self,f):
  n=int(f[0]);return self.d/f'frame-{n:03}.json',self.d/f'frame-{n:03}.png'
 def rows(self,f):
  j,p=self.frame_paths(f);self.wait(lambda:j.exists() and p.exists(),'actual frame files',10);return json.loads(j.read_text())
 def scroll_offset(self,f,at_top=False):
  rows=self.rows(f)
  # Native painter applies root translation (-scrollX,-scrollY) before the
  # root stacking context. Recorder text/rect/image immediate commands
  # retain the exact matrix. Fixed/sticky chrome may remain at zero.
  hist=collections.Counter()
  for c in rows:
   t=c.get('transform')
   if c.get('op') in ('text','rect','image') and isinstance(t,list) and len(t)==6 and all(abs(t[i]-[1,0,0,1,0][i])<1e-7 for i in range(5)):
    y=t[5]
    if isinstance(y,(int,float)) and y<=0:hist[round(-y,5)]+=1
  nonzero=[(y,n) for y,n in hist.most_common() if y>0]
  if at_top:
   return {'y':0,'method':'fresh navigation or verified return','matrixCandidates':hist.most_common(10),'confidence':'top' if hist.get(0,0)>1 else 'unmatched'}
  if not nonzero:return {'y':0,'method':'unit-root matrix','matrixCandidates':hist.most_common(10),'confidence':'zero-candidate' if hist.get(0,0)>1 else 'unmatched'}
  y,n=nonzero[0]
  return {'y':y,'method':'dominant nonfixed unit root matrix','matrixCandidates':hist.most_common(10),'confidence':'matrix' if n>=3 and (len(nonzero)==1 or n>nonzero[1][1]) else 'ambiguous'}
 def capture(self,name,at_top=False):
  self.settle();f=self.latest();j,p=self.frame_paths(f);rows=self.rows(f);scroll=self.scroll_offset(f,at_top)
  self.keep.update([j.name,p.name])
  dest=self.d/(name+'-native.png');shutil.copy2(p,dest)
  # Whole window is useful user-visible evidence; comparison uses the real
  # exact engine viewport raster, never a hand-cropped/estimated viewport.
  subprocess.run(['import','-window',self.wid,str(self.d/(name+'-gtk.png'))],check=True,timeout=10)
  texts=[str(c.get('text','')) for c in rows if c.get('op')=='text']
  return {'name':name,'frame':int(f[0]),'action':f[1],'size':[int(f[3]),int(f[4])],'commands':int(f[5]),'requests':int(f[6]),'images':int(f[7]),'ms':int(f[10]),'scroll':scroll,'visibleText':texts[:220],'opCounts':dict(collections.Counter(c.get('op') for c in rows)),'nativePNG':str(dest.relative_to(out))}
 def wheel(self,direction,count):
  x,y,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click','--repeat',count,'--delay',45,5 if direction>0 else 4)
  self.wait(lambda:len([f for f in self.frames() if int(f[0])>before and f[1]=='scroll'])>=count,'all physical wheel frames',45);self.settle()
 def move_to(self,target):
  # Physical 80px discrete wheel pulses, with actual observed frame transforms
  # and bounded batches so queue pressure cannot silently simulate scroll.
  for _ in range(35):
   f=self.latest();y=self.scroll_offset(f)['y']
   if abs(y-target)<=79:return
   d=1 if target>y else -1;n=max(1,min(6,int(abs(target-y)/80)))
   self.wheel(d,n);new=self.scroll_offset(self.latest())['y']
   if new==y:return
  raise RuntimeError('bounded target scroll exhausted')
 def click_at(self,x,y,label):
  ax,ay,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,ax+int(x),ay+int(y),'click',1)
  try:self.wait(lambda:self.latest('tap',before),'native physical '+label+' tap',8)
  except RuntimeError:pass
  self.settle()
  return self.capture('interaction-'+label)
 def locate_text(self,marker):
  for c in self.rows(self.latest()):
   if c.get('op')=='text' and marker in str(c.get('text','')):
    t=c.get('transform',[1,0,0,1,0,0]);x=c.get('x',0);y=c.get('y',0)
    xx=t[0]*x+t[2]*y+t[4];yy=t[1]*x+t[3]*y+t[5]-c.get('fontSize',16)/3
    if 0<=xx<self.w and 0<=yy<self.h:return xx+3,yy
  return None
 def close(self):
  if self.p.poll() is None:self.p.terminate()
  try:self.p.wait(timeout=10)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
  # Retain selected actual frames and all logs; discard repetitive intermediate
  # reproducible evidence frames only, keeping screenshot names and report.
  for p in self.d.glob('frame-*'):
   if p.name not in self.keep:p.unlink()
try:
 for theme in ['Adwaita','Adwaita:dark']:
  n=None
  try:
   n=Native('media-'+theme.replace(':','-'),base+'/target/media-diagnostic.html',640,400,theme);n.start()
   ev=n.capture('media-top',True);report['mediaProbe'].append({'gtkThemeEnv':theme,'evidence':ev})
  finally:
   if n:n.close()
 for mode in ['light','dark-diagnostic']:
  for w,h in [(640,400),(1100,700)]:
   n=None;label=f'{mode}-{w}x{h}';states=[];interactions=[];error=None
   try:
    url=base+'/target/'+('index.html' if mode=='light' else 'dark-diagnostic.html')
    n=Native(label,url,w,h);n.start()
    top=n.capture('top',True);states.append(top)
    # Near top, multiple midpoints and below-fold. Exact physical checkpoints
    # are chosen by observed root matrices, not reference document estimates.
    for index,target in enumerate([800,1600,2800,4400,6000,8000]):
     n.move_to(target);ev=n.capture(f'scroll-{index+1:02}')
     if states[-1]['scroll']['y']==ev['scroll']['y']:
      ev['reachedBottomByNoProgress']=True;states.append(ev);break
     states.append(ev)
    # Continue physical wheel batches until actual native offset clamps, bounded.
    for attempt in range(30):
     before=n.scroll_offset(n.latest())['y'];n.wheel(1,6);after=n.scroll_offset(n.latest())['y']
     if after==before:
      ev=n.capture('bottom');ev['reachedBottomByNoProgress']=True;states.append(ev);break
    else:states.append(n.capture('lower-bounded-not-bottom'))
    n.move_to(0);back=n.capture('back-top');back['returnedTopObserved']=back['scroll']['y']==0
    back['sameAsTopPNG']=hashlib.sha256((out/back['nativePNG']).read_bytes()).digest()==hashlib.sha256((out/top['nativePNG']).read_bytes()).digest()
    states.append(back)
    # Real website control taps after uncontaminated visual screenshots.
    if mode=='light':
     point=n.locate_text('Claro')
     if point:interactions.append(n.click_at(*point,'theme-toggle'))
     if w<900:interactions.append(n.click_at(w-42,32,'mobile-menu'))
     point=n.locate_text('Ver demo')
     if point:interactions.append(n.click_at(*point,'demo-modal'))
     point=n.locate_text('Empezar gratis')
     if point:interactions.append(n.click_at(*point,'local-contact-anchor'))
     for marker,name in [('Herramientas','tabs-tools'),('¿Cuánto tarda','faq-first'),('Anual','pricing-yearly')]:
      state=next((st for st in states if any(marker in text for text in st['visibleText'])),None)
      if state:
       n.move_to(state['scroll']['y']);point=n.locate_text(marker)
       if point:interactions.append(n.click_at(*point,name))
   except Exception as e:error=str(e)[:2500]
   finally:
    if n:
     row={'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error,'requests':hits[n.startHits:],'nativePageScripts':'disabled (source host policy)','actualErrors':re.findall(r'^ERROR action=.*$',n.logs(),re.M),'unsupported':re.findall(r'^Unsupported or malformed paint command.*$',n.logs(),re.M),'pageDiagnostics':[json.loads(x) for x in re.findall(r'^PAGE_DIAGNOSTICS (.*)$',n.logs(),re.M)]}
     report['native'].append(row);n.close()
    else:report['native'].append({'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error})
    (out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 # Keep the same loopback fixture alive for independent Chromium comparison.
 subprocess.run(['node','tests/linux-native-nebula-full-reference.mjs',str(out),base],check=True,timeout=180)
finally:
 server.shutdown();(out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('NATIVE_NEBULA_FULL_OBSERVATION',json.dumps({'states':[(r['label'],len(r['states']),r['error']) for r in report['native']]}),flush=True)
,logs,re.M)
  if not a:return None
  x,y,w,h=map(int,a[0]);r=re.findall(r'^RESIZE_(?:QUEUED|COALESCED) id=\d+ size=(\d+)x(\d+)
 def wait(self,fn,label,timeout=20):
  until=time.monotonic()+timeout
  while time.monotonic()<until:
   v=fn()
   if v:return v
   if self.p.poll() is not None:raise RuntimeError('native process exited '+label)
   if re.search(r'^ERROR action=(navigate|scroll|resize) Unsupported paint list',self.logs(),re.M):raise RuntimeError('native paint failure '+label+' '+self.logs()[-2000:])
   time.sleep(.08)
  raise RuntimeError('timeout '+label+' '+self.logs()[-1500:])
 def settle(self):
  last=self.count();stable=time.monotonic()
  for _ in range(150):
   time.sleep(.1);n=self.count()
   if n!=last:last=n;stable=time.monotonic()
   if time.monotonic()-stable>.5:return
  raise RuntimeError('native frames never settled')
 def frame_paths(self,f):
  n=int(f[0]);return self.d/f'frame-{n:03}.json',self.d/f'frame-{n:03}.png'
 def rows(self,f):
  j,p=self.frame_paths(f);self.wait(lambda:j.exists() and p.exists(),'actual frame files',10);return json.loads(j.read_text())
 def scroll_offset(self,f,at_top=False):
  rows=self.rows(f)
  # Native painter applies root translation (-scrollX,-scrollY) before the
  # root stacking context. Recorder text/rect/image immediate commands
  # retain the exact matrix. Fixed/sticky chrome may remain at zero.
  hist=collections.Counter()
  for c in rows:
   t=c.get('transform')
   if c.get('op') in ('text','rect','image') and isinstance(t,list) and len(t)==6 and all(abs(t[i]-[1,0,0,1,0][i])<1e-7 for i in range(5)):
    y=t[5]
    if isinstance(y,(int,float)) and y<=0:hist[round(-y,5)]+=1
  nonzero=[(y,n) for y,n in hist.most_common() if y>0]
  if at_top:
   return {'y':0,'method':'fresh navigation or verified return','matrixCandidates':hist.most_common(10),'confidence':'top' if hist.get(0,0)>1 else 'unmatched'}
  if not nonzero:return {'y':0,'method':'unit-root matrix','matrixCandidates':hist.most_common(10),'confidence':'zero-candidate' if hist.get(0,0)>1 else 'unmatched'}
  y,n=nonzero[0]
  return {'y':y,'method':'dominant nonfixed unit root matrix','matrixCandidates':hist.most_common(10),'confidence':'matrix' if n>=3 and (len(nonzero)==1 or n>nonzero[1][1]) else 'ambiguous'}
 def capture(self,name,at_top=False):
  self.settle();f=self.latest();j,p=self.frame_paths(f);rows=self.rows(f);scroll=self.scroll_offset(f,at_top)
  self.keep.update([j.name,p.name])
  dest=self.d/(name+'-native.png');shutil.copy2(p,dest)
  # Whole window is useful user-visible evidence; comparison uses the real
  # exact engine viewport raster, never a hand-cropped/estimated viewport.
  subprocess.run(['import','-window',self.wid,str(self.d/(name+'-gtk.png'))],check=True,timeout=10)
  texts=[str(c.get('text','')) for c in rows if c.get('op')=='text']
  return {'name':name,'frame':int(f[0]),'action':f[1],'size':[int(f[3]),int(f[4])],'commands':int(f[5]),'requests':int(f[6]),'images':int(f[7]),'ms':int(f[10]),'scroll':scroll,'visibleText':texts[:220],'opCounts':dict(collections.Counter(c.get('op') for c in rows)),'nativePNG':str(dest.relative_to(out))}
 def wheel(self,direction,count):
  x,y,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click','--repeat',count,'--delay',45,5 if direction>0 else 4)
  self.wait(lambda:len([f for f in self.frames() if int(f[0])>before and f[1]=='scroll'])>=count,'all physical wheel frames',45);self.settle()
 def move_to(self,target):
  # Physical 80px discrete wheel pulses, with actual observed frame transforms
  # and bounded batches so queue pressure cannot silently simulate scroll.
  for _ in range(35):
   f=self.latest();y=self.scroll_offset(f)['y']
   if abs(y-target)<=79:return
   d=1 if target>y else -1;n=max(1,min(6,int(abs(target-y)/80)))
   self.wheel(d,n);new=self.scroll_offset(self.latest())['y']
   if new==y:return
  raise RuntimeError('bounded target scroll exhausted')
 def click_at(self,x,y,label):
  ax,ay,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,ax+int(x),ay+int(y),'click',1)
  try:self.wait(lambda:self.latest('tap',before),'native physical '+label+' tap',8)
  except RuntimeError:pass
  self.settle()
  return self.capture('interaction-'+label)
 def locate_text(self,marker):
  for c in self.rows(self.latest()):
   if c.get('op')=='text' and marker in str(c.get('text','')):
    t=c.get('transform',[1,0,0,1,0,0]);x=c.get('x',0);y=c.get('y',0)
    xx=t[0]*x+t[2]*y+t[4];yy=t[1]*x+t[3]*y+t[5]-c.get('fontSize',16)/3
    if 0<=xx<self.w and 0<=yy<self.h:return xx+3,yy
  return None
 def close(self):
  if self.p.poll() is None:self.p.terminate()
  try:self.p.wait(timeout=10)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
  # Retain selected actual frames and all logs; discard repetitive intermediate
  # reproducible evidence frames only, keeping screenshot names and report.
  for p in self.d.glob('frame-*'):
   if p.name not in self.keep:p.unlink()
try:
 for theme in ['Adwaita','Adwaita:dark']:
  n=None
  try:
   n=Native('media-'+theme.replace(':','-'),base+'/target/media-diagnostic.html',640,400,theme);n.start()
   ev=n.capture('media-top',True);report['mediaProbe'].append({'gtkThemeEnv':theme,'evidence':ev})
  finally:
   if n:n.close()
 for mode in ['light','dark-diagnostic']:
  for w,h in [(640,400),(1100,700)]:
   n=None;label=f'{mode}-{w}x{h}';states=[];interactions=[];error=None
   try:
    url=base+'/target/'+('index.html' if mode=='light' else 'dark-diagnostic.html')
    n=Native(label,url,w,h);n.start()
    top=n.capture('top',True);states.append(top)
    # Near top, multiple midpoints and below-fold. Exact physical checkpoints
    # are chosen by observed root matrices, not reference document estimates.
    for index,target in enumerate([800,1600,2800,4400,6000,8000]):
     n.move_to(target);ev=n.capture(f'scroll-{index+1:02}')
     if states[-1]['scroll']['y']==ev['scroll']['y']:
      ev['reachedBottomByNoProgress']=True;states.append(ev);break
     states.append(ev)
    # Continue physical wheel batches until actual native offset clamps, bounded.
    for attempt in range(30):
     before=n.scroll_offset(n.latest())['y'];n.wheel(1,6);after=n.scroll_offset(n.latest())['y']
     if after==before:
      ev=n.capture('bottom');ev['reachedBottomByNoProgress']=True;states.append(ev);break
    else:states.append(n.capture('lower-bounded-not-bottom'))
    n.move_to(0);back=n.capture('back-top');back['returnedTopObserved']=back['scroll']['y']==0
    back['sameAsTopPNG']=hashlib.sha256((out/back['nativePNG']).read_bytes()).digest()==hashlib.sha256((out/top['nativePNG']).read_bytes()).digest()
    states.append(back)
    # Real website control taps after uncontaminated visual screenshots.
    if mode=='light':
     point=n.locate_text('Claro')
     if point:interactions.append(n.click_at(*point,'theme-toggle'))
     if w<900:interactions.append(n.click_at(w-42,32,'mobile-menu'))
     point=n.locate_text('Ver demo')
     if point:interactions.append(n.click_at(*point,'demo-modal'))
     point=n.locate_text('Empezar gratis')
     if point:interactions.append(n.click_at(*point,'local-contact-anchor'))
     for marker,name in [('Herramientas','tabs-tools'),('¿Cuánto tarda','faq-first'),('Anual','pricing-yearly')]:
      state=next((st for st in states if any(marker in text for text in st['visibleText'])),None)
      if state:
       n.move_to(state['scroll']['y']);point=n.locate_text(marker)
       if point:interactions.append(n.click_at(*point,name))
   except Exception as e:error=str(e)[:2500]
   finally:
    if n:
     row={'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error,'requests':hits[n.startHits:],'nativePageScripts':'disabled (source host policy)','actualErrors':re.findall(r'^ERROR action=.*$',n.logs(),re.M),'unsupported':re.findall(r'^Unsupported or malformed paint command.*$',n.logs(),re.M),'pageDiagnostics':[json.loads(x) for x in re.findall(r'^PAGE_DIAGNOSTICS (.*)$',n.logs(),re.M)]}
     report['native'].append(row);n.close()
    else:report['native'].append({'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error})
    (out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 # Keep the same loopback fixture alive for independent Chromium comparison.
 subprocess.run(['node','tests/linux-native-nebula-full-reference.mjs',str(out),base],check=True,timeout=180)
finally:
 server.shutdown();(out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('NATIVE_NEBULA_FULL_OBSERVATION',json.dumps({'states':[(r['label'],len(r['states']),r['error']) for r in report['native']]}),flush=True)
,logs,re.M)
  if r:w,h=map(int,r[-1])
  if hasattr(self,'wid'):
   g=dict(line.split('=',1) for line in xd('getwindowgeometry','--shell',self.wid).splitlines() if '=' in line)
   if (int(g['WIDTH']),int(g['HEIGHT']))!=(x+w,y+h):return None
  return x,y,w,h
 def wait(self,fn,label,timeout=20):
  until=time.monotonic()+timeout
  while time.monotonic()<until:
   v=fn()
   if v:return v
   if self.p.poll() is not None:raise RuntimeError('native process exited '+label)
   if re.search(r'^ERROR action=(navigate|scroll|resize) Unsupported paint list',self.logs(),re.M):raise RuntimeError('native paint failure '+label+' '+self.logs()[-2000:])
   time.sleep(.08)
  raise RuntimeError('timeout '+label+' '+self.logs()[-1500:])
 def settle(self):
  last=self.count();stable=time.monotonic()
  for _ in range(150):
   time.sleep(.1);n=self.count()
   if n!=last:last=n;stable=time.monotonic()
   if time.monotonic()-stable>.5:return
  raise RuntimeError('native frames never settled')
 def frame_paths(self,f):
  n=int(f[0]);return self.d/f'frame-{n:03}.json',self.d/f'frame-{n:03}.png'
 def rows(self,f):
  j,p=self.frame_paths(f);self.wait(lambda:j.exists() and p.exists(),'actual frame files',10);return json.loads(j.read_text())
 def scroll_offset(self,f,at_top=False):
  rows=self.rows(f)
  # Native painter applies root translation (-scrollX,-scrollY) before the
  # root stacking context. Recorder text/rect/image immediate commands
  # retain the exact matrix. Fixed/sticky chrome may remain at zero.
  hist=collections.Counter()
  for c in rows:
   t=c.get('transform')
   if c.get('op') in ('text','rect','image') and isinstance(t,list) and len(t)==6 and all(abs(t[i]-[1,0,0,1,0][i])<1e-7 for i in range(5)):
    y=t[5]
    if isinstance(y,(int,float)) and y<=0:hist[round(-y,5)]+=1
  nonzero=[(y,n) for y,n in hist.most_common() if y>0]
  if at_top:
   return {'y':0,'method':'fresh navigation or verified return','matrixCandidates':hist.most_common(10),'confidence':'top' if hist.get(0,0)>1 else 'unmatched'}
  if not nonzero:return {'y':0,'method':'unit-root matrix','matrixCandidates':hist.most_common(10),'confidence':'zero-candidate' if hist.get(0,0)>1 else 'unmatched'}
  y,n=nonzero[0]
  return {'y':y,'method':'dominant nonfixed unit root matrix','matrixCandidates':hist.most_common(10),'confidence':'matrix' if n>=3 and (len(nonzero)==1 or n>nonzero[1][1]) else 'ambiguous'}
 def capture(self,name,at_top=False):
  self.settle();f=self.latest();j,p=self.frame_paths(f);rows=self.rows(f);scroll=self.scroll_offset(f,at_top)
  self.keep.update([j.name,p.name])
  dest=self.d/(name+'-native.png');shutil.copy2(p,dest)
  # Whole window is useful user-visible evidence; comparison uses the real
  # exact engine viewport raster, never a hand-cropped/estimated viewport.
  subprocess.run(['import','-window',self.wid,str(self.d/(name+'-gtk.png'))],check=True,timeout=10)
  texts=[str(c.get('text','')) for c in rows if c.get('op')=='text']
  return {'name':name,'frame':int(f[0]),'action':f[1],'size':[int(f[3]),int(f[4])],'commands':int(f[5]),'requests':int(f[6]),'images':int(f[7]),'ms':int(f[10]),'scroll':scroll,'visibleText':texts[:220],'opCounts':dict(collections.Counter(c.get('op') for c in rows)),'nativePNG':str(dest.relative_to(out))}
 def wheel(self,direction,count):
  x,y,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click','--repeat',count,'--delay',45,5 if direction>0 else 4)
  self.wait(lambda:len([f for f in self.frames() if int(f[0])>before and f[1]=='scroll'])>=count,'all physical wheel frames',45);self.settle()
 def move_to(self,target):
  # Physical 80px discrete wheel pulses, with actual observed frame transforms
  # and bounded batches so queue pressure cannot silently simulate scroll.
  for _ in range(35):
   f=self.latest();y=self.scroll_offset(f)['y']
   if abs(y-target)<=79:return
   d=1 if target>y else -1;n=max(1,min(6,int(abs(target-y)/80)))
   self.wheel(d,n);new=self.scroll_offset(self.latest())['y']
   if new==y:return
  raise RuntimeError('bounded target scroll exhausted')
 def click_at(self,x,y,label):
  ax,ay,w,h=self.area();before=self.count();xd('mousemove','--window',self.wid,ax+int(x),ay+int(y),'click',1)
  try:self.wait(lambda:self.latest('tap',before),'native physical '+label+' tap',8)
  except RuntimeError:pass
  self.settle()
  return self.capture('interaction-'+label)
 def locate_text(self,marker):
  for c in self.rows(self.latest()):
   if c.get('op')=='text' and marker in str(c.get('text','')):
    t=c.get('transform',[1,0,0,1,0,0]);x=c.get('x',0);y=c.get('y',0)
    xx=t[0]*x+t[2]*y+t[4];yy=t[1]*x+t[3]*y+t[5]-c.get('fontSize',16)/3
    if 0<=xx<self.w and 0<=yy<self.h:return xx+3,yy
  return None
 def close(self):
  if self.p.poll() is None:self.p.terminate()
  try:self.p.wait(timeout=10)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
  # Retain selected actual frames and all logs; discard repetitive intermediate
  # reproducible evidence frames only, keeping screenshot names and report.
  for p in self.d.glob('frame-*'):
   if p.name not in self.keep:p.unlink()
try:
 for theme in ['Adwaita','Adwaita:dark']:
  n=None
  try:
   n=Native('media-'+theme.replace(':','-'),base+'/target/media-diagnostic.html',640,400,theme);n.start()
   ev=n.capture('media-top',True);report['mediaProbe'].append({'gtkThemeEnv':theme,'evidence':ev})
  finally:
   if n:n.close()
 for mode in ['light','dark-diagnostic']:
  for w,h in [(640,400),(1100,700)]:
   n=None;label=f'{mode}-{w}x{h}';states=[];interactions=[];error=None
   try:
    url=base+'/target/'+('index.html' if mode=='light' else 'dark-diagnostic.html')
    n=Native(label,url,w,h);n.start()
    top=n.capture('top',True);states.append(top)
    # Near top, multiple midpoints and below-fold. Exact physical checkpoints
    # are chosen by observed root matrices, not reference document estimates.
    for index,target in enumerate([800,1600,2800,4400,6000,8000]):
     n.move_to(target);ev=n.capture(f'scroll-{index+1:02}')
     if states[-1]['scroll']['y']==ev['scroll']['y']:
      ev['reachedBottomByNoProgress']=True;states.append(ev);break
     states.append(ev)
    # Continue physical wheel batches until actual native offset clamps, bounded.
    for attempt in range(30):
     before=n.scroll_offset(n.latest())['y'];n.wheel(1,6);after=n.scroll_offset(n.latest())['y']
     if after==before:
      ev=n.capture('bottom');ev['reachedBottomByNoProgress']=True;states.append(ev);break
    else:states.append(n.capture('lower-bounded-not-bottom'))
    n.move_to(0);back=n.capture('back-top');back['returnedTopObserved']=back['scroll']['y']==0
    back['sameAsTopPNG']=hashlib.sha256((out/back['nativePNG']).read_bytes()).digest()==hashlib.sha256((out/top['nativePNG']).read_bytes()).digest()
    states.append(back)
    # Real website control taps after uncontaminated visual screenshots.
    if mode=='light':
     point=n.locate_text('Claro')
     if point:interactions.append(n.click_at(*point,'theme-toggle'))
     if w<900:interactions.append(n.click_at(w-42,32,'mobile-menu'))
     point=n.locate_text('Ver demo')
     if point:interactions.append(n.click_at(*point,'demo-modal'))
     point=n.locate_text('Empezar gratis')
     if point:interactions.append(n.click_at(*point,'local-contact-anchor'))
     for marker,name in [('Herramientas','tabs-tools'),('¿Cuánto tarda','faq-first'),('Anual','pricing-yearly')]:
      state=next((st for st in states if any(marker in text for text in st['visibleText'])),None)
      if state:
       n.move_to(state['scroll']['y']);point=n.locate_text(marker)
       if point:interactions.append(n.click_at(*point,name))
   except Exception as e:error=str(e)[:2500]
   finally:
    if n:
     row={'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error,'requests':hits[n.startHits:],'nativePageScripts':'disabled (source host policy)','actualErrors':re.findall(r'^ERROR action=.*$',n.logs(),re.M),'unsupported':re.findall(r'^Unsupported or malformed paint command.*$',n.logs(),re.M),'pageDiagnostics':[json.loads(x) for x in re.findall(r'^PAGE_DIAGNOSTICS (.*)$',n.logs(),re.M)]}
     report['native'].append(row);n.close()
    else:report['native'].append({'label':label,'mode':mode,'size':[w,h],'states':states,'interactions':interactions,'error':error})
    (out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 # Keep the same loopback fixture alive for independent Chromium comparison.
 subprocess.run(['node','tests/linux-native-nebula-full-reference.mjs',str(out),base],check=True,timeout=180)
finally:
 server.shutdown();(out/'native-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('NATIVE_NEBULA_FULL_OBSERVATION',json.dumps({'states':[(r['label'],len(r['states']),r['error']) for r in report['native']]}),flush=True)
