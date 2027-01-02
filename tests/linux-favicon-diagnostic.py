#!/usr/bin/env python3
"""Physical GTK tab favicon and independent inline decoders; localhost only."""
import os,re,sys,json,time,subprocess,threading,io
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
hits=[];foreignHits=[]
colors={'png':(245,0,180),'ico':(0,225,30),'svg':(230,20,15),'default':(245,210,0),'next':(0,120,245),'slow':(160,20,245)}
def image(c,fmt):
 im=Image.new('RGBA',(32,32),(0,0,0,0))
 for y in range(5,27):
  for x in range(5,27):im.putpixel((x,y),(*c,255))
 buf=io.BytesIO()
 if fmt=='JPEG':im=im.convert('RGB')
 if fmt=='ICO':im.save(buf,format=fmt,sizes=[(32,32)])
 else:im.save(buf,format=fmt)
 return buf.getvalue()
def html(title,links='',body=''):
 return ('<!doctype html><html><head><title>'+title+'</title>'+links+'</head><body style="margin:0;background:#e0dcca"><h1>'+title+'</h1>'+body+'</body></html>').encode()
class Foreign(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  foreignHits.append(self.path)
  if self.path=='/no-icon':
   data=html('No icon on second origin');self.send_response(200);self.send_header('Content-Type','text/html')
  elif self.path=='/foreign.png':
   data=image((1,200,255),'PNG');self.send_response(200);self.send_header('Content-Type','image/png')
  else:self.send_error(404);return
  self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
foreign=ThreadingHTTPServer(('127.0.0.1',0),Foreign);threading.Thread(target=foreign.serve_forever,daemon=True).start()
other=f'http://127.0.0.1:{foreign.server_port}'
pages={
 '/declared':html('Declared PNG','<base href="/assets/"><link rel="ICON" href="declared.png" type="image/png">'),
 '/shortcut':html('Shortcut ICO','<link rel="shortcut icon" href="/assets/declared.ico" type="image/x-icon">'),
 '/svg':html('Declared SVG','<link rel="icon" href="/assets/declared.svg" type="image/svg+xml">'),
 '/root-only':html('Root icon'),
 '/failed-explicit':html('Failed explicit','<link rel="icon" href="/missing.png">'),
 '/redirect':html('Redirect icon','<link rel="icon" href="/icon-redirect">'),
 '/foreign':html('Foreign icon','<link rel="icon" href="'+other+'/foreign.png">'),
 '/foreign-redirect':html('Foreign redirect','<link rel="icon" href="/icon-cross">'),
 '/slow':html('Slow icon','<link rel="icon" href="/slow.png">'),
 '/next':html('Next icon','<link rel="icon" href="/assets/next.png">'),
}
inlinePaths=['/assets/declared.png','/assets/declared.ico','/assets/declared.svg','/icon-redirect','/missing.png','/assets/alpha.gif','/assets/alpha.webp','/assets/alpha.jpg','/transparent.png']
pages['/inline']=html('Inline images','<link rel="icon" href="/assets/next.png">',''.join('<img src="'+p+'" style="position:absolute;left:'+str(20+i*58)+'px;top:120px;width:32px;height:32px" alt="">' for i,p in enumerate(inlinePaths)))
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  hits.append(self.path)
  if self.path in pages:body=pages[self.path];mime='text/html'
  elif self.path=='/favicon.ico':body=image(colors['default'],'ICO');mime='image/x-icon'
  elif self.path=='/assets/declared.png':body=image(colors['png'],'PNG');mime='image/png'
  elif self.path=='/assets/declared.ico':body=image(colors['ico'],'ICO');mime='image/vnd.microsoft.icon'
  elif self.path=='/assets/declared.svg':body=b'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="5" y="5" width="22" height="22" fill="#e6140f"/></svg>';mime='image/svg+xml'
  elif self.path=='/assets/next.png':body=image(colors['next'],'PNG');mime='image/png'
  elif self.path=='/slow.png':time.sleep(1.1);body=image(colors['slow'],'PNG');mime='image/png'
  elif self.path=='/transparent.png':
   b=io.BytesIO();Image.new('RGBA',(32,32)).save(b,format='PNG');body=b.getvalue();mime='image/png'
  elif self.path=='/assets/alpha.gif':body=image(colors['png'],'GIF');mime='image/gif'
  elif self.path=='/assets/alpha.webp':body=image(colors['png'],'WEBP');mime='image/webp'
  elif self.path=='/assets/alpha.jpg':body=image(colors['png'],'JPEG');mime='image/jpeg'
  elif self.path in ('/icon-redirect','/icon-cross'):
   self.send_response(302);self.send_header('Location','/assets/declared.png' if self.path=='/icon-redirect' else other+'/foreign.png');self.end_headers();return
  else:self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers()
  try:self.wfile.write(body)
  except (BrokenPipeError,ConnectionResetError):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}';log=out/'browser.log'
