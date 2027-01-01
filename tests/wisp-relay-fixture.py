#!/usr/bin/env python3
"""CI-only, fixed-host WISP v1 fixture. Not a public proxy or a production server.
The outer WebSocket is WSS and the inner TLS connection is passed through raw.
Only origin-aurora.example.net, secondary-aurora.example.net and wrong-aurora.example.net map to this isolated TLS fixture.
All listeners bind loopback; all other destinations, paths and origins are refused.
"""
import argparse, base64, hashlib, http.server, json, os, socket, socketserver, ssl, struct, threading, time
from pathlib import Path

args = argparse.ArgumentParser()
args.add_argument('--cert', required=True)
args.add_argument('--key', required=True)
args.add_argument('--origin', required=True)
args.add_argument('--record', required=True)
args.add_argument('--ready', required=True)
args=args.parse_args()
log_lock=threading.Lock()
def log(event, **fields):
    with log_lock:
        with open(args.record,'a',encoding='utf8') as f:
            f.write(json.dumps(dict(event=event,**fields))+'\n')

def png():
    # Real deterministic RGB PNG produced from primitive bytes with stdlib.
    import zlib
    def chunk(kind,data):
        return struct.pack('!I',len(data))+kind+data+struct.pack('!I',zlib.crc32(kind+data)&0xffffffff)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!IIBBBBB',40,40,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\x00'+bytes([6,194,80])*40)*40))+chunk(b'IEND',b'')
