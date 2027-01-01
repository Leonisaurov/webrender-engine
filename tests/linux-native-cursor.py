#!/usr/bin/env python3
"""Physical X11 motion; assert actual GtkWidget GdkCursor names, no extra paint."""
import os,re,sys,json,time,subprocess,threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
hits=[]
page=b'''<!doctype html><html><head><title>Cursor fixture</title><style>
html,body{margin:0;height:1200px;background:white}
.box{position:absolute;left:280px;width:200px;height:35px;line-height:35px}
#link{top:65px} #override{top:115px;cursor:default} #authored{top:165px;cursor:crosshair}
#nested{top:215px} #nested span{cursor:text} #fallback{top:265px;cursor:url("/not-requested.cur"),help}
#below{top:520px}
</style></head><body><a id="link" class="box" href="/next"><span>Nested link</span></a>
<a id="override" class="box" href="/next">Authored default</a>
<div id="authored" class="box">Authored crosshair</div>
<a id="nested" class="box" href="/next"><span>Text override</span></a>
<div id="fallback" class="box">Cursor fallback</div><a id="below" class="box" href="/next">Below fold link</a>
</body></html>'''
second=b'<!doctype html><title>Second cursor tab</title><style>body{margin:0;background:white}</style><div style="position:absolute;left:280px;top:65px;width:200px;height:35px;cursor:wait">Wait cursor</div>'
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        hits.append(self.path)
        if self.path not in ('/','/next'):self.send_error(404);return
        data=page if self.path=='/' else second
        self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(data)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}';log=out/'browser.log'
env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=env);time.sleep(.4)
proc=subprocess.Popen([str(binary),str(bundle),origin+'/',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,offset=0,timeout=15):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        m=re.search(pattern,read()[offset:],re.M)
        if m:return m
        assert proc.poll() is None,read()[-4000:]
        time.sleep(.05)
    raise AssertionError(pattern+'\n'+read()[-5000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
def move(x,y):xd('mousemove','--window',wid,x,y)
def cursor(name,x,y,tab=1):
    off=len(read());move(x,y);wait(r'^NATIVE_CURSOR tab='+str(tab)+r' document=\d+ requested='+name+r' actual='+name+'$',off)
    return name
def frames():return len(re.findall(r'^TAB_FRAME ',read(),re.M))
report={}
try:
    wait(r'^TAB_FRAME id=1 .*action=navigate');wid=xd('search','--name','^Aurora — Cursor fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    move(500,325);time.sleep(.35);count=frames()
    report['hover']=[cursor('pointer',305,80),cursor('default',305,130),cursor('crosshair',305,180),cursor('text',305,230),cursor('help',305,280),cursor('default',510,330)]
    time.sleep(.3);assert frames()==count,'Hover repainted document'
    assert '/not-requested.cur' not in hits,hits
    # Move out into actual native toolbar area; no page pointer leaks.
    cursor('pointer',305,80);off=len(read());move(350,1);wait(r'^NATIVE_CURSOR tab=1 document=1 requested=default actual=default$',off)
    move(500,330);time.sleep(.6)
    # A stationary pointer is updated after the scroll result, not just motion.
    move(305,360);off=len(read());xd('click',5);xd('click',5);wait(r'^TAB_FRAME id=1 .*action=scroll',off)
    wait(r'^NATIVE_CURSOR tab=1 document=1 requested=pointer actual=pointer$',off)
    report['afterScroll']='pointer'
    off=len(read());xd('key','ctrl+t');wait(r'^TAB_CREATED id=2 count=2$',off);wait(r'^NATIVE_CURSOR tab=1 document=1 requested=default actual=default$',off)
    xd('key','ctrl+l');xd('type','--clearmodifiers',origin+'/next');xd('key','Return');wait(r'^TAB_FRAME id=2 .*action=navigate',off)
    move(500,330);time.sleep(.6);cursor('wait',305,80,2)
    off=len(read());xd('key','ctrl+Tab');wait(r'^TAB_ACTIVATED id=1 count=2 ',off);wait(r'^NATIVE_CURSOR tab=2 document=1 requested=default actual=default$',off)
    move(500,330);time.sleep(.3);cursor('pointer',305,360)
    assert '/not-requested.cur' not in hits,hits
    report['tabIsolation']=True;report['zeroHoverPaints']=True;report['noCursorURLFetch']=True;report['hits']=hits
    (out/'report.json').write_text(json.dumps(report,indent=2)+'\n');print('NATIVE_CURSOR_PHYSICAL_OK',json.dumps(report))
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
