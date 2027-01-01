#!/usr/bin/env python3
"""Real native deferred CSS image settlement. Original fixture, no live traffic."""
import io,json,re,subprocess,sys,threading,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image

binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out.mkdir(parents=True,exist_ok=True)
def png(rgb):
    b=io.BytesIO();Image.new('RGB',(16,16),rgb).save(b,'PNG');return b.getvalue()
assets={'/gray.png':png((100,100,100)),'/white.png':png((255,255,255)),
        '/wide.png':png((82,42,232)),'/narrow.png':png((45,220,180)),
        '/late.png':png((238,60,140)),'/decoy.png':png((255,0,0))}
focus=b'''<!doctype html><title>Native adaptive focus</title><style>
html,body{margin:0;background:#14213d;color:white;font-family:sans-serif}
#q{position:absolute;left:30px;top:40px;width:240px;height:42px;box-sizing:border-box;background:white;color:black}
#button{position:absolute;left:290px;top:40px;width:48px;height:42px;box-sizing:border-box;border:0;background-color:#fff;background-image:url(/gray.png);background-repeat:no-repeat;background-position:center;background-size:16px 16px}
#q:focus~#button{background-color:#5b9e4d;background-image:url(/white.png)}
#other{position:absolute;left:30px;top:100px;width:100px;height:32px;background:#315f95}
</style><input id="q" type="text"><button id="button"></button><button id="other">Blur</button>'''
media=b'''<!doctype html><title>Native adaptive compact media</title><style>
html,body{margin:0;background:#14213d}
#box{position:absolute;left:8px;top:8px;width:32px;height:32px;background:url(/narrow.png) no-repeat center/32px 32px}
@media (min-width:300px)and (min-height:420px){#box{background-image:url(/wide.png)}}
@media (min-width:300px)and(min-height:420px){#box{background-image:url(/decoy.png)}}
</style><div id="box"></div>'''
stale=focus.replace(b'/white.png',b'/late.png')
replacement=b'<!doctype html><title>Replacement document</title><style>html,body{margin:0;background:#173e2a}</style><h1>Replacement</h1>'
seen=[];lock=threading.Lock();white_started=threading.Event();white_release=threading.Event();late_started=threading.Event();late_release=threading.Event()
class Server(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        with lock:seen.append(self.path)
        if self.path=='/white.png':white_started.set();white_release.wait(4)
        if self.path=='/late.png':late_started.set();late_release.wait(4)
        data=assets.get(self.path)
        if data is not None:mime='image/png'
        else:data={'/focus':focus,'/media':media,'/stale':stale,'/replacement':replacement}.get(self.path);mime='text/html; charset=utf-8'
        if data is None:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers()
        try:self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Server);threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
log=out/'browser.log';p=subprocess.Popen([str(binary),str(bundle),base+'/focus',str(out),"--no-update-check"],stdout=log.open('w'),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors='replace')
def wait(fn,label,timeout=20):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        val=fn()
        if val:return val
        if p.poll() is not None:raise RuntimeError('Browser exited '+logs()[-4000:])
        time.sleep(.06)
    raise RuntimeError('Timeout '+label+'\n'+logs()[-5000:])
def frames():return re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',logs(),re.M)
def frame(action,path,after=0):return next((f for f in reversed(frames()) if int(f[0])>after and f[1]==action and f[2]==base+path),None)
def count():return max([int(f[0]) for f in frames()],default=0)
def pic(f):return Image.open(out/f'frame-{int(f[0]):03}.png').convert('RGB')
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
def click(px,py):xd('mousemove','--window',wid,x+px,y+py,'click',1)
def navigate(path):
    before=count();xd('key','ctrl+l');xd('type',base+path);xd('key','Return');return before
