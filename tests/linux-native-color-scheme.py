#!/usr/bin/env python3
"""Actual native GTK guest color-scheme, no page JS; loopback only."""
import os,re,sys,json,time,subprocess,threading,shutil,tempfile,stat
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
hits=[]
html=b'<!doctype html><html><head><title>Theme probe</title><style>html,body{margin:0;background:#f0e3b5;color:#102030} @media (prefers-color-scheme:dark){html,body{background:#123456;color:#fff}} #chip{position:absolute;left:300px;top:200px;width:90px;height:40px;background:#00a050}@media (prefers-color-scheme:dark){#chip{background:#d01030}}</style></head><body><h1>Test native media query</h1><div id="chip"></div><script>throw Error("must not run")</script></body></html>'
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  hits.append(self.path)
  if self.path not in ('/first','/second'):self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(html)));self.end_headers();self.wfile.write(html)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'),GSETTINGS_BACKEND='dconf')
# Set the real desktop preference in this isolated CI D-Bus/dconf context only.
def system(value):subprocess.run(['gsettings','set','org.gnome.desktop.interface','color-scheme',value],env=env,check=True,timeout=5);time.sleep(.15)
def start(directory,backend='x11',extra=None):
 directory.mkdir(parents=True,exist_ok=True)
 return subprocess.Popen([str(binary),str(bundle),origin+'/first',str(directory),'--no-update-check',*(extra or [])],stdout=(directory/'browser.log').open('w'),stderr=subprocess.STDOUT,env=dict(env,GDK_BACKEND=backend))
