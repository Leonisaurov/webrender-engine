#!/usr/bin/env python3
"""Real GTK ordinary local owner pages; explicit per-document consent only."""
import os,sys,re,time,subprocess,threading,json
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
names=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale','jsBoundary','luaBoundary']
points={n:(76+(i%5)*110,66+(i//5)*80) for i,n in enumerate(names)}
initial=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsBoundary','luaBoundary']
untouched=['jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale']
requests=[];foreign_requests=[]
class Foreign(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  foreign_requests.append(self.path);self.send_error(404)
foreign=ThreadingHTTPServer(('127.0.0.1',0),Foreign);threading.Thread(target=foreign.serve_forever,daemon=True).start()
foreign_origin=f'http://127.0.0.1:{foreign.server_port}'
js=b"""function mark(id){document.getElementById(id).classList.add('ok')}
window.PRIVATE_SAMPLE='js';mark('jsStart');
let denied=0;try{localStorage.setItem('x','x')}catch(e){denied++}
try{document.createElement('div')}catch(e){denied++}
if(denied===2&&typeof AuroraAndroid==='undefined'&&typeof __auroraNativeLuaModule==='undefined')mark('jsBoundary');
document.getElementById('trigger').addEventListener('click',()=>{mark('jsClick');queueMicrotask(()=>mark('jsMicro'));setTimeout(()=>mark('jsTimer'),600)});
document.getElementById('arm').addEventListener('click',()=>{mark('armed');setTimeout(()=>mark('stale'),2500)});
"""
lua=b"""function mark(id) document:getElementById(id).classList:add("ok") end
if document:getElementById("jsStart").classList:contains("ok") then mark("luaSawJS") end
if PRIVATE_SAMPLE==nil then mark("luaIsolated") end
PRIVATE_SAMPLE="lua"
if io==nil and os==nil and window==nil and AuroraAndroid==nil and not pcall(function() require("/private-module") end) then mark("luaBoundary") end
document:getElementById("trigger"):addEventListener("click",function(e) mark("luaClick");queueMicrotask(function() mark("luaMicro") end);setTimeout(function() mark("luaTimer") end,650) end)
document:getElementById("arm"):addEventListener("click",function() setTimeout(function() mark("stale") end,2500) end)
"""
tail="""if(document.getElementById('luaSawJS').classList.contains('ok'))mark('jsSawLua');if(window.PRIVATE_SAMPLE==='js')mark('jsIsolated');"""
def page(title,external,changed=False):
 style='html,body{margin:0;background:#102030;color:white}.tile{position:absolute;width:72px;height:40px;background:#aa2222}#trigger,#arm{position:absolute;top:300px;width:150px;height:55px;background:#445566;color:white;font-size:20px}#trigger{left:160px}#arm{left:350px}'
 style+=''.join('#'+n+'{left:'+str(x-30)+'px;top:'+str(y-15)+'px}' for n,(x,y) in points.items())
 html='<!doctype html><html><head><title>'+title+'</title><style>'+style+'</style><link rel="stylesheet" href="/shared.css"></head><body>'
 html+=''.join('<div class="tile" id="'+n+'"></div>' for n in names)+'<div id="trigger">Click</div><div id="arm">Arm</div>'
 if changed:html+='<script>document.getElementById("stale").classList.add("ok")</script>'
 elif external:
  html+='<script src="/classic.js"></script><script type="text/lua" src="/shared.lua"></script>'
 else:
  html+='<script>'+js.decode()+'</script><script type="text/lua">'+lua.decode()+'</script>'
 html+='<script>'+tail+'</script><script src="'+foreign_origin+'/forbidden.js"></script><script src="/redirect.js"></script><script src="/wrong-mime.js"></script><script src="/changing.js"></script><script type="module" src="/module.js"></script></body></html>'
 return html.encode()
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  requests.append(self.path)
  if self.path=='/redirect.js':
   self.send_response(302);self.send_header('Location',foreign_origin+'/forbidden.js');self.end_headers();return
  if self.path=='/one':body=page('Ordinary external sample',True);mime='text/html'
  elif self.path=='/two':body=page('Ordinary inline sample',False);mime='text/html'
  elif self.path=='/changed':body=page('Changed sample',False,requests.count('/changed')>1);mime='text/html'
  elif self.path=='/classic.js':body=js;mime='application/javascript'
  elif self.path=='/shared.lua':body=lua;mime='text/lua'
  elif self.path=='/changing.js':body=b'/* original */' if requests.count('/changing.js')%2 else b'document.getElementById("stale").classList.add("ok")';mime='application/javascript'
  elif self.path=='/wrong-mime.js':body=b'document.getElementById("stale").classList.add("ok")';mime='text/plain'
  elif self.path=='/shared.css':body=b'.tile.ok{background:#228844}';mime='text/css'
  else:self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type',mime+'; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
assert server.server_port not in (4189,4191)
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'wm.log').open('w'),stderr=subprocess.STDOUT);time.sleep(.5)
env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'),AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_LINUX_PILOT_TEST_AUTO='1',AURORA_LINUX_JS1D_PILOT='1',AURORA_LINUX_LUA_PILOT='1')
log=out/'browser.log'
proc=subprocess.Popen([str(binary),str(bundle),origin+'/one',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,off=0,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        m=re.search(pattern,read()[off:],re.M)
        if m:return m
        assert proc.poll() is None,read()[-5000:]
        time.sleep(.045)
    raise AssertionError(pattern+'\n'+read()[-12000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True,timeout=10).strip()
def key(*a):xd('key',*a)
def frame(tab,url,action,off=0,good=(),bad=(),table=points):
    m=wait(r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action='+action+r' url='+re.escape(url)+r'(?= )',off)
    file=(out if tab==1 else out/('tab-'+str(tab)))/('frame-%03d.png'%int(m[1]))
    for _ in range(100):
        try:
            with Image.open(file) as im:
                im=im.convert('RGB')
                if im.size==(640,400):
                    assert all(im.getpixel(table[x])==(34,136,68) for x in good),[(x,im.getpixel(table[x])) for x in good]
                    assert all(im.getpixel(table[x])==(170,34,34) for x in bad),[(x,im.getpixel(table[x])) for x in bad]
                    return int(m[1])
        except (FileNotFoundError,OSError):pass
        time.sleep(.04)
    raise AssertionError(file)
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

report={}
try:
 frame(1,origin+'/one','navigate',bad=names)
 assert '/classic.js' not in requests and '/shared.lua' not in requests
 wid=xd('search','--name','^Aurora — Ordinary external sample$').splitlines()[-1];xd('windowactivate','--sync',wid)
 off=choose(1,0,'ordinary-off-consent-control')
 frame(1,origin+'/one','reload',off,good=initial,bad=untouched)
 wait(r'^ORDINARY_SCRIPT_ADMISSION granted=1 document_match=1 origin_bound=1$',off)
 assert '/classic.js' in requests and '/shared.lua' in requests and requests.count('/module.js')==0 and foreign_requests==[],(requests,foreign_requests)
 assert requests.count('/changing.js')==2
 report['changedExternalScriptRefused']=True
 report['sameOriginExternalAndStaticResources']=True
 off=len(read());physical(220,326);frame(1,origin+'/one','tap',off,good=['jsClick','luaClick','jsMicro','luaMicro'])
 m=wait(r'^TAB_FRAME id=1 frame=(\d+) action=timer url='+re.escape(origin+'/one')+r'(?= )',off)
 frame(1,origin+'/one','timer',off+m.end(),good=['jsTimer','luaTimer'])
 off=len(read());key('ctrl+t');wait(r'^TAB_CREATED id=2 count=2$',off)
 off=len(read());nav(origin+'/two');frame(2,origin+'/two','navigate',off,bad=names)
 settings(2,0,1);screenshot('second-tab-default-off');dismiss()
 off=choose(2,0,'second-tab-inline-consent');frame(2,origin+'/two','reload',off,good=initial,bad=untouched)
 report['inlineAndExternalVaryingDocumentsDefaultOff']=True
 off=len(read());key('ctrl+w');wait(r'^TAB_CLOSED id=2 count=1$',off)
 wait(r'^JS1D_LINUX_DESTROY id=\d+ ',off);wait(r'^LUA_PILOT_OWNER_RELEASE id=\d+ close_ok=1',off)
 off=len(read());physical(405,326);frame(1,origin+'/one','tap',off,good=['armed'],bad=['stale'])
 off=len(read());nav(origin+'/changed');frame(1,origin+'/changed','navigate',off,bad=names)
 wait(r'^JS1D_LINUX_DESTROY id=\d+ ',off);wait(r'^LUA_PILOT_OWNER_RELEASE id=\d+ close_ok=1',off)
 off=choose(1,0,'changed-snapshot-consent');frame(1,origin+'/changed','reload',off,bad=names)
 wait(r'^ORDINARY_SCRIPT_ADMISSION granted=0 document_match=0 origin_bound=1$',off)
 time.sleep(2.7)
 report['navigationTabCloseAndChangedSnapshotRevocation']=True
 key('ctrl+q');assert proc.wait(timeout=12)==0
 actual=read()
 assert sorted(re.findall(r'^JS1D_LINUX_CREATE id=(\d+)',actual,re.M))==sorted(re.findall(r'^JS1D_LINUX_DESTROY id=(\d+)',actual,re.M))
 assert sorted(re.findall(r'^LUA_PILOT_POLICY enabled=1 id=(\d+) active=1',actual,re.M))==sorted(re.findall(r'^LUA_PILOT_OWNER_RELEASE id=(\d+) close_ok=1',actual,re.M))
 assert foreign_requests==[] and '/module.js' not in requests
 report['requests']=requests;report['foreignRequests']=foreign_requests;report['allOwnersReleased']=True
 (out/'report.json').write_text(json.dumps(report,indent=2));print('PASS ordinary local script consent '+json.dumps(report),flush=True)
finally:
 if proc.poll() is None:proc.terminate()
 try:proc.wait(timeout=5)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
 for srv in [server,foreign]:srv.shutdown();srv.server_close()
 wm.terminate()
 try:wm.wait(timeout=5)
 except subprocess.TimeoutExpired:wm.kill();wm.wait()