class Page(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def respond(self,status,body=b'',typ='text/plain',extra=None):
        self.send_response(status)
        self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(body)))
        self.send_header('Connection','close')
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers()
        if self.command!='HEAD':self.wfile.write(body)
        self.close_connection=True
    def method_reply(self):
        n=int(self.headers.get('Content-Length','0'))
        body=self.rfile.read(n) if n else b''
        log('method-test',method=self.command,path=self.path,body=body.decode('utf8'),content_type=self.headers.get('Content-Type'),origin=self.headers.get('Origin'),authorization=self.headers.get('Authorization'),cookie=self.headers.get('Cookie'))
        if self.path=='/method-test/head-large':
            self.send_response(200);self.send_header('Content-Type','text/plain');self.send_header('Content-Length','99999999');self.send_header('Connection','close');self.end_headers();self.close_connection=True;return
        if self.path=='/method-test/redirect':
            self.respond(307,extra={'Location':'/method-test/final?fixture_token=should-not-display#fragment'});return
        if self.path=='/method-test/slow':
            time.sleep(4)
            try:self.respond(200,b'late')
            except (BrokenPipeError,ssl.SSLError,ConnectionResetError):pass
            return
        if self.command=='OPTIONS':
            self.respond(204,extra={'Allow':'GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE'});return
        if self.path=='/method-test/large':
            self.respond(200,b'Z'*10000,'text/plain');return
        self.respond(200,(self.command+':').encode('ascii')+body,'text/plain')
    def do_HEAD(self):self.method_reply()
    def do_OPTIONS(self):self.method_reply()
    def do_PUT(self):self.method_reply()
    def do_PATCH(self):self.method_reply()
    def do_DELETE(self):self.method_reply()
    def do_GET(self):
        if self.path.startswith('/method-test/'):
            self.method_reply();return
        log('target',method='GET',path=self.path,host=self.headers.get('Host'),authorization=self.headers.get('Authorization'),cookie=self.headers.get('Cookie'),origin=self.headers.get('Origin'))
        if self.path=='/start':
            self.respond(302,extra={'Location':'/actual/index.html'});return
        if self.path=='/actual/index.html':
            self.respond(200,b'<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1 id="verified">WISP TLS target</h1><img id="actual-image" src="patch.png" width="40" height="40"><script>document.body.innerHTML="guest executed"</script><img src="https://not-authorized.example.net/refused.png"></body></html>','text/html');return
        if self.path=='/actual/styles.css':
            self.respond(200,b'body{background:#f6f8fa;color:#0b2134} h1{font-size:32px;color:rgb(23,40,81)} img{display:block;margin:12px}','text/css');return
        if self.path=='/actual/patch.png':
            self.respond(200,png(),'image/png');return
        if self.path=='/cross-start':
            self.respond(302,extra={'Location':'https://secondary-aurora.example.net/cross/index.html'});return
        if self.path=='/cross/index.html':
            self.respond(200,b'<!doctype html><html><head><link rel="stylesheet" href="https://origin-aurora.example.net/actual/styles.css"></head><body><h1 id="verified">WISP public hosts</h1><img src="https://origin-aurora.example.net/actual/patch.png" width="40" height="40"></body></html>','text/html');return
        if self.path=='/private-redirect':
            self.respond(302,extra={'Location':'https://127.0.0.1/blocked'});return
        if self.path=='/denied-redirect':
            self.respond(302,extra={'Location':'https://not-authorized.example.net/private'});return
        if self.path in ('/webrender-engine/target/lua-observatory/','/webrender-engine/target/lua-observatory/index.html','/webrender-engine/target/lua-observatory/observatorio.css'):
            # Exact same source files that the Pages build copies, not a mock UI.
            directory=Path(__file__).resolve().parent.parent/'public'/'target'/'lua-observatory'
            name='observatorio.css' if self.path.endswith('.css') else 'index.html'
            self.respond(200,(directory/name).read_bytes(),'text/css' if name.endswith('.css') else 'text/html');return
        if self.path=='/hosted-lab':
            self.respond(200,b'''<!doctype html><html><head><link rel="stylesheet" href="/actual/styles.css"></head><body><h1 id="marker">static</h1><p id="timer">pending</p><p id="boundary">pending</p><p id="external">pending</p><p id="blocked">pending</p><p id="event">pending</p><button id="go">Click</button><a id="next" href="/lab-next" style="display:block;width:160px;height:32px">Next</a>
<script>
document.getElementById('marker').textContent='QuickJS real';
const checks={localEmpty:localStorage.getItem('host-canary')===null,sessionEmpty:sessionStorage.getItem('host-canary')===null,parentVirtual:window.parent===window,hostDomAbsent:document.getElementById('host-secret')===null,parentDomAbsent:window.parent.document.getElementById('host-secret')===null};
localStorage.setItem('host-canary','child-only');sessionStorage.setItem('host-canary','child-session');
document.getElementById('boundary').textContent=JSON.stringify(checks);
document.getElementById('go').addEventListener('click',()=>document.getElementById('event').textContent='event fired');
setTimeout(()=>document.getElementById('timer').textContent='timer fired',80);
fetch('https://127.0.0.1:8801/config.json').then(()=>document.getElementById('blocked').textContent='BAD').catch(()=>document.getElementById('blocked').textContent='guest network denied');
</script><script src="/lab-code.js"></script><script type="text/lua">print("HOSTED_LUA_REAL")</script><script src="https://secondary-aurora.example.net/lab-cross.js"></script></body></html>''','text/html');return
        if self.path=='/hosted-switch':
            n=getattr(Page,'hosted_switch_count',0);Page.hosted_switch_count=n+1
            if n>0:self.respond(302,extra={'Location':'/lab-next'});return
            self.respond(200,b'<html><body><h1 id="marker">switch static</h1></body></html>','text/html');return
        if self.path=='/lab-run':
            self.respond(200,b'''<!doctype html><html><body><h1 id="marker">static</h1><p id="timer">pending</p><p id="external">pending</p><p id="blocked">pending</p><button id="go">Click me</button><p id="event">pending</p><a id="next" href="/lab-next" style="display:block;width:160px;height:32px">Next</a>
<script>
document.getElementById('marker').textContent='QuickJS real';
document.getElementById('go').addEventListener('click',()=>document.getElementById('event').textContent='event fired');
setTimeout(()=>document.getElementById('timer').textContent='timer fired',80);
fetch('https://127.0.0.1:8801/config.json').then(()=>document.getElementById('blocked').textContent='BAD').catch(()=>document.getElementById('blocked').textContent='guest network denied');
</script><script src="/lab-code.js"></script><script type="text/lua">print("LUA_LAB_REAL")</script><script src="https://secondary-aurora.example.net/lab-cross.js"></script></body></html>''','text/html');return
        if self.path=='/lab-code.js':
            self.respond(200,b"document.getElementById('external').textContent='same origin script';",'text/javascript');return
        if self.path=='/lab-next':
            self.respond(200,b'<html><body><h1 id="marker">next static</h1><script>document.getElementById("marker").textContent="BAD"</script><script type="text/lua">print("BAD_NEXT")</script></body></html>','text/html');return
        if self.path=='/lab-csp':
            self.respond(200,b'<html><body><h1 id="marker">CSP static</h1><script>document.getElementById("marker").textContent="BAD"</script></body></html>','text/html',{'Content-Security-Policy':"script-src 'none'"});return
        if self.path=='/script-page':
            html=b'''<!doctype html><html><body><h1>Limited JS fixture</h1><p id="marker">static</p><p id="boundary">untested</p><p id="external">not loaded</p><p id="deferred">not run</p><p id="module">not run</p>
<script>document.getElementById('marker').textContent='inline executed';
const checks=[typeof fetch,typeof XMLHttpRequest,typeof Worker,typeof WebSocket,typeof localStorage,typeof sessionStorage,typeof navigator,typeof document.cookie,typeof window.parent,typeof globalThis.__WISP_TEST_SECRET,Function('return typeof fetch')(),document.getElementById('wisp-settings')===null,document.getElementById('script-node')===null];
document.getElementById('boundary').textContent=JSON.stringify(checks);console.log('controlled classic');
</script><script id="script-node" src="/classic.js"></script>
<script src="https://secondary-aurora.example.net/cross-script.js"></script>
<script src="/redirect-script"></script>
<script type="module">document.getElementById('module').textContent='bad'</script>
<script defer src="/deferred.js"></script>
<script integrity="sha256-invalid" src="/integrity.js"></script></body></html>'''
            self.respond(200,html,'text/html');return
        if self.path=='/classic.js':
            self.respond(200,b"document.getElementById('external').textContent='same origin classic';",'text/javascript');return
        if self.path=='/redirect-script':
            self.respond(302,extra={'Location':'https://secondary-aurora.example.net/cross-script.js'});return
        if self.path in ('/cross-script.js','/deferred.js','/integrity.js'):
            self.respond(200,b"throw new Error('unexpected execution');",'text/javascript');return
        if self.path=='/script-csp':
            self.respond(200,b'<p id="marker">static</p><script>document.getElementById("marker").textContent="bad"</script>','text/html',{'Content-Security-Policy':"script-src 'none'"});return
        if self.path=='/script-meta':
            self.respond(200,b'<meta http-equiv="Content-Security-Policy" content="script-src none"><p id="marker">static</p><script>document.getElementById("marker").textContent="bad"</script>','text/html');return
        if self.path=='/script-timeout':
            self.respond(200,b'<p id="marker">static</p><script>document.getElementById("marker").textContent="before loop";while(true){}</script><script>document.getElementById("marker").textContent="bad"</script>','text/html');return
        if self.path=='/script-memory':
            self.respond(200,b'<p id="marker">static</p><script>const a=[];for(let i=0;i<1000000;i++)a.push(new Array(10000).fill(i));</script><script>document.getElementById("marker").textContent="bad"</script>','text/html');return
        if self.path=='/script-redirect-switch':
            with log_lock:
                count=getattr(Page,'switch_count',0)
                Page.switch_count=count+1
            if count:
                self.respond(302,extra={'Location':'https://secondary-aurora.example.net/script-other'});return
            self.respond(200,b'<p id="marker">static</p><script>document.getElementById("marker").textContent="bad"</script>','text/html');return
        if self.path=='/script-other':
            self.respond(200,b'<p id="marker">static other</p><script>document.getElementById("marker").textContent="bad"</script>','text/html');return
        if self.path=='/script-stale':
            self.respond(200,b'<p id="marker">static</p><script src="/slow-script.js"></script>','text/html');return
        if self.path=='/slow-script.js':
            time.sleep(4)
            try:self.respond(200,b"document.getElementById('marker').textContent='stale mutation';",'text/javascript')
            except (BrokenPipeError,ssl.SSLError,ConnectionResetError):pass
            return
        if self.path=='/form-search':
            self.respond(200,b'<!doctype html><html><head><style>body{font:16px sans-serif;margin:20px} form{margin:8px 0}button,input{padding:5px;margin:3px}</style></head><body><h1>Search form fixture</h1><form id="search" method="post" action="/form-result"><input id="q" name="q" type="search" required><input type="hidden" name="s" value="0"><input type="checkbox" name="flag" checked value="yes"><input name="ignored" disabled value="no"><button id="send" type="submit" name="submit" value="go"><span>Search</span></button><button id="cross" type="submit" formaction="https://secondary-aurora.example.net/form-result">Cross</button><button id="private" type="submit" formaction="https://127.0.0.1/form-result">Private</button><button id="redirect302" type="submit" formaction="/form-redirect302">Redirect GET</button><button id="redirect307" type="submit" formaction="/form-redirect307">Redirect POST</button><button id="cross307" type="submit" formaction="/form-cross307">Cross POST</button><button id="slowform" type="submit" formaction="/form-slow">Slow</button></form></body></html>','text/html');return
        if self.path=='/form-get-result':
            self.respond(200,b'<h1 id="get-result">Redirect GET result</h1>','text/html');return
        if self.path=='/ua-variant':
            ua=self.headers.get('User-Agent','')
            variant='firefox-compatible' if 'Firefox/128.0' in ua and 'Aurora/0.3' in ua else 'aurora' if ua=='Aurora/0.3 (WISP experimental transport)' else 'unexpected'
            self.respond(200,variant.encode('ascii'),'text/plain',{'X-Fixture-UA':variant});return
        if self.path=='/status':
            self.respond(429,b'busy','text/plain',{'Retry-After':'30','X-Fixture':'status'});return
        if self.path=='/slow':
            time.sleep(10)
            try:self.respond(200,b'late')
            except (BrokenPipeError,ssl.SSLError,ConnectionResetError):pass
            return
        if self.path=='/large':
            self.respond(200,b'X'*(8*1024*1024+1),'application/octet-stream');return
        self.respond(404,b'not found')
    def do_POST(self):
        if self.path.startswith('/method-test/'):
            self.method_reply();return
        n=int(self.headers.get('Content-Length','0'))
        body=self.rfile.read(n)
        log('target',method='POST',path=self.path,host=self.headers.get('Host'),body=body.decode('utf8'),content_type=self.headers.get('Content-Type'),origin=self.headers.get('Origin'),authorization=self.headers.get('Authorization'),cookie=self.headers.get('Cookie'))
        if self.path=='/form-result':
            if b's=2' in body:
                self.respond(200,b'<h1 id="next-result">Second result</h1>','text/html');return
            self.respond(200,b'<h1 id="result">Explicit POST result</h1><form method="post" action="/form-result"><input type="hidden" name="q" value="alpha"><input type="hidden" name="s" value="2"><button id="next" type="submit" name="submit" value="next">Next</button></form>','text/html');return
        if self.path=='/form-redirect302':
            self.respond(302,extra={'Location':'/form-get-result'});return
        if self.path=='/form-redirect307':
            self.respond(307,extra={'Location':'/form-final'});return
        if self.path=='/form-cross307':
            self.respond(307,extra={'Location':'https://secondary-aurora.example.net/form-final'});return
        if self.path=='/form-final':
            self.respond(200,b'<h1 id="final-result">Redirect POST result</h1>','text/html');return
        if self.path=='/form-slow':
            time.sleep(10)
            try:self.respond(200,b'<h1 id="stale">Stale</h1>','text/html')
            except (BrokenPipeError,ssl.SSLError,ConnectionResetError):pass
            return
        self.respond(201,body,'application/octet-stream',{'X-Fixture':'post'})
    def log_message(self,*_):pass
