#!/usr/bin/env python3
"""Owned ordinary loopback documents only. Diagnostic baseline, not a release gate."""
import os,sys,re,time,subprocess,threading,json,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
cases={"flat":(1,8),"nested":(3,2),"deep":(4,2),"wide":(4,2)}
selected_cases=os.environ.get("AURORA_TIMER_CASES","flat,nested,deep").split(",")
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
        '#marker.done{background:#228844}'
        '#scene{position:absolute;left:10px;top:70px;width:580px;display:flex;flex-direction:column}'
        '.node{display:flex;flex-direction:column;gap:1px;padding:1px;min-height:auto}'
        '.node.contained{contain:layout paint}'
        '.leaf{height:3px;width:20px;background:#667788;min-height:auto}'
        '#scene.changed .leaf{height:5px;width:24px}'
        '</style></head><body><div id="trigger">Run timer</div><div id="marker"'+(' class="done"' if final else '')+'></div><div id="scene"'+(' class="changed"' if final else '')+'>'+content+'</div>'
        '<script>document.getElementById("trigger").addEventListener("click",()=>{setTimeout(()=>{document.getElementById("scene").classList.add("changed");document.getElementById("marker").classList.add("done");},600)});</script></body></html>').encode()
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
try:
    for name in selected_cases:
      for profile in (0,1):
        out=root/(name+'-profile-'+str(profile));out.mkdir()
        env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'),AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_LINUX_JS1D_PILOT='1',AURORA_LINUX_LUA_PILOT='1',AURORA_LINUX_TIMER_DIAGNOSTIC='1',AURORA_LINUX_TIMER_PROFILE=str(profile))
        url=origin+'/'+name;log=out/'browser.log'
        proc=subprocess.Popen([str(binary),str(bundle),url,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
        try:
          initial=await_pixel(url,'navigate',(170,34,34))
          wid=xd('search','--name','^Aurora — Timer Flex '+name+'$').splitlines()[-1];xd('windowactivate','--sync',wid)
          off=choose(1,0,'consent-control')
          before=await_pixel(url,'reload',(170,34,34),off)
          shutil.copyfile(out/('frame-%03d.png'%before),out/'before.png')
          wait(r'^ORDINARY_SCRIPT_ADMISSION granted=1 document_match=1 origin_bound=1$',off)
          off=len(read());physical(65,30)
          wait(r'^TIMER_STAGE stage=timer-begin ',off,timeout=15)
          end=time.monotonic()+12;result=None;after=None
          while time.monotonic()<end:
            data=read()[off:]
            if re.search(r'^ERROR action=timer ',data,re.M):result='timer-error';break
            for match in re.finditer(r'^TAB_FRAME id=1 frame=(\d+) action=timer url='+re.escape(url)+r'(?= )',data,re.M):
                if read_pixel(int(match[1]))==(34,136,68):result='painted';after=int(match[1]);break
            if result:break
            time.sleep(.05)
          assert result is not None,read()[-10000:]
          details=read()[off:];stages=[l for l in details.splitlines() if l.startswith('TIMER_STAGE ')];counts=[l for l in details.splitlines() if l.startswith('TIMER_PROFILE ')]
          assert stages and (not profile or counts),details[-8000:]
          classification='no-interrupt'
          if result=='timer-error':
              classification='deadline' if any('deadline_expired=1' in l and 'epoch_changed=0' in l for l in stages) else 'epoch-cancel' if any('epoch_changed=1' in l for l in stages) else 'other'
          if after is not None:shutil.copyfile(out/('frame-%03d.png'%after),out/'after.png')
          report={'case':name,'profile':profile,'result':result,'classification':classification,'stages':stages,'counts':counts[-4:],'errors':[l for l in details.splitlines() if l.startswith('ERROR ')]}
          reports.append(report);(out/'result.json').write_text(json.dumps(report,indent=2));print('TIMER_BASELINE '+json.dumps(report),flush=True);screenshot('actual-timer-result')
          key('ctrl+q');assert proc.wait(timeout=12)==0
        finally:
          if proc.poll() is None:proc.terminate()
          try:proc.wait(timeout=5)
          except subprocess.TimeoutExpired:proc.kill();proc.wait()
    if 'wide' in selected_cases:
        out=root/'wide-static-final';out.mkdir();url=origin+'/wide-final';log=out/'browser.log'
        env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'),AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_LINUX_JS1D_PILOT='1',AURORA_LINUX_LUA_PILOT='1',AURORA_LINUX_TIMER_DIAGNOSTIC='1',AURORA_LINUX_TIMER_PROFILE='0')
        proc=subprocess.Popen([str(binary),str(bundle),url,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
        try:
          n=await_pixel(url,'navigate',(34,136,68));shutil.copyfile(out/('frame-%03d.png'%n),out/'after.png')
          wid=xd('search','--name','^Aurora — Timer Flex wide
    (root/'baseline.json').write_text(json.dumps({'runs':reports,'requests':requests},indent=2))
    print('TIMER_BASELINE_COMPLETE',flush=True)
finally:
    server.shutdown();server.server_close();wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
).splitlines()[-1];xd('windowactivate','--sync',wid);key('ctrl+q');assert proc.wait(timeout=12)==0
        finally:
          if proc.poll() is None:proc.terminate()
          try:proc.wait(timeout=5)
          except subprocess.TimeoutExpired:proc.kill();proc.wait()
    assert all(path.lstrip('/') in cases or path in ('/favicon.ico','/wide-final') for path in requests),requests
    (root/'baseline.json').write_text(json.dumps({'runs':reports,'requests':requests},indent=2))
    print('TIMER_BASELINE_COMPLETE',flush=True)
finally:
    server.shutdown();server.server_close();wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
