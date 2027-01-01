#!/usr/bin/env python3
"""Matched native terminal image failure memo vs transient HTTP and actual web CORS fallback."""
import io,json,re,subprocess,sys,threading,time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from PIL import Image
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out.mkdir(parents=True,exist_ok=True)
mode=sys.argv[4];assert mode in ('baseline','candidate')
bg=(20,33,61);terminal_color=(79,190,130);transient_color=(202,88,20);cors_color=(50,145,210)
def png(color):
    b=io.BytesIO();Image.new('RGB',(16,16),color).save(b,'PNG');return b.getvalue()
seen=[];lock=threading.Lock();repaired=False;transient_count=0
class Server(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        global transient_count
        with lock:
            seen.append({'server':self.server.label,'path':self.path,'origin':self.headers.get('Origin'),'repaired':repaired})
            if self.path=='/transient.png':transient_count+=1
            transient_number=transient_count;fix=repaired
        status=200;mime='image/png'
        if self.path=='/terminal.ico':
            data=png(terminal_color) if fix else b'only a malformed original icon, not a recognized image'
        elif self.path=='/transient.png':
            if transient_number==1:status=503;data=b'local transient unavailable';mime='text/plain'
            else:data=png(transient_color)
        elif self.path=='/cors.png':data=png(cors_color)
        elif self.path=='/page':
            mime='text/html';data=('<!doctype html><title>Bounded native image retries</title><style>html,body{margin:0;background:#14213d}.tile{position:absolute;top:8px;width:32px;height:32px;background-repeat:no-repeat;background-size:32px 32px}#terminal{left:8px;background-image:url('+cdn+'/terminal.ico)}#transient{left:52px;background-image:url('+cdn+'/transient.png)}</style><div id="terminal" class="tile"></div><div id="transient" class="tile"></div>').encode()
        elif self.path=='/reference':
            mime='text/html';data=b'<!doctype html><style>html,body{margin:0;background:#14213d}img{display:block;width:32px;height:32px}</style><body></body>'
        else:self.send_error(404);return
        self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers()
        try:self.wfile.write(data)
        except(BrokenPipeError,ConnectionResetError):pass
def server(label):
    s=ThreadingHTTPServer(('127.0.0.1',0),Server);s.label=label;threading.Thread(target=s.serve_forever,daemon=True).start();return s,'http://127.0.0.1:%d'%s.server_port
main,base=server('document');asset,cdn=server('cdn')
log=out/'browser.log';p=subprocess.Popen([str(binary),str(bundle),base+'/page',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors='replace')
def frames():return re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',logs(),re.M)
def wait(fn,label,timeout=15):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        value=fn()
        if value:return value
        if p.poll() is not None:raise RuntimeError('Browser exited:\n'+logs()[-6000:])
        time.sleep(.06)
    raise RuntimeError('Timeout '+label+'\n'+logs()[-10000:])
def latest(action=None,after=0):return next((f for f in reversed(frames()) if int(f[0])>after and (action is None or f[1]==action) and f[2]==base+'/page'),None)
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def pixels(f):
    path=out/f'frame-{int(f[0]):03}.png'
    if not path.exists():return None
    im=Image.open(path).convert('RGB');return [im.getpixel((24,24)),im.getpixel((68,24))]
def count(path):return sum(row['path']==path for row in seen)
try:
    initial=wait(lambda:latest('navigate'),'initial page')
    first=wait(lambda:(f if (f:=latest()) and pixels(f)==[bg,transient_color] else None),'transient 503 fallback renders')
    wait(lambda:re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'actual native draw')
    wid=xd('search','--name','^Aurora — ').splitlines()[-1];xd('windowfocus','--sync',wid)
    time.sleep(.35);before=latest()
    s0=count('/terminal.ico');t0=count('/transient.png')
    assert t0==2,(t0,seen)
    assert pixels(before)==[bg,transient_color],(before,pixels(before))
    # Force actual new native viewport/layout; no document-generation change.
    xd('windowsize','--sync',wid,760,540)
    resized=wait(lambda:latest('resize',int(before[0])),'same-generation resize')
    time.sleep(.35);after=latest();s1=count('/terminal.ico');t1=count('/transient.png')
    assert pixels(after)==[bg,transient_color],(after,pixels(after))
    if mode=='baseline':assert s0>=2 and s1>=s0,(s0,s1,seen)
    else:assert s0==s1==1,(s0,s1,seen)
    assert t1==2,(t1,seen)
    # A real explicit reload must create a new Page/cache not a global blacklist.
    with lock:repaired=True
    xd('key','ctrl+r')
    reload=wait(lambda:latest('reload',int(after[0])),'explicit new-generation reload')
    recovered=wait(lambda:(f if (f:=latest(after=int(after[0]))) and pixels(f)==[terminal_color,transient_color] else None),'formerly rejected URL recovered')
    time.sleep(.25);s2=count('/terminal.ico');assert s2==s1+1,(s1,s2,seen)
    t2=count('/transient.png');assert t2==t1+1,(t1,t2,seen)
    xd('key','ctrl+q');assert p.wait(timeout=10)==0
    native=list(seen)
    if mode=='candidate':
        subprocess.run(['node',str(Path(__file__).with_name('linux-resource-cors-reference.mjs')),base+'/reference',cdn+'/cors.png',str(out/'browser-reference')],check=True,timeout=45)
        cors=[row for row in seen[len(native):] if row['path']=='/cors.png']
        assert len(cors)==2 and cors[0]['origin']==base and cors[1]['origin'] is None,cors
    else:cors=[]
    report={'mode':mode,'terminalCounts':[s0,s1,s2],'transientCounts':[t0,t1,t2],'initial':pixels(first),'resized':pixels(after),'reloaded':pixels(recovered),'nativeRequests':native,'browserCorsRetry':cors}
    (out/'retry-results.json').write_text(json.dumps(report,indent=2)+'\n')
    print('NATIVE_TERMINAL_IMAGE_RETRY_'+mode.upper(),json.dumps(report),flush=True)
finally:
    if p.poll() is None:p.terminate()
    try:p.wait(timeout=5)
    except subprocess.TimeoutExpired:p.kill();p.wait()
    main.shutdown();asset.shutdown()
