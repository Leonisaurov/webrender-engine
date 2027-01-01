#!/usr/bin/env python3
"""Actual X11 focused caret, native clipboard and HTTP reload qualification.
Only synthetic loopback pages; no external traffic, clipboard text is test-only."""
import os,re,sys,json,time,subprocess,threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image,ImageChops
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
hits=[]
page=b'''<!doctype html><html><head><title>Native keyboard fixture</title><link rel="stylesheet" href="/style.css"></head><body>
<h1>Native keyboard fixture</h1><div class="marker"></div>
<input id="a" value="Aurora caret"><input id="ro" readonly value="Read only">
<input id="pw" type="password" value="TestSecretOnly"><textarea id="ta">line one
line two</textarea><input id="empty"><a href="/other">Other</a></body></html>'''
css=b'''html,body{margin:0;background:#203347;color:white}h1{font-size:16px;margin:8px 10px}.marker{position:absolute;left:430px;top:40px;width:80px;height:60px;background:#36a688}
input,textarea{position:absolute;left:12px;width:280px;height:32px;box-sizing:border-box;font:18px DejaVu Sans Mono;color:#000;background:#fff;border:1px solid #222;outline:none;caret-color:#ff0000;padding:4px}
#a{top:40px}#ro{top:85px}#pw{top:130px}#ta{top:175px;height:75px}#empty{top:265px}a{position:absolute;left:12px;top:330px;color:white}'''
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        hits.append({'path':self.path,'cache':self.headers.get('Cache-Control'),'pragma':self.headers.get('Pragma')})
        if self.path=='/page':body=page;mime='text/html; charset=utf-8'
        elif self.path=='/style.css':body=css;mime='text/css; charset=utf-8'
        elif self.path=='/other':body=b'<title>Other fixture</title><h1>Other document</h1>';mime='text/html'
        else:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/page';log=out/'browser.log';env=dict(os.environ,XDG_DATA_HOME=str(out/'data'))
