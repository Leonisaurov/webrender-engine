#!/usr/bin/env python3
"""Actual production GTK ordinary timer relayout after explicit owned-page consent."""
import os,sys,re,time,subprocess,threading,json,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image,ImageChops
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
cases={"flat":(1,8),"nested":(3,2),"deep":(4,2),"wide":(4,2)}
selected_cases=["deep","wide"]
assert all(name in cases for name in selected_cases)
requests=[]
def node(depth,breadth):
    if depth==0:return '<div class="leaf"></div>'
    cls=' contained' if depth%2 else ''
    return '<div class="node'+cls+'">'+''.join(node(depth-1,breadth) for _ in range(breadth))+'</div>'
def page(name,final=False):
    depth,breadth=cases[name]
    content=node(depth,breadth) if name!='wide' else '<div class="node">'+''.join(node(depth-1,breadth) for _ in range(3))+'</div>'
    return ('<!doctype html><html><head><title>Timer Flex '+name+'</title><style>'
        'html,body{margin:0;background:#102030;color:white}'
        '#trigger{position:absolute;left:10px;top:10px;width:120px;height:40px;background:#445566;color:white}'
        '#marker{position:absolute;left:160px;top:10px;width:80px;height:40px;background:#aa2222}'
        '#marker.done{background:#228844}#marker.done.duplicate{background:#ff0000}'
        '#scene{position:absolute;left:10px;top:70px;width:580px;display:flex;flex-direction:column}'
        '.node{display:flex;flex-direction:column;gap:1px;padding:1px;min-height:auto}'
        '.node.contained{contain:layout paint}'
        '.leaf{height:3px;width:20px;background:#667788;min-height:auto}'
        '#scene.changed .leaf{height:5px;width:24px}'
        '</style></head><body><div id="trigger">Run timer</div><div id="marker"'+(' class="done"' if final else '')+'></div><div id="scene"'+(' class="changed"' if final else '')+'>'+content+'</div>'
        '<script>let firings=0;setTimeout(()=>{if(++firings!==1){document.getElementById("marker").classList.add("duplicate");return}document.getElementById("scene").classList.add("changed");document.getElementById("marker").classList.add("done");},8000);</script></body></html>').encode()
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        requests.append(self.path);name=self.path.lstrip('/');final=name.endswith('-final');name=name[:-6] if final else name
        if name not in cases:self.send_error(404);return
        body=page(name,final);self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
assert server.server_port not in (4189,4191)
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'wm.log').open('w'),stderr=subprocess.STDOUT);time.sleep(.5)
root=out
def read():return log.read_text(errors='replace')
def wait(pattern,off=0,timeout=30):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        m=re.search(pattern,read()[off:],re.M)
        if m:return m
        assert proc.poll() is None,read()[-6000:]
        time.sleep(.05)
    raise AssertionError(pattern+'\n'+read()[-8000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True,timeout=10).strip()
def key(*a):xd('key',*a)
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


def read_pixel(n):
    path=out/('frame-%03d.png'%n)
    try:
        with Image.open(path) as im:
            if im.size==(640,400):return im.convert('RGB').getpixel((190,25))
    except (OSError,FileNotFoundError):pass
    return None
def await_pixel(url,action,color,off=0,timeout=30):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        for m in re.finditer(r'^TAB_FRAME id=1 frame=(\d+) action='+action+r' url='+re.escape(url)+r'(?= )',read()[off:],re.M):
            if read_pixel(int(m[1]))==color:return int(m[1])
        if re.search(r'^ERROR action='+action,read()[off:],re.M):raise AssertionError(read()[-8000:])
        time.sleep(.05)
    raise AssertionError('pixel '+str(color)+' '+read()[-8000:])
reports=[]
def equal(a,b):
    with Image.open(a) as x,Image.open(b) as y:
        assert x.size==y.size==(640,400),(a,b,x.size,y.size)
        assert ImageChops.difference(x.convert('RGB'),y.convert('RGB')).getbbox() is None,(a,b,'pixels differ')
def start_browser(directory,url):
    global out,log,proc,wid
    out=root/directory;out.mkdir();log=out/'browser.log'
    env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'),AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_LINUX_JS1D_PILOT='1',AURORA_LINUX_LUA_PILOT='1')
    proc=subprocess.Popen([str(binary),str(bundle),url,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def close_browser():
    failed=sys.exc_info()[0] is not None
    try:
        if failed:
            try:screenshot('actual-failure')
            except Exception:pass
        else:
            key('ctrl+q')
            assert proc.wait(timeout=12)==0
    finally:
        if proc.poll() is None:proc.terminate()
        try:proc.wait(timeout=5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()
try:
    for name in selected_cases:
        url=origin+'/'+name;start_browser(name+'-timer',url)
        try:
            await_pixel(url,'navigate',(170,34,34))
            wid=xd('search','--name','^Aurora — Timer Flex '+name+'$').splitlines()[-1];xd('windowactivate','--sync',wid)
            off=choose(1,0,'consent-control')
            before=await_pixel(url,'reload',(170,34,34),off)
            shutil.copyfile(out/('frame-%03d.png'%before),out/'before.png')
            wait(r'^ORDINARY_SCRIPT_ADMISSION granted=1 document_match=1 origin_bound=1$',off)
            start=time.monotonic()
            after=await_pixel(url,'timer',(34,136,68),off,timeout=18)
            observation=round((time.monotonic()-start)*1000)
            shutil.copyfile(out/('frame-%03d.png'%after),out/'after.png')
            screenshot('actual-timer-result')
            time.sleep(1.2)
            details=read()[off:]
            assert not re.search(r'^ERROR action=timer ',details,re.M),details[-8000:]
            for match in re.finditer(r'^TAB_FRAME id=1 frame=(\d+) action=timer url='+re.escape(url)+r'(?= )',details,re.M):
                assert read_pixel(int(match[1]))!=(255,0,0),'Repeated callback painted duplicate marker'
            report={'case':name,'before':before,'after':after,'observedFromReloadMs':observation,'actualTimerFrame':True,'noTimerInterruption':True}
            reports.append(report);(out/'result.json').write_text(json.dumps(report,indent=2));print('L22_OWNED_TIMER '+json.dumps(report),flush=True)
        finally:close_browser()
        final_url=url+'-final';start_browser(name+'-static',final_url)
        try:
            n=await_pixel(final_url,'navigate',(34,136,68));shutil.copyfile(out/('frame-%03d.png'%n),out/'after.png')
            wid=xd('search','--name','^Aurora — Timer Flex '+name+'$').splitlines()[-1];xd('windowactivate','--sync',wid)
        finally:close_browser()
        equal(root/(name+'-timer')/'after.png',root/(name+'-static')/'after.png');print('L22_OWNED_TIMER_STATIC_PIXELS_EQUAL '+name,flush=True)
    assert all(path.lstrip('/') in cases or path=='/favicon.ico' or path.lstrip('/').removesuffix('-final') in selected_cases for path in requests),requests
    (root/'report.json').write_text(json.dumps({'runs':reports,'requests':requests,'exactStaticFrames':True},indent=2))
    print('L22_OWNED_TIMER_CUMULATIVE_OK',flush=True)
finally:
    server.shutdown();server.server_close();wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
