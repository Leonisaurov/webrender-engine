#!/usr/bin/env python3
"""Synthetic native focus cascade and adaptive background observation. No live requests."""
import sys,subprocess,threading,time,re,json,io,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image,ImageDraw
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
phase=sys.argv[4]
html=b'''<!doctype html><title>Original focus cascade contract</title><style>
html,body{margin:0;background:#f5f5f5;color:#222;font:16px sans-serif}
p{position:absolute;left:20px;top:0;margin:4px}
input,textarea{position:absolute;left:40px;width:160px;height:36px;box-sizing:border-box;appearance:none;background:#fff;border:1px solid #999;border-radius:0;padding:2px;font:16px sans-serif}
#suppress{top:45px}#default{top:105px}#author{top:165px}#zero{top:225px}
#suppress:focus,#switch-q:focus{outline:none}
#author:focus{outline:3px dashed #d02040;outline-offset:2px}
#zero:focus{outline-width:0}
#switch-q{left:300px;top:45px;width:180px}
#switch-button{position:absolute;left:480px;top:45px;width:48px;height:36px;box-sizing:border-box;border:0;background-color:#fff;background-image:url(/gray.png);background-repeat:no-repeat;background-position:center;background-size:16px 16px}
#switch-q:focus~#switch-button{background-color:#5b9e4d;background-image:url(/white.png)}
</style><p>Original focus outline and adaptive icon probe</p>
<form><input id="suppress"><input id="default"><textarea id="author"></textarea><input id="zero"></form>
<input id="switch-q"><button id="switch-button" type="button" aria-label="Options"></button>'''
def icon(color):
    im=Image.new('RGBA',(16,16));d=ImageDraw.Draw(im);d.rectangle((3,3,12,12),fill=color);b=io.BytesIO();im.save(b,format='PNG');return b.getvalue()
assets={'/gray.png':icon((100,100,100,255)),'/white.png':icon((255,255,255,255))};seen=[]
class Server(BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if self.path=='/':mt,body='text/html; charset=utf-8',html
        elif self.path in assets:mt,body='image/png',assets[self.path];seen.append(self.path)
        else:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mt);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Server);threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
log=out/'native.log';proc=subprocess.Popen([str(binary),str(bundle),url,str(out),"--no-update-check"],stdout=log.open('w'),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors='replace')
def frames():return re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',logs(),re.M)
def wait(pred,label,timeout=25):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        r=pred()
        if r:return r
        if proc.poll() is not None:raise RuntimeError('native exited: '+logs())
        time.sleep(.08)
    raise RuntimeError('timeout '+label+'\n'+logs())
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def frame_no():return max([int(f[0]) for f in frames()],default=0)
def getpic(f,name):
    src=out/f'frame-{int(f[0]):03}.png';wait(src.exists,name+' png');dest=out/f'{name}.png';shutil.copyfile(src,dest);return Image.open(dest).convert('RGB')
def ring(im,left,top,w=160,h=36):
    red=blue=0;rows=[]
    for y in range(top-7,top+h+7):
        for x in range(left-7,left+w+7):
            if left+3<=x<left+w-3 and top+3<=y<top+h-3:continue
            r,g,b=im.getpixel((x,y))
            if b>r+40 and b>g+15:blue+=1
            if r>g+50 and r>b+50:red+=1
    for x in range(left-5,left+w+5):
        r,g,b=im.getpixel((x,top-4));rows.append(r>g+50 and r>b+50)
    return {'blue':blue,'red':red,'dashedTopTransitions':sum(rows[i]!=rows[i-1] for i in range(1,len(rows)))}
def changed_ring(a,b,left,top,w=160,h=36):
    return sum(a.getpixel((x,y))!=b.getpixel((x,y)) for y in range(top-7,top+h+7) for x in range(left-7,left+w+7) if not (left+3<=x<left+w-3 and top+3<=y<top+h-3))