def wait(pattern,offset=0,timeout=15):
 until=time.monotonic()+timeout
 while time.monotonic()<until:
  txt=log.read_text(errors='replace');m=re.search(pattern,txt[offset:],re.M)
  if m:return m
  if proc.poll() is not None:raise AssertionError('browser exited '+txt[-5000:])
  time.sleep(.045)
 raise AssertionError('Timeout '+pattern+'\n'+log.read_text(errors='replace')[-5000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
def key(*keys):xd('key',*keys)
def mark():return len(log.read_text(errors='replace'))
def check(tab,action,mode,off=0,directory=None):
 directory=directory or out/'x11'
 m=wait(r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action='+action+r' ',off)
 frame=int(m[1]);p=(directory if tab==1 else directory/f'tab-{tab}')/f'frame-{frame:03}.png'
 for _ in range(100):
  if p.exists():
   try:
    im=Image.open(p).convert('RGB');break
   except OSError:pass
  time.sleep(.04)
 else:raise AssertionError(f'missing frame {p}')
 expect=((18,52,86),(208,16,48)) if mode=='dark' else ((240,227,181),(0,160,80))
 assert (im.getpixel((500,300)),im.getpixel((330,220)))==expect,(mode,p,im.getpixel((500,300)),im.getpixel((330,220)))
 return frame
def screenshot(name):subprocess.run(['import','-window','root',str(out/(name+'.png'))],check=True,timeout=10)
def open_settings(mode):
 off=mark();xd('mousemove','--window',wid,320,1);m=wait(r'^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^GUEST_THEME_BOUNDS mode='+mode+r' ',off);time.sleep(.2)
def choose(mode):
 # Actual mapped GTK radio controls, evidence coordinates from widget hierarchy.
 txt=log.read_text();m=list(re.finditer(r'^GUEST_THEME_BOUNDS mode='+mode+r' (\d+) (\d+) (\d+) (\d+)$',txt,re.M))[-1]
 x,y,w,h=map(int,m.groups());assert w>15 and h>10
 off=mark();xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^GUEST_THEME mode='+mode+r' ',off);return off
def stop(p):
 if p.poll() is None:p.terminate()
 try:p.wait(timeout=5)
 except subprocess.TimeoutExpired:p.kill();p.wait()
system('prefer-light')
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'wm.log').open('w'),stderr=subprocess.STDOUT,env=env);time.sleep(.5)
proc=start(out/'x11');log=out/'x11/browser.log';report={}
try:
 wait(r'^GUEST_THEME mode=auto effective=light source=desktop$')
 check(1,'navigate','light');wid=xd('search','--name','^Aurora — Theme probe$').splitlines()[-1];xd('windowactivate','--sync',wid)
 off=mark();system('prefer-dark');wait(r'^GUEST_THEME mode=auto effective=dark source=desktop$',off);check(1,'color-scheme','dark',off);screenshot('real-auto-dark')
 open_settings('light');screenshot('actual-theme-control')
 off=choose('light');check(1,'color-scheme','light',off)
 assert (out/'config/aurora-linux/color-scheme').read_text()=='light'
 off=mark();key('Escape');wait(r'^CHROME_REVEALED 0$',off);time.sleep(.2)
 key('ctrl+t');wait(r'^TAB_CREATED id=2 count=2$');key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return')
 check(2,'navigate','light',off)
 # Real user explicit dark updates active and inactive pages, without reload.
 xd('mousemove','--window',wid,400,230);time.sleep(.45);open_settings('dark')
 before=list(hits);off=choose('dark');check(1,'color-scheme','dark',off);check(2,'color-scheme','dark',off);assert hits==before
 screenshot('real-explicit-dark-control')
 # Explicit mode ignores desktop changes.
 off=mark();system('prefer-light');wait(r'^GUEST_THEME mode=dark effective=dark source=explicit$',off);assert 'action=color-scheme' not in log.read_text()[off:]
 # Return to auto, physical control updates both; then use explicit dark for reload/restart.
 off=choose('auto');check(1,'color-scheme','light',off);check(2,'color-scheme','light',off)
 off=choose('dark');check(1,'color-scheme','dark',off);check(2,'color-scheme','dark',off)
 off=mark();key('Escape');wait(r'^CHROME_REVEALED 0$',off);key('ctrl+Tab');wait(r'^TAB_ACTIVATED id=1 ',off);key('ctrl+r');check(1,'reload','dark',off)
 report['liveX11']=True;report['inactiveTabs']=True;report['noReloadOnThemeChange']=True;report['desktopAuto']=True
 stop(proc);proc=start(out/'restarted');log=out/'restarted/browser.log';wait(r'^GUEST_THEME mode=dark effective=dark source=explicit$');check(1,'navigate','dark',directory=out/'restarted');report['persistedRestart']=True;stop(proc)
 # Actual headless Weston: persisted preference is applied to the first GTK
 # frame; no claim of physical Wayland interactions.
 runtime=Path(tempfile.mkdtemp(prefix='aurora-theme-'));env.update(XDG_RUNTIME_DIR=str(runtime),WAYLAND_DISPLAY='aurora-theme',GSK_RENDERER='cairo')
 weston=subprocess.Popen(['weston','--backend=headless-backend.so','--socket=aurora-theme','--idle-time=0','--log='+str(out/'weston.log')],env=env)
 try:
  for _ in range(100):
   if weston.poll() is not None:raise AssertionError('Weston exited: '+(out/'weston.log').read_text(errors='replace'))
   if (runtime/'aurora-theme').exists() and stat.S_ISSOCK((runtime/'aurora-theme').stat().st_mode):break
   time.sleep(.1)
  else:raise AssertionError('Weston socket not ready: '+(out/'weston.log').read_text(errors='replace'))
  proc=start(out/'wayland','wayland',['--smoke']);log=out/'wayland/browser.log'
  check(1,'navigate','dark',directory=out/'wayland')
  assert proc.wait(timeout=12)==0
  txt=log.read_text();assert 'GTK_NATIVE_DRAW backend=GdkWaylandDisplay' in txt and 'GTK_WIDGET_CAPTURE backend=GdkWaylandDisplay' in txt
  im=Image.open(out/'wayland/gtk-widget.png').convert('RGB');assert im.getpixel((500,300))==(18,52,86)
  report['waylandPersistedFirstFrame']=True;report['waylandPhysicalSwitch']=False
 finally:stop(weston);shutil.rmtree(runtime)
 report['hits']=hits;report['guestPageScripts']=0;report['comparison']='exact interior colors of actual shared CSS cascade';(out/'results.json').write_text(json.dumps(report,indent=2)+'\n');print('NATIVE_GUEST_THEME_PASS',json.dumps(report),flush=True)
finally:
 stop(proc);stop(wm);server.shutdown();server.server_close()
