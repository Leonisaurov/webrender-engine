#!/usr/bin/env python3
"""Hosted real X11 keyboard, mouse, wheel, navigation, resize, TLS gates."""
import json, os, re, socket, ssl, subprocess, sys, threading, time, shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from PIL import Image

binary,bundle,output=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();output.mkdir(parents=True,exist_ok=True)
color=Image.new("RGB",(32,32),(45,220,180));buf=BytesIO();color.save(buf,"PNG");png=buf.getvalue()
first=b'''<!doctype html><html><head><link rel="stylesheet" href="/styles.css"></head><body>
<a id="link" href="/second">Open second page</a><input id="q" type="text" value="">
<img src="/pixel.png" id="image" alt="native PNG"><img src="/vector.svg" id="vector" alt="Aurora SVG"><div id="svg-bg"></div><div id="png-bg"></div><div id="pattern"></div><div id="pattern-x"></div><div id="pattern-y"></div><div id="linear"></div><div id="radial"></div><img id="clip-svg" src="/clip.svg" alt="original SVG clipping contract"><svg id="compact" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><path fill="#f2c14e" d="M5.5.5L25.5.5 25.5 20.5 5.5 20.5Z m28.5.5a8 8 0 0116 0 8 8 0 01-16 0z"/></svg><svg id="spaced" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><path fill="#f2c14e" d="M 5.5 .5 L 25.5 .5 25.5 20.5 5.5 20.5 Z m 28.5 .5 a 8 8 0 0 1 16 0 8 8 0 0 1 -16 0 z"/></svg><div id="below">Scroll target</div><div id="axisclip"><div></div></div>
<script>throw new Error("script must not run")</script></body></html>'''
css=b'''*{box-sizing:border-box}html,body{margin:0;padding:0;background:#14213d;color:#fff;font-family:sans-serif;height:1400px}
a{display:block;position:absolute;left:8px;top:8px;width:180px;height:36px;color:#fff;background:#0b846d;padding:8px;text-decoration:underline;text-decoration-color:#ff00ff;text-decoration-thickness:2px}
input{position:absolute;left:8px;top:60px;width:180px;height:32px;border:1px solid #fff;border-radius:0;background:#fff;color:#111;padding:4px}
img{position:absolute;left:8px;top:110px;width:32px;height:32px}#vector{left:56px}#svg-bg{position:absolute;left:104px;top:110px;width:32px;height:32px;background-image:url(/vector.svg);background-repeat:no-repeat;background-size:32px 32px}#png-bg{position:absolute;left:152px;top:110px;width:32px;height:32px;background:url(/pixel.png) no-repeat 0 0/32px 32px}#pattern,#pattern-x,#pattern-y{position:absolute;top:110px;width:32px;height:32px;background-image:url(/pattern.svg);background-size:8px 8px}#pattern{left:200px;background-position:2px 1px;background-repeat:repeat}#pattern-x{left:240px;background-position:2px 6px;background-repeat:repeat-x}#pattern-y{left:280px;background-position:6px 2px;background-repeat:repeat-y}#linear,#radial{position:absolute;top:110px;width:32px;height:32px;background-repeat:no-repeat}#linear{left:320px;background-image:linear-gradient(to right,#e03040 0%,#e03040 50%,#3040e0 50%,#3040e0 100%)}#radial{left:360px;background-image:radial-gradient(circle at center,#f0a020 0%,#f0a020 40%,#2030f0 40%,#2030f0 100%)}#clip-svg{left:16px;top:180px;width:275px;height:62px}#compact,#spaced{position:absolute;top:270px;width:60px;height:40px;left:16px}#spaced{left:96px}#below{position:absolute;left:0;top:800px;width:100%;height:120px;background:#f2c14e;color:#14213d;padding:8px}#axisclip{position:absolute;left:350px;top:800px;width:80px;height:60px;overflow-x:clip;overflow-y:visible}#axisclip div{width:140px;height:60px;background:#a0e020}'''
vector=b'''<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" fill="#522ae8"/></svg>'''
clip_svg=(Path(__file__).resolve().parents[1]/'linux/native/clip-contract.svg').read_bytes()
pattern=b'''<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="4" height="8" fill="#d02030"/><rect x="4" width="4" height="8" fill="#3040d0"/></svg>'''
second=b'''<!doctype html><html><body style="margin:0;background:#bc4b51;color:#fff;font-family:sans-serif"><h1>Second page</h1><a href="/first">Return</a></body></html>'''
responsive=b'''<!doctype html><style>html,body{margin:0;background:#14213d}#switch{position:absolute;left:4px;top:4px;width:32px;height:32px;background:url(/responsive-mobile.png) no-repeat 0 0/32px 32px}@media(min-height:420px){#switch{background-image:url(/responsive-desktop.svg)}}</style><div id="switch"></div>'''
slow_started=threading.Event()
class Server(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_GET(self):
        path=self.path
        if path=="/redirect": self.send_response(302);self.send_header("Location","/second");self.end_headers();return
        if path=="/unsafe": self.send_response(302);self.send_header("Location","file:///etc/passwd");self.end_headers();return
        if path=="/slow": slow_started.set();time.sleep(5);path="/first"
        data,mime={"/first":(first,"text/html"),"/second":(second,"text/html"),"/styles.css":(css,"text/css"),"/pixel.png":(png,"image/png"),"/vector.svg":(vector,"image/svg+xml"),"/pattern.svg":(pattern,"image/svg+xml"),"/clip.svg":(clip_svg,"image/svg+xml"),"/responsive":(responsive,"text/html"),"/responsive-mobile.png":(png,"image/png"),"/responsive-desktop.svg":(vector,"image/svg+xml")}.get(path,(None,None))
        if data is None:self.send_error(404);return
        self.send_response(200);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(data)));self.end_headers()
        try:self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):pass

