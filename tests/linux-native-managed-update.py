#!/usr/bin/env python3
"""Real GTK managed install/restart with two exact-source version variants.
The local TLS endpoint never contacts public servers or installs system files."""
import os,sys,ssl,subprocess,time,re,json,threading,tarfile,io,gzip,hashlib,shutil,fcntl,signal
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
old,oldbundle,nextbin,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:6]);oldsource,source=sys.argv[6:8]
out.mkdir(parents=True,exist_ok=True)
def sha(b):return hashlib.sha256(b).hexdigest()
def version(p):
    s=subprocess.check_output([str(p),'--version'],text=True).strip()
    m=re.fullmatch(r'Aurora Linux ([\d.]+) versionCode=(\d+) arch=x86_64 source=([a-f0-9]{40})',s)
    assert m,s
    return int(m[2]),m[1],m[3]
code,name,actualold=version(old);new,newname,actualnew=version(nextbin);assert (new==code+1 or (sys.argv[8:]==['--l8-direct-to-l11'] and (code,new)==(8,11)) or (sys.argv[8:]==['--l8-direct-to-l12'] and (code,new)==(8,12)) or (sys.argv[8:]==['--l8-direct-to-l13'] and (code,new)==(8,13)) or (sys.argv[8:]==['--l8-direct-to-l14'] and (code,new)==(8,14)) or (sys.argv[8:]==['--l8-direct-to-l15'] and (code,new)==(8,15)) or (sys.argv[8:]==['--l8-direct-to-l16'] and (code,new)==(8,16)) or (sys.argv[8:]==['--l8-direct-to-l17'] and (code,new)==(8,17)) or (sys.argv[8:]==['--l8-direct-to-l18'] and (code,new)==(8,18)) or (sys.argv[8:]==['--l8-direct-to-l19'] and (code,new)==(8,19)) or (sys.argv[8:]==['--l8-direct-to-l20'] and (code,new)==(8,20))) and actualold==oldsource and actualnew==source and oldsource!=source
def package(binary):
    files={'aurora-browser':binary.read_bytes(),'aurora-engine.js':(oldbundle if binary==old else bundle).read_bytes(),'SOURCE_SHA':(version(binary)[2]+'\n').encode(),'README.txt':b'Local managed fixture\n','run.sh':b'#!/bin/sh\nexit 99\n'}
    files['SHA256SUMS']=''.join(f'{sha(v)}  {k}\n' for k,v in sorted(files.items())).encode()
    return files
files=package(nextbin)
def archive(mode='valid'):
    data=dict(files);prefix=f'aurora-linux-x86_64-{new}/'
    if mode=='oversize':data['README.txt']=b'x'*65537
    if mode=='badidentity':data['aurora-browser']=old.read_bytes()
    if mode in ('oversize','badidentity'):
        data['SHA256SUMS']=''.join(f'{sha(v)}  {k}\n' for k,v in sorted(data.items()) if k!='SHA256SUMS').encode()
    buf=io.BytesIO()
    with gzip.GzipFile(fileobj=buf,mode='wb',mtime=0) as gz:
        with tarfile.open(fileobj=gz,mode='w',format=tarfile.USTAR_FORMAT) as tf:
            d=tarfile.TarInfo(prefix);d.type=tarfile.DIRTYPE;tf.addfile(d)
            for k,v in data.items():
                i=tarfile.TarInfo(prefix+k);i.size=len(v);i.mode=0o755 if k=='aurora-browser' else 0o644;tf.addfile(i,io.BytesIO(v))
            if mode in ('traversal','absolute','symlink','hardlink','duplicate'):
                i=tarfile.TarInfo({'traversal':prefix+'../escape','absolute':'/tmp/aurora-test-escape','duplicate':prefix+'README.txt','oversize':prefix+'README.txt'}.get(mode,prefix+'link'))
                if mode in ('symlink','hardlink'):i.type=tarfile.SYMTYPE if mode=='symlink' else tarfile.LNKTYPE;i.linkname='/tmp/aurora-test-escape'
                elif mode=='oversize':i.size=65537
                else:i.size=1
                tf.addfile(i,io.BytesIO(b'x'*i.size))
    return buf.getvalue()
