#!/usr/bin/env python3
"""Native GTK local Lua proof; exact original fixture assets only."""
import hashlib, json, os, re, subprocess, sys, threading, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from PIL import Image

binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4])
out.mkdir(parents=True,exist_ok=True)
disabled_compile='--disabled-compile' in sys.argv[4:]
origin='http://127.0.0.1:4191'
prefix='/aurora-lua/'
fixtures=Path(__file__).parent/'fixtures'
first=(fixtures/'linux-lua-pilot.html').read_bytes()
limit=(fixtures/'linux-lua-limits.html').read_bytes()
assert hashlib.sha256(first).hexdigest()=='9ca1649157ac59c8102381ea91618f6cb571104e62f153dac8761229abccd614'
assert hashlib.sha256(limit).hexdigest()=='d61948138c5d20a0804c44e7ce11b87ed541c8b0c735594d075327056fabc7ed'
pages={prefix+'first.html':first,prefix+'other.html':first,prefix+'replacement.html':first,
       prefix+'limit.html':limit,prefix+'tampered.html':first+b'<!-- altered response -->','/outside.html':first}
requests=[]
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        requests.append(self.path)
        if self.path not in pages:self.send_error(404);return
        body=pages[self.path];self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Content-Length',str(len(body)));self.end_headers()
        self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',4191),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'wm.log').open('w'),stderr=subprocess.STDOUT)
