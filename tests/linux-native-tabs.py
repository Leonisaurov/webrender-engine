#!/usr/bin/env python3
"""Actual GTK X11 independent tab owners, sidebar and immersive chrome.
Original loopback pages only; no guest JS, real window manager, no external search."""
import os,re,sys,json,time,subprocess,threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
hits=[]
def document(title,colour,body):
    return (f'<!doctype html><html><head><title>{title}</title><style>html,body{{margin:0;background:{colour};color:white}} input{{position:absolute;left:260px;top:50px;width:250px;height:34px;background:white;color:black;outline:none}} a{{position:absolute;left:260px;top:120px;color:white}}</style></head><body><h1>{title}</h1>{body}</body></html>').encode()
pages={'/alpha':document('Alpha tab','#243951','<input id="a" value="alpha"><a href="/beta">Go to Beta</a>'),
       '/beta':document('Beta tab','#3d254e','<p>History target</p>'),
       '/gamma':document('Gamma tab','#12614f','<input id="g" value="gamma">'),
       '/slow':document('Slow tab','#505b25','<p>Delayed independent navigation</p>')}
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        hits.append(self.path)
        if self.path not in pages:self.send_error(404);return
        if self.path=='/slow':time.sleep(.7)
        body=pages[self.path];self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers()
        try:self.wfile.write(body)
        except BrokenPipeError:pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}';log=out/'browser.log'
env=dict(os.environ,XDG_DATA_HOME=str(out/'data'),XDG_CONFIG_HOME=str(out/'config'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'window-manager.log').open('w'),stderr=subprocess.STDOUT,env=env)
time.sleep(.5)
composited=os.getenv('AURORA_ZEN_COMPOSITOR')=='1';comp=None
if composited:
    comp=subprocess.Popen(['xcompmgr','-n'],stdout=(out/'compositor.log').open('w'),stderr=subprocess.STDOUT,env=env);time.sleep(.6);assert comp.poll() is None,'light X11 compositor failed'
