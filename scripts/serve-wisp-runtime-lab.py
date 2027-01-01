#!/usr/bin/env python3
"""Dedicated loopback-only origin for the experimental Aurora runtime lab."""
import argparse,http.server,json,re
from pathlib import Path
from urllib.parse import urlsplit,unquote

parser=argparse.ArgumentParser()
parser.add_argument('--port',type=int,default=8801)
parser.add_argument('--relay',default='wss://wisp.dolci-vita.link/wisp-general/')
args=parser.parse_args()
relay=urlsplit(args.relay)
if relay.scheme!='wss' or relay.path!='/wisp-general/' or relay.username or relay.password or relay.query or relay.fragment or not re.fullmatch(r'[a-zA-Z0-9.-]+(?::[0-9]+)?',relay.netloc):
    parser.error('relay must be an exact WSS /wisp-general/ URL without credentials or parameters')
if not 1<=args.port<=65535: parser.error('invalid port')
root=(Path(__file__).resolve().parent.parent/'dist-wisp-runtime-lab').resolve()
if not (root/'index.html').is_file():parser.error('first build the standalone lab')
relay_source='wss://'+relay.netloc
csp="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self' "+relay_source+"; worker-src 'self'; img-src data: blob:; media-src data: blob:; font-src 'self' data:; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*a,**kw):super().__init__(*a,directory=str(root),**kw)
    def end_headers(self):
        self.send_header('Content-Security-Policy',csp)
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        super().end_headers()
    def do_GET(self):
        if self.headers.get('Host')!=f'127.0.0.1:{args.port}':self.send_error(403);return
        if self.path=='/config.json':
            payload=json.dumps({'relay':args.relay}).encode()
            self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload);return
        request_path=unquote(urlsplit(self.path).path)
        path=(root/request_path.lstrip('/')).resolve()
        if not path.is_relative_to(root) or (not path.is_file() and request_path!='/'):
            self.send_error(404);return
        super().do_GET()
    def do_HEAD(self):
        self.send_error(405)
    def list_directory(self,path):
        self.send_error(403);return None
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',args.port),Handler)
print(f'Aurora runtime lab: http://127.0.0.1:{args.port}/ (fresh browser profile only)',flush=True)
server.serve_forever()
