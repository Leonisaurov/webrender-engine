#!/usr/bin/env python3
"""Real native tab metadata and local address suggestions. No internet use."""
import os,re,sys,json,time,io,subprocess,threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
hits=[];foreign_hits=[];slow_started=threading.Event();slow_release=threading.Event()
def image(color,fmt):
    buf=io.BytesIO();im=Image.new('RGBA',(32,32),color)
    im.save(buf,format=fmt,**({'sizes':[(16,16),(32,32)]} if fmt=='ICO' else {}));return buf.getvalue()
png_red=image((240,40,60,255),'PNG');png_yellow=image((245,210,25,255),'PNG');ico_blue=image((20,60,240,255),'ICO')
svg_green=b'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#22bb66"/></svg>'
def document(title,meta='',body=''):
    return (f'<!doctype html><html><head><title>{title}</title>{meta}<style>html,body{{margin:0;background:#253244;color:white}} input{{position:absolute;left:280px;top:80px;width:240px;height:36px;background:white;color:black}}</style></head><body><h1>{title}</h1>{body}</body></html>').encode()
class Foreign(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):foreign_hits.append(self.path);self.send_response(200);self.send_header('Content-Type','image/png');self.end_headers();self.wfile.write(png_red)
foreign=ThreadingHTTPServer(('127.0.0.1',0),Foreign);threading.Thread(target=foreign.serve_forever,daemon=True).start()
other=f'http://127.0.0.1:{foreign.server_port}'
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        hits.append(self.path);p=self.path;mime='text/html; charset=utf-8'
        if p=='/one':body=document('Alpha local history','<link rel="shortcut ICON" href="/slow.png" type="image/png">','<input id="draft" value="live">')
        elif p=='/two':body=document('Beta local history','<link rel="icon" href="/unused.svg" type="image/svg+xml"><link rel="ICON" href="/blue.ico" type="image/x-icon">')
        elif p=='/three':body=document('Green SVG page','<base href="/icons/"><link rel="icon" href="green.svg" type="image/svg+xml">')
        elif p=='/fallback':body=document('Fallback icon page','<link rel="icon" href="/yellow.png"><link rel="icon" href="/oversize.png">')
        elif p=='/cross':body=document('Cross origin icon rejected',f'<link rel="icon" href="{other}/trap.png"><link rel="icon" href="/redirect-icon">')
        elif p=='/none':body=document('No declared icon')
        elif p.startswith('/private?'):body=document('Private hidden history')
        elif p=='/slow.png':
            slow_started.set();slow_release.wait(5);body=png_red;mime='image/png'
        elif p=='/blue.ico':body=ico_blue;mime='image/x-icon'
        elif p in ('/icons/green.svg','/unused.svg'):body=svg_green;mime='image/svg+xml'
        elif p=='/yellow.png':body=png_yellow;mime='image/png'
        elif p=='/oversize.png':body=b'X'*(512*1024+1);mime='image/png'
        elif p=='/redirect-icon':
            self.send_response(302);self.send_header('Location',other+'/redirect-trap.png');self.end_headers();return
        else:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers()
        try:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
if '--serve' in sys.argv:
    print(origin+'/two',flush=True)
    try:
        while True:time.sleep(1)
    except KeyboardInterrupt:pass
    finally:slow_release.set();server.shutdown();foreign.shutdown()
    sys.exit(0)
