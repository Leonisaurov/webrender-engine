#!/usr/bin/env python3
"""Actual native user consent on release-style (no automatic test grant) binary."""
import os,sys,re,time,subprocess,threading,json,hashlib
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
fixtures=Path(__file__).parent/'fixtures'
ns={};src=(Path(__file__).parent/'linux-js1d-pilot.py').read_text()
exec(src[src.index("origin="):src.index("requests=[]")],ns)
origin=ns['origin'];prefix=ns['prefix'];pages=dict(ns['pages'])
ext=prefix+'external.html';js=prefix+'ext-js.js';lua=prefix+'ext-lua.lua';limit=prefix+'limit.html'
pages[ext]=(fixtures/'linux-external-polyglot.html').read_bytes()
pages[js]=(fixtures/'linux-external-polyglot.js').read_bytes()
pages[lua]=(fixtures/'linux-external-polyglot.lua').read_bytes()
names=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale','jsBoundary','luaBoundary']
points={n:(76+(i%5)*110,66+(i//5)*80) for i,n in enumerate(names)}
initial=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsBoundary','luaBoundary']
untouched=['jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale']
requests=[];other_requests=[];icon_requests=[];other_icons=[]
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        # L22 deliberately fetches an ordinary root favicon fallback. This
        # inert local 404 is not a script/document admission request.
        if self.path=='/favicon.ico':
            icon_requests.append(self.path);self.send_error(404);return
        requests.append(self.path)
        if self.path not in pages:self.send_error(404);return
        body=pages[self.path];mime='text/javascript' if self.path==js else 'text/lua' if self.path==lua else 'text/html'
        self.send_response(200);self.send_header('Content-Type',mime+'; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
class OtherHandler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.path=='/favicon.ico':
            other_icons.append(self.path);self.send_error(404);return
        other_requests.append(self.path)
        if self.path!='/ordinary':self.send_error(404);return
        body=b'<!doctype html><html><head><title>Ordinary fixture</title></head><body>Ordinary page</body></html>'
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
servers=[ThreadingHTTPServer(('127.0.0.1',4189),Handler),ThreadingHTTPServer(('127.0.0.1',4191),OtherHandler)]
for server in servers:threading.Thread(target=server.serve_forever,daemon=True).start()
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'wm.log').open('w'),stderr=subprocess.STDOUT);time.sleep(.5)
# Even the explicit old CI auto env must not grant in the release-style build.
env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'),AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_LINUX_PILOT_TEST_AUTO='1',AURORA_LINUX_JS1D_PILOT='1',AURORA_LINUX_LUA_PILOT='1')
log=out/'browser.log'
proc=subprocess.Popen([str(binary),str(bundle),origin+ext,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,off=0,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        m=re.search(pattern,read()[off:],re.M)
        if m:return m
        assert proc.poll() is None,read()[-5000:]
        time.sleep(.045)
    raise AssertionError(pattern+'\n'+read()[-12000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True,timeout=10).strip()
def key(*a):xd('key',*a)
def frame(tab,url,action,off=0,good=(),bad=(),table=points):
    m=wait(r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action='+action+r' url='+re.escape(url)+r'(?= )',off)
    file=(out if tab==1 else out/('tab-'+str(tab)))/('frame-%03d.png'%int(m[1]))
    for _ in range(100):
        try:
            with Image.open(file) as im:
                im=im.convert('RGB')
                if im.size==(640,400):
                    assert all(im.getpixel(table[x])==(34,136,68) for x in good),[(x,im.getpixel(table[x])) for x in good]
                    assert all(im.getpixel(table[x])==(170,34,34) for x in bad),[(x,im.getpixel(table[x])) for x in bad]
                    return int(m[1])
        except (FileNotFoundError,OSError):pass
        time.sleep(.04)
    raise AssertionError(file)
def physical(x,y):
    xd('windowactivate','--sync',wid);xd('mousemove','--window',wid,400,240);time.sleep(.55);xd('mousemove','--window',wid,x,y,'click',1)
def screenshot(name):subprocess.run(['import','-window','root',str(out/(name+'.png'))],check=True,timeout=10)
def settings(tab,granted,eligible):
    before=read();shown=re.findall(r'^CHROME_REVEALED ([01])$',before,re.M)
    xd('mousemove','--window',wid,400,240)
    if shown and shown[-1]=='1':
        wait(r'^CHROME_REVEALED 0$',len(before));time.sleep(.20)
    off=len(read());xd('mousemove','--window',wid,320,1)
    m=wait(r'^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$',off)
    x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
    wait(r'^SCRIPT_CONTROL_STATE tab='+str(tab)+r' document=\d+ eligible='+str(eligible)+r' granted='+str(granted)+r'$',off)
    g=wait(r'^SCRIPT_CONTROL_BOUNDS (\d+) (\d+) (\d+) (\d+)$',off)
    x,y,w,h=map(int,g.groups());assert w>30 and h>10
    return x+w//2,y+h//2
def choose(tab,granted,name):
    x,y=settings(tab,granted,1);screenshot(name);off=len(read())
    xd('mousemove','--window',wid,x,y,'click',1)
    wait(r'^SCRIPT_CONTROL_ACTION tab='+str(tab)+r' document=\d+ grant='+str(1-granted)+r'$',off)
    return off
def nav(url):
    key('ctrl+l');key('ctrl+a');xd('type','--delay','1','--clearmodifiers',url);key('Return')
def dismiss():
    key('Escape');xd('mousemove','--window',wid,400,240);time.sleep(.6)
report={}
try:
    frame(1,origin+ext,'navigate',bad=names);assert requests==[ext],requests
    wid=xd('search','--name','^Aurora — External Shared DOM Fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    off=choose(1,0,'first-off-consent-control')
    frame(1,origin+ext,'reload',off,good=initial,bad=untouched)
    assert requests==[ext,ext,js,lua],requests
    wait(r'^SCRIPT_CONTROL_STATE tab=1 document=\d+ eligible=1 granted=1$',off)
    report['actualNativeGrantAndAutoEnvRefused']=True
    off=len(read());physical(220,326)
    frame(1,origin+ext,'tap',off,good=['jsClick','luaClick','jsMicro','luaMicro'])
    # Both timers may produce separate frames; wait actual second timer.
    m=wait(r'^TAB_FRAME id=1 frame=(\d+) action=timer url='+re.escape(origin+ext)+r'(?= )',off)
    second=off+m.end();frame(1,origin+ext,'timer',second,good=['jsTimer','luaTimer'])
    off=len(read());key('ctrl+t');wait(r'^TAB_CREATED id=2 count=2$',off)
    off=len(read());nav(origin+ext);frame(2,origin+ext,'navigate',off,bad=names)
    settings(2,0,1);screenshot('second-tab-default-off');dismiss()
    off=len(read());key('ctrl+Tab');wait(r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+ext),off)
    off=choose(1,1,'first-tab-granted-revoke-control')
    frame(1,origin+ext,'reload',off,bad=names)
    wait(r'^JS1D_LINUX_DESTROY id=\d+ ',off);wait(r'^LUA_PILOT_OWNER_RELEASE id=\d+ close_ok=1',off)
    report['tabConsentNotInheritedAndExplicitRevocation']=True
    off=choose(1,0,'grant-again');frame(1,origin+ext,'reload',off,good=initial)
    off=len(read());physical(405,326);frame(1,origin+ext,'tap',off,good=['armed'],bad=['stale'])
    assert other_requests==[] and other_icons==[],(other_requests,other_icons)
    off=len(read());nav('http://127.0.0.1:4191/ordinary')
    frame(1,'http://127.0.0.1:4191/ordinary','navigate',off)
    wait(r'^JS1D_LINUX_DESTROY id=\d+ ',off);wait(r'^LUA_PILOT_OWNER_RELEASE id=\d+ close_ok=1',off)
    settings(1,0,0);screenshot('ordinary-page-ineligible');dismiss()
    time.sleep(2.7)
    report['navigationRevokesBothArmedOwners']=True
    off=len(read());nav(origin+ext);frame(1,origin+ext,'navigate',off,bad=names)
    off=choose(1,0,'grant-before-failed-navigation');frame(1,origin+ext,'reload',off,good=initial)
    off=len(read());nav(origin+'/missing')
    wait(r'^ERROR action=navigate ',off)
    wait(r'^JS1D_LINUX_DESTROY id=\d+ ',off);wait(r'^LUA_PILOT_OWNER_RELEASE id=\d+ close_ok=1',off)
    report['failedNavigationRevokesGuestOwners']=True
    off=len(read());nav(origin+limit);frame(1,origin+limit,'navigate',off,bad=['memory','escape'],table=ns['points'])
    off=choose(1,0,'explicit-runaway-fixture-consent')
    frame(1,origin+limit,'reload',off,good=['memory'],bad=['escape'],table=ns['points'])
    wait(r'^JS1D_LINUX_EVAL id=\d+ kind=inline .* result=fatal ',off)
    wait(r'^JS1D_LINUX_DESTROY id=\d+ ',off)
    report['runawayStillBoundedAfterNativeGrant']=True
    key('ctrl+q');assert proc.wait(timeout=12)==0
    actual=read()
    assert sorted(re.findall(r'^JS1D_LINUX_CREATE id=(\d+)',actual,re.M))==sorted(re.findall(r'^JS1D_LINUX_DESTROY id=(\d+)',actual,re.M))
    assert sorted(re.findall(r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1',actual,re.M))==sorted(re.findall(r'^LUA_PILOT_OWNER_RELEASE id=(\d+) close_ok=1',actual,re.M))
    assert all(x in pages or x=='/missing' for x in requests) and other_requests==['/ordinary'],(requests,other_requests)
    assert len(other_icons)<=1,(other_requests,other_icons)
    report['inertLocalFaviconFallbacks']={'fixture':len(icon_requests),'ordinary':len(other_icons)}
    report['allOwnersReleasedAndNoUnauthorizedResources']=True
    (out/'report.json').write_text(json.dumps(report,indent=2));print('PASS native script consent '+json.dumps(report),flush=True)
finally:
    if proc.poll() is None:proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    for server in servers:server.shutdown();server.server_close()
    wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