proc=subprocess.Popen([str(binary),str(bundle),url,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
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
def frame(action,offset=0,timeout=12):
    m=wait(r'^FRAME (\d+) action='+action+r' .* input=(\{[^\n]*\})$',offset,timeout)
    n=int(m[1]);return n,json.loads(m[2])
def click(x,y):xd('mousemove','--window',wid,area[0]+x,area[1]+y,'click',1)
def key(*keys):xd('windowfocus','--sync',wid);xd('key',*keys)
def pixel(n):return Image.open(out/f'frame-{n:03d}.png').convert('RGB')
def red(n,rect=(12,40,292,72)):
    im=pixel(n);return [(x,y) for y in range(rect[1],rect[3]) for x in range(rect[0],rect[2]) if im.getpixel((x,y))[0]>220 and im.getpixel((x,y))[1]<35 and im.getpixel((x,y))[2]<35]
def clipboard():return subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()
def setclip(text):subprocess.run(['xclip','-selection','clipboard','-i'],input=text.encode(),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=5)
def wait_clip(action,accepted,offset):wait(r'CLIPBOARD action='+action+r' accepted='+str(int(accepted))+r' ',offset)
def count_frames():return len(re.findall(r'^FRAME ',read(),re.M))
def shot(name):subprocess.run(['import','-window','root',str(out/(name+'.png'))],check=True,timeout=10)
report={}
try:
    frame('navigate');m=wait(r'^AREA (\d+) (\d+) (\d+) (\d+)$');area=list(map(int,m.groups()));wid=xd('search','--name','^Aurora — Native keyboard fixture$').splitlines()[-1];xd('windowfocus','--sync',wid)
    count=count_frames();time.sleep(1.15);assert count_frames()==count,'unfocused document renders periodic frames'
    off=len(read());click(265,54);n,state=frame('tap',off);assert state['focusedId']=='a' and state['selectionEnd']==len('Aurora caret'),state
    assert red(n),'initial caret not visible';report['initialCaretX']=min(x for x,y in red(n))
    off=len(read());n_off=None
    for _ in range(5):
        n_candidate,_=frame('timer',off,4);off=len(read())
        if not red(n_candidate):n_off=n_candidate;break
    assert n_off is not None,'caret did not disappear'
    n_on=None
    for _ in range(5):
        n_candidate,_=frame('timer',off,4);off=len(read())
        if red(n_candidate):n_on=n_candidate;break
    assert n_on is not None,'caret did not reappear'
    assert ImageChops.difference(pixel(n),pixel(n_off)).getbbox() is not None
    assert pixel(n).crop((430,40,510,100)).tobytes()==pixel(n_off).crop((430,40,510,100)).tobytes()==pixel(n_on).crop((430,40,510,100)).tobytes()
    report['blink']='initial/off/on; unrelated pixels retained';shot('caret-visible')
    off=len(read());key('Home');n,state=frame('key',off);assert state['selectionStart']==0 and state['selectionEnd']==0 and red(n),state
    report['homeCaretX']=min(x for x,y in red(n));assert report['homeCaretX']<report['initialCaretX']
    off=len(read());key('End');n,state=frame('key',off);assert state['selectionEnd']==len('Aurora caret')
    off=len(read());key('Left','Left');n,state=frame('key',off);assert state['selectionEnd'] in (len('Aurora caret')-1,len('Aurora caret')-2)
    off=len(read());key('ctrl+a');n,state=frame('select-all',off);assert (state['selectionStart'],state['selectionEnd'])==(0,len('Aurora caret')),state
    assert not red(n);shot('input-selected')
    off=len(read());key('ctrl+c');wait_clip('copy',True,off);assert clipboard()=='Aurora caret'
    off=len(read());key('ctrl+x');wait_clip('cut-query',True,off);n,state=frame('cut-commit',off);assert state['value']=='' and clipboard()=='Aurora caret'
    off=len(read());key('ctrl+v');wait_clip('paste',True,off);n,state=frame('paste',off);assert state['value']=='Aurora caret'
    report['normalClipboard']='select/copy/cut/paste verified'
    off=len(read());click(70,100);frame('tap',off);off=len(read());key('ctrl+a');frame('select-all',off)
    off=len(read());key('ctrl+c');wait_clip('copy',True,off);assert clipboard()=='Read only'
    off=len(read());key('ctrl+x');wait_clip('cut-query',False,off);assert clipboard()=='Read only'
    off=len(read());key('ctrl+v');wait_clip('paste',True,off);time.sleep(.2)
    off=len(read());key('ctrl+a');frame('select-all',off);off=len(read());key('ctrl+c');wait_clip('copy',True,off);assert clipboard()=='Read only'
    off=len(read());click(70,145);n,state=frame('tap',off);assert state['inputType']=='password' and state['value']=='',state
    assert 'TestSecretOnly' not in (out/f'frame-{n:03d}.json').read_text()
    off=len(read());key('ctrl+a');n,state=frame('select-all',off);assert state['value']==''
    off=len(read());key('ctrl+c');wait_clip('copy',False,off);assert clipboard()=='Read only'
    off=len(read());key('ctrl+x');wait_clip('cut-query',False,off);assert clipboard()=='Read only'
    report['password']='masked paint + no copy/cut, evidence value redacted'
    off=len(read());click(60,200);frame('tap',off);off=len(read());key('ctrl+a');n,state=frame('select-all',off);assert (state['selectionStart'],state['selectionEnd'])==(0,len('line one\nline two')),state
    shot('textarea-selected')
    off=len(read());key('ctrl+c');wait_clip('copy',True,off);assert clipboard()=='line one\nline two'
    off=len(read());key('ctrl+x');wait_clip('cut-query',True,off);n,state=frame('cut-commit',off);assert state['value']==''
    off=len(read());key('ctrl+v');wait_clip('paste',True,off);n,state=frame('paste',off);assert state['value']=='line one\nline two'
    report['textareaClipboard']='verified'
    off=len(read());click(35,280);n,state=frame('tap',off);assert state['focusedId']=='empty' and red(n,(12,265,292,297)),'empty control caret absent'
    off=len(read());key('ctrl+l');time.sleep(.25);count=count_frames();time.sleep(1.2);assert count_frames()==count,'caret timer continued after address focus'
    clips=len(re.findall(r'^CLIPBOARD ',read(),re.M));key('ctrl+a','ctrl+c');assert clipboard()==url;assert len(re.findall(r'^CLIPBOARD ',read(),re.M))==clips
    setclip('local address draft');key('ctrl+v','ctrl+a','ctrl+c');assert clipboard()=='local address draft'
    key('ctrl+x');assert clipboard()=='local address draft';assert len(re.findall(r'^CLIPBOARD ',read(),re.M))==clips
    report['addressNativeClipboard']='verified, no page clipboard forwarding';report['blurStopsTimer']=True
    for shortcut,action,hard in [('F5','reload',False),('ctrl+r','reload',False),('ctrl+shift+r','hard-reload',True),('ctrl+F5','hard-reload',True)]:
        begin=len(hits);off=len(read());key(shortcut);frame(action,off)
        requested=hits[begin:];assert {x['path'] for x in requested}=={'/page','/style.css'},requested
        assert all((x['cache']=='no-cache' and x['pragma']=='no-cache') if hard else (x['cache'] is None and x['pragma'] is None) for x in requested),requested
        report[shortcut]=requested
    # A navigation replaces both document and timer generation.
    off=len(read());click(260,54);frame('tap',off);off=len(read());click(35,337);frame('tap',off);wait(r'PAGE_TITLE Other fixture',off)
    count=count_frames();time.sleep(1.2);assert count_frames()==count
    report['navigationStopsTimer']=True;report['requests']=hits
    (out/'keyboard-results.json').write_text(json.dumps(report,indent=2)+'\n');print('LINUX_CARET_CLIPBOARD_RELOAD_PASS',json.dumps(report),flush=True)
finally:
    if proc.poll() is None:
        try:xd('windowfocus','--sync',wid);xd('key','ctrl+q')
        except Exception:proc.terminate()
    try:proc.wait(timeout=8)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    server.shutdown()
