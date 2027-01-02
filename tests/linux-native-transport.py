#!/usr/bin/env python3
"""Real GTK/X11 transport and encoding qualification; no external requests."""
import json, re, sys, subprocess, time, threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from PIL import Image

binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out.mkdir(parents=True,exist_ok=True)
posts=[];gets=[];get_origins=[];cross_hits=[]
lock=threading.Lock()
style='<style>html,body{margin:0;background:#14213d;color:white;font-family:sans-serif}input[type=text]{position:absolute;left:15px;top:20px;width:245px;height:38px;background:white;color:black}input[type=submit],button{position:absolute;left:15px;top:80px;width:165px;height:40px}</style>'
def doc(title,body='',head=''):
    return f'<!doctype html><html><head>{head}<title>{title}</title>{style}</head><body>{body}<script>throw Error("page JS disabled")</script></body></html>'
def form(action,extra='',enctype='',label='Search'):
    return doc('POST form',f'<form action="{action}" method="post" {enctype}><input id="query" type="text" name="q" required><input type="hidden" name="token" value="fixed">{extra}<input id="submit" type="submit" name="submit" value="{label}"></form>')
def result(title='POST result'):
    return doc(title,'<h1>Result page</h1><form action="/post/next" method="post"><input type="hidden" name="q" value="Pango &amp; Cairo"><input type="hidden" name="offset" value="10"><input type="submit" name="next" value="Next"></form>')

class CrossHandler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_POST(self):
        with lock:cross_hits.append(('POST',self.path))
        self.send_error(500)
    def do_GET(self):
        with lock:cross_hits.append(('GET',self.path))
        self.send_error(500)