try:
    first=wait(lambda:next((f for f in frames() if f[1]=='navigate'),None),'native navigate')
    area=wait(lambda:re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'area')
    ax,ay,w,h=map(int,area.groups());assert (w,h)==(640,400)
    wid=xd('search','--name','^Aurora — Original focus cascade contract').splitlines()[-1];xd('windowfocus','--sync',wid)
    before=getpic(first,'before');report={'phase':phase,'native':{'before':ring(before,40,105)},'resourceSwitch':{}}
    def click(x,y,expected,name):
        n=frame_no();xd('mousemove','--window',wid,ax+x,ay+y,'click',1)
        f=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>n and f[1]=='tap' and json.loads(f[11]).get('focusedId')==expected),None),name)
        return getpic(f,name),f
    for key,y in [('suppress',45),('default',105),('author',165),('zero',225)]:
        im,f=click(85,y+15,key,key)
        q=ring(im,40,y);q['changedRingPixels']=changed_ring(before,im,40,y);q['contentChangedPixels']=sum(before.getpixel((x,yy))!=im.getpixel((x,yy)) for yy in range(y+3,y+33) for x in range(43,197));q['focus']=json.loads(f[11]).get('focusedId');q['defaultAfterBlur']=ring(im,40,105)
        report['native'][key]=q
        if key=='default':
            n=frame_no();xd('key','Right');k=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>n and f[1]=='key'),None),'keyboard after focus')
            report['native']['defaultKeyboard']=ring(getpic(k,'default-keyboard'),40,105)
    native_seen=list(seen)
    sw,f=click(350,60,'switch-q','switch-focus')
    last=wait(lambda:next((r for r in reversed(frames()) if int(r[0])>int(f[0]) and r[1]=='settle'),None),'native idle focused image')
    final=getpic(last,'switch-idle')
    report['resourceSwitch']={'beforeRequests':native_seen,'afterRequests':list(seen),'grayCenterBefore':before.getpixel((504,63)),'focusedCenter':sw.getpixel((504,63)),'idleCenter':final.getpixel((504,63)),'idleFramesAfterFocus':int(last[0])-int(f[0]),'focusFrameRequests':int(f[6]),'focusFrameImages':int(f[7])}
    assert report['resourceSwitch']['idleCenter']==(255,255,255) and report['resourceSwitch']['idleFramesAfterFocus']>=1 and seen.count('/white.png')==1,'native focused magnifier did not repaint without input'
    # Compare genuine Chromium at same synthetic viewport and actual focused state. No external traffic.
    subprocess.run(['node','tests/linux-native-focus-outline-reference.mjs',url,str(out)],check=True,timeout=45)
    report['reference']=json.loads((out/'chromium.json').read_text())
    (out/'report.json').write_text(json.dumps(report,indent=2)+'\n');print('FOCUS_OUTLINE_EVIDENCE',json.dumps(report),flush=True)
    a=report['native'];r=report['reference']
    assert a['default']['blue']>20 and a['defaultKeyboard']['blue']>20,'default focus must remain visible'
    assert a['before']['blue']==0 and a['author']['defaultAfterBlur']['blue']==0,'default ring leaked through blur'
    assert a['author']['red']>20 and a['author']['dashedTopTransitions']>=2,'custom dashed author outline missing'
    assert r['suppress']['outlineStyle']=='none' and r['zero']['outlineWidth']=='0px' and r['author']['outlineStyle']=='dashed' and r['author']['outlineWidth']=='3px'
    if phase=='baseline':
        assert a['suppress']['changedRingPixels']>20 and a['zero']['changedRingPixels']>20,'baseline must reproduce unconditional overlay overriding author outline'
    else:
        assert a['suppress']['changedRingPixels']==0 and a['zero']['changedRingPixels']==0 and a['author']['blue']==0,'candidate painted an extra blue focus overlay'
        assert a['suppress']['contentChangedPixels']>0 and a['zero']['contentChangedPixels']>0,'actual visible empty caret missing from content'
    print('FOCUS_OUTLINE_PHASE_PASS',phase,flush=True)
finally:
    if proc.poll() is None:proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    server.shutdown();server.server_close()
