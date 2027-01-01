#!/usr/bin/env python3
"""Run actual native libcurl method adapter with controlled loopback only."""
import json, sys, subprocess, threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

requests=[]
class Fixture(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def handle_method(self):
        body=self.rfile.read(int(self.headers.get('Content-Length','0')))
        requests.append([self.command,self.path,body.hex(),self.headers.get('Cookie'),self.headers.get('Authorization')])
        if self.path == "/redirect":
            status,payload=307,b""
        elif self.path == "/missing":
            status,payload=404,b"missing"
        else:
            status,payload=202,body
        self.send_response(status)
        self.send_header("X-Method",self.command)
        self.send_header("Set-Cookie","fixture=private")
        if status==307:self.send_header("Location","/unexpected")
        self.send_header("Content-Length",str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":self.wfile.write(payload)
    do_GET=do_HEAD=do_POST=do_PUT=do_PATCH=do_DELETE=do_OPTIONS=handle_method
    def log_message(self,*args):pass

server=ThreadingHTTPServer(("127.0.0.1",0),Fixture)
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
try:
    p=subprocess.run([sys.argv[1],f"http://127.0.0.1:{server.server_port}"],check=True,capture_output=True,text=True,timeout=30)
    print(p.stdout,end="")
    expected=[[m,"/echo","" if m in ["GET","HEAD"] else "00ff4180",None,None] for m in ["GET","HEAD","POST","PUT","PATCH","DELETE","OPTIONS"]]
    expected += [["PATCH","/redirect","00ff4180",None,None],["GET","/missing","",None,None]]
    assert requests==expected,(requests,expected)
    out=Path(sys.argv[2]);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps({"requests":requests,"result":p.stdout.strip()},indent=2))
    print("EXACT_NATIVE_REQUEST_LOG_OK",len(requests))
finally:server.shutdown();server.server_close();thread.join()