env=dict(os.environ,XDG_DATA_HOME=str(out/'data'),XDG_CONFIG_HOME=str(out/'config'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'window-manager.log').open('w'),stderr=subprocess.STDOUT,env=env)
time.sleep(.5)
proc=subprocess.Popen([str(binary),str(bundle),origin+'/declared',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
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

report={};fail=[]
def icon_log(off,tab,timeout=2.2):
 until=time.monotonic()+timeout
 while time.monotonic()<until:
  m=re.search(r'^TAB_ICON id='+str(tab)+r' document=(\d+) status=(loaded|fallback)$',read()[off:],re.M)
  if m:return [int(m[1]),m[2]]
  time.sleep(.05)
 return None
def check_icon(tab,name,color,off):
 evidence=icon_log(off,tab)
 if evidence and evidence[1]=='loaded':
  iconDir=out if tab==1 else out/f'tab-{tab}'
  icon=Image.open(iconDir/f'tab-icon-{evidence[0]}.png').convert('RGB')
  sample=icon.getpixel((16,16))
 else:sample=None
 off2=len(read());key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 1$',off2)
 bounds=list(map(int,wait(r'^TAB_OPEN_BOUNDS id='+str(tab)+r' (\d+) (\d+) (\d+) (\d+)$',off2).groups()))
 time.sleep(.35);shot(name)
 screen=Image.open(out/(name+'.png')).convert('RGB');x,y,w,h=bounds
 crop=screen.crop((x,y,x+min(w,36),y+h))
 count=0 if color is None else sum(max(abs(p[i]-color[i]) for i in range(3))<=15 for p in crop.getdata())
 key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 0$',off2);xd('mousemove','--window',wid,450,200);time.sleep(.2)
 passed=(sample is not None and max(abs(sample[i]-color[i]) for i in range(3))<=8 and count>12) if color is not None else sample is None
 row={'evidence':evidence,'centre':sample,'tabPixels':count,'expected':color,'passed':passed};report[name]=row
 if not passed:fail.append(name)
 return row
def go(path,tab=1):
 off=len(read());nav(path);frame(tab,'navigate',off);return off
try:
 frame(1,'navigate');m=wait(r'^AREA (\d+) (\d+) (\d+) (\d+)$');area=list(map(int,m.groups()))
 wid=xd('search','--name','^Aurora — Declared PNG$').splitlines()[-1];xd('windowactivate','--sync',wid)
 check_icon(1,'declared',colors['png'],0)
 for path,name,color in [('/shortcut','shortcut',colors['ico']),('/svg','svg',colors['svg']),('/root-only','root',colors['default']),('/failed-explicit','failed',colors['default']),('/redirect','redirect',colors['png']),('/foreign','foreign',colors['default']),('/foreign-redirect','foreign-redirect',colors['default'])]:
  beforeHits=len(hits);off=go(path);check_icon(1,name,color,off)
  rootCount=hits[beforeHits:].count('/favicon.ico');report[name]['rootRequests']=rootCount
  if rootCount!=(1 if name in ('root','failed','foreign','foreign-redirect') else 0):fail.append('root-budget-'+name)
 # A slow icon may complete only for its original document; navigate away.
 off=go('/slow');until=time.monotonic()+1.2
 while '/slow.png' not in hits and time.monotonic()<until:time.sleep(.05)
 offNext=go('/next');check_icon(1,'next-after-cancel',colors['next'],offNext)
 if re.search(r'^TAB_ICON id=1 .*status=loaded$',read()[offNext:],re.M) and report['next-after-cancel']['centre']!=colors['next']:fail.append('stale-icon')
 # Actual second tab keeps independent icon/owner while first remains unchanged.
 off=len(read());key('ctrl+t');wait(r'^TAB_CREATED id=2 count=2$',off);off=go('/shortcut',2);check_icon(2,'second-tab',colors['ico'],off)
 off=len(read());key('ctrl+Tab');wait(r'^TAB_ACTIVATED id=1 count=2',off)
 off=len(read());key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 1$',off)
 time.sleep(.35);shot('two-tabs');two=Image.open(out/'two-tabs.png').convert('RGB')
 for tab,color in [(1,colors['next']),(2,colors['ico'])]:
  x,y,w,h=map(int,wait(r'^TAB_OPEN_BOUNDS id='+str(tab)+r' (\d+) (\d+) (\d+) (\d+)$',off).groups())
  count=sum(max(abs(p[i]-color[i]) for i in range(3))<=15 for p in two.crop((x,y,x+min(w,36),y+h)).getdata())
  if count<=12:fail.append('tab-independent-'+str(tab))
 key('ctrl+b');wait(r'^TAB_SIDEBAR_VISIBLE 0$',off)
 # Use direct full URL on the second origin; no declared icon and /favicon.ico 404.
 off=len(read());key('ctrl+l');xd('type','--clearmodifiers',other+'/no-icon');key('Return');frame(1,'navigate',off)
 check_icon(1,'404-root-fallback',None,off)
 if '/foreign.png' in foreignHits:fail.append('cross-origin-fetched')
 if foreignHits.count('/favicon.ico')!=1:fail.append('404-root-request-count')
 off=go('/inline');time.sleep(.6);shot('inline-images');im=Image.open(out/'inline-images.png').convert('RGB')
 report['inline']=[{'asset':p,'center':im.getpixel((20+i*58+16,136)),'corner':im.getpixel((20+i*58+1,121))} for i,p in enumerate(inlinePaths)]
 for i,c in [(0,colors['png']),(1,colors['ico']),(2,colors['svg']),(3,colors['png'])]:
  if max(abs(report['inline'][i]['center'][j]-c[j]) for j in range(3))>8 or report['inline'][i]['corner']!=(224,220,202):fail.append('inline-supported-'+str(i))
 if report['inline'][8]['center']!=(224,220,202):fail.append('inline-transparent')
 subprocess.run(['node','tests/linux-favicon-inline-reference.mjs',origin,str(out)],check=True,timeout=60)
 report['hits']=hits;report['foreignHits']=foreignHits;report['failures']=fail
 (out/'report.json').write_text(json.dumps(report,indent=2));print('FAVICON_DIAGNOSTIC',json.dumps(report));assert not fail,fail
finally:
 proc.terminate()
 try:proc.wait(timeout=5)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
 wm.terminate();wm.wait(timeout=5);server.shutdown();foreign.shutdown()
