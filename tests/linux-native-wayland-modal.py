#!/usr/bin/env python3
"""Actual GDK Wayland modal via nested Weston's X11 input seat. Refuse if infrastructure unavailable."""
import os,sys,subprocess,time,re,threading,json,tempfile
from pathlib import Path
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
base=Path(sys.argv[1]).resolve();bundle=Path(sys.argv[2]).resolve();out=Path(sys.argv[3]).resolve();out.mkdir(parents=True,exist_ok=True)
log=out/'browser.log';wlog=out/'weston.log';hits=[]
html=b'<!doctype html><title>Wayland modal fixture</title><form action="/unexpected"><button style="position:absolute;left:30px;top:120px;width:160px;height:70px">Do not activate</button></form>'
class H(BaseHTTPRequestHandler):
 def do_GET(self):
  hits.append(self.path);self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(html)
 def log_message(self,*a):pass
srv=ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=srv.serve_forever,daemon=True).start()
runtime_tmp=tempfile.TemporaryDirectory(prefix='aurora-wl-');runtime=Path(runtime_tmp.name);env=dict(os.environ,XDG_RUNTIME_DIR=str(runtime),WAYLAND_DISPLAY='aurora-nested',GSK_RENDERER='cairo')
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True,timeout=5).strip()
def txt():return log.read_text(errors='replace') if log.exists() else ''
def wait(fn,label,seconds=20):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  try:
   value=fn()
   if value:return value
  except subprocess.CalledProcessError:pass
  time.sleep(.08)
 raise AssertionError(label+'\n'+txt()[-4000:]+'\n'+(wlog.read_text(errors='replace')[-2000:] if wlog.exists() else ''))
weston=subprocess.Popen(['weston','--backend=x11-backend.so','--shell=kiosk-shell.so','--width=640','--height=400','--socket=aurora-nested','--idle-time=0','--log='+str(wlog)],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.STDOUT)
app=None
try:
 wait(lambda:(runtime/'aurora-nested').is_socket() if hasattr(Path,'is_socket') else (runtime/'aurora-nested').exists(),'nested compositor socket')
 m=wait(lambda:re.search(r'x11 output 640x400, window id (\d+)',wlog.read_text(errors='replace')),'nested Weston X11 window');wid=m.group(1)
 # Physical pointer events go to the compositor, never to the Wayland client via X11.
 geom=xd('getwindowgeometry','--shell',wid);assert 'WIDTH=640' in geom and 'HEIGHT=400' in geom,geom
 app=subprocess.Popen([str(base),str(bundle),f'http://127.0.0.1:{srv.server_port}/',str(out),'--no-update-check'],env=dict(env,GDK_BACKEND='wayland'),stdout=log.open('w'),stderr=subprocess.STDOUT)
 wait(lambda:'GTK_NATIVE_DRAW backend=GdkWaylandDisplay' in txt(),'actual Wayland client')
 xd('mousemove','--window',wid,320,1)
 m=wait(lambda:re.search(r'^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$',txt(),re.M),'actual floating gear bounds')
 x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
 wait(lambda:'UPDATE_POPOVER_MAPPED' in txt(),'physical Wayland modal maps')
 wait(lambda:'SETTINGS_UPDATES_BOUNDS' in txt(),'actual Wayland settings layout')
 subprocess.run(['import','-window',wid,str(out/'modal.png')],check=True,timeout=5)
 off=len(txt());xd('mousemove','--window',wid,80,145,'click',1)
 wait(lambda:'SETTINGS_POPOVER_CLOSED' in txt()[off:],'physical Wayland outside dismisses')
 time.sleep(.25);assert '/unexpected' not in hits and 'action=tap' not in txt()[off:],txt()[off:]
 report={'backend':'GdkWaylandDisplay','host':'Weston X11 nested physical pointer seat','modalMapped':True,'outsideDismissed':True,'noClickThrough':True,'hits':hits}
 (out/'report.json').write_text(json.dumps(report));print('WAYLAND_MODAL_PHYSICAL_OK',json.dumps(report))
finally:
 if app and app.poll() is None:app.terminate();app.wait(timeout=5)
 weston.terminate();weston.wait(timeout=5);srv.shutdown();runtime_tmp.cleanup()
