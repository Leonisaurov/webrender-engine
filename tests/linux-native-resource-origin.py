#!/usr/bin/env python3
"""Native two-origin derived-style resource contract; original authored fixtures."""
import json,subprocess,sys,threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from PIL import Image
binary,bundle,out,mode=map(str,sys.argv[1:5]);out=Path(out).resolve();out.mkdir(parents=True,exist_ok=True)
cyan=(16,196,220);dark=(20,33,61);decoy=(220,24,48)
def png(color):
    b=BytesIO();Image.new("RGB",(20,20),color).save(b,"PNG");return b.getvalue()
good=png(cyan);bad=png(decoy);svg=(Path(__file__).resolve().parents[1]/"linux/native/arc-opacity-contract.svg").read_bytes()
requests={"document":[],"stylesheet":[]}
css=b"""*{box-sizing:border-box}html,body{margin:0;background:#14213d}.tile{width:20px;height:20px;background-image:url(../assets/tile.png);background-repeat:no-repeat;background-size:20px 20px}
#abs{position:absolute;left:8px;top:8px}
#normal-wrap{position:absolute;left:48px;top:8px;width:20px;height:20px}
#flex{position:absolute;left:88px;top:8px;width:20px;height:20px;display:flex}#flex .tile{flex:0 0 20px}
#grid{position:absolute;left:128px;top:8px;width:20px;height:20px;display:grid;grid-template:20px/20px}
#table{position:absolute;left:168px;top:8px;border-collapse:collapse;table-layout:fixed;width:20px;height:20px}#table td{padding:0;border:0}
#arc{position:absolute;left:16px;top:80px;width:240px;height:120px}"""
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        owner=self.server.label;requests[owner].append(self.path)
        if owner=="stylesheet":
            data,mime={"/css/sheet.css":(css,"text/css"),"/assets/tile.png":(good,"image/png")}.get(self.path,(None,None))
        else:
            html=f'<!doctype html><link rel="stylesheet" href="http://127.0.0.1:{styles.server_port}/css/sheet.css"><div id="abs" class="tile"></div><div id="normal-wrap"><div class="tile"></div></div><div id="flex"><div class="tile"></div></div><div id="grid"><div class="tile"></div></div><table id="table"><tr><td class="tile"></td></tr></table><img id="arc" src="/arc.svg" />'.encode()
            data,mime={"/page":(html,"text/html"),"/assets/tile.png":(bad,"image/png"),"/arc.svg":(svg,"image/svg+xml")}.get(self.path,(None,None))
        if data is None:self.send_error(404);return
        self.send_response(200);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(data)));self.end_headers();self.wfile.write(data)
def start(label):
    s=ThreadingHTTPServer(("127.0.0.1",0),Handler);s.label=label;threading.Thread(target=s.serve_forever,daemon=True).start();return s
styles=start("stylesheet");document=start("document");url=f"http://127.0.0.1:{document.server_port}/page"
try:
    r=subprocess.run([binary,bundle,url,str(out),"--smoke"],capture_output=True,text=True,timeout=45);(out/"native.log").write_text(r.stdout+r.stderr);assert r.returncode==0,r.stdout+r.stderr
    frame=out/"frame-001.png";im=Image.open(frame).convert("RGB")
    assert im.size==(640,400),im.size
    sites={"absolute":(8,8),"block":(48,8),"flex":(88,8),"grid":(128,8),"table":(168,8)}
    counts={n:sum(p==cyan for p in im.crop((x,y,x+20,y+20)).getdata()) for n,(x,y) in sites.items()}
    report={"mode":mode,"pixels":counts,"requests":requests,"decoyPixels":sum(p==decoy for p in im.getdata())}
    (out/"origin.json").write_text(json.dumps(report,indent=2)+"\n");print("AURORA_NATIVE_EXTERNAL_ORIGIN",json.dumps(report),flush=True)
    assert "/css/sheet.css" in requests["stylesheet"] and "/assets/tile.png" in requests["stylesheet"],report
    assert counts["block"]==400 and report["decoyPixels"]==0,report
    if mode=="baseline":assert counts["absolute"]==0,report
    else:assert all(v>0 for v in counts.values()) and counts["absolute"]==400 and counts["flex"]==400 and counts["grid"]==400,report
finally:document.shutdown();styles.shutdown()