valid=archive();archives={m:archive(m) for m in ['traversal','absolute','symlink','hardlink','duplicate','oversize','badidentity']}
cert=out/'test.crt';key=out/'test.key'
subprocess.run(['openssl','req','-x509','-nodes','-newkey','rsa:2048','-days','1','-keyout',str(key),'-out',str(cert),'-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:TRUE'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
mode='valid';hits=[];started=threading.Event();release=threading.Event()
page=b'<!doctype html><title>Managed updater fixture</title><h1>Native update fixture</h1><p>Page scripts disabled.</p>'
path='/webrender-engine/linux/update.json';archive_path=f'/webrender-engine/linux/aurora-linux-x86_64-{new}.tar.gz'
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        m=mode;data=archives.get(m,valid)
        hits.append({'mode':m,'path':self.path,'cookie':self.headers.get('Cookie'),'authorization':self.headers.get('Authorization')})
        if self.path==path:
            body=json.dumps({'schema':1,'platform':'linux','arch':'x86_64','versionCode':new,'versionName':newname,'sourceRevision':source,'size':len(data),'sha256':sha(data),'url':origin+archive_path,'notes':'Local fixture'}).encode();mime='application/json'
        elif self.path==archive_path:
            started.set()
            if m=='redirect':self.send_response(302);self.send_header('Location','/unexpected');self.send_header('Content-Length','0');self.end_headers();return
            body=data if m!='corrupt' else bytes([data[0]^1])+data[1:];mime='application/gzip'
        elif self.path=='/page':body=page;mime='text/html; charset=utf-8'
        else:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers()
        try:
            if self.path==archive_path and m=='slow':
                self.wfile.write(body[:4096]);self.wfile.flush();release.wait(45);self.wfile.write(body[4096:])
            else:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError,ssl.SSLError):pass
tls=ThreadingHTTPServer(('127.0.0.1',0),Handler);ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(cert,key);tls.socket=ctx.wrap_socket(tls.socket,server_side=True)
threading.Thread(target=tls.serve_forever,daemon=True).start();origin=f'https://127.0.0.1:{tls.server_port}';feed=origin+path
http=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=http.serve_forever,daemon=True).start();page_url=f'http://127.0.0.1:{http.server_port}/page'
loose=out/'loose';loose.mkdir();oldfiles=package(old)
for k,v in oldfiles.items():
    (loose/k).write_bytes(v);(loose/k).chmod(0o755 if k=='aurora-browser' else 0o644)
