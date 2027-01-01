#!/usr/bin/env python3
"""Real GTK managed install/restart with two exact-source version variants.
The local TLS endpoint never contacts public servers or installs system files."""
import os,sys,ssl,subprocess,time,re,json,threading,tarfile,io,gzip,hashlib,shutil,fcntl,signal
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
old,oldbundle,nextbin,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:6]);oldsource,source=sys.argv[6:8];favicon=Path(sys.argv[8]).resolve()
out.mkdir(parents=True,exist_ok=True)
def sha(b):return hashlib.sha256(b).hexdigest()
def version(p):
    s=subprocess.check_output([str(p),'--version'],text=True).strip()
    m=re.fullmatch(r'Aurora Linux ([\d.]+) versionCode=(\d+) arch=x86_64 source=([a-f0-9]{40})',s)
    assert m,s
    return int(m[2]),m[1],m[3]
code,name,actualold=version(old);new,newname,actualnew=version(nextbin);assert code==7 and new==8 and oldsource!=source and actualold==oldsource and actualnew==source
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
def dw():return xd('search','--onlyvisible','--name','^Aurora — Integración de escritorio$').splitlines()[-1]
def dc(tag):
    wait(tag+r' (-?\d+) (-?\d+) (\d+) (\d+)');time.sleep(.3)
    m=list(re.finditer(tag+r' (-?\d+) (-?\d+) (\d+) (\d+)',read()))[-1];x,y,w,h=map(int,m.groups());wid=dw()
    # Historical L7 emitted bounds only on initial map. A long status line
    # enlarges its dialog; the close/skip action stays fixed above the live
    # bottom margin, so use actual window geometry for that specific control.
    latest_identity=list(re.finditer(r'BROWSER_IDENTITY AURORA-LINUX-ID-V1\|(\d+)\|',read()))[-1]
    if tag=='DESKTOP_SKIP_BOUNDS' and int(latest_identity[1])==code:
        geom=xd('getwindowgeometry','--shell',wid);ww=int(re.search(r'WIDTH=(\d+)',geom)[1]);hh=int(re.search(r'HEIGHT=(\d+)',geom)[1])
        xd('mousemove','--window',wid,ww//2,hh-33,'click',1)
    else:xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
def action(tag,kind,ok):
    offset=len(read());dc(tag);return wait(r'DESKTOP_RESULT action='+kind+r' ok='+str(int(ok))+r' message=([^\n]+)',offset)
def close_browser():
    xd('windowfocus','--sync',window());xd('key','ctrl+q');time.sleep(.5)
def check_entry(path,icon,expected_id):
    import configparser,shlex
    subprocess.run(['desktop-file-validate',str(path)],check=True)
    cfg=configparser.ConfigParser(interpolation=None);cfg.read(path);entry=cfg['Desktop Entry']
    assert entry['Name']=='Aurora' and entry['Icon']==str(icon) and entry['Terminal']=='false' and entry['Categories']=='Network;WebBrowser;'
    assert entry['StartupWMClass']==expected_id
    cmd=shlex.split(entry['Exec'].replace('\\\\','\\').replace('%%','%'));assert cmd==[str(root/'run.sh')],cmd
    assert version(Path(cmd[0]))==(new,newname,source)
    return cmd
def scenario(label,collision=False):
    global data,root,env,ev,mode
    data=out/(label+' data space %');root=data/'aurora-linux';env=dict(os.environ,XDG_DATA_HOME=str(data),HOME=str(home));ev=out/('evidence-'+label);ev.mkdir()
    mode='valid';off=len(read()) if log.exists() else 0
    p=launch();draw(code,off);result('new',off);before=len(hits)
    click('UPDATE_MANAGE_BOUNDS');result('installed',off);current(code)
    assert not any(x['path']==archive_path for x in hits[before:])
    assert all((loose/k).read_bytes()==v for k,v in oldfiles.items())
    off=len(read());click('UPDATE_RESTART_BOUNDS');wait('MANAGED_RESTART_LAUNCHED',off);draw(code,off);result('new',off);p.wait(timeout=10)
    wait('DESKTOP_PROMPT mode=automatic',off)
    oldfile=data/'applications'/'dev.aurora.Linux.desktop';oldicon=data/'icons'/'hicolor'/'scalable'/'apps'/'dev.aurora.Linux.svg'
    newfile=data/'applications'/'io.github.leonisaurov.Aurora.desktop';newicon=data/'icons'/'hicolor'/'scalable'/'apps'/'io.github.leonisaurov.Aurora-web-v1.svg'
    assert not oldfile.exists() and not newfile.exists()
    action('DESKTOP_INSTALL_BOUNDS','desktop',True);legacy_file=oldfile.read_bytes();legacy_icon=oldicon.read_bytes()
    assert legacy_icon==Path('public/logo.svg').read_bytes() and legacy_icon!=favicon.read_bytes()
    shot(label+'-actual-l7-desktop')
    custom=out/(label+' custom prefix')/'bin';custom.mkdir(parents=True)
    dc('DESKTOP_PATH_BOUNDS');xd('key','ctrl+a');xd('type',str(custom));action('DESKTOP_TERMINAL_BOUNDS','terminal',True)
    assert version(custom/'aurora')==(code,name,oldsource);target=os.readlink(custom/'aurora')
    action('DESKTOP_SKIP_BOUNDS','skip',True)
    zetafile=data/'applications'/'Zetacode.desktop';zetaicon=oldicon.parent/'zetacode.svg'
    zetafile.write_text('Unrelated Zetacode launcher fixture\n');zetaicon.write_text('Unrelated Zetacode icon fixture\n')
    if collision:newfile.write_text('Unrelated new-ID collision fixture\n')
    if collision:
        mode='corrupt';off=len(read());open_panel();result('new',off);off=len(read());click('UPDATE_INSTALL_BOUNDS');result('managed-error',off);current(code);report['crossRevisionCorruption']='rejected'
    mode='valid';off=len(read())
    if collision:click('UPDATE_CHECK_BOUNDS')
    else:open_panel()
    result('new',off);off=len(read());click('UPDATE_INSTALL_BOUNDS');result('installed',off);current(new)
    assert os.readlink(root/'previous')==f'releases/{code}'
    assert not re.search(r'BROWSER_IDENTITY AURORA-LINUX-ID-V1\|'+str(new)+r'\|',read()[off:]),'new browser booted before restart'
    off=len(read());click('UPDATE_RESTART_BOUNDS');wait('MANAGED_RESTART_LAUNCHED',off);draw(new,off);result('current',off)
    if collision:
        wait('DESKTOP_MIGRATION ok=0',off);wait('DESKTOP_PROMPT mode=automatic',off)
        assert newfile.read_text()=='Unrelated new-ID collision fixture\n' and oldfile.read_bytes()==legacy_file and oldicon.read_bytes()==legacy_icon
        shot(label+'-collision-preserved');newfile.unlink()
        action('DESKTOP_INSTALL_BOUNDS','desktop',True);action('DESKTOP_SKIP_BOUNDS','skip',True);report['collision']='preserved and explicitly repaired'
    else:
        wait('DESKTOP_MIGRATION ok=1',off)
        assert 'DESKTOP_PROMPT mode=automatic' not in read()[off:],'already-consented migration prompted again'
        report['automaticMigration']='verified'
    assert newfile.is_file() and newicon.read_bytes()==favicon.read_bytes()
    assert not oldfile.exists() and not oldicon.exists()
    assert zetafile.read_text()=='Unrelated Zetacode launcher fixture\n' and zetaicon.read_text()=='Unrelated Zetacode icon fixture\n'
    assert os.readlink(custom/'aurora')==target and version(custom/'aurora')==(new,newname,source)
    cmd=check_entry(newfile,newicon,'io.github.leonisaurov.Aurora')
    identity=subprocess.check_output(['xprop','-id',window(),'WM_CLASS'],text=True);assert 'io.github.leonisaurov.Aurora'.lower() in identity.lower(),identity
    (out/(label+'-wm-class.txt')).write_text(identity)
    wait('DESKTOP_ICON_THEME name=io.github.leonisaurov.Aurora-web-v1 available=1',off)
    wait(r'DESKTOP_CACHE_FINISHED program=/usr/bin/update-desktop-database ok=1',off)
    wait(r'DESKTOP_CACHE_FINISHED program=/usr/bin/gtk-update-icon-cache ok=1',off)
    subprocess.run(['rsvg-convert','-w','128','-h','128','-o',str(out/(label+'-installed-icon.png')),str(newicon)],check=True)
    shot(label+'-actual-l8-window')
    state=(root/'desktop-integration.ini').read_text();assert 'desktopRevision=2' in state and 'legacyOwned=false' in state and str(custom) in state
    report[label]={'oldIconSha256':sha(legacy_icon),'newIconSha256':sha(newicon.read_bytes()),'desktopExec':cmd[0],'wmClass':identity.strip(),'terminalPreserved':True,'foreignPreserved':True,'cacheCommandsCompleted':True}
    close_browser();subprocess.run([str(root/'run.sh'),'--rollback'],check=True);current(code)
    assert version(custom/'aurora')==(code,name,oldsource) and newicon.read_bytes()==favicon.read_bytes()
try:
    scenario('normal')
    scenario('collision',True)
    assert all(x['cookie'] is None and x['authorization'] is None for x in hits)
    report.update(old=code,new=new,oldSource=oldsource,source=source,webFaviconSha256=sha(favicon.read_bytes()),archiveSha256=sha(valid),archiveBytes=len(valid),hits=hits,rollback='verified')
    (out/'managed-results.json').write_text(json.dumps(report,indent=2)+'\n');print('L7_TO_L8_WEB_FAVICON_MIGRATION_PASS',json.dumps(report),flush=True)
finally:
    release.set()
    for p in processes:
        try:os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError:pass
    tls.shutdown();http.shutdown()
