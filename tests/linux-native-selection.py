#!/usr/bin/env python3
"""Physical GTK native single-line selection, wordwise drag and clipboard."""
import json,os,re,subprocess,sys,threading,time
from pathlib import Path
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
binary,bundle,out=map(lambda x:Path(x).resolve(),sys.argv[1:]);out.mkdir(parents=True,exist_ok=True)
hits=[]
value='alpha beta gamma delta'
unicode='A e\u0301 👩‍💻 Z'
page='''<!doctype html><title>Native selection fixture</title><style>body{margin:0;background:white;color:black}input{position:absolute;left:42px;width:500px;height:42px;box-sizing:border-box;padding:6px;font-family:monospace;font-size:20px;border:1px solid black}#q{top:92px}#u{top:160px}a{position:absolute;left:50px;top:240px;width:250px;height:38px;display:block;background:#abc}#pref{position:absolute;left:350px;top:290px;width:24px;height:24px}#pref-label{position:absolute;left:390px;top:286px;width:160px;height:32px;background:#ddeeff;display:block}#pref-submit{position:absolute;left:390px;top:338px;width:160px;height:32px}</style><input id="q" value="'''+value+'''"><input id="u" value="'''+unicode+'''"><a href="/next">Normal link</a><form action="/prefs"><input id="pref" type="checkbox" name="finish" value="warm"><label id="pref-label" for="pref"><span>Warm finish</span></label><button id="pref-submit" type="submit">Save preferences</button></form>'''
class H(BaseHTTPRequestHandler):
 def do_GET(self):
  hits.append(self.path);raw=page.encode() if self.path=='/' else b'<!doctype html><title>Selection next</title><p>Next</p>'
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(raw)
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
log=out/'browser.log';proc=subprocess.Popen([str(binary),str(bundle),url,str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT)
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True,timeout=8).strip()
def read():return log.read_text(errors='replace')
def wait(fn,label,timeout=20):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  try:
   v=fn()
   if v:return v
  except subprocess.CalledProcessError:pass
  if proc.poll() is not None:raise AssertionError('browser died '+read()[-3000:])
  time.sleep(.04)
 raise AssertionError(label+' '+read()[-5000:])
def states(off=0):
 result=[]
 for m in re.finditer(r'^TAB_FRAME id=(\d+) frame=(\d+) action=(\S+) .*? input=(\{[^\n]+\})$',read()[off:],re.M):
  try:result.append((int(m[1]),int(m[2]),m[3],json.loads(m[4])))
  except ValueError:pass
 return result
def state(off,tag,action=None,wanted=None,tab=1):
 return wait(lambda: next((s[3] for s in reversed(states(off)) if s[0]==tab and s[3].get('focusedId')==tag and (action is None or s[2]==action) and (wanted is None or (s[3].get('selectionStart'),s[3].get('selectionEnd'))==wanted)),None),f'selection {tag}/{action}/{wanted}')
def clip(expected):
 off=len(read());xd('key','ctrl+c');wait(lambda:'CLIPBOARD action=copy accepted=1' in read()[off:],'actual copy')
 got=subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()
 assert got==expected,(got,expected)
