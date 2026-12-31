#!/usr/bin/env python3
"""Native two-origin derived-style resource contract; original authored fixtures."""
import json,subprocess,sys,threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from PIL import Image
binary,bundle,out,mode=map(str,sys.argv[1:5]);out=Path(out).resolve();out.mkdir(parents=True,exist_ok=True)
cyan=(0,170,221);dark=(255,255,255);decoy=(255,0,51)
def png(color):
    b=BytesIO();Image.new("RGB",(21,21),color).save(b,"PNG");return b.getvalue()
good=png(cyan);bad=png(decoy);svg=(Path(__file__).resolve().parents[1]/"linux/native/arc-opacity-contract.svg").read_bytes();flags=(Path(__file__).resolve().parents[1]/"linux/native/arc-flags-contract.svg").read_bytes()
requests={"document":[],"stylesheet":[]}
css=b"""body{margin:0;background:white}h1{font-size:16px;margin:0;height:24px}
.icon{background-image:url('/origin.png');background-repeat:no-repeat;background-position:50% 50%;background-size:auto}
.search{position:absolute;left:10px;top:26px;width:272px;height:40px;box-sizing:border-box;border:1px solid #aaa;border-radius:4px}
.query{position:absolute;left:12px;top:0;width:140px;height:38px;box-sizing:border-box;appearance:none;border:none}
.submit{appearance:none;display:block;position:absolute;top:0;bottom:0;right:2px;width:1em;min-width:26px;height:auto;min-height:1.8em;box-sizing:content-box;border:none;font-size:20px;padding:0 .64em;margin:auto;margin-top:-1px;margin-bottom:-1px;margin-right:-3px;border-radius:0 4px 4px 0;background-color:transparent}
.normal{margin:58px 0 0 10px;width:32px;height:32px}.flex,.grid,.table{position:absolute;top:84px;width:40px;height:40px}
.flex{left:65px;display:flex}.flex span{flex:1}.grid{left:120px;display:grid;grid-template-columns:1fr;grid-template-rows:1fr}
.table{left:175px;border-collapse:collapse;border:1px solid #ddd}td{padding:3px}
#arc,#arc-flags{position:absolute;left:16px;top:160px;width:240px;height:120px}#arc-flags{left:300px}"""
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        owner=self.server.label;requests[owner].append(self.path)
        if owner=="stylesheet":
            data,mime={"/style.css":(css,"text/css"),"/origin.png":(good,"image/png")}.get(self.path,(None,None))
        else:
            html=f'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="http://127.0.0.1:{styles.server_port}/style.css"><h1>Cross-origin stylesheet source check</h1><form class="search"><input class="query" name="q"><input class="submit icon" type="submit" value=""></form><div class="normal icon"></div><div class="flex"><span class="icon"></span></div><div class="grid"><span class="icon"></span></div><table class="table"><tr><td class="icon"></td></tr></table><img id="arc" src="/arc.svg" /><img id="arc-flags" src="/arc-flags.svg" />'.encode()
            data,mime={"/page":(html,"text/html"),"/origin.png":(bad,"image/png"),"/arc.svg":(svg,"image/svg+xml"),"/arc-flags.svg":(flags,"image/svg+xml")}.get(self.path,(None,None))
        if data is None:self.send_error(404);return
        self.send_response(200);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(data)));self.end_headers();self.wfile.write(data)
def start(label):
    s=ThreadingHTTPServer(("127.0.0.1",0),Handler);s.label=label;threading.Thread(target=s.serve_forever,daemon=True).start();return s
styles=start("stylesheet");document=start("document");url=f"http://127.0.0.1:{document.server_port}/page"
try:
    r=subprocess.run([binary,bundle,url,str(out),"--smoke"],capture_output=True,text=True,timeout=45);(out/"native.log").write_text(r.stdout+r.stderr);assert r.returncode==0,r.stdout+r.stderr
    frame=out/"frame-001.png";im=Image.open(frame).convert("RGB")
    assert im.size==(640,400),im.size
    sites={"absolute":(160,24,125,44),"block":(10,80,32,40),"flex":(65,84,40,40),"grid":(120,84,40,40),"table":(175,84,40,40)}
    counts={n:sum(p==cyan for p in im.crop((x,y,x+w,y+h)).getdata()) for n,(x,y,w,h) in sites.items()}
    report={"mode":mode,"pixels":counts,"requests":requests,"decoyPixels":sum(p==decoy for p in im.getdata())}
    (out/"origin.json").write_text(json.dumps(report,indent=2)+"\n");print("AURORA_NATIVE_EXTERNAL_ORIGIN",json.dumps(report),flush=True)
    assert "/style.css" in requests["stylesheet"] and "/origin.png" in requests["stylesheet"],report
    assert counts["block"]>100 and report["decoyPixels"]==0 and "/origin.png" not in requests["document"],report
    if mode=="baseline":assert counts["absolute"]==0,report
    else:assert all(v>100 for v in counts.values()),report
finally:document.shutdown();styles.shutdown()