target=http.server.ThreadingHTTPServer(('127.0.0.1',0),Page)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(args.cert,args.key)
target.socket=ctx.wrap_socket(target.socket,server_side=True)
threading.Thread(target=target.serve_forever,daemon=True).start()

def exact(sock,n):
    out=bytearray()
    while len(out)<n:
        got=sock.recv(n-len(out))
        if not got:raise EOFError()
        out.extend(got)
    return bytes(out)
class Relay(socketserver.BaseRequestHandler):
    def handle(self):
        ws=self.request
        buffers=bytearray()
        while not buffers.endswith(b'\r\n\r\n'):
            if len(buffers)>=16384:return
            buffers.extend(exact(ws,1))
        request=buffers.decode('ascii').split('\r\n')
        headers={k.strip().lower():v.strip() for k,v in (line.split(':',1) for line in request[1:] if ':' in line)}
        if request[0]!='GET /wisp-general/ HTTP/1.1' or headers.get('origin')!=args.origin or headers.get('upgrade','').lower()!='websocket':
            ws.sendall(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            log('origin-refused');return
        key=headers['sec-websocket-key']
        accept=base64.b64encode(hashlib.sha1((key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest())
        ws.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+b'\r\n\r\n')
        log('wss-open',origin=headers['origin'])
        streams={}
        sendlock=threading.Lock()
        def frame(payload,op=2):
            n=len(payload)
            head=bytes([0x80|op,n]) if n<126 else bytes([0x80|op,126])+struct.pack('!H',n) if n<65536 else bytes([0x80|op,127])+struct.pack('!Q',n)
            with sendlock:ws.sendall(head+payload)
        def packet(kind,id,body):frame(bytes([kind])+struct.pack('<I',id)+body)
        def pump(id,peer):
            try:
                while True:
                    data=peer.recv(16384)
                    if not data:break
                    packet(2,id,data)
                packet(4,id,b'\x02')
            except (OSError,ssl.SSLError):pass
        packet(3,0,struct.pack('<I',64))
        try:
            while True:
                h=exact(ws,2)
                if not h[0]&0x80 or not h[1]&0x80:return
                n=h[1]&127
                if n==126:n=struct.unpack('!H',exact(ws,2))[0]
                elif n==127:n=struct.unpack('!Q',exact(ws,8))[0]
                if n>1<<20:return
                mask=exact(ws,4)
                content=bytes(v^mask[i%4] for i,v in enumerate(exact(ws,n)))
                op=h[0]&15
                if op==8:break
                if op==9:frame(content,10);continue
                if op!=2 or len(content)<5:return
                kind,id=content[0],struct.unpack_from('<I',content,1)[0]
                body=content[5:]
                if kind==1:
                    if len(body)<4:return
                    host=body[3:].decode('ascii');port=struct.unpack_from('<H',body,1)[0]
                    log('connect',host=host,port=port,scheme='TCP')
                    if body[0]!=1 or port!=443 or host not in ('origin-aurora.example.net','secondary-aurora.example.net','wrong-aurora.example.net') or streams:
                        packet(4,id,b'\x48');continue
                    peer=socket.create_connection(('127.0.0.1',target.server_address[1]),timeout=20)
                    streams[id]=peer
                    threading.Thread(target=pump,args=(id,peer),daemon=True).start()
                elif kind==2 and id in streams:
                    streams[id].sendall(body)
                    packet(3,id,struct.pack('<I',64))
                elif kind==4 and id in streams:
                    streams.pop(id).close()
                elif kind==3:pass
                else:return
        except (OSError,ssl.SSLError,EOFError):pass
        finally:
            for stream in streams.values():
                try:stream.shutdown(socket.SHUT_RDWR)
                except OSError:pass
                stream.close()
            log('wss-close')
class Server(socketserver.ThreadingTCPServer):
    daemon_threads=True
    allow_reuse_address=True
    def get_request(self):
        conn,addr=super().get_request()
        try:return ctx.wrap_socket(conn,server_side=True),addr
        except ssl.SSLError:conn.close();raise OSError('TLS rejected')
relay=Server(('127.0.0.1',0),Relay)
Path(args.ready).write_text(str(relay.server_address[1]))
relay.serve_forever()
