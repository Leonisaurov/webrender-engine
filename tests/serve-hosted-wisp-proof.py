#!/usr/bin/env python3
"""Serve exact final Pages files under its path prefix with verified CORS."""
import argparse,http.server
from pathlib import Path
p=argparse.ArgumentParser()
p.add_argument('--root',default='dist')
p.add_argument('--port',type=int,default=18426)
args=p.parse_args()
root=Path(args.root).resolve()
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*a,**kw):super().__init__(*a,directory=str(root),**kw)
    def translate_path(self,path):
        if path.startswith('/webrender-engine/'):path=path[len('/webrender-engine'):]
        else:return str(root/'not-found')
        return super().translate_path(path)
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin','*')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        super().end_headers()
    def log_message(self,*a):pass
http.server.ThreadingHTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