proc=subprocess.Popen([str(binary),str(bundle),origin+'/alpha',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,offset=0,timeout=12):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        m=re.search(pattern,read()[offset:],re.M)
        if m:return m
        if proc.poll() is not None:raise AssertionError('browser exited '+read()[-4000:])
        time.sleep(.045)
    raise AssertionError('Timeout '+pattern+'\n'+read()[-5000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True).strip()
def key(*keys):xd('key',*keys)
def frame(tab,action,offset=0,timeout=12):
    m=wait(r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action='+action+r' url=([^ ]*) history=(\d+)/(\d+) input=(\{[^\n]*\})$',offset,timeout)
    return {'frame':int(m[1]),'url':m[2],'history':[int(m[3]),int(m[4])],'input':json.loads(m[5])}
def click(x,y):xd('mousemove','--window',wid,area[0]+x,area[1]+y,'click',1)
def nav(path):
    desired=origin+path;key('ctrl+l');xd('type','--clearmodifiers',desired)
    key('ctrl+a','ctrl+c');time.sleep(.05)
    assert subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()==desired,'actual GTK address text differs before Enter'
    key('Return')
def shot(name):subprocess.run(['import','-window',wid,str(out/(name+'.png'))],check=True,timeout=10)
def title():return xd('getwindowname',wid)
report={}
try:
    assert frame(1,'navigate')['history']==[1,1]
    m=wait(r'^AREA (\d+) (\d+) (\d+) (\d+)$');area=list(map(int,m.groups()))
    wid=xd('search','--name','^Aurora — Alpha tab$').splitlines()[-1];xd('windowactivate','--sync',wid);shot('compact-page-full')
    assert area==[0,0,640,400],area
    hidden=Image.open(out/'compact-page-full.png').convert('RGB');page_pixels=Image.open(out/'frame-001.png').convert('RGB')
    assert hidden.size==page_pixels.size==(640,400)
    for pt in ((500,4),(500,390),(10,395),(330,110)):assert hidden.getpixel(pt)==page_pixels.getpixel(pt),pt
    resize_count=len(re.findall(r'^TAB_FRAME .* action=resize ',read(),re.M));off=len(read());xd('mousemove','--window',wid,320,1)
    wait(r'^CHROME_REVEALED 1$',off);wait(r'^CHROME_VIEWPORT id=1 size=640x400$',off);shot('floating-top-controls')
    shown=Image.open(out/'floating-top-controls.png').convert('RGB');assert shown.size==(640,400)
    assert sum(1 for p in shown.crop((0,0,640,60)).getdata() if p==(23,35,55))>300 and shown.getpixel((500,390))==page_pixels.getpixel((500,390))
    # Click the actual new native tabs icon and dismiss its panel without layout change.
    m=wait(r'^CHROME_ICON Tabs (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());off=len(read());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^TAB_SIDEBAR_VISIBLE 1$',off)
    m=wait(r'^TAB_HIDE_BOUNDS (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^TAB_SIDEBAR_VISIBLE 0$',off)
    off=len(read());xd('mousemove','--window',wid,400,230);wait(r'^CHROME_REVEALED 0$',off);time.sleep(.23);shot('compact-page-restored')
    assert len(re.findall(r'^TAB_FRAME .* action=resize ',read(),re.M))==resize_count,'normal edge chrome resized content'
    # Settings is a modal native popover: first click on the underlying actual link dismisses only, second click navigates.
    off=len(read());xd('mousemove','--window',wid,320,1);m=wait(r'^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
    bb=list(map(int,wait(r'^SETTINGS_POPUP_BOUNDS (-?\d+) (-?\d+) (\d+) (\d+) viewport=(\d+)x(\d+)$',off).groups()));assert 270<bb[0],bb
    before=list(hits);off=len(read());click(270,129);wait(r'^SETTINGS_POPOVER_CLOSED$',off);time.sleep(.25);assert hits==before and not re.search(r'^TAB_FRAME .*action=tap ',read()[off:],re.M),'outside dismissal activated web content'
    xd('mousemove','--window',wid,400,230);wait(r'^CHROME_REVEALED 0$',off);time.sleep(.23)
    off=len(read());click(285,129);assert frame(1,'tap',off)['url']==origin+'/beta'
    off=len(read());key('alt+Left');assert frame(1,'back',off)['history']==[1,2]
    off=len(read());click(390,64);state=frame(1,'tap',off)['input'];assert state['focusedId']=='a',state
    off=len(read());key('End');xd('type','--delay','25','--clearmodifiers',' retained');state=frame(1,'text',off)['input']
    # Wait for all typed characters, not a partial input callback.
    wait(r'^TAB_FRAME id=1 .* input=\{[^\n]*"value":"alpha retained"[^\n]*\}$',off)
    off=len(read());key('ctrl+t');wait(r'^TAB_CREATED id=2 count=2$',off);assert title()=='Aurora — New tab'
    off=len(read());nav('/gamma');assert frame(2,'navigate',off)['history']==[1,1]
    wait(r'^PAGE_TITLE Gamma tab$',off);assert title()=='Aurora — Gamma tab'
    # Moving inside the content away from the auto-revealed edge hides unpinned sidebar.
    xd('mousemove','--window',wid,400,230);time.sleep(.3)
    before=list(hits);off=len(read());key('ctrl+Tab');wait(r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+'/alpha'),off)
    assert title()=='Aurora — Alpha tab';time.sleep(.15);assert hits==before,'switch unexpectedly reloaded a document'
    off=len(read());click(390,64);state=frame(1,'tap',off)['input'];assert state['value']=='alpha retained',state
    off=len(read());key('alt+Right');assert frame(1,'forward',off)['url']==origin+'/beta'
    off=len(read());key('ctrl+Tab');wait(r'^TAB_ACTIVATED id=2 count=2 url='+re.escape(origin+'/gamma'),off)
    assert title()=='Aurora — Gamma tab'
    off=len(read());nav('/slow');wait(r'^TAB_STATUS id=2 state=loading$',off)
    key('ctrl+Tab');wait(r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+'/beta'),off)
    assert frame(2,'navigate',off)['url']==origin+'/slow';assert title()=='Aurora — Beta tab','background page changed active title'
    # Native sidebar visible, independent labels; real click chooses a different tab.
    resize_count=len(re.findall(r'^TAB_FRAME .* action=resize ',read(),re.M));off=len(read());key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 1$',off);time.sleep(.28);shot('vertical-tabs-left')
    # Click the actual GtkButton bounds (not guessed row metrics).
    m=wait(r'^TAB_OPEN_BOUNDS id=2 (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());assert w>30 and h>10;xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^TAB_ACTIVATED id=2 count=2 url='+re.escape(origin+'/slow'),off);assert title()=='Aurora — Slow tab'
    # Gear opens a distinct appearance panel, not a sidebar control.
    off=len(read());xd('mousemove','--window',wid,320,1);m=wait(r'^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
    wait(r'^TAB_SIDEBAR_VISIBLE 0$',off);m=wait(r'^TAB_SIDE_BOUNDS right (\d+) (\d+) (\d+) (\d+)$',off);time.sleep(.2);subprocess.run(['import','-window','root',str(out/'zen-appearance-settings.png')],check=True,timeout=10)
    bounds=list(map(int,wait(r'^SETTINGS_POPUP_BOUNDS (-?\d+) (-?\d+) (\d+) (\d+) viewport=(\d+)x(\d+)$',off).groups()));px,py,pw,ph,vw,vh=bounds;assert px>=-2 and py>=-2 and px+pw<=vw+2 and py+ph<=vh+2,bounds
    # GDK reports whether alpha can be composited correctly; inspect actual
    # X11 root pixels at the popup corner rather than inventing an image.
    mode='rounded' if composited else 'opaque-square';wait(r'^SETTINGS_COMPOSITION mode='+mode+r' composited='+('1' if composited else '0')+' rgba=[01]$',off)
    geo=subprocess.check_output(['xwininfo','-id',wid],text=True)
    wx=int(re.search(r'Absolute upper-left X:\s*(-?\d+)',geo)[1]);wy=int(re.search(r'Absolute upper-left Y:\s*(-?\d+)',geo)[1])
    rootshot=Image.open(out/'zen-appearance-settings.png').convert('RGB');corner=rootshot.getpixel((wx+px+pw-1,wy+py+ph-1))
    if composited:assert max(abs(a-b) for a,b in zip(corner,(80,91,37)))<=12,('rounded corner must reveal real underlying page',corner,bounds)
    else:assert any(max(abs(a-b) for a,b in zip(corner,palette))<=14 for palette in [(23,35,55),(64,83,107)]),('opaque corner must be chrome, not black',corner,bounds)
    x,y,w,h=map(int,m.groups());off=len(read());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^TAB_SIDEBAR side=right$',off)
    assert (out/'config/aurora-linux/sidebar-position').read_text()=='right'
    # Opening tabs while settings is active must close settings first; keyboard remains reachable.
    off=len(read());key('ctrl+b');wait(r'^SETTINGS_POPOVER_CLOSED$',off);wait(r'^TAB_SIDEBAR_VISIBLE 1$',off);time.sleep(.3);xd('mousemove','--window',wid,320,230);time.sleep(.5);shot('vertical-tabs-right')
    off=len(read());key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 0$',off);time.sleep(.23)
    assert len(re.findall(r'^TAB_FRAME .* action=resize ',read(),re.M))==resize_count,'sidebar reveal/switch resized content'
    # Native window manager acknowledges full screen; edge reveal restores actual address.
    off=len(read());key('F11');wait(r'^IMMERSIVE mode=1$',off);time.sleep(.35)
    xprop=subprocess.check_output(['xprop','-id',wid,'_NET_WM_STATE'],text=True);assert '_NET_WM_STATE_FULLSCREEN' in xprop,xprop
    shot('immersive-fullscreen');resize_count=len(re.findall(r'^TAB_FRAME .* action=resize ',read(),re.M))
    off=len(read());xd('mousemove','--window',wid,400,1);wait(r'^CHROME_REVEALED 1$',off);time.sleep(.30);shot('immersive-top-edge')
    assert len(re.findall(r'^TAB_FRAME .* action=resize ',read(),re.M))==resize_count,'fullscreen edge chrome resized content'
    off=len(read());key('Escape');wait(r'^IMMERSIVE mode=0$',off);time.sleep(.25)
    assert '_NET_WM_STATE_FULLSCREEN' not in subprocess.check_output(['xprop','-id',wid,'_NET_WM_STATE'],text=True)
    # Closing active tab selects previous without navigation; close last creates blank.
    off=len(read());key('ctrl+w');wait(r'^TAB_CLOSED id=2 count=1$',off);assert title()=='Aurora — Beta tab'
    before=list(hits);off=len(read());key('ctrl+w');wait(r'^TAB_CLOSED id=1 count=1$',off);assert title()=='Aurora — New tab';assert hits==before
    off=len(read());nav('/gamma');assert frame(3,'navigate',off)['history']==[1,1];shot('reopened-new-tab')
    # Native new-tab button and keyboard close remain independent of page layout.
    off=len(read());key('ctrl+b');m=wait(r'^TAB_ADD_BOUNDS (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1);wait(r'^TAB_CREATED id=4 count=2$',off);assert title()=='Aurora — New tab'
    key('ctrl+w');wait(r'^TAB_CLOSED id=4 count=1$',off)
    # Compact settings viewport is constrained to the actual resized browser; close physically.
    off=len(read());xd('windowsize','--sync',wid,420,320);wait(r'^TAB_FRAME id=3 .*action=resize',off);xd('mousemove','--window',wid,210,180);time.sleep(.6)
    off=len(read());xd('mousemove','--window',wid,210,1);m=wait(r'^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$',off);x,y,w,h=map(int,m.groups());xd('mousemove','--window',wid,x+w//2,y+h//2,'click',1)
    bounds=list(map(int,wait(r'^SETTINGS_POPUP_BOUNDS (-?\d+) (-?\d+) (\d+) (\d+) viewport=(\d+)x(\d+)$',off).groups()));px,py,pw,ph,vw,vh=bounds;assert px>=-2 and py>=-2 and px+pw<=vw+2 and py+ph<=vh+2,bounds
    subprocess.run(['import','-window','root',str(out/'zen-small-settings.png')],check=True,timeout=10)
    before=list(hits);off=len(read());xd('mousemove','--window',wid,35,155,'click',1);wait(r'^SETTINGS_POPOVER_CLOSED$',off);time.sleep(.2);assert hits==before and not re.search(r'^TAB_FRAME .*action=tap ',read()[off:],re.M),'compact popup dismissal forwarded page click'
    report={'actualCompositor':composited,'settingsCorner':corner,'settingsCornerMode':mode,'compactSettingsBounds':bounds,'outsideDismissConsumed':True,'mutualExclusion':True,'physicalNewTab':True,'settingsSidebarPersisted':True,'tab1HistoryRetained':True,'tab1FormRetained':'alpha retained','tab2IndependentHistory':True,'backgroundNavigatePreservedActiveTitle':True,'tabSwitchNetworkRequests':0,'sidebarLeftRight':True,'normalFullClientViewport':True,'normalAndFullscreenOverlayNoResize':True,'windowManagerFullscreen':True,'edgeChromeReveal':True,'lastTabBlankSafe':True,'serverHits':hits,'viewport':area}
    (out/'tabs-results.json').write_text(json.dumps(report,indent=2)+'\n');print('NATIVE_TABS_IMMERSIVE_PASS',json.dumps(report),flush=True)
finally:
    if proc.poll() is None:proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    if comp is not None:
        comp.terminate()
        try:comp.wait(timeout=3)
        except subprocess.TimeoutExpired:comp.kill();comp.wait()
    wm.terminate()
    try:wm.wait(timeout=3)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
    server.shutdown();server.server_close()