log=out/'browser.log';env=dict(os.environ,XDG_DATA_HOME=str(out/'data'),XDG_CONFIG_HOME=str(out/'config'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'window-manager.log').open('w'),stderr=subprocess.STDOUT,env=env);time.sleep(.4)
proc=subprocess.Popen([str(binary),str(bundle),origin+'/one',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,offset=0,timeout=12):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        m=re.search(pattern,read()[offset:],re.M)
        if m:return m
        if proc.poll() is not None:raise AssertionError('browser exited '+read()[-4000:])
        time.sleep(.04)
    raise AssertionError('Timeout '+pattern+'\n'+read()[-6500:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
def key(*keys):xd('key',*keys)
def nav(path):
    off=len(read());key('ctrl+l');xd('type','--clearmodifiers',origin+path);key('Return');return off
def frame(tab,action,offset=0):
    m=wait(r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action='+action+r' url=([^ ]*) history=(\d+)/(\d+) input=(\{[^\n]*\})$',offset)
    return int(m[1]),m[2],json.loads(m[5])
def icon(tab,doc,color,offset=0):
    wait(r'^TAB_ICON id='+str(tab)+r' document='+str(doc)+r' status=loaded$',offset)
    folder=out if tab==1 else out/f'tab-{tab}'
    im=Image.open(folder/f'tab-icon-{doc}.png').convert('RGB');assert im.size==(32,32)
    assert im.getpixel((16,16))==color,(tab,doc,im.getpixel((16,16)),color)
def shot(name):subprocess.run(['import','-window','root',str(out/(name+'.png'))],check=True,timeout=10)
def clipboard():return subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()
report={}
try:
    assert frame(1,'navigate')[1]==origin+'/one';assert slow_started.wait(4),'declared icon was not fetched'
    area=wait(r'^AREA (\d+) (\d+) (\d+) (\d+)$');assert tuple(map(int,area.groups()))==(0,0,640,400)
    wid=xd('search','--name','^Aurora — Alpha local history$').splitlines()[-1];xd('windowactivate','--sync',wid)
    # Icon network is held: actual input remains responsive before releasing it.
    off=len(read());xd('mousemove','--window',wid,400,96,'click',1);key('End');xd('type',' active')
    wait(r'^TAB_FRAME id=1 .* input=\{[^\n]*"value":"live active"[^\n]*\}$',off);assert not slow_release.is_set()
    off=nav('/two');assert frame(1,'navigate',off)[1]==origin+'/two';icon(1,2,(20,60,240),off);slow_release.set();time.sleep(.2)
    assert not re.search(r'^TAB_ICON id=1 document=1 status=loaded$',read(),re.M),'old icon published after replacement'
    assert '/unused.svg' not in hits,'successful primary icon unnecessarily fetched fallback'
    report['iconDoesNotBlockPageInput']=True;report['staleIconSuppressed']=True
    # Sidebar must actually show the decoded favicon, not merely a PNG artifact.
    off=len(read());key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 1$',off);m=wait(r'^TAB_OPEN_BOUNDS id=1 (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups())
    subprocess.run(['import','-window',wid,str(out/'tab-ico-window.png')],check=True,timeout=8)
    ui=Image.open(out/'tab-ico-window.png').convert('RGB')
    assert sum(1 for p in ui.crop((x,y,x+w,y+h)).getdata() if max(abs(a-b) for a,b in zip(p,(20,60,240)))<12)>8,'actual sidebar favicon not visible'
    key('ctrl+b');off=len(read());key('ctrl+t');wait(r'^TAB_CREATED id=2 count=2$',off)
    # Popular completion is local and Tab fills without submitting.
    before=list(hits);off=len(read());key('ctrl+l');xd('type','wiki');wait(r'^LOCAL_SUGGESTIONS id=2 count=1$',off);shot('local-popular-suggestions')
    key('Down');wait(r'^LOCAL_SUGGESTION_SELECTED id=2 index=0$',off);key('Tab');wait(r'^LOCAL_SUGGESTION_ACCEPT id=2 index=0 navigate=0$',off)
    key('ctrl+a','ctrl+c');time.sleep(.05);assert clipboard()=='https://www.wikipedia.org/';assert hits==before and not foreign_hits
    # Retained local history across tabs, actual keyboard navigation.
    off=len(read());key('ctrl+a');xd('type','Beta local');wait(r'^LOCAL_SUGGESTIONS id=2 count=1$',off);shot('local-history-suggestions')
    key('Down','Return');assert frame(2,'navigate',off)[1]==origin+'/two';icon(2,1,(20,60,240),off)
    report['popularTabNoNavigation']=True;report['historyKeyboardNavigation']=True
    off=nav('/three');assert frame(2,'navigate',off)[1]==origin+'/three';icon(2,2,(34,187,102),off);assert '/icons/green.svg' in hits
    off=nav('/fallback');frame(2,'navigate',off);icon(2,3,(245,210,25),off);assert hits.count('/oversize.png')==1 and hits.count('/yellow.png')==1
    off=nav('/cross');frame(2,'navigate',off);wait(r'^TAB_ICON id=2 document=4 status=fallback$',off);assert not foreign_hits
    before=list(hits);off=nav('/none');frame(2,'navigate',off);time.sleep(.3);assert len(hits)==len(before)+1 and '/favicon.ico' not in hits
    off=nav('/private?fixture=123');frame(2,'navigate',off)
    before=list(hits);off=len(read());key('ctrl+l');xd('type','Private hidden');wait(r'^LOCAL_SUGGESTIONS id=2 count=0$',off);assert hits==before
    off=len(read());key('ctrl+a');xd('type','wiki');key('ctrl+a');xd('type','zzzz-no-match');wait(r'^LOCAL_SUGGESTIONS id=2 count=0$',off)
    after_zero=len(read());time.sleep(.25);assert not re.search(r'^LOCAL_SUGGESTIONS id=2 count=[1-9]',read()[after_zero:],re.M),'stale debounce rendered superseded suggestions'
    key('ctrl+a');xd('type','? private draft');time.sleep(.3);assert hits==before and not foreign_hits
    off=len(read());key('ctrl+a');xd('type','No declared');wait(r'^LOCAL_SUGGESTIONS id=2 count=1$',off)
    m=wait(r'^LOCAL_SUGGESTION_BOUNDS id=2 index=0 (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
    wait(r'^LOCAL_SUGGESTION_ACCEPT id=2 index=0 navigate=1$',off);assert frame(2,'navigate',off)[1]==origin+'/none';report['historyMouseNavigation']=True
    # Reload from an empty focused address with popular suggestions open.
    # The next real page click must reach Aurora, not a stale popover.
    off=len(read());key('ctrl+l','ctrl+a','BackSpace');wait(r'^LOCAL_SUGGESTIONS id=2 count=[1-6]$',off)
    off=len(read());key('F5');wait(r'^LOCAL_SUGGESTIONS_CLOSED id=2$',off);assert frame(2,'reload',off)[1]==origin+'/none'
    off=len(read());xd('mousemove','--window',wid,300,85,'click',1);frame(2,'tap',off)
    assert not re.search(r'^LOCAL_SUGGESTION_ACCEPT',read()[off:],re.M);report['reloadDismissesPopup']=True
    report.update(svgBaseResolved=True,boundedIconFallback=True,foreignRejected=True,noImplicitFavicon=True,privateQueryNotRemembered=True,staleSuggestionsSuppressed=True,typedTextNetworkRequests=0,serverHits=hits,foreignHits=foreign_hits)
    (out/'tab-metadata-results.json').write_text(json.dumps(report,indent=2)+'\n');print('NATIVE_TAB_METADATA_LOCAL_SUGGESTIONS_PASS',json.dumps(report),flush=True)
finally:
    print('TAB_METADATA_SERVER_HITS',json.dumps({'local':hits,'foreign':foreign_hits}),flush=True)
    slow_release.set()
    if proc.poll() is None:proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate()
    try:wm.wait(timeout=3)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
    server.shutdown();server.server_close();foreign.shutdown();foreign.server_close()
