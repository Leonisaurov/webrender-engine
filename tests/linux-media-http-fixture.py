"""Fixed loopback fixture server only; authored file read from CI directory."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import sys,time
root=Path(sys.argv[1]); payload=(root/"fixture.mp4").read_bytes()
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        mode=(root/"mode").read_text().strip()
        print(f"REQUEST mode={mode} path={self.path} range={self.headers.get('Range','none')}",flush=True)
        if mode.startswith("fragment"):
            name=self.path.lstrip("/")
            allowed={"fragment-manifest.json","fragment-init.mp4"}|{p.name for p in root.glob("fragment-*.m4s")}
            if name not in allowed:self.send_error(404);return
            body=(root/name).read_bytes()
            if mode.startswith("fragment-progressive") and name in ("fragment-1.m4s","fragment-2.m4s"):time.sleep(3.5)
            elif name=="fragment-1.m4s":time.sleep(.25)
            if mode in ("fragment-corrupt","fragment-progressive-corrupt") and name=="fragment-1.m4s":body=body[:-1]+bytes([body[-1]^1])
            self.send_response(200);self.send_header("Content-Type","application/octet-stream");self.send_header("Content-Length",str(len(body)));self.end_headers()
            try:self.wfile.write(body)
            except BrokenPipeError:pass
            print(f"PART mode={mode} name={name} bytes={len(body)}",flush=True);return
        if self.path=="/fixture.mp4":
            self.send_response(302)
            self.send_header("Location","http://127.0.0.1:4188/foreign.mp4" if mode=="cross" else "/finite-fragmented.mp4")
            self.end_headers();return
        if self.path!="/finite-fragmented.mp4":
            self.send_error(404);return
        body=payload+(b"x" if mode=="corrupt" else b"")
        self.send_response(200);self.send_header("Content-Type","video/mp4");self.send_header("Content-Length",str(len(body)));self.end_headers()
        try:self.wfile.write(body)
        except BrokenPipeError:pass
        print(f"BODY mode={mode} bytes={len(body)}",flush=True)
server=ThreadingHTTPServer(("127.0.0.1",4187),Handler)
print("SERVER_READY",flush=True);server.serve_forever()