cross=ThreadingHTTPServer(('127.0.0.1',0),CrossHandler)
cross_base=f'http://127.0.0.1:{cross.server_port}'
threading.Thread(target=cross.serve_forever,daemon=True).start()
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def send_bytes(self,data,mime='text/html; charset=utf-8',status=200):
        self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers()
        try:self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):pass
    def redirect(self,status,path):
        self.send_response(status);self.send_header('Location',path);self.send_header('Content-Length','0');self.end_headers()
    def do_GET(self):
        path=urlsplit(self.path).path
        with lock:gets.append(path);get_origins.append((path,self.headers.get('Origin')))
        if path=='/enc/header':return self.send_bytes(doc('Header Café €',head='<meta charset="UTF-8">').encode('cp1252'),'text/html; charset="ISO-8859-1"')
        if path=='/enc/bom':return self.send_bytes(b'\xef\xbb\xbf'+doc('BOM café').encode(),'text/html; charset=windows-1252')
        if path=='/enc/meta':return self.send_bytes(doc('Meta Résumé €',head='<!-- <meta charset=utf-8> --><script>let ignored="<meta charset=utf-8>";</script><meta charset="windows-1252">').encode('cp1252'),'text/html')
        if path=='/enc/pragma':return self.send_bytes(doc('Pragma Café €',head='<meta content="text/html; charset=windows-1252" HTTP-EQUIV="Content-Type">').encode('cp1252'),'text/html')
        if path=='/enc/utf16':return self.send_bytes(b'\xff\xfe'+doc('UTF16 café').encode('utf-16-le'),'text/html; charset=utf-8')
        if path=='/enc/utf8':return self.send_bytes(doc('UTF8 naïve 日本').encode(),'text/html')
        if path=='/enc/reject-unsupported':return self.send_bytes(doc('Unsupported').encode(),'text/html; charset=koi8-r')
        if path=='/enc/reject-invalid':return self.send_bytes(b'<title>Bad \xff</title>','text/html; charset=utf-8')
        if path=='/enc/reject-control':return self.send_bytes(b'<title>Bad \x01</title>','text/html; charset=utf-8')
        if path=='/enc/reject-conflict':return self.send_bytes(doc('Conflicting').encode(),'text/html; charset=utf-8; charset=windows-1252')
        if path=='/enc/late':return self.send_bytes(b'<!--'+b' '*1100+b'--><meta charset="windows-1252"><title>Caf\xe9</title>','text/html')
        if path=='/enc/css':
            return self.send_bytes(doc('CSS decoded','<div id="a" data-label="café"></div><div id="b" data-label="€"></div>',head='<link rel="stylesheet" href="/enc/header.css"><link rel="stylesheet" href="/enc/internal.css">').encode())
        if path=='/enc/header.css':
            return self.send_bytes('#a[data-label="café"]{position:absolute;left:8px;top:8px;width:32px;height:32px;background:#2de0b4}'.encode('cp1252'),'text/css; charset=iso-8859-1')
        if path=='/enc/internal.css':
            return self.send_bytes('@charset "windows-1252";#b[data-label="€"]{position:absolute;left:48px;top:8px;width:32px;height:32px;background:#522ae8}'.encode('cp1252'),'text/css')
        if path=='/forms/ordinary':
            body='<form id="first" action="/ordinary-wrong"><input type="hidden" name="source" value="first"><input id="matte" type="radio" name="finish" value="matte" style="position:absolute;left:15px;top:20px"><label for="matte" style="position:absolute;left:45px;top:20px;width:90px;height:30px">Matte</label><input form="second" type="radio" name="finish" value="gloss" checked style="position:absolute;opacity:0;left:15px;top:60px"><button form="missing" style="top:80px">Orphan</button><button form="second" type="reset" style="top:130px">Restore</button><button form="second" type="SUBMIT" name="operation" value="apply" style="top:180px"><span>Apply</span></button></form><form id="second" action="/ordinary-receipt" method="post"><input type="hidden" name="source" value="desk"><input disabled name="excluded" value="disabled" style="display:none"><input type="checkbox" name="extra" value="yes" style="display:none"></form><input form="second" type="text" name="note" value="original" style="top:240px">'
            return self.send_bytes(doc('Ordinary order',body).encode())
        if path=='/forms/ordinary-single':return self.send_bytes(doc('Ordinary note','<form action="/ordinary-single-result" method="post"><input type="text" name="note"></form>').encode())
        if path=='/forms/ordinary-disabled':return self.send_bytes(doc('Ordinary disabled default','<form action="/ordinary-disabled-result" method="post"><input type="text" name="note"><button type="submit" disabled style="top:80px">Disabled</button><button type="submit" style="top:130px">Later</button></form>').encode())
        if path=='/forms/post':return self.send_bytes(form('/post/result').encode())
        if path=='/forms/r303':return self.send_bytes(form('/post/r303').encode())
        if path=='/forms/r302':return self.send_bytes(form('/post/r302').encode())
        if path=='/forms/r307':return self.send_bytes(form('/post/r307').encode())
        if path=='/forms/r308':return self.send_bytes(form('/post/r308').encode())
        if path=='/forms/cross':return self.send_bytes(form(cross_base+'/outside').encode())
        if path=='/forms/cross-redirect':return self.send_bytes(form('/post/cross-redirect').encode())
        if path=='/forms/multipart':return self.send_bytes(form('/post/result',enctype='enctype="multipart/form-data"').encode())
        if path=='/forms/oversize':return self.send_bytes(form('/post/result',extra='<input type="hidden" name="large" value="'+('a'*70000)+'">').encode())
        if path=='/forms/slow':return self.send_bytes(form('/post/slow').encode())
        if path=='/post/get-result':return self.send_bytes(doc('Redirect GET result','<h1>GET result</h1>').encode())
        if path=='/start':return self.send_bytes(doc('Transport fixture','<h1>Local transport fixture</h1>').encode())
        self.send_error(404)
    def do_POST(self):
        length=int(self.headers.get('Content-Length','-1'))
        if length<0 or length>65536:self.send_error(413);return
        raw=self.rfile.read(length)
        record={'path':self.path,'body':raw.decode('ascii'),'fields':parse_qs(raw.decode('ascii'),keep_blank_values=True),
                'mime':self.headers.get('Content-Type'),'origin':self.headers.get('Origin'),'cookie':self.headers.get('Cookie'),'authorization':self.headers.get('Authorization')}
        with lock:posts.append(record)
        if self.path=='/ordinary-receipt':return self.send_bytes(doc('Order saved','<h1>Order saved</h1>').encode())
        if self.path=='/ordinary-single-result':return self.send_bytes(doc('Note saved','<h1>Note saved</h1>').encode())
        if self.path=='/ordinary-disabled-result':return self.send_bytes(doc('Manual order saved','<h1>Manual order saved</h1>').encode())
        if self.path=='/post/result':return self.send_bytes(result().encode())
        if self.path=='/post/next':return self.send_bytes(doc('Second POST result','<h1>Next page</h1>').encode())
        if self.path=='/post/r303':return self.redirect(303,'/post/get-result')
        if self.path=='/post/r302':return self.redirect(302,'/post/get-result')
        if self.path=='/post/r307':return self.redirect(307,'/post/preserved')
        if self.path=='/post/r308':return self.redirect(308,'/post/preserved')
        if self.path=='/post/preserved':return self.send_bytes(doc('Preserved POST','<h1>Preserved body</h1>').encode())
        if self.path=='/post/cross-redirect':return self.redirect(307,cross_base+'/outside')
        if self.path=='/post/slow':
            time.sleep(3)
            return self.send_bytes(doc('Delayed POST').encode())
        self.send_error(404)

