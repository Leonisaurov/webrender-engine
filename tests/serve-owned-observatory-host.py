#!/usr/bin/env python3
"""Controlled canonical HTTPS app origin. The direct fixture paths are denied."""
import argparse,http.server,json,os,ssl
from pathlib import Path
from urllib.parse import urlsplit
p=argparse.ArgumentParser()
p.add_argument('--root',required=True)
p.add_argument('--cert',required=True)
p.add_argument('--key',required=True)
p.add_argument('--record',required=True)
p.add_argument('--ready',required=True)
args=p.parse_args()
root=Path(args.root).resolve()
prefix='/webrender-engine/'
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*a,**kw):super().__init__(*a,directory=str(root),**kw)
    def translate_path(self,path):
        if path.startswith(prefix):path=path[len('/webrender-engine'):]
        else:return str(root/'not-found')
        return super().translate_path(path)
    def do_GET(self):
        if self.headers.get('Host')!='leonisaurov.github.io':self.send_error(403);return
        path=urlsplit(self.path).path
        if path.startswith(prefix+'target/lua-observatory/'):
            with open(args.record,'a',encoding='utf8') as fp:fp.write(json.dumps({'event':'denied-direct-fixture','path':path})+'\n')
            self.send_error(403);return
        super().do_GET()
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin','*')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        super().end_headers()
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',443),Handler)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(args.cert,args.key)
server.socket=ctx.wrap_socket(server.socket,server_side=True)
Path(args.ready).write_text(str(os.getpid()))
server.serve_forever()
