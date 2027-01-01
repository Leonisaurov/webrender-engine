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
code,name,actualold=version(old);new,newname,actualnew=version(nextbin);assert code==6 and new==7 and oldsource!=source and actualold==oldsource and actualnew==source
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
data=out/'data space %';home=out/'home';home.mkdir();root=data/'aurora-linux';env=dict(os.environ,XDG_DATA_HOME=str(data),HOME=str(home))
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
    shot('managed-bootstrap');off=len(read());click('UPDATE_RESTART_BOUNDS');wait('MANAGED_RESTART_LAUNCHED',off);draw(code,off);result('new',off);p.wait(timeout=10)
    mode='corrupt';off=len(read());click('UPDATE_CHECK_BOUNDS');result('new',off);off=len(read());click('UPDATE_INSTALL_BOUNDS');result('managed-error',off);current(code);report['crossSourceCorrupt']='rejected'
    mode='valid';off=len(read());click('UPDATE_CHECK_BOUNDS');result('new',off);off=len(read());click('UPDATE_INSTALL_BOUNDS');result('installed',off);current(new)
    assert os.readlink(root/'previous')==f'releases/{code}';assert 'confirmed=1' in (root/f'releases/{code}/release.meta').read_text()
    assert not re.search(r'BROWSER_IDENTITY AURORA-LINUX-ID-V1\|'+str(new)+r'\|',read())
    shot('installed-restart-pending');off=len(read());click('UPDATE_RESTART_BOUNDS');wait('MANAGED_RESTART_LAUNCHED',off);draw(new,off);result('current',off);shot('updated-window')
    wait('DESKTOP_PROMPT mode=automatic',off)
    desktopfile=data/'applications'/'dev.aurora.Linux.desktop';icon=data/'icons'/'hicolor'/'scalable'/'apps'/'dev.aurora.Linux.svg';default_bin=home/'.local'/'bin'
    assert not desktopfile.exists() and not icon.exists() and not default_bin.exists()
    def dw():return xd('search','--onlyvisible','--name','^Aurora — Integración de escritorio$').splitlines()[-1]
    def dc(tag):
        wait(tag+r' (-?\d+) (-?\d+) (\d+) (\d+)');time.sleep(.15)
        m=list(re.finditer(tag+r' (-?\d+) (-?\d+) (\d+) (\d+)',read()))[-1];x,y,w,h=map(int,m.groups());wid=dw()
        xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
    def action(tag,kind,ok):
        offset=len(read());dc(tag);return wait(r'DESKTOP_RESULT action='+kind+r' ok='+str(int(ok))+r' message=([^\n]+)',offset)
    shot('desktop-first-consent')
    action('DESKTOP_SKIP_BOUNDS','skip',True);assert not desktopfile.exists()
    xd('windowfocus','--sync',window());xd('key','ctrl+q');time.sleep(.5)
    off=len(read());p=launch(managed=True);draw(new,off);result('current',off);time.sleep(1.3)
    assert 'DESKTOP_PROMPT mode=automatic' not in read()[off:],'prompt repeated after skip'
    # Explicit Settings/Versiones entry opens the optional dialog again.
    off=len(read());open_panel();result('current',off);click('UPDATE_DESKTOP_BOUNDS');wait('DESKTOP_PROMPT mode=manual',off)
    desktopfile.parent.mkdir(parents=True,exist_ok=True);desktopfile.write_text('Unrelated fixture\n')
    action('DESKTOP_INSTALL_BOUNDS','desktop',False);assert desktopfile.read_text()=='Unrelated fixture\n';desktopfile.unlink()
    action('DESKTOP_INSTALL_BOUNDS','desktop',True);assert desktopfile.is_file() and icon.is_file()
    assert icon.read_bytes()==Path('public/logo.svg').read_bytes()
    subprocess.run(['desktop-file-validate',str(desktopfile)],check=True)
    import configparser,shlex
    cfg=configparser.ConfigParser(interpolation=None);cfg.read(desktopfile);entry=cfg['Desktop Entry']
    assert entry['Name']=='Aurora' and entry['Icon']=='dev.aurora.Linux' and entry['Terminal']=='false' and entry['Categories']=='Network;WebBrowser;'
    # Gtk's canonical key-file parser escapes backslashes before Exec parsing.
    cmd=shlex.split(entry['Exec'].replace('\\\\','\\').replace('%%','%'))
    assert cmd==[str(root/'run.sh')],cmd
    assert version(Path(cmd[0]))==(new,newname,source)
    original=desktopfile.read_bytes();action('DESKTOP_INSTALL_BOUNDS','desktop',True);assert desktopfile.read_bytes()==original
    desktopfile.unlink();action('DESKTOP_INSTALL_BOUNDS','desktop',True);assert desktopfile.read_bytes()==original
    # Actual terminal link points at stable launch script and works as command.
    m=action('DESKTOP_TERMINAL_BOUNDS','terminal',True)
    assert os.readlink(default_bin/'aurora')==str(root/'run.sh') and version(default_bin/'aurora')==(new,newname,source)
    assert 'PATH' in m[1]
    shot('desktop-installed')
    action('DESKTOP_REMOVE_BOUNDS','remove',True);assert not desktopfile.exists() and not icon.exists() and not (default_bin/'aurora').exists();current(new)
    custom=out/'custom prefix'/'bin';custom.mkdir(parents=True)
    dc('DESKTOP_PATH_BOUNDS');xd('key','ctrl+a');xd('type',str(custom))
    (custom/'aurora').write_text('unrelated command')
    action('DESKTOP_TERMINAL_BOUNDS','terminal',False);assert (custom/'aurora').read_text()=='unrelated command';(custom/'aurora').unlink()
    action('DESKTOP_TERMINAL_BOUNDS','terminal',True);assert os.readlink(custom/'aurora')==str(root/'run.sh');assert version(custom/'aurora')==(new,newname,source)
    action('DESKTOP_TERMINAL_BOUNDS','terminal',True)
    (custom/'aurora').unlink();(custom/'aurora').symlink_to('/usr/bin/false')
    action('DESKTOP_REMOVE_BOUNDS','remove',False);assert os.readlink(custom/'aurora')=='/usr/bin/false'
    (custom/'aurora').unlink();(custom/'aurora').symlink_to(root/'run.sh')
    action('DESKTOP_REMOVE_BOUNDS','remove',True);assert not (custom/'aurora').exists()
    action('DESKTOP_SKIP_BOUNDS','skip',True)
    report.update(desktop='validated',desktopExec=cmd[0],iconSha256=sha(Path('public/logo.svg').read_bytes()),desktopCollision='preserved',terminalCollision='preserved',changedLink='preserved',promptSkip='not-repeated',defaultLink='launched',customLink='launched',repair='verified',oldSource=oldsource)
    xd('windowfocus','--sync',window());xd('key','ctrl+q');time.sleep(.5)
    subprocess.run([str(root/'run.sh'),'--rollback'],check=True);current(code);report['rollback']='verified'
    assert all(x['cookie'] is None and x['authorization'] is None for x in hits)
    report.update(old=code,new=new,source=source,archiveSha256=sha(valid),archiveBytes=len(valid),hits=hits)
    (out/'managed-results.json').write_text(json.dumps(report,indent=2)+'\n');print('L6_TO_L7_DESKTOP_UPGRADE_PASS',json.dumps(report),flush=True)
finally:
    release.set()
    for p in processes:
        try:os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError:pass
    tls.shutdown();http.shutdown()