def start_server(tls=False):
    server=ThreadingHTTPServer(("127.0.0.1",0),Server)
    if tls:
        ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(output/"tls.crt",output/"tls.key");server.socket=ctx.wrap_socket(server.socket,server_side=True)
    threading.Thread(target=server.serve_forever,daemon=True).start();return server,f'{"https" if tls else "http"}://127.0.0.1:{server.server_port}'
http,base=start_server()
if len(sys.argv)>4 and sys.argv[4]=="--serve":
    print(base,flush=True)
    try:
        while True:time.sleep(1)
    except KeyboardInterrupt:sys.exit(0)

subprocess.run(["openssl","req","-x509","-nodes","-newkey","rsa:2048","-days","1","-keyout",str(output/"tls.key"),"-out",str(output/"tls.crt"),"-subj","/CN=Aurora-L1-CI","-addext","subjectAltName=IP:127.0.0.1","-addext","basicConstraints=critical,CA:TRUE"],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
tls,tls_base=start_server(True)
log=output/"browser.log";process=subprocess.Popen([str(binary),str(bundle),base+"/first",str(output)],stdout=log.open("w"),stderr=subprocess.STDOUT)
def logs():return log.read_text(errors="replace")
def wait(predicate,label,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        res=predicate()
        if res:return res
        if process.poll() is not None:raise RuntimeError("App exited: "+logs())
        time.sleep(.08)
    raise RuntimeError("Timeout "+label+"\n"+logs())
def frames():return re.findall(r"^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$",logs(),re.M)
def latest_action(action,url=None,after=0): 
    found=[f for f in frames() if int(f[0])>after and f[1]==action and (url is None or f[2]==url)]
    return found[-1] if found else None
def xd(*args): return subprocess.check_output(["xdotool",*map(str,args)],text=True).strip()
def snap(frame):return Image.open(output/f"frame-{int(frame[0]):03}.png").convert("RGB")
def goto(url):
    xd("key","ctrl+l");xd("type","--clearmodifiers",url);xd("key","Return")
def frame_num():return max([int(f[0]) for f in frames()],default=0)
def click(x,y):xd("mousemove","--window",wid,x,y,"click",1)
trusted=False;trust_path="/usr/local/share/ca-certificates/aurora-l1-ci.crt"
try:
    first_frame=wait(lambda:latest_action("navigate",base+"/first"),"first navigation")
    area=wait(lambda:re.search(r"^AREA (\d+) (\d+) (\d+) (\d+)$",logs(),re.M),"native draw bounds")
    x,y,w,h=map(int,area.groups());wid=xd("search","--name","^Aurora Linux L1$").splitlines()[-1];xd("windowfocus","--sync",wid)
    assert int(first_frame[7])==4 and int(first_frame[6])>=4,first_frame
    im=snap(first_frame);assert im.getpixel((12,115))==(45,220,180),im.getpixel((12,115));assert im.getpixel((15,12))==(11,132,109),im.getpixel((15,12));assert im.getpixel((64,118))==(82,42,232),im.getpixel((64,118));assert im.getpixel((112,118))==(82,42,232),im.getpixel((112,118));assert im.getpixel((160,118))==(45,220,180),im.getpixel((160,118))
    for point,expected in {"repeat-start":((203,113),(208,32,48)),"repeat-next":((211,121),(208,32,48)),"repeat-blue":((208,113),(48,64,208)),"repeat-x":((243,118),(208,32,48)),"repeat-x-blue":((248,118),(48,64,208)),"repeat-x-out":((243,130),(20,33,61)),"repeat-y":((287,115),(208,32,48)),"repeat-y-blue":((292,123),(48,64,208)),"repeat-y-out":((281,115),(20,33,61))}.items():
        assert im.getpixel(expected[0])==expected[1],(point,im.getpixel(expected[0]),expected[1])
    assert im.getpixel((324,118))==(224,48,64),im.getpixel((324,118));assert im.getpixel((348,118))==(48,64,224),im.getpixel((348,118))
    assert im.getpixel((376,126))==(240,160,32),im.getpixel((376,126));assert im.getpixel((362,112))==(32,48,240),im.getpixel((362,112))
    compact=im.crop((16,270,76,310));spaced=im.crop((96,270,156,310));assert compact.tobytes()==spaced.tobytes(),"native compact path pixels differ";assert (242,193,78) in compact.getdata(),"compact SVG path did not draw"
    subprocess.run(["import","-window",wid,str(output/"native-window.png")],check=True,timeout=8)
    commands=json.loads((output/f"frame-{int(first_frame[0]):03}.json").read_text());assert any((c.get("op")=="line" and c.get("y1")==c.get("y2")) or (c.get("op")=="path" and c.get("mode")=="stroke" and len(c.get("segments",[]))==2 and c["segments"][0][0]=="M" and c["segments"][1][0]=="L" and c["segments"][0][2]==c["segments"][1][2]) for c in commands),"missing actual text-decoration line"
    assert any(r>200 and b>200 and g<100 for r,g,b in im.crop((8,8,188,44)).getdata()),"missing native magenta underline"
    assert any(c.get("op")=="image" and c.get("commands") for c in commands),"missing shared renderer nested SVG display list"
    assert '"scriptEvaluations":0' in logs() and '"moduleEvaluations":0' in logs()
    click(x+45,y+75);xd("type","Aurora")
    typed=wait(lambda:next((f for f in reversed(frames()) if f[1]=="text" and json.loads(f[11]).get("value")=="Aurora"),None),"native typing")
    before=frame_num();xd("mousemove","--window",wid,x+300,y+200,"click","--repeat",7,5)
    scrolled=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>before and f[1]=="scroll" and (242,193,78) in snap(f).getdata() and (160,224,32) in snap(f).getdata()),None),"native scroll with axis clip")
    sc=snap(scrolled);row=next(y for y in range(sc.height) if sc.getpixel((360,y))==(160,224,32));assert sc.getpixel((450,row))==(242,193,78),sc.getpixel((450,row));assert "Axis clip sentinel intersected" in logs(),"axis-only sentinel intersection was not exercised"
    xd("mousemove","--window",wid,x+300,y+200,"click","--repeat",10,4);time.sleep(.4)
    before=frame_num();click(x+40,y+20);second_frame=wait(lambda:latest_action("tap",base+"/second",before),"link click")
    assert second_frame[8:10]==("2","2"),second_frame
    before=frame_num();xd("key","alt+Left");wait(lambda:latest_action("back",base+"/first",before),"back")
    before=frame_num();xd("key","alt+Right");wait(lambda:latest_action("forward",base+"/second",before),"forward")
    before=frame_num();goto(base+"/redirect");redir=wait(lambda:latest_action("navigate",base+"/second",before),"redirect");assert redir[8:10]==("3","3"),redir
    before=frame_num();xd("windowsize","--sync",wid,760,540);resized=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>before and f[1]=="resize" and int(f[3])>=750),None),"resize")
    assert snap(resized).size==(int(resized[3]),int(resized[4]))
    before=frame_num();goto(base+"/slow");assert slow_started.wait(8),"slow server was never reached";xd("key","Escape");wait(lambda:"STOP_REQUESTED" in logs() and "STALE_RESULT_DISCARDED" in logs(),"cancel");assert not latest_action("navigate",base+"/slow",before)
    goto("file:///etc/passwd");wait(lambda:"URL scheme or credentials rejected" in logs(),"scheme refusal")
    goto(base+"/unsafe");wait(lambda:"Redirect violates scheme or TLS policy" in logs(),"redirect refusal")
    goto(tls_base+"/second");wait(lambda:re.search(r"ERROR action=navigate .*certificate",logs(),re.I),"untrusted TLS")
    if os.getenv("GITHUB_ACTIONS")=="true":
        subprocess.run(["sudo","install","-m","0644",str(output/"tls.crt"),trust_path],check=True);trusted=True
        subprocess.run(["sudo","update-ca-certificates"],check=True,stdout=subprocess.DEVNULL)
        before=frame_num();goto(tls_base+"/second");wait(lambda:latest_action("navigate",tls_base+"/second",before),"system-trusted TLS")
    # Characterize the separate responsive resource lifecycle: real distinct
    # media-query-selected URLs, not already cached by the ordinary fixture.
    before=frame_num();xd("windowsize","--sync",wid,640,451)
    wait(lambda:next((f for f in reversed(frames()) if int(f[0])>before and f[1]=="resize" and int(f[4])<420),None),"responsive initial size")
    before=frame_num();goto(base+"/responsive");mobile=wait(lambda:latest_action("navigate",base+"/responsive",before),"responsive mobile image")
    assert snap(mobile).getpixel((20,20))==(45,220,180),mobile
    before=frame_num();xd("windowsize","--sync",wid,760,540)
    desktop=wait(lambda:next((f for f in reversed(frames()) if int(f[0])>before and f[1]=="resize" and f[2]==base+"/responsive" and int(f[4])>=420),None),"responsive media switch")
    desktop_pixel=snap(desktop).getpixel((20,20))
    print("RESPONSIVE_ASSET_SWITCH_OBSERVED",json.dumps({"beforeRequests":int(mobile[6]),"afterRequests":int(desktop[6]),"beforeImages":int(mobile[7]),"afterImages":int(desktop[7]),"desktopPixel":desktop_pixel,"desktopAssetLoaded":desktop_pixel==(82,42,232),"note":"characterization not a pass claim"}),flush=True)
    xd("key","ctrl+q");assert process.wait(timeout=15)==0,"graceful GTK shutdown failed"
    print("LINUX_X11_INPUT_NAV_HISTORY_RESIZE_PNG_CSS_TLS_CANCEL_OK",flush=True)
    print("EVIDENCE_INITIAL",first_frame[0],"TYPED",typed[0],"SCROLLED",scrolled[0],"RESIZED",resized[0],flush=True)
finally:
    if process.poll() is None:process.terminate()
    try:process.wait(timeout=5)
    except subprocess.TimeoutExpired:process.kill();process.wait()
    if trusted:
        subprocess.run(["sudo","rm","-f",trust_path],check=True);subprocess.run(["sudo","update-ca-certificates"],check=True,stdout=subprocess.DEVNULL)
    for p in [output/"tls.key",output/"tls.crt"]:
        if p.exists():p.unlink()
    http.shutdown();tls.shutdown()
