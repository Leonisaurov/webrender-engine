#!/usr/bin/env python3
"""Actual GTK startup and asynchronous updater against a local TLS fixture.
The test executable differs only by the compile-time loopback feed/CA seam.
No release archive is requested and no external endpoint is contacted.
"""
import json,os,re,socket,ssl,subprocess,sys,threading,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer

product,test_binary,bundle,out=map(Path,sys.argv[1:5])
product=product.resolve();test_binary=test_binary.resolve();bundle=bundle.resolve();out.mkdir(parents=True,exist_ok=True)
source=sys.argv[5]
expected=subprocess.check_output([str(product),'--version'],text=True).strip()
identity=re.fullmatch(r'Aurora Linux (\d+\.\d+\.\d+) versionCode=(\d+) arch=x86_64 source=([a-f0-9]{40})',expected)
assert identity and identity.group(3)==source,expected
name=identity.group(1);version=int(identity.group(2));assert 1<version<2147483647
new_code=version+1
assert subprocess.check_output([str(test_binary),'--version'],text=True).strip()==expected
fixture_path='/webrender-engine/linux/update.json'
cert=out/'test-tls.crt';key=out/'test-tls.key'
subprocess.run(['openssl','req','-x509','-nodes','-newkey','rsa:2048','-days','1','-keyout',str(key),'-out',str(cert),'-subj','/CN=127.0.0.1',
    '-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:TRUE'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
page_hits=[];update_hits=[];other_hits=[];lock=threading.Lock()
scenario={'mode':'same','started':threading.Event(),'release':threading.Event()}
page=b'''<!doctype html><title>Updater startup fixture</title><style>html,body{margin:0;background:#14213d;color:white}input{position:absolute;left:10px;top:45px;width:230px;height:32px;background:white;color:black}h1{margin:4px}</style><h1>Local browser page</h1><input id="q" type="text"><script>throw Error("no page JS")</script>'''
class PageHandler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.path!='/page':self.send_error(404);return
        page_hits.append(self.path);time.sleep(.7)
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(page)));self.end_headers()
        try:self.wfile.write(page)
        except (BrokenPipeError,ConnectionResetError):pass
pages=ThreadingHTTPServer(('127.0.0.1',0),PageHandler)
threading.Thread(target=pages.serve_forever,daemon=True).start();page_url=f'http://127.0.0.1:{pages.server_port}/page'

def manifest(code=None):
    if code is None:code=new_code
    return {'schema':1,'platform':'linux','arch':'x86_64','versionCode':code,'versionName':name if code==version else f'0.1.{code}',
            'sourceRevision':'a'*40,'size':123456,'sha256':'b'*64,
            'url':origin+f'/webrender-engine/linux/aurora-linux-x86_64-{code}.tar.gz',
            'notes':'Prueba local de una nueva versión. No instalar automáticamente.'}
class UpdateHandler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.path!=fixture_path:
            other_hits.append(self.path);self.send_error(400);return
        with lock:
            mode=scenario['mode'];started=scenario['started'];release=scenario['release']
            update_hits.append({'path':self.path,'mode':mode,'userAgent':self.headers.get('User-Agent'),'cookie':self.headers.get('Cookie'),'authorization':self.headers.get('Authorization'),'referer':self.headers.get('Referer')})
            started.set()
        if mode.startswith('slow'):release.wait(9)
        if mode=='redirect':
            self.send_response(302);self.send_header('Location',f'/webrender-engine/linux/aurora-linux-x86_64-{new_code}.tar.gz');self.send_header('Content-Length','0');self.end_headers();return
        if mode=='missing':
            self.send_response(404);self.send_header('Content-Length','0');self.end_headers();return
        data=manifest(version if mode=='same' else version-1 if mode=='older' else new_code);mime='application/json; charset=utf-8'
        if mode=='bad-schema':data['schema']=2
        if mode=='bad-arch':data['arch']='arm64'
        if mode=='bad-platform':data['platform']='android'
        if mode=='bad-url':data['url']='https://example.invalid/aurora.tar.gz'
        if mode=='bad-path':data['url']=origin+'/other/aurora-linux-x86_64-6.tar.gz'
        if mode=='bad-hash':data['sha256']='x'*64
        if mode=='bad-source':data['sourceRevision']='0'*40
        if mode=='bad-size':data['size']=60*1024*1024
        if mode=='bad-code':data['versionCode']=float(new_code)
        if mode=='bad-name':data['versionName']='<b>6</b>'
        if mode=='bad-notes':data['notes']='release\u202e hidden'
        if mode=='unknown-field':data['unsafe']='extra'
        if mode=='bad-mime':mime='text/html'
        raw=json.dumps(data,separators=(',',':'),ensure_ascii=False).encode()
        if mode=='duplicate':raw=raw[:-1]+(f',"versionCode":{new_code}'+'}').encode()
        if mode=='comment':raw=b'/* comment */'+raw
        if mode=='trailing':raw=raw+b'{}'
        if mode=='nested':raw=raw.replace(b'"schema":1',b'"schema":{"value":1}')
        if mode=='nul-escape':raw=raw.replace(b'".tar.gz"',b'".tar.gz\\u0000"') if b'".tar.gz"' in raw else raw.replace(b'.tar.gz"',b'.tar.gz\\u0000"')
        if mode=='large':raw=b'{"oversize":"'+b'a'*40000+b'"}'
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(raw)));self.end_headers()
        try:self.wfile.write(raw)
        except (BrokenPipeError,ConnectionResetError,ssl.SSLError):pass
