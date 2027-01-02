#!/usr/bin/env python3
"""Physical X11 F12 and context menu, actual native inspector and CSSOM paint."""
import os,sys,re,time,subprocess,threading,json
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.path=='/missing.css':self.send_error(404);return
        title='Second page' if self.path=='/second' else 'Inspect fixture'
        content=(f'<!doctype html><html style="color:rgb(12, 34, 56)"><head><title>{title}</title><link rel="stylesheet" href="/missing.css"><style>html {{ background-color: rgb(10, 20, 30) }} h1 {{ color: red }} .low {{color:red}} #target {{position:absolute;left:280px;top:120px;width:200px;height:60px;background-color:rgb(12,34,56);color:blue}}</style></head><body><h1>{title}</h1><p>Actual DOM text</p><div id="target" class="low" data-fixture="actual"><span>Nested text</span><!--inspect comment--></div><a href="/second" style="position:absolute;left:30px;top:260px;width:150px;height:30px">Link fixture</a><input value="actual selection" style="position:absolute;left:30px;top:200px;width:160px;height:35px"><script>throw new Error("must not execute")</script></body></html>').encode()
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(content)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}';log=out/'browser.log'
env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=env);time.sleep(.4)
proc=subprocess.Popen([str(binary),str(bundle),origin+'/',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,offset=0,timeout=15):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        m=re.search(pattern,read()[offset:],re.M)
        if m:return m
        assert proc.poll() is None,read()[-4000:]
        time.sleep(.05)
    raise AssertionError(pattern+'\n'+read()[-5000:])
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def key(*k):xd('key',*k)
def click(win,x,y):xd('mousemove','--window',win,x,y,'click',1)
def shot(win,name):subprocess.run(['import','-window',win,str(out/(name+'.png'))],check=True,timeout=10)
def clipboard():return subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()
def rect(name,offset=0):
    until=time.monotonic()+5
    while time.monotonic()<until:
        matches=re.findall(r'^DEVTOOLS_CONTROL '+re.escape(name)+r' (-?\d+) (-?\d+) (\d+) (\d+)$',read()[offset:],re.M)
        for raw in reversed(matches):
            x,y,w,h=map(int,raw)
            if w>0 and h>0:return x+w//2,y+h//2
        time.sleep(.05)
    raise AssertionError('Missing physical control geometry '+name+'\n'+read()[-2000:])
def named(win,name,offset=0):click(win,*rect(name,offset))
def copied(win,name,textname):
    off=len(read());named(win,name);time.sleep(.25);x,y=rect(textname,off)
    click(win,x,y);key('ctrl+a','ctrl+c');time.sleep(.15);result=clipboard();key('Left');return result
try:
    wait(r'^TAB_FRAME id=1 .*action=navigate')
    wid=xd('search','--name','^Aurora — Inspect fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    off=len(read());key('F12');m=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',off)
    assert int(m[2])>0 and int(m[3])>100 and int(m[4])>0,m.groups()
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.4);shot(dt,'elements')
    root=m[1];off=len(read());named(dt,'first-node');mm=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',off)
    assert mm[1]!=root;shot(dt,'selected-child')
    styles=copied(dt,'Styles','styles-text');shot(dt,'styles')
    assert 'Matched rules' in styles,styles[:200]
    computed=copied(dt,'computed-switch','computed-text');assert 'color:' in computed,computed[:200]
    shot(dt,'computed')
    # Reset the nested notebook by closing and reopening below.
    console=copied(dt,'Console','console-text');shot(dt,'console')
    assert 'deshabilitado' in console or 'no se pudo cargar' in console,console[:200]
    assert 'must not execute' not in console
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());click(wid,80,215);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,215,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=1 link=0; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);time.sleep(.2);shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);shot('root','context-selected')
    key('shift+Tab','shift+Tab','shift+Tab','Return');wait(r'^WEB_CONTEXT_ACTION copy; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);time.sleep(.2);shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);wait(r'^CLIPBOARD action=copy accepted=1 ',off);assert clipboard()=='actual selection'
    off=len(read());xd('mousemove','--window',wid,70,275,'click',3);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=1; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);time.sleep(.2);shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);shot('root','context-link')
    key('shift+Tab','shift+Tab','Return');wait(r'^WEB_CONTEXT_ACTION link-copy; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);time.sleep(.2);shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);assert clipboard()==origin+'/second'
    # Physical right click; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,off);time.sleep(.2);shot('root','context-menu');key('Return')
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    styles=copied(dt,'Styles','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    named(dt,'property');key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    network=copied(dt,'Network','network-text');assert 'GET  document  200' in network and 'stylesheet' in network,network
    shot(dt,'network')
    performance=copied(dt,'Performance','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
