#!/usr/bin/env python3
"""Physical X11 F12, native GtkNotebook and actual engine projection; loopback only."""
import os,sys,re,time,subprocess,threading,json
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.path=='/missing.css':self.send_error(404);return
        title='Second page' if self.path=='/second' else 'Inspect fixture'
        content=(f'<!doctype html><html style="color:rgb(12, 34, 56)"><head><title>{title}</title><link rel="stylesheet" href="/missing.css"><style>html {{ background-color: rgb(10, 20, 30) }} h1 {{ color: red }}</style></head><body><h1>{title}</h1><p>Actual DOM text</p><script>throw new Error("must not execute")</script></body></html>').encode()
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
try:
    wait(r'^TAB_FRAME id=1 .*action=navigate')
    wid=xd('search','--name','^Aurora — Inspect fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    off=len(read());key('F12');m=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',off)
    assert int(m[2])>0 and int(m[3])>100 and int(m[4])>0,m.groups()
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.4);shot(dt,'elements')
    # The first level is the document's actual root children. Select a child
    # through the rendered list (not direct bridge invocation).
    root=m[1];off=len(read())
    for y in [165,190,215,240,265,290]:
        click(dt,180,y);time.sleep(.15)
        mm=re.search(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',read()[off:],re.M)
        if mm and mm[1]!=root:break
    else:raise AssertionError('physical Elements selection did not change node')
    shot(dt,'selected-child')
    # Native tab selection, text can be selected and copied.
    click(dt,145,63);time.sleep(.2);shot(dt,'styles')
    click(dt,180,180);key('ctrl+a','ctrl+c');time.sleep(.15);styles=clipboard()
    assert 'Computed values' in styles and 'Authored / UA matching declarations' in styles,styles[:200]
    click(dt,226,63);time.sleep(.2);shot(dt,'console')
    click(dt,170,210);key('ctrl+a','ctrl+c');time.sleep(.15);console=clipboard()
    assert 'deshabilitado' in console or 'no se pudo cargar' in console,console[:200]
    assert 'must not execute' not in console
    # Closing inspector and navigating must not retain the old document.
    xd('windowclose',dt);time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
