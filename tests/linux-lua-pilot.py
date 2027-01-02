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
    if opt_in:env['AURORA_LINUX_LUA_PILOT']='1'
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

report={'checks':{},'measurements':{},'requests':requests}
proc=None
try:
    if disabled_compile:
        smoke_disabled('compile-default',prefix+'first.html',True)
        report['checks']['compileDefaultOff']=True
    else:
        smoke_disabled('runtime-default',prefix+'first.html',False)
        smoke_disabled('outside','/outside.html',True)
        smoke_disabled('tampered',prefix+'tampered.html',True)
        smoke_disabled('source-mode',prefix+'first.html',True,'source')
        report['checks'].update(defaultOff=True,outsideRefused=True,tamperedRefused=True,sourceModeRefused=True)
        folder,log,proc=start('enabled',prefix+'first.html',True)
        def pixels(tab,good=(),bad=(),url=None,action=None,offset=0):
            pattern=r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action=(\S+) url=(\S+)'
            def condition():
                for m in reversed(list(re.finditer(pattern,log.read_text(errors='replace')[offset:],re.M))):
                    if action and m[2]!=action:continue
                    if url and m[3]!=origin+url:continue
                    path=frame_path(folder,tab,int(m[1]))
                    if has_pixels(path,good,bad):return int(m[1])
                return None
            try:return wait(condition)
            except AssertionError:raise AssertionError('missing pixel '+str((good,bad,url,action))+'\n'+log.read_text(errors='replace')[-10000:])
        pixels(1,good=['ready','boundary','isolation'],bad=['click','timer','cancel','armed','stale','jsEscape'],url=prefix+'first.html')
        firstId=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0 js=0 modules=0$')[1])
        report['checks']['nativeLuaSharedDomAndNoGuestPrivilege']=True
        report['measurements']['initialProcessPssKiB']=pss_kib(proc.pid)
        assert list(map(int,regex(log,r'^AREA (\d+) (\d+) (\d+) (\d+)$').groups()))==[0,0,640,400]
        wid=xd('search','--name','^Aurora — Lua Native Fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
        def click(x,y):
            xd('mousemove','--window',wid,400,240);time.sleep(.28)
            xd('mousemove','--window',wid,x,y,'click',1)
        def nav(path):
            key('ctrl+l');key('ctrl+a');xd('type','--delay','1','--clearmodifiers',origin+path);key('Return')
        offset=len(log.read_text());started=time.monotonic_ns();click(220,326)
        pixels(1,good=['click','micro'],bad=['timer','cancel','stale','jsEscape'],url=prefix+'first.html',action='tap',offset=offset)
        report['measurements']['physicalTapObservationMs']=(time.monotonic_ns()-started)/1e6
        pixels(1,good=['click','micro','timer'],bad=['cancel','stale'],url=prefix+'first.html',action='timer',offset=offset)
        time.sleep(.8)
        assert has_pixels(sorted(folder.glob('frame-*.png'))[-1],good=['click','micro','timer'],bad=['cancel','stale'])
        report['checks']['physicalTapMicrotaskTimerCancellation']=True
        report['measurements']['postTimerProcessPssKiB']=pss_kib(proc.pid)
        offset=len(log.read_text());key('ctrl+t');regex(log,r'^TAB_CREATED id=2 count=2$',offset)
        offset=len(log.read_text());nav(prefix+'other.html')
        pixels(2,good=['ready','boundary','isolation'],bad=['click','armed','stale'],url=prefix+'other.html',action='navigate',offset=offset)
        otherId=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0 js=0 modules=0$',offset)[1]);assert otherId!=firstId
        report['measurements']['twoTabsProcessPssKiB']=pss_kib(proc.pid)
        before=list(requests);offset=len(log.read_text());key('ctrl+Tab')
        regex(log,r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+prefix+'first.html'),offset)
        time.sleep(.2);assert requests==before
        offset=len(log.read_text());click(405,326)
        pixels(1,good=['armed','click','timer'],bad=['stale','cancel'],action='tap',offset=offset)
        offset=len(log.read_text());nav(prefix+'replacement.html')
        pixels(1,good=['ready','boundary','isolation'],bad=['stale','armed','click'],url=prefix+'replacement.html',action='navigate',offset=offset)
        replacementId=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=1 failures=0 js=0 modules=0$',offset)[1]);assert replacementId not in (firstId,otherId)
        release=regex(log,r'^LUA_PILOT_OWNER_RELEASE id='+str(firstId)+r' close_ok=1 timers_before=(\d+) timers_after=0$',offset)
        assert int(release[1])>0
        time.sleep(2.7)
        assert not any(has_pixels(p,good=['stale']) for p in folder.glob('frame-*.png'))
        report['checks']['isolatedTabsAndReplacementRevokesTimers']=True
        offset=len(log.read_text());nav(prefix+'limit.html')
        pixels(1,good=['memory','budget','recovered'],bad=['escape','jsEscape'],url=prefix+'limit.html',action='navigate',offset=offset)
        limitId=int(regex(log,r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1 executions=2 failures=1 js=0 modules=0$',offset)[1])
        assert limitId not in (firstId,otherId,replacementId)
        report['checks']['memoryAndInstructionCeilingGuard']=True
        offset=len(log.read_text());key('ctrl+Tab');regex(log,r'^TAB_ACTIVATED id=2 count=2 url='+re.escape(origin+prefix+'other.html'),offset)
        offset=len(log.read_text());key('ctrl+w')
        activated=regex(log,r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+prefix+'limit.html'),offset)
        regex(log,r'^TAB_CLOSED id=2 count=1$',offset+activated.end())
        key('ctrl+q');assert proc.wait(timeout=10)==0
        actual=log.read_text(errors='replace')
        created=re.findall(r'^LUA_PILOT_POLICY enabled=1 id=(\d+)',actual,re.M)
        closed=re.findall(r'^LUA_PILOT_OWNER_RELEASE id=(\d+) close_ok=1 timers_before=\d+ timers_after=0$',actual,re.M)
        assert len(created)==len(set(created)) and sorted(created)==sorted(closed),(created,closed)
        report['checks']['allNativeStatesExplicitlyDisposed']=True
        report['measurements']['nativeStates']=len(created)
        report['measurements']['measurementsAreNotCrossLanguageBenchmark']=True
    assert all(path in pages for path in requests),requests
    report['checks']['noGuestOrUnexpectedRequests']=True
    (out/'report.json').write_text(json.dumps(report,indent=2))
    print('PASS isolated native Linux Lua '+json.dumps(report['checks'],sort_keys=True),flush=True)
finally:
    if proc is not None:stop(proc)
    server.shutdown();server.server_close()
    wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