server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}'
log=out/'browser.log';process=subprocess.Popen([str(binary),str(bundle),base+'/start',str(out),"--no-update-check"],stdout=log.open('w'),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors='replace')
def wait(fn,label,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        x=fn()
        if x:return x
        if process.poll() is not None:raise RuntimeError('app exited '+logs()[-5000:])
        time.sleep(.07)
    raise RuntimeError('Timeout '+label+'\n'+logs()[-6000:])
def frames():return re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',logs(),re.M)
def count():return max([int(f[0]) for f in frames()],default=0)
def frame(action,path,after):
    return next((f for f in reversed(frames()) if int(f[0])>after and f[1]==action and f[2]==base+path),None)
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def go(path):
    before=count();xd('key','ctrl+l');xd('type','--clearmodifiers',base+path);xd('key','Return');return before
def visit(path):
    before=go(path);return wait(lambda:frame('navigate',path,before),path)
def click(x,y):xd('mousemove','--window',wid,x,y,'click',1)
def screenshot(name):subprocess.run(['import','-window',wid,str(out/name)],check=True,timeout=8)
def expect_error(action,message,trigger):
    before=count();offset=len(logs());trigger()
    wait(lambda:re.search(r'^ERROR action='+action+r' .*'+re.escape(message),logs()[offset:],re.M),'error '+message)
    assert count()==before,(message,frames()[-1])
def prepare(path,query='Pango & Cairo'):
    visit(path);click(x+60,y+35);xd('type',query)
    wait(lambda:next((f for f in reversed(frames()) if f[1]=='text' and f[2]==base+path and json.loads(f[11]).get('value')==query),None),'typed '+query)
def assert_post(record,path,fields):
    assert record['path']==path and record['fields']==fields,record
    assert record['mime']=='application/x-www-form-urlencoded' and record['origin']==base and record['cookie'] is None and record['authorization'] is None,record

try:
    wait(lambda:frame('navigate','/start',0),'initial document')
    area=wait(lambda:re.search(r'^AREA (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'viewport')
    x,y,w,h=map(int,area.groups());wid=xd('search','--name','^Aurora — ').splitlines()[-1];xd('windowfocus','--sync',wid)
    navs_before=len([f for f in frames() if f[1]=='navigate'])
    xd('mousemove','--window',wid,320,1)
    icon=wait(lambda:re.search(r'^CHROME_ICON Search (\d+) (\d+) (\d+) (\d+)$',logs(),re.M),'native search icon')
    ix,iy,iw,ih=map(int,icon.groups());click(ix+iw//2,iy+ih//2)
    wait(lambda:'SEARCH_EDIT_READY ? ' in logs(),'search icon opens explicit draft');xd('type','not submitted')
    submit_before=logs().count('ADDRESS_SUBMIT_SHA256');click(ix+iw//2,iy+ih//2);xd('key','ctrl+a','ctrl+c');time.sleep(.15)
    assert subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()=='? not submitted'
    assert logs().count('ADDRESS_SUBMIT_SHA256')==submit_before,'magnifier submitted instead of focusing the draft'
    xd('key','Escape')
    assert len([f for f in frames() if f[1]=='navigate'])==navs_before,'search icon submitted without Enter'
    for path,title in [('/enc/header','Header Café €'),('/enc/bom','BOM café'),('/enc/meta','Meta Résumé €'),('/enc/pragma','Pragma Café €'),('/enc/utf16','UTF16 café'),('/enc/utf8','UTF8 naïve 日本')]:
        visit(path);assert xd('getwindowname',wid)=='Aurora — '+title,(path,xd('getwindowname',wid))
    screenshot('decoded-utf8-window.png')
    for path,message in [('/enc/reject-unsupported','Unsupported character encoding'),('/enc/reject-invalid','Invalid or oversized UTF-8 text'),('/enc/reject-control','Invalid control character'),('/enc/reject-conflict','Malformed or conflicting'),('/enc/late','Invalid or oversized UTF-8 text')]:
        expect_error('navigate',message,lambda p=path:go(p))
    css=visit('/enc/css');im=Image.open(out/f"frame-{int(css[0]):03}.png").convert('RGB')
    assert im.getpixel((16,16))==(45,224,180) and im.getpixel((56,16))==(82,42,232),(im.getpixel((16,16)),im.getpixel((56,16)))
    screenshot('decoded-css-window.png')
    print('NATIVE_CHARSET_BOM_HEADER_META_PRAGMA_UTF16_CSS_REJECT_OK',flush=True)
    visit('/forms/post');click(x+60,y+35);xd('key','Return');time.sleep(.3);assert not posts,'empty required POST submitted'
    xd('type','Pango & Cairo');wait(lambda:next((f for f in reversed(frames()) if f[1]=='text' and json.loads(f[11]).get('value')=='Pango & Cairo'),None),'typed POST')
    before=count();xd('key','Return');first=wait(lambda:frame('key','/post/result',before),'Enter POST')
    assert_post(posts[-1],'/post/result',{'q':['Pango & Cairo'],'token':['fixed'],'submit':['Search']})
    assert posts[-1]['body']=='q=Pango+%26+Cairo&token=fixed&submit=Search',posts[-1]
    post_count=len(posts)
    expect_error('reload','Form result cannot be reloaded',lambda:xd('key','ctrl+r'));assert len(posts)==post_count
    before=count();xd('key','alt+Left');wait(lambda:frame('back','/forms/post',before),'back from POST')
    expect_error('forward','Form result cannot be reloaded',lambda:xd('key','alt+Right'));assert len(posts)==post_count
    click(x+60,y+35);xd('type','click submit');wait(lambda:next((f for f in reversed(frames()) if f[1]=='text' and json.loads(f[11]).get('value')=='click submit'),None),'click typed')
    before=count();click(x+60,y+100);click_result=wait(lambda:frame('tap','/post/result',before),'click POST')
    assert_post(posts[-1],'/post/result',{'q':['click submit'],'token':['fixed'],'submit':['Search']})
    assert click_result[8:10]==first[8:10],(click_result,first)
    before=count();click(x+60,y+100);wait(lambda:frame('tap','/post/next',before),'Next POST')
    assert_post(posts[-1],'/post/next',{'q':['Pango & Cairo'],'offset':['10'],'next':['Next']})
    screenshot('post-next-window.png')
    post_count=len(posts);expect_error('back','Form result cannot be reloaded',lambda:xd('key','alt+Left'));assert len(posts)==post_count
    for code in (302,303):
        prepare('/forms/r'+str(code));before=count();xd('key','Return');r=wait(lambda:frame('key','/post/get-result',before),'POST redirect '+str(code))
        assert_post(posts[-1],'/post/r'+str(code),{'q':['Pango & Cairo'],'token':['fixed'],'submit':['Search']})
        post_count=len(posts);get_count=gets.count('/post/get-result')
        before=count();xd('key','ctrl+r');wait(lambda:frame('reload','/post/get-result',before),'GET reload')
        assert len(posts)==post_count and gets.count('/post/get-result')==get_count+1
        assert all(origin is None for path,origin in get_origins if path=='/post/get-result'),'POST Origin leaked into GET redirect/reload'
    for code in (307,308):
        prepare('/forms/r'+str(code));before=count();xd('key','Return');wait(lambda:frame('key','/post/preserved',before),'preserve '+str(code))
        assert posts[-2]['path']=='/post/r'+str(code) and posts[-1]['path']=='/post/preserved' and posts[-2]['body']==posts[-1]['body'],posts[-2:]
    prepare('/forms/cross');post_count=len(posts)
    expect_error('key','same-origin action',lambda:xd('key','Return'));assert len(posts)==post_count and not cross_hits
    prepare('/forms/cross-redirect');post_count=len(posts)
    expect_error('key','Cross-origin POST-preserving redirect refused',lambda:xd('key','Return'));assert len(posts)==post_count+1 and not cross_hits
    prepare('/forms/multipart');post_count=len(posts)
    expect_error('key','Native POST supports URL-encoded forms only',lambda:xd('key','Return'));assert len(posts)==post_count
    prepare('/forms/oversize');post_count=len(posts)
    expect_error('key','Native POST body budget exceeded',lambda:xd('key','Return'));assert len(posts)==post_count
    prepare('/forms/slow');post_count=len(posts);before=count();xd('key','Return')
    wait(lambda:len(posts)==post_count+1,'slow POST admitted');xd('key','Escape')
    wait(lambda:'STOP_REQUESTED' in logs() and 'STALE_RESULT_DISCARDED' in logs(),'POST cancellation')
    time.sleep(.2);assert len(posts)==post_count+1 and not frame('key','/post/slow',before)
    visit('/forms/ordinary');post_count=len(posts);wrong_count=gets.count('/ordinary-wrong')
    click(x+60,y+100);time.sleep(.35)
    assert len(posts)==post_count and gets.count('/ordinary-wrong')==wrong_count,'Disassociated submitter navigated ancestor'
    click(x+60,y+255);xd('key','ctrl+a');xd('type','edited')
    wait(lambda:next((f for f in reversed(frames()) if f[1]=='text' and json.loads(f[11]).get('value')=='edited'),None),'actual external note edit')
    click(x+60,y+150);click(x+60,y+255)
    wait(lambda:next((f for f in reversed(frames()) if f[1]=='tap' and f[2]==base+'/forms/ordinary' and json.loads(f[11]).get('value')=='original'),None),'external reset button')
    click(x+65,y+30);before=count();click(x+65,y+200)
    wait(lambda:frame('tap','/ordinary-receipt',before),'actual external owner POST')
    assert len(posts)==post_count+1
    assert_post(posts[-1],'/ordinary-receipt',{'finish':['gloss'],'operation':['apply'],'source':['desk'],'note':['original']})
    assert posts[-1]['body']=='finish=gloss&operation=apply&source=desk&note=original'
    visit('/forms/ordinary-single');click(x+60,y+35);xd('type','A note')
    wait(lambda:next((f for f in reversed(frames()) if f[1]=='text' and json.loads(f[11]).get('value')=='A note'),None),'ordinary note edit')
    before=count();xd('key','Return');wait(lambda:frame('key','/ordinary-single-result',before),'implicit single-input POST')
    assert_post(posts[-1],'/ordinary-single-result',{'note':['A note']})
    visit('/forms/ordinary-disabled');click(x+60,y+35);xd('type','Manual')
    wait(lambda:next((f for f in reversed(frames()) if f[1]=='text' and json.loads(f[11]).get('value')=='Manual'),None),'manual entry')
    post_count=len(posts);xd('key','Return');time.sleep(.35);assert len(posts)==post_count,'disabled default unexpectedly submitted'
    before=count();click(x+60,y+150);wait(lambda:frame('tap','/ordinary-disabled-result',before),'manual enabled button POST')
    assert_post(posts[-1],'/ordinary-disabled-result',{'note':['Manual']})
    print('NATIVE_ORDINARY_FORM_OWNERSHIP_OK actual disassociation, external reset, separate radio form owner, single-field Enter, disabled default, manual click',flush=True)
    assert '"scriptEvaluations":0' in logs() and '"moduleEvaluations":0' in logs()
    (out/'transport-results.json').write_text(json.dumps({'postRequests':posts,'getPaths':gets,'getOrigins':get_origins,'crossOriginRequests':cross_hits,'source':'deterministic loopback native UI'},indent=2)+'\n')
    print('NATIVE_POST_ENTRIES_ENTER_CLICK_NEXT_REDIRECTS_HISTORY_CANCEL_NO_RESUBMISSION_OK',flush=True)
    xd('key','ctrl+q');assert process.wait(timeout=15)==0
finally:
    if process.poll() is None:process.terminate()
    try:process.wait(timeout=5)
    except subprocess.TimeoutExpired:process.kill();process.wait()
    server.shutdown();cross.shutdown()