updates=ThreadingHTTPServer(('127.0.0.1',0),UpdateHandler)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(cert,key);updates.socket=ctx.wrap_socket(updates.socket,server_side=True)
origin=f'https://127.0.0.1:{updates.server_port}';feed=origin+fixture_path
threading.Thread(target=updates.serve_forever,daemon=True).start()
bad=subprocess.run([str(product),str(bundle),page_url,'--update-test-feed',feed],capture_output=True,text=True,timeout=4)
assert bad.returncode==2 and 'Unknown option' in bad.stderr,'production accepts updater test override'
bad=subprocess.run([str(test_binary),str(bundle),page_url,'--update-test-feed','https://example.invalid'+fixture_path],capture_output=True,text=True,timeout=4)
assert bad.returncode==2,'test override accepts external endpoint'
def set_mode(mode):
    with lock:
        scenario['release'].set();scenario.update(mode=mode,started=threading.Event(),release=threading.Event())
        return scenario['started'],scenario['release']
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
class Run:
    def __init__(self,label,override=feed,ca=True,disabled=False):
        self.dir=out/label;self.dir.mkdir(exist_ok=True);self.log=self.dir/'browser.log'
        args=[str(test_binary),str(bundle),page_url,str(self.dir),'--update-test-feed',override]
        if ca:args+=['--update-test-ca',str(cert)]
        if disabled:args+=['--no-update-check']
        # Explicit environment proxy must not redirect the privileged updater.
        env=dict(os.environ,HTTPS_PROXY='https://127.0.0.1:1',https_proxy='https://127.0.0.1:1')
        self.p=subprocess.Popen(args,stdout=self.log.open('w'),stderr=subprocess.STDOUT,env=env)
        self.wid=None
    def text(self):return self.log.read_text(errors='replace')
    def wait(self,predicate,label,timeout=15):
        end=time.monotonic()+timeout
        while time.monotonic()<end:
            value=predicate()
            if value:return value
            if self.p.poll() is not None:raise RuntimeError(label+' app exited '+self.text()[-3500:])
            time.sleep(.06)
        raise RuntimeError('Timeout '+label+'\n'+self.text()[-4000:])
    def draw(self):
        t=self.wait(lambda:re.search(r'STARTUP_FIRST_DRAW_MS (\d+)',self.text()),'first draw')
        self.wid=xd('search','--name','^Aurora — Updater startup fixture$').splitlines()[-1];xd('windowfocus','--sync',self.wid)
        assert '"scriptEvaluations":0' in self.text() and '"moduleEvaluations":0' in self.text()
        return int(t.group(1))
    def result(self,state,offset=0,timeout=15):
        m=self.wait(lambda:re.search(r'UPDATE_RESULT state='+state+r' code=(\d+) elapsed=(\d+) link=(\d+) source=(\S+)',self.text()[offset:]),state,timeout)
        assert (m.group(3)=='1')==(state=='new'),m.group()
        return {'state':state,'code':int(m.group(1)),'elapsed':int(m.group(2)),'link':int(m.group(3)),'source':m.group(4)}
    def key(self,*keys):xd('windowfocus','--sync',self.wid);xd('key',*keys)
    def click_from(self,pattern,offset=0):
        self.wait(lambda:re.search(pattern+r' (-?\d+) (-?\d+) (\d+) (\d+)',self.text()[offset:]),pattern)
        time.sleep(.25);m=list(re.finditer(pattern+r' (-?\d+) (-?\d+) (\d+) (\d+)',self.text()[offset:]))[-1]
        x,y,w,h=map(int,m.groups());xd('mousemove','--window',self.wid,x+w//2,y+h//2,'click',1)
    def rootshot(self,name):
        time.sleep(.15);subprocess.run(['import','-window','root',str(out/name)],check=True,timeout=8)
    def close(self):
        if self.p.poll() is None:
            if self.wid:self.key('ctrl+q')
            else:self.p.terminate()
        assert self.p.wait(timeout=10)==0
    def cleanup(self):
        if self.p.poll() is None:self.p.terminate()
        try:self.p.wait(timeout=6)
        except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
report={'version':expected,'states':[]};runs=[]
try:
    # Baseline actual first draw: same browser executable and same delayed page,
    # auto check disabled, no update request until the user's manual action.
    set_mode('same');base=Run('baseline',disabled=True);runs.append(base);report['baselineDrawMs']=base.draw()
    assert not update_hits and 'UPDATE_STARTED' not in base.text()
    offset=len(base.text());xd('mousemove','--window',base.wid,320,1);base.click_from('CHROME_UPDATE_BUTTON',offset)
    base.rootshot('manual-panel-open-window.png')
    base.wait(lambda:'UPDATE_POPOVER_MAPPED' in base.text()[offset:],'actual floating settings popover map')
    base.click_from('SETTINGS_UPDATES_BOUNDS',offset);base.wait(lambda:'SETTINGS_ACTIONS page=updates check=1 cancel=0 close=0' in base.text()[offset:],'idle updates only check')
    assert not update_hits and 'UPDATE_STARTED' not in base.text()[offset:],'opening settings or updates initiated a request'
    base.rootshot('updates-idle-window.png');base.click_from('UPDATE_CHECK_BOUNDS',offset)
    report['states'].append(base.result('current',offset));assert len(update_hits)==1 and 'UPDATE_STARTED mode=manual' in base.text()[offset:]
    # Actual Back returns to appearance without network; re-open updates and check.
    offset=len(base.text());base.click_from('SETTINGS_BACK_BOUNDS');base.wait(lambda:'SETTINGS_PAGE appearance' in base.text()[offset:],'physical update Back');assert len(update_hits)==1
    offset=len(base.text());base.click_from('SETTINGS_UPDATES_BOUNDS',offset);base.wait(lambda:'SETTINGS_PAGE updates' in base.text()[offset:],'physical updates row');base.click_from('UPDATE_CHECK_BOUNDS',offset)
    report['states'].append(base.result('current',offset));assert len(update_hits)==2
    base.rootshot('manual-current-window.png')
    base.close()

    started,release=set_mode('slow-new');auto=Run('automatic');runs.append(auto);report['slowAutoDrawMs']=auto.draw()
    assert started.wait(4),'automatic update request absent'
    text=auto.text();assert 'UPDATE_STARTED mode=automatic' in text and text.index('UPDATE_STARTED mode=automatic')<text.index('STARTUP_FIRST_DRAW_MS')
    assert 'UPDATE_RESULT' not in text,'page startup waited for feed'
    area=re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',text,re.M);x,y,w,h=map(int,area.groups())
    xd('mousemove','--window',auto.wid,x+50,y+58,'click',1);xd('type','page usable')
    auto.wait(lambda:'"value":"page usable"' in auto.text(),'page interaction while feed pending')
    assert 'UPDATE_RESULT' not in auto.text()
    release.set();new=auto.result('new');report['states'].append(new)
    assert new['code']==new_code and new['source']=='a'*40
    assert 'UPDATE_LINK uri='+manifest()['url']+' sha256='+'b'*64+' size=123456' in auto.text()
    auto.rootshot('automatic-new-version-window.png')
    # A new-version notice must not make the browser page modal.
    xd('mousemove','--window',auto.wid,x+50,y+58,'click',1);xd('key','End');xd('type',' more')
    auto.wait(lambda:'"value":"page usable more"' in auto.text(),'non-modal new-version notice')
    # Explicit physical recheck of the nonmodal new-version notice must
    # close/reopen the native popover before changing its grab mode.
    auto.wait(lambda:'UPDATE_CHECK_BOUNDS' in auto.text(),'new notice check bounds')
    set_mode('same');offset=len(auto.text());auto.click_from('UPDATE_CHECK_BOUNDS')
    report['states'].append(auto.result('current',offset));auto.wait(lambda:'SETTINGS_POPOVER_CLOSED' in auto.text()[offset:] and 'UPDATE_POPOVER_MAPPED' in auto.text()[offset:] and 'UPDATE_CHECK_BOUNDS' in auto.text()[offset:],'passive to modal recheck mapping')
    assert 'Gdk-CRITICAL' not in auto.text()[offset:],'native popup grab mode changed while mapped'
    report['noticeRecheckMapped']=True
    auto.key('Escape')
    scenarios=[('same','current'),('older','older'),('bad-schema','invalid'),('bad-arch','invalid'),('bad-platform','invalid'),
               ('bad-url','invalid'),('bad-path','invalid'),('bad-hash','invalid'),('bad-source','invalid'),('bad-size','invalid'),
               ('bad-code','invalid'),('bad-name','invalid'),('bad-notes','invalid'),('unknown-field','invalid'),
               ('bad-mime','invalid'),('duplicate','invalid'),('comment','invalid'),('trailing','invalid'),('nested','invalid'),('nul-escape','invalid'),
               ('large','invalid'),('redirect','invalid'),('missing','offline')]
    for mode,state in scenarios:
        set_mode(mode);offset=len(auto.text());auto.key('ctrl+shift+u')
        r=auto.result(state,offset);r['fixture']=mode;report['states'].append(r)
        assert 'UPDATE_LINK' not in auto.text()[offset:],mode
    auto.rootshot('manual-offline-window.png')
    started,release=set_mode('slow-cancel');offset=len(auto.text());auto.key('ctrl+shift+u');assert started.wait(5)
    auto.key('Escape');cancelled=auto.result('cancelled',offset);report['states'].append(cancelled);release.set()
    assert 'UPDATE_CANCEL_REQUESTED' in auto.text()[offset:]
    started,release=set_mode('slow-timeout');offset=len(auto.text());auto.key('ctrl+shift+u');assert started.wait(5)
    timeout=auto.result('offline',offset,10);report['states'].append(timeout);release.set()
    assert 4000<=timeout['elapsed']<=6500,timeout
    auto.close()

    # Fresh hidden Settings: cancel the manual request before its popup maps.
    # A pending reveal is part of the same user action, not a page Escape.
    started,release=set_mode('slow-cancel');early=Run('cancel-before-popup',disabled=True);runs.append(early);early.draw()
    offset=len(early.text());early.key('ctrl+shift+u');assert started.wait(5)
    assert 'UPDATE_POPOVER_MAPPED' not in early.text()[offset:],'fixture did not reach the pre-map cancellation window'
    early.key('Escape');cancel=early.result('cancelled',offset);release.set()
    assert 'UPDATE_CANCEL_REQUESTED' in early.text()[offset:]
    time.sleep(.45);assert 'UPDATE_POPOVER_MAPPED' not in early.text()[offset:],'cancelled update popup appeared after Escape'
    report['states'].append(cancel);report['cancelBeforePopup']=True;early.close()

    # Actual disconnected TCP endpoint and untrusted TLS; both render the
    # page before/independently of the update outcome, and no link is shown.
    dead=socket.socket();dead.bind(('127.0.0.1',0))
    offline=Run('offline',override=f'https://127.0.0.1:{dead.getsockname()[1]}'+fixture_path);runs.append(offline)
    offline.draw();report['states'].append(offline.result('offline'));offline.close();dead.close()
    before=len(update_hits);untrusted=Run('untrusted-tls',ca=False);runs.append(untrusted)
    untrusted.draw();report['states'].append(untrusted.result('offline'));assert len(update_hits)==before
    untrusted.close()

    started,release=set_mode('slow-close');closing=Run('close-during-check');runs.append(closing)
    closing.draw();assert started.wait(5);t=time.monotonic();closing.close();report['closeDuringCheckMs']=round((time.monotonic()-t)*1000);release.set()
    assert report['closeDuringCheckMs']<6500,'close waited unbounded for feed'
    assert 'UPDATE_RESULT state=new' not in closing.text()
    assert not other_hits,other_hits
    assert all(x['path']==fixture_path and x['userAgent']=='Aurora-Linux-Updater' and x['cookie'] is None and x['authorization'] is None and x['referer'] is None for x in update_hits),update_hits
    report['requests']=update_hits;report['otherRequests']=other_hits;report['pageHits']=page_hits
    report['note']='Matched delayed local page, actual GTK render and interaction before delayed TLS manifest completion; timings are observations, not a speedup claim. No archive downloaded.'
    (out/'update-results.json').write_text(json.dumps(report,indent=2)+'\n')
    print('LINUX_UPDATER_STARTUP_NEW_CURRENT_OLDER_INVALID_TLS_OFFLINE_CANCEL_REDIRECT_OK',json.dumps(report),flush=True)
finally:
    with lock:scenario['release'].set()
    for run in runs:run.cleanup()
    pages.shutdown();updates.shutdown();cert.unlink(missing_ok=True);key.unlink(missing_ok=True)
