#!/usr/bin/env python3
"""Mimic verified static Pages CORS responses; no proxy or runtime routes."""
import http.server
from pathlib import Path
root=Path('dist-wisp-hosted-proof').resolve()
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
http.server.ThreadingHTTPServer(('127.0.0.1',8801),Handler).serve_forever()