time.sleep(.5)
GOOD=(34,136,68);BAD=(170,34,34)
markers=['ready','boundary','click','micro','timer','cancel','armed','stale','isolation','memory','budget','recovered','escape','luaDisabled','jsEscape']
points={name:(76+(i%5)*110,66+(i//5)*80) for i,name in enumerate(markers)}
def wait(condition,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        try:
            x=condition()
            if x:return x
        except (FileNotFoundError,OSError):pass
        time.sleep(.04)
    raise AssertionError('timeout')
def regex(log,pattern,offset=0):
    try:return wait(lambda:re.search(pattern,log.read_text(errors='replace')[offset:],re.M))
    except AssertionError:raise AssertionError('missing '+pattern+'\n'+log.read_text(errors='replace')[-10000:])
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True,timeout=10).strip()
def key(*args):xd('key',*args)
def frame_path(folder,tab,frame):
    return (folder if tab==1 else folder/('tab-'+str(tab)))/('frame-%03d.png'%frame)
def has_pixels(path,good=(),bad=()):
    if not path.is_file():return False
    with Image.open(path) as im:
        im=im.convert('RGB')
        return im.size==(640,400) and all(im.getpixel(points[n])==GOOD for n in good) and all(im.getpixel(points[n])==BAD for n in bad)
def start(name,path,opt_in,smoke=False,mode='auto'):
    folder=out/name;folder.mkdir(exist_ok=True)
    env=dict(os.environ,XDG_DATA_HOME=str(folder/'data'),XDG_CONFIG_HOME=str(folder/'config'),AURORA_NATIVE_BUNDLE_MODE=mode)
    env.pop('AURORA_LINUX_LUA_PILOT',None)
    env.pop('AURORA_LINUX_JS1D_PILOT',None)
    if opt_in:
        env['AURORA_LINUX_LUA_PILOT']='1'
        env['AURORA_LINUX_JS1D_PILOT']='1'
    log=folder/'browser.log'
    args=[str(binary),str(bundle),origin+path,str(folder),'--no-update-check']
    if smoke:args.append('--smoke')
    proc=subprocess.Popen(args,stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
    return folder,log,proc
def stop(proc):
    if proc.poll() is None:
        try:key('ctrl+q');proc.wait(timeout=8)
        except Exception:
            proc.terminate()
            try:proc.wait(timeout=4)
            except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=4)
def smoke_disabled(name,path,opt_in,mode='auto'):
    folder,log,proc=start(name,path,opt_in,True,mode)
    try:
        assert proc.wait(timeout=40)==0,log.read_text(errors='replace')[-10000:]
        assert 'LUA_PILOT_POLICY enabled=0 id=0 active=0 executions=0 failures=0 js=0 modules=0' in log.read_text(errors='replace')
        assert has_pixels(frame_path(folder,1,1),bad=['ready','boundary','isolation','jsEscape'])
    finally:stop(proc)
def pss_kib(pid):
    return int(next(line.split()[1] for line in Path('/proc/%d/smaps_rollup'%pid).read_text().splitlines() if line.startswith('Pss:')))


# Construct the same repository-authored JS fixtures as the standalone test.
src=(Path(__file__).parent/'linux-js1d-pilot.py').read_text()
ns={}
exec(src[src.index("origin="):src.index("requests=[]")],ns)
js_origin=ns['origin'];js_prefix=ns['prefix'];js_pages=ns['pages'];js_points=ns['points']
poly=(fixtures/'linux-shared-dom-polyglot.html').read_bytes()
assert hashlib.sha256(poly).hexdigest()=='d1429289602d5f7d0c51f48c4fa3f6b903e6e1987f769e080d61377b31ba2bd5'
poly_path=js_prefix+'polyglot.html';poly_url=js_origin+poly_path
js_pages[poly_path]=poly
external=(fixtures/'linux-external-polyglot.html').read_bytes()
external_js=(fixtures/'linux-external-polyglot.js').read_bytes()
external_lua=(fixtures/'linux-external-polyglot.lua').read_bytes()
for b,digest in [(external,'ea55b9f035e5fe81241ed1b26e0d099731076686ba6608ef6ce867321168e2d5'),(external_js,'28610b16ff785b5c743d5c31ef68bd2ef20e2b80f50781e1ae614459e9ef79dd'),(external_lua,'196d08d1def50c89a1886590400d25b3784130792584155310366b837eab0a82')]:
    assert hashlib.sha256(b).hexdigest()==digest
external_path=js_prefix+'external.html';external_url=js_origin+external_path
external_js_path=js_prefix+'ext-js.js';external_lua_path=js_prefix+'ext-lua.lua'
js_pages[external_path]=external
js_pages[external_js_path]=external_js
js_pages[external_lua_path]=external_lua
js_requests=[];tampered=[True];poly_tampered=[False];external_mode=['normal'];external_started=threading.Event()
class JSHandler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        js_requests.append(self.path)
        if self.path not in js_pages:self.send_error(404);return
        body=js_pages[self.path]
        if self.path==external_js_path:
            if external_mode[0]=='redirect':
                self.send_response(302);self.send_header('Location',js_origin+js_prefix+'forbidden.js');self.end_headers();return
            if external_mode[0]=='missing':self.send_error(404);return
            if external_mode[0]=='delay':
                external_started.set();time.sleep(2.5)
            if external_mode[0]=='tampered-js':body+=b"\nmark('stale');\n"
        if self.path==external_lua_path and external_mode[0]=='tampered-lua':body+=b'\nmark("stale")\n'
        if (tampered[0] and self.path==js_prefix+'first.html') or (poly_tampered[0] and self.path==poly_path):body+=b'<!-- modified body -->'
        self.send_response(200)
        mime='text/javascript' if self.path==external_js_path else 'text/lua' if self.path==external_lua_path else 'text/html'
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Content-Length',str(len(body)));self.end_headers()
        try:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError):pass
js_server=ThreadingHTTPServer(('127.0.0.1',4189),JSHandler)
threading.Thread(target=js_server.serve_forever,daemon=True).start()
report={};proc=None
def pixelset(path,table,good=(),bad=()):
    if not path.is_file():return False
    with Image.open(path) as im:
        im=im.convert('RGB')
        return im.size==(640,400) and all(im.getpixel(table[k])==GOOD for k in good) and all(im.getpixel(table[k])==BAD for k in bad)
try:
    # URL matches compile/runtime opt-in but response SHA does not.
    folder=out/'tampered-js';folder.mkdir(exist_ok=True);log=folder/'browser.log'
    env=dict(os.environ,AURORA_LINUX_JS1D_PILOT='1',AURORA_LINUX_LUA_PILOT='1',AURORA_NATIVE_BUNDLE_MODE='auto',XDG_DATA_HOME=str(folder/'data'),XDG_CONFIG_HOME=str(folder/'cfg'))
    proc=subprocess.Popen([str(binary),str(bundle),js_origin+js_prefix+'first.html',str(folder),'--no-update-check','--smoke'],env=env,stdout=log.open('w'),stderr=subprocess.STDOUT)
    assert proc.wait(timeout=40)==0,log.read_text()
    assert 'JS1D_LINUX_POLICY enabled=0' in log.read_text() and 'LUA_PILOT_POLICY enabled=0' in log.read_text()
    assert pixelset(frame_path(folder,1,1),js_points,bad=['ready','initial','dom'])
    tampered[0]=False;report['exactJSBodyAdmission']=True
    folder,log,proc=start('mixed',prefix+'first.html',True)
    def pixels(tab,url,table,good=(),bad=(),action=None,offset=0):
        def condition():
            for m in reversed(list(re.finditer(r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action=(\S+) url=(\S+)',log.read_text(errors='replace')[offset:],re.M))):
                if m[3]!=url or (action and m[2]!=action):continue
                if pixelset(frame_path(folder,tab,int(m[1])),table,good,bad):return int(m[1])
        try:return wait(condition)
        except AssertionError:raise AssertionError(str((tab,url,good,bad,action))+'\n'+log.read_text(errors='replace')[-10000:])
    lua1=origin+prefix+'first.html';js2=js_origin+js_prefix+'other.html';js3=js_origin+js_prefix+'replacement.html'
    pixels(1,lua1,points,['ready','boundary','isolation'],['jsEscape','click'])
    lua_id=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0 js=0 modules=0$')[1])
    assert 'JS1D_LINUX_POLICY enabled=0' in log.read_text()
    wid=xd('search','--name','^Aurora — Lua Native Fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    def click(x,y):
        before=log.read_text(errors='replace')
        shown=re.findall(r'^TAB_SIDEBAR_VISIBLE ([01])$',before,re.M)
        xd('windowactivate','--sync',wid)
        xd('mousemove','--window',wid,400,240)
        if shown and shown[-1]=='1':
            regex(log,r'^TAB_SIDEBAR_VISIBLE 0$',len(before))
            time.sleep(.20)
        else:time.sleep(.28)
        xd('mousemove','--window',wid,x,y,'click',1)
    def nav(url):
        key('ctrl+l');key('ctrl+a');xd('type','--delay','1','--clearmodifiers',url);key('Return')
    o=len(log.read_text());click(220,326)
    pixels(1,lua1,points,['click','micro'],['timer','cancel','jsEscape'],'tap',o)
    pixels(1,lua1,points,['click','micro','timer'],['cancel','stale'],'timer',o)
    o=len(log.read_text());key('ctrl+t');regex(log,r'^TAB_CREATED id=2 count=2$',o)
    o=len(log.read_text());nav(js2)
    pixels(2,js2,js_points,['isolation','dom'],['micro','timer'],'navigate',o)
    js_id=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)',o)[1]);regex(log,r'^LUA_PILOT_POLICY enabled=0 id=0 active=0 executions=0 failures=0',o)
    o=len(log.read_text());click(220,326)
    pixels(2,js2,js_points,['micro','dom'],['timer'],'tap',o)
    pixels(2,js2,js_points,['micro','timer','dom'],[],'timer',o)
    before=(list(requests),list(js_requests));o=len(log.read_text());key('ctrl+Tab')
    regex(log,r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(lua1),o);time.sleep(.2);assert before==(requests,js_requests)
    o=len(log.read_text());click(405,326)
    pixels(1,lua1,points,['armed','click','timer'],['stale'],'tap',o)
    o=len(log.read_text());nav(js3)
    pixels(1,js3,js_points,['isolation','dom'],['stale','armed'],'navigate',o)
    js_new=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)',o)[1]);assert js_new!=js_id
    rel=regex(log,r'^LUA_PILOT_OWNER_RELEASE id='+str(lua_id)+r' close_ok=1 timers_before=(\d+) timers_after=0$',o);assert int(rel[1])>0
    pixels(1,js3,js_points,['replacement','isolation','dom'],['stale'],'timer',o)
    time.sleep(2.7)
    # Replace JS owner with authenticated Lua, never crossing state or globals.
    o=len(log.read_text());nav(origin+prefix+'replacement.html')
    pixels(1,origin+prefix+'replacement.html',points,['ready','boundary','isolation'],['stale','click','jsEscape'],'navigate',o)
    regex(log,r'^JS1D_LINUX_DESTROY id='+str(js_new)+r' ',o)
    regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0 js=0 modules=0$',o)
    o=len(log.read_text());key('ctrl+Tab');regex(log,r'^TAB_ACTIVATED id=2 count=2 url='+re.escape(js2),o)
    o=len(log.read_text());key('ctrl+w');regex(log,r'^TAB_CLOSED id=2 count=1$',o)
    key('ctrl+q');assert proc.wait(timeout=10)==0
    actual=log.read_text(errors='replace')
    created=re.findall(r'^JS1D_LINUX_CREATE id=(\d+)',actual,re.M)
    destroyed=re.findall(r'^JS1D_LINUX_DESTROY id=(\d+)',actual,re.M)
    assert len(created)==2 and sorted(created)==sorted(destroyed)
    lua_created=re.findall(r'^LUA_PILOT_POLICY enabled=1 id=(\d+)',actual,re.M)
    lua_closed=re.findall(r'^LUA_PILOT_OWNER_RELEASE id=(\d+) close_ok=1 timers_before=\d+ timers_after=0$',actual,re.M)
    assert len(lua_created)==2 and sorted(lua_created)==sorted(lua_closed)
    assert all(p in pages for p in requests) and all(p in js_pages for p in js_requests)
    report.update(twoActualTabs=True,physicalBothLanguages=True,microtaskBeforeTimer=True,languageReplacementBothWays=True,oldLuaTimerRevoked=True,nativeOwnerDisposal=True,noUnexpectedRequests=True)
    poly_names=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale','jsBoundary','luaBoundary']
    poly_points={name:(76+(i%5)*110,66+(i//5)*80) for i,name in enumerate(poly_names)}
    initial=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsBoundary','luaBoundary']
    untouched=['jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale']
    def poly_start(name,js,lua,smoke=True,url=poly_url):
        f=out/name;f.mkdir(exist_ok=True)
        env=dict(os.environ,XDG_DATA_HOME=str(f/'data'),XDG_CONFIG_HOME=str(f/'cfg'),AURORA_NATIVE_BUNDLE_MODE='auto')
        env.pop('AURORA_LINUX_JS1D_PILOT',None);env.pop('AURORA_LINUX_LUA_PILOT',None)
        if js:env['AURORA_LINUX_JS1D_PILOT']='1'
        if lua:env['AURORA_LINUX_LUA_PILOT']='1'
        l=f/'browser.log';args=[str(binary),str(bundle),url,str(f),'--no-update-check']
        if smoke:args.append('--smoke')
        return f,l,subprocess.Popen(args,env=env,stdout=l.open('w'),stderr=subprocess.STDOUT)
    for name,js,lua,tamper in [('poly-default',False,False,False),('poly-js-only',True,False,False),('poly-lua-only',False,True,False),('poly-altered',True,True,True)]:
        poly_tampered[0]=tamper
        folder,log,proc=poly_start(name,js,lua)
        assert proc.wait(timeout=40)==0,log.read_text()
        actual=log.read_text()
        assert 'JS1D_LINUX_POLICY enabled=0' in actual and 'LUA_PILOT_POLICY enabled=0' in actual
        assert pixelset(frame_path(folder,1,1),poly_points,bad=poly_names)
    poly_tampered[0]=False
    report['sameDocumentDualGateAndTamperRefused']=True
    folder,log,proc=poly_start('poly-both',True,True,False)
    pixels(1,poly_url,poly_points,initial,untouched,'navigate')
    first_js=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)')[1])
    first_lua=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0')[1])
    regex(log,r'^JS1D_LINUX_SCRIPT_COUNTS enabled=1 native_classic=2 module_refusals=0 ')
    wid=xd('search','--name','^Aurora — Shared DOM Fixture$').splitlines()[-1]
    o=len(log.read_text());click(220,326)
    pixels(1,poly_url,poly_points,initial+['jsClick','luaClick','jsMicro','luaMicro'],['jsTimer','luaTimer','stale'],'tap',o)
    pixels(1,poly_url,poly_points,initial+['jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer'],['stale'],'timer',o)
    report['sameDocumentActualSharedDOMAndIndependentLanguageJobs']=True
    o=len(log.read_text());click(405,326)
    pixels(1,poly_url,poly_points,['armed'],['stale'],'tap',o)
    o=len(log.read_text());nav(js3)
    pixels(1,js3,js_points,['replacement','isolation','dom'],['stale'],'timer',o)
    regex(log,r'^JS1D_LINUX_DESTROY id='+str(first_js)+r' ',o)
    regex(log,r'^LUA_PILOT_OWNER_RELEASE id='+str(first_lua)+r' close_ok=1 timers_before=\d+ timers_after=0$',o)
    time.sleep(2.7)
    frames=re.finditer(r'^TAB_FRAME id=1 frame=(\d+) action=\S+ url='+re.escape(poly_url)+r'(?= )',log.read_text(),re.M)
    assert not any(pixelset(frame_path(folder,1,int(m[1])),poly_points,good=['stale']) for m in frames)
    o=len(log.read_text());nav(poly_url)
    pixels(1,poly_url,poly_points,initial,untouched,'navigate',o)
    key('ctrl+q');assert proc.wait(timeout=10)==0
    actual=log.read_text(errors='replace')
    assert sorted(re.findall(r'^JS1D_LINUX_CREATE id=(\d+)',actual,re.M))==sorted(re.findall(r'^JS1D_LINUX_DESTROY id=(\d+)',actual,re.M))
    assert sorted(re.findall(r'^LUA_PILOT_POLICY enabled=1 id=(\d+)',actual,re.M))==sorted(re.findall(r'^LUA_PILOT_OWNER_RELEASE id=(\d+) close_ok=1 timers_before=\d+ timers_after=0$',actual,re.M))
    report['sameDocumentBothOwnersRevokedAndFreshReplacement']=True
    external_mode[0]='normal'
    before=len(js_requests)
    folder,log,proc=poly_start('external-both',True,True,False,external_url)
    pixels(1,external_url,poly_points,initial,untouched,'navigate')
    actual=log.read_text(errors='replace')
    assert js_requests[before:]==[external_path,external_js_path,external_lua_path],js_requests[before:]
    assert re.findall(r'^EXTERNAL_SCRIPT_ADMITTED language=(\S+)',actual,re.M)==['js','lua']
    wid=xd('search','--name','^Aurora — External Shared DOM Fixture$').splitlines()[-1]
    first_js=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)')[1])
    first_lua=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0')[1])
    o=len(log.read_text());click(220,326)
    pixels(1,external_url,poly_points,initial+['jsClick','luaClick','jsMicro','luaMicro'],['jsTimer','luaTimer','stale'],'tap',o)
    pixels(1,external_url,poly_points,initial+['jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer'],['stale'],'timer',o)
    o=len(log.read_text());key('ctrl+t');regex(log,r'^TAB_CREATED id=2 count=2$',o)
    o=len(log.read_text());nav(external_url)
    pixels(2,external_url,poly_points,initial,untouched,'navigate',o)
    regex(log,r'^JS1D_LINUX_CREATE id=(\d+)',o);regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0',o)
    o=len(log.read_text());key('ctrl+Tab');regex(log,r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(external_url),o)
    o=len(log.read_text());click(405,326)
    pixels(1,external_url,poly_points,['armed'],['stale'],'tap',o)
    o=len(log.read_text());nav(js3)
    pixels(1,js3,js_points,['replacement','isolation','dom'],['stale'],'timer',o)
    regex(log,r'^JS1D_LINUX_DESTROY id='+str(first_js)+r' ',o)
    regex(log,r'^LUA_PILOT_OWNER_RELEASE id='+str(first_lua)+r' close_ok=1 timers_before=\d+ timers_after=0$',o)
    key('ctrl+q');assert proc.wait(timeout=10)==0
    report['externalOrderedAdmissionPhysicalJobsAndIsolatedTabs']=True
    # Reject altered bytes or redirect/missing responses and continue the
    # other language's valid script. No unapproved origin or path is fetched.
    for mode in ['tampered-js','tampered-lua','redirect','missing']:
        before=len(js_requests);external_mode[0]=mode
        folder,log,proc=poly_start('external-'+mode,True,True,True,external_url)
        assert proc.wait(timeout=40)==0,log.read_text()
        actual=log.read_text(errors='replace')
        assert js_requests[before:]==[external_path,external_js_path,external_lua_path],js_requests[before:]
        admitted=re.findall(r'^EXTERNAL_SCRIPT_ADMITTED language=(\S+)',actual,re.M)
        if mode=='tampered-lua':
            assert admitted==['js'] and pixelset(frame_path(folder,1,1),poly_points,good=['jsStart'],bad=['luaSawJS','jsSawLua','stale'])
        else:
            assert admitted==['lua'] and pixelset(frame_path(folder,1,1),poly_points,good=['luaIsolated'],bad=['jsStart','jsSawLua','stale'])
    report['externalTamperRedirectAndMissingRefused']=True
    # New physical navigation request cancels the outstanding authenticated GET.
    external_mode[0]='delay';external_started.clear()
    folder,log,proc=poly_start('external-cancel',True,True,False,external_url)
    assert external_started.wait(20),'no actual delayed script request'
    wid=xd('search','--name','Aurora').splitlines()[-1];xd('windowactivate','--sync',wid)
    o=len(log.read_text());nav(js3)
    pixels(1,js3,js_points,['replacement','isolation','dom'],['stale'],'timer',o)
    time.sleep(2.7)
    assert 'EXTERNAL_SCRIPT_ADMITTED' not in log.read_text(errors='replace')
    key('ctrl+q');assert proc.wait(timeout=10)==0
    report['externalPhysicalNavigationCancelsOutstandingScript']=True
    assert all(p in pages for p in requests) and all(p in js_pages for p in js_requests)
    (out/'report.json').write_text(json.dumps(report,indent=2));print('PASS mixed native languages '+json.dumps(report),flush=True)
finally:
    if proc is not None:stop(proc)
    server.shutdown();server.server_close();js_server.shutdown();js_server.server_close()
    wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