root=out/'data'/'aurora-linux';env=dict(os.environ,XDG_DATA_HOME=str(out/'data'),AURORA_DESKTOP_TEST_DISABLE_PROMPT='1')
log=out/'browser.log';ev=out/'evidence';ev.mkdir();processes=[]
def read():return log.read_text(errors='replace')
def wait(pattern,offset=0,timeout=25):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        m=re.search(pattern,read()[offset:])
        if m:return m
        time.sleep(.08)
    raise AssertionError('Timeout '+pattern+'\n'+read()[-5000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
def window():
    return xd('search','--onlyvisible','--name','^Aurora — Managed updater fixture$').splitlines()[-1]
def click(tag,offset=0):
    # Managed restart appends a new process to this log. Never click a popup
    # coordinate emitted by the previous process, particularly with delayed
    # compact-chrome reveal; require an actual fresh widget mapping.
    offset=max(offset,read().rfind('BROWSER_IDENTITY '))
    wait(tag+r' (-?\d+) (-?\d+) (\d+) (\d+)',offset);time.sleep(.15)
    m=list(re.finditer(tag+r' (-?\d+) (-?\d+) (\d+) (\d+)',read()[offset:]))[-1]
    x,y,w,h=map(int,m.groups());wid=window();xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
def open_panel(offset=0):
    xd('windowfocus','--sync',window());xd('key','ctrl+shift+u')
def current(n):
    assert os.readlink(root/'current')==f'releases/{n}'
    assert version(root/'run.sh')==(code,name,oldsource) if n==code else version(root/'run.sh')==(new,newname,source)
def result(s,offset=0):return wait(r'UPDATE_RESULT state='+s+r' ',offset,70)
def draw(n,offset=0):
    wait(r'BROWSER_IDENTITY AURORA-LINUX-ID-V1\|'+str(n)+r'\|',offset)
    wait(r'STARTUP_FIRST_DRAW_MS \d+',offset);window()
def launch(managed=False):
    args=[str(root/'run.sh')] if managed else [str(loose/'aurora-browser'),str(loose/'aurora-engine.js')]
    p=subprocess.Popen(args+[page_url,'--evidence-dir',str(ev),'--update-test-feed',feed,'--update-test-ca',str(cert)],env=env,stdout=log.open('a'),stderr=subprocess.STDOUT,start_new_session=True)
    processes.append(p);return p
def shot(n):subprocess.run(['import','-window','root',str(out/(n+'.png'))],check=True,timeout=10)
report={}
try:
    p=launch();draw(code);result('new');assert not any(x['path']==archive_path for x in hits)
    click('UPDATE_MANAGE_BOUNDS');result('installed');current(code);assert not any(x['path']==archive_path for x in hits)
    assert all((loose/k).read_bytes()==v for k,v in oldfiles.items())
    shot('managed-bootstrap');off=len(read());click('UPDATE_RESTART_BOUNDS');wait('MANAGED_RESTART_LAUNCHED',off);draw(code,off);result('new',off);wait('UPDATE_POPOVER_MAPPED',off);p.wait(timeout=10)
    if code==17:
        # L17 passive notice switches GTK grab mode on a mapped surface if its
        # Check control is pressed. Exercise the real supported manual route
        # without changing the installed old binary or any negative assertions.
        off=len(read());xd('key','Escape');wait('SETTINGS_POPOVER_CLOSED',off)
        off=len(read());open_panel(off);result('new',off);wait('UPDATE_POPOVER_MAPPED',off);wait('UPDATE_CHECK_BOUNDS',off)
        report['old17ManualReopen']=True
    for m in ['corrupt','redirect','traversal','absolute','symlink','hardlink','duplicate','oversize','badidentity']:
        mode=m;check_off=len(read());click('UPDATE_CHECK_BOUNDS');result('new',check_off);off=len(read());click('UPDATE_INSTALL_BOUNDS',check_off);result('managed-error',off);current(code);report[m]='rejected'
    mode='valid';off=len(read());click('UPDATE_CHECK_BOUNDS');result('new',off)
    with (root/'.lock').open('r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);off=len(read());click('UPDATE_INSTALL_BOUNDS');result('managed-error',off);current(code)
    report['lock']='rejected'
    mode='slow';started.clear();release.clear();off=len(read());click('UPDATE_CHECK_BOUNDS');result('new',off);off=len(read());click('UPDATE_INSTALL_BOUNDS');assert started.wait(10);click('UPDATE_CANCEL_BOUNDS',off);release.set();result('cancelled',off);current(code);report['cancel']='preserved'
    mode='slow';started.clear();release.clear();off=len(read());click('UPDATE_CHECK_BOUNDS');result('new',off);click('UPDATE_INSTALL_BOUNDS');assert started.wait(10)
    pid=int(xd('getwindowpid',window()));os.kill(pid,signal.SIGKILL);release.set();time.sleep(.4);current(code);report['interruption']='preserved'
    mode='valid';boot_off=len(read());p=launch(managed=True);draw(code,boot_off);result('new',boot_off);wait('UPDATE_POPOVER_MAPPED',boot_off);off=len(read());click('UPDATE_INSTALL_BOUNDS',boot_off);result('installed',off);current(new)
    assert os.readlink(root/'previous')==f'releases/{code}';assert 'confirmed=1' in (root/f'releases/{code}/release.meta').read_text()
    assert not re.search(r'BROWSER_IDENTITY AURORA-LINUX-ID-V1\|'+str(new)+r'\|',read())
    shot('installed-restart-pending');off=len(read());click('UPDATE_RESTART_BOUNDS');wait('MANAGED_RESTART_LAUNCHED',off);draw(new,off);result('current',off);shot('updated-window')
    xd('windowfocus','--sync',window());xd('key','ctrl+q');time.sleep(.5)
    subprocess.run([str(root/'run.sh'),'--rollback'],check=True);current(code);report['rollback']='verified'
    assert all(x['cookie'] is None and x['authorization'] is None for x in hits)
    report.update(old=code,new=new,oldSource=oldsource,source=source,archiveSha256=sha(valid),archiveBytes=len(valid),hits=hits)
    (out/'managed-results.json').write_text(json.dumps(report,indent=2)+'\n');print('Managed update PASS',json.dumps(report),flush=True)
finally:
    release.set()
    for p in processes:
        try:os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError:pass
    tls.shutdown();http.shutdown()