def resize(w,h):xd('windowsize','--sync',wid,w,h)
def shot(name):subprocess.run(['import','-window',wid,str(out/name)],check=True,timeout=8)
center=(314,61)
try:
    initial=wait(lambda:frame('navigate','/focus'),'focus page')
    area=wait(lambda:re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'viewport')
    x,y,w,h=map(int,area.groups());wid=xd('search','--name','^Aurora — ').splitlines()[-1];xd('windowfocus','--sync',wid)
    assert pic(initial).getpixel(center)==(100,100,100),pic(initial).getpixel(center)
    assert seen.count('/gray.png')==1 and '/white.png' not in seen,seen
    shot('normal-gray-window.png')
    n=count();click(100,60);focused=wait(lambda:frame('tap','/focus',n),'focus click')
    assert pic(focused).getpixel(center)==(91,158,77),pic(focused).getpixel(center)
    assert white_started.wait(5),seen
    shot('focus-pending-window.png')
    white_release.set()
    settled=wait(lambda:frame('settle','/focus',int(focused[0])),'idle white asset repaint')
    assert pic(settled).getpixel(center)==(255,255,255),pic(settled).getpixel(center)
    assert pic(settled).getpixel((294,44))==(91,158,77),pic(settled).getpixel((294,44))
    assert seen.count('/white.png')==1 and int(settled[7])==2,seen
    shot('focus-white-window.png')
    before=count();click(75,115);blur=wait(lambda:frame('tap','/focus',before),'blur')
    assert pic(blur).getpixel(center)==(100,100,100) and seen.count('/gray.png')==1
    before=count();click(100,60);cached=wait(lambda:frame('tap','/focus',before),'cached white')
    assert pic(cached).getpixel(center)==(255,255,255) and seen.count('/white.png')==1
    before=navigate('/media');m=wait(lambda:frame('navigate','/media',before),'compact media initial')
    assert pic(m).getpixel((20,20))==(45,220,180)
    before=count();resize(760,540);wide=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>before and f[2]==base+'/media' and int(f[4])>=420 and pic(f).getpixel((20,20))==(82,42,232)),None),'compact media actual image')
    assert seen.count('/wide.png')==1 and '/decoy.png' not in seen,seen
    before=count();resize(640,400);narrow=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>before and f[2]==base+'/media' and int(f[4])<420 and pic(f).getpixel((20,20))==(45,220,180)),None),'reverse media')
    assert seen.count('/narrow.png')==1 and seen.count('/wide.png')==1,seen
    before=navigate('/stale');wait(lambda:frame('navigate','/stale',before),'stale page')
    before=count();click(100,60);wait(lambda:frame('tap','/stale',before),'stale click')
    assert late_started.wait(5),seen
    offset=len(logs());before=navigate('/replacement');wait(lambda:'CHROME_STATUS loading' in logs()[offset:],'replacement admitted');late_release.set()
    rep=wait(lambda:frame('navigate','/replacement',before),'replacement')
    assert pic(rep).getpixel((600,300))==(23,62,42),pic(rep).getpixel((600,300))
    time.sleep(.4)
    assert not any(int(f[0])>int(rep[0]) and f[2]==base+'/stale' for f in frames()),'stale page repainted'
    assert 'RESOURCE_SETTLEMENT' in logs() and seen.count('/late.png')==1
    report={'initialGray':pic(initial).getpixel(center),'focusedPending':pic(focused).getpixel(center),'idleWhite':pic(settled).getpixel(center),'idleAction':settled[1],'focusFrames':[int(focused[0]),int(settled[0])],'nativeRequests':seen,
            'widePixel':pic(wide).getpixel((20,20)),'narrowPixel':pic(narrow).getpixel((20,20)),'replacementPixel':pic(rep).getpixel((600,300)),'note':'Native idle resource-job pump and actual frame, no extra user input to trigger settlement'}
    (out/'adaptive-results.json').write_text(json.dumps(report,indent=2)+'\n')
    print('NATIVE_ADAPTIVE_FOCUS_IDLE_MEDIA_CACHE_STALE_DOCUMENT_OK',json.dumps(report),flush=True)
    xd('key','ctrl+q');assert p.wait(timeout=12)==0
finally:
    white_release.set();late_release.set()
    if p.poll() is None:p.terminate()
    try:p.wait(timeout=5)
    except subprocess.TimeoutExpired:p.kill();p.wait()
    server.shutdown()