def shot(name):subprocess.run(['import','-window',wid,str(out/name)],check=True,timeout=5)
try:
 wait(lambda:'GTK_NATIVE_DRAW backend=GdkX11Display' in read(),'actual X11 page')
 wid=xd('search','--onlyvisible','--name','^Aurora — Native selection fixture$').splitlines()[-1];xd('windowfocus','--sync',wid)
 def click(x,y):xd('mousemove','--window',wid,x,y,'click',1)
 def key(*keys):xd('key',*keys)
 def utf16(v):return len(v.encode('utf-16-le'))//2
 report={}
 off=len(read());click(90,110);state(off,'q','tap')
 off=len(read());key('End','shift+Left','shift+Left');state(off,'q','key',(len(value)-2,len(value)));clip('ta')
 off=len(read());key('shift+Home');state(off,'q','key',(0,len(value)));clip(value);report['shiftArrowsHomeAndCopy']=True
 time.sleep(.65);off=len(read());xd('mousemove','--window',wid,145,110,'click','--repeat',2,'--delay',100,1)
 d=state(off,'q','tap',(6,10));clip('beta');shot('double-word.png');report['doubleWord']=True
 time.sleep(.65);off=len(read());xd('mousemove','--window',wid,145,110,'click',1,'sleep',.10,'mousedown',1,'sleep',.10)
 state(off,'q','mouse-down',(6,10));off2=len(read());xd('mousemove','--window',wid,284,110);state(off2,'q','mouse-move',(6,len(value)));xd('mouseup',1);state(off2,'q','tap',(6,len(value)));clip('beta gamma delta');shot('wordwise-drag.png');report['doubleWordDrag']=True
 time.sleep(.65);off=len(read());xd('mousemove','--window',wid,49,110,'mousedown',1,'sleep',.15,'mousemove','--window',wid,50+120,110,'sleep',.15,'mouseup',1)
 st=state(off,'q','tap');assert st['selectionStart']==0 and st['selectionEnd']>=9 and st['selectionEnd']<=11,st
 clip(value[:st['selectionEnd']]);shot('character-drag.png');report['characterDrag']=True
 time.sleep(.65);off=len(read());click(90,178);state(off,'u','tap');off=len(read());key('End','shift+Left','shift+Left','shift+Left')
 expect=utf16('A e\u0301 ');state(off,'u','key',(expect,utf16(unicode)));clip('👩‍💻 Z');shot('unicode-grapheme.png');report['unicodeGrapheme']=True
 # A tab switch must retain each focused control selection without sending a
 # mouse action or clipboard edit to the other document.
 off=len(read());key('ctrl+t');wait(lambda:'TAB_ACTIVATED id=2' in read()[off:],'new tab');key('ctrl+l');xd('type',url);key('Return');wait(lambda:any(s[0]==2 and s[2]=='navigate' for s in states(off)),'second page')
 off=len(read());key('ctrl+Tab');wait(lambda:'TAB_ACTIVATED id=1' in read()[off:],'return tab');clip('👩‍💻 Z');report['tabIsolation']=True
 # Opening a new tab intentionally reveals the Zen sidebar. The later link
 # lies under it; physically move away and wait for the real overlay to hide.
 xd('mousemove','--window',wid,500,300)
 wait(lambda:re.findall(r'^TAB_SIDEBAR_VISIBLE ([01])$',read(),re.M)[-1:] == ['0'],'Zen sidebar actually hidden');time.sleep(.35)
 # A physical resize during a pressed link must cancel before the release.
 time.sleep(.65);off=len(read());xd('mousemove','--window',wid,90,255,'mousedown',1)
 wait(lambda:any(s[0]==1 and s[2]=='mouse-down' for s in states(off)),'actual pressed link before resize');xd('windowsize',wid,680,400)
 wait(lambda:'RESIZE_ALLOCATION' in read()[off:],'actual resize during pointer press');xd('mouseup',1);wait(lambda:'GTK_VIEWPORT_DRAW size=680x400 surface=680x400 preview=0' in read()[off:],'new exact viewport');time.sleep(.3);assert '/next' not in hits,'stale resize press activated link'
 off=len(read());xd('windowsize',wid,640,400);wait(lambda:'GTK_VIEWPORT_DRAW size=640x400 surface=640x400 preview=0' in read()[off:],'restore exact viewport');report['resizeCancelsPress']=True
 subprocess.run(['import','-window','root',str(out/'post-tab-resize-root.png')],check=True,timeout=5)
 assert xd('getwindowfocus')==wid,(xd('getwindowfocus'),wid)
 (out/'post-tab-resize-window.txt').write_text(xd('getwindowgeometry','--shell',wid)+'\nfocus='+xd('getwindowfocus')+'\n')
 # Dragging over a link is not a click (even if release stays in link).
 time.sleep(.65);off=len(read());xd('mousemove','--window',wid,70,255,'mousedown',1,'sleep',.15,'mousemove','--window',wid,200,255,'sleep',.15,'mouseup',1)
 wait(lambda:any(s[0]==1 and s[2]=='mouse-move' for s in states(off)),'actual link drag motion');wait(lambda:any(s[0]==1 and s[2]=='tap' for s in states(off)),'actual link release');time.sleep(.4);assert '/next' not in hits,'drag activated link';report['dragNoLinkActivation']=True
 time.sleep(.65);off=len(read());click(100,255);wait(lambda:'/next' in hits and 'PAGE_TITLE Selection next' in read()[off:],'ordinary link works');report['ordinaryLink']=True
 # Exercise ordinary user-operated label semantics, repeated toggling via
 # keyboard, and submission of the resulting checkbox value to localhost.
 off=len(read());key('alt+Left');wait(lambda:any(s[0]==1 and s[2]=='navigate' for s in states(off)) or 'PAGE_TITLE Native selection fixture' in read()[off:],'return to ordinary form')
 time.sleep(.65);off=len(read());click(430,300);wait(lambda:any(s[0]==1 and s[2]=='tap' for s in states(off)),'ordinary label tap')
 off=len(read());key('space');wait(lambda:any(s[0]==1 and s[2]=='key' for s in states(off)),'physical Space key')
 time.sleep(.65);off=len(read());click(430,300);wait(lambda:any(s[0]==1 and s[2]=='tap' for s in states(off)),'ordinary label tap')
 time.sleep(.65);off=len(read());click(450,350)
 wait(lambda:'/prefs?finish=warm' in hits,'label/keyboard activation serialized checked value')
 report['labelAndKeyboardForm']=True
 report['hits']=hits;(out/'report.json').write_text(json.dumps(report));print('NATIVE_SELECTION_PHYSICAL_OK',json.dumps(report))
finally:
 proc.terminate()
 try:proc.wait(timeout=8)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
 server.shutdown()
