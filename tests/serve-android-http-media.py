#!/usr/bin/env python3
"""Owned loopback fixture, exact fMP4 byte-range responses and partial cancellation."""
import http.server, json, pathlib, re, threading, time, select, socket, sys, hashlib, struct, zlib, os
page_mode='--pageloader' in sys.argv
remote_mode='--manifest-http-lab' in sys.argv
lab_mode='--lab-test' in sys.argv or remote_mode
manifest_dir=pathlib.Path(os.environ['AURORA_MEDIA_MANIFEST_DIR']) if remote_mode else None
browser_mode='--browser' in sys.argv or page_mode or lab_mode
root=pathlib.Path("android/runtime/smoke-test-app/assets/native-media")
out=pathlib.Path("artifacts/android-portable-media")
data=(root/"rolling.mp4").read_bytes()
index=json.loads((out/"http-index.json").read_text())
ranges={f"bytes={index['segments'][0]['initRange']['start']}-{index['segments'][0]['initRange']['end']}":"init"}
for i,s in enumerate(index["segments"]):
    ranges[f"bytes={s['range']['start']}-{s['range']['end']}"]=str(i)
lock=threading.Lock(); counts={}
ordinary_image=None
if lab_mode:
    for n in range(1000000):
        path=f"/media/ordinary-{n}.png"
        if hashlib.sha256(("http://127.0.0.1:4187"+path).encode()).hexdigest().startswith("f00d"):
            ordinary_image=path;break
    assert ordinary_image
def chunk(kind,data):
    return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data)&0xffffffff)
def solid_png():
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",160,96,8,2,0,0,0))+chunk(b"IDAT",zlib.compress((b"\0"+bytes([26,126,52])*160)*96))+chunk(b"IEND",b"")
def log(row):
    with lock:
        with (out/"http-requests.jsonl").open("a") as f: f.write(json.dumps(row)+"\n")
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def log_message(self,*args): pass
    def send(self,status,body,headers=None):
        self.send_response(status)
        for k,v in (headers or {}).items():self.send_header(k,v)
        self.send_header("Content-Length",str(len(body)));self.send_header("Cache-Control","no-store");self.send_header("Connection","close");self.end_headers()
        self.wfile.write(body);self.wfile.flush();self.close_connection=True
    def do_GET(self):
        requested=self.headers.get("Range")
        row={"path":self.path,"range":requested,"cookie":self.headers.get("Cookie"),"authorization":self.headers.get("Authorization"),"method":self.command,"time":time.monotonic()}
        if lab_mode and self.path=="/media/ordinary-image.html":
            body=('<!doctype html><html><body style="margin:0"><img style="display:block;width:160px;height:96px" src="'+ordinary_image+'"></body></html>').encode()
            log({**row,"kind":"ordinary-image-page","status":200});self.send(200,body,{"Content-Type":"text/html; charset=utf-8"});return
        if lab_mode and self.path==ordinary_image:
            log({**row,"kind":"ordinary-f00d-image","status":200});self.send(200,solid_png(),{"Content-Type":"image/png"});return
        if remote_mode and self.path in ("/media/master.m3u8","/media/manifest.mpd"):
            location="/media/master-alt.m3u8" if self.path.endswith(".m3u8") else "/media/manifest-alt.mpd"
            log({**row,"kind":"manifest-redirect","status":302,"location":location});self.send(302,b"",{"Location":location});return
        if remote_mode and self.path in ("/media/master-alt.m3u8","/media/media.m3u8","/media/manifest-alt.mpd"):
            name={"/media/master-alt.m3u8":"master.m3u8","/media/media.m3u8":"media.m3u8","/media/manifest-alt.mpd":"manifest.mpd"}[self.path]
            body=(manifest_dir/name).read_bytes();log({**row,"kind":"actual-manifest","status":200,"bytes":len(body)});self.send(200,body,{"Content-Type":"application/dash+xml" if name.endswith(".mpd") else "application/vnd.apple.mpegurl"});return
        if remote_mode and self.path=="/media/program.mp4" and ranges.get(requested)=="init":
            log({**row,"kind":"range-redirect","status":307,"location":"/media/program-alt.mp4"});self.send(307,b"",{"Location":"/media/program-alt.mp4"});return
        if remote_mode and self.path.startswith("/media/probe-"):
            name=self.path.removeprefix("/media/probe-")
            if name=="404":log({**row,"kind":"probe","status":404});self.send(404,b"not admitted");return
            if name=="foreign":log({**row,"kind":"probe","status":302});self.send(302,b"",{"Location":"http://192.0.2.1/foreign"});return
            if name in ("loop","loop-alt"):
                log({**row,"kind":"probe","status":302});self.send(302,b"",{"Location":"/media/probe-loop-alt" if name=="loop" else "/media/probe-loop"});return
            if name in ("truncated","partial"):
                log({**row,"kind":"probe","status":200});self.send_response(200);self.send_header("Content-Length","64");self.send_header("Connection","close");self.end_headers();self.wfile.write(b"x");self.wfile.flush()
                if name=="partial":
                    until=time.monotonic()+5
                    while time.monotonic()<until:
                        readable,_,_=select.select([self.connection],[],[],.05)
                        if readable:
                            try:
                                if self.connection.recv(1,socket.MSG_PEEK)==b"":log({"event":"probe-client-closed"});break
                            except (ConnectionResetError,OSError):log({"event":"probe-client-closed"});break
                self.close_connection=True;return
        if lab_mode and self.path!="/media/navigation.html" and not (remote_mode and self.path in ("/media/program.mp4","/media/program-alt.mp4")):
            log({**row,"kind":"unexpected-lab-network","status":404});self.send(404,b"media lab must be local");return
        if browser_mode and self.path in ("/media/browser-player.html","/media/navigation.html"):
            name="Controlled native media host pilot" if self.path.endswith("browser-player.html") else "Navigation disposal fixture"
            if page_mode and self.path.endswith("browser-player.html"):
                body=b"""<!doctype html><html><head><title>Normal PageLoader media probe</title><style>html,body{margin:0;background:#04080c;color:white}video{display:block;width:280px;height:168px}</style></head><body><video id="video" controls preload="none" src="http://127.0.0.1:4187/media/index.json"></video><p>Controlled native media fixture</p><script>console.log('PRIVATE_MEDIA_GUEST '+[typeof __auroraMediaProbe,typeof __auroraMediaProbePaint,typeof __auroraMediaProbeEnsure].join(' '));</script></body></html>"""
            else:
                body=("<!doctype html><html><head><title>"+name+"</title></head><body style='background:#f0f4fa;color:#152033'><h1>"+name+"</h1><p>Owned original synthetic fixture. Test host panel only.</p></body></html>").encode()
            log({**row,"kind":"browser-page","status":200});self.send(200,body,{"Content-Type":"text/html; charset=utf-8"});return
        if self.path=="/media/index.json":
            log({**row,"kind":"index","status":200});self.send(200,(out/"http-index.json").read_bytes(),{"Content-Type":"application/json"});return
        if self.path.startswith("/media/refuse-"):
            name=self.path.removeprefix("/media/refuse-")
            status=302 if name=="redirect" else 200 if name=="ignored" else 206
            headers={"Content-Range":"bytes 1-4/16" if name=="range" else "bytes 2-5/16"}
            if name=="redirect":headers["Location"]="/media/redirect-target"
            if name=="encoding":headers["Content-Encoding"]="gzip"
            body=b"12345" if name=="length" else b"1234"
            log({**row,"kind":"refusal","status":status});self.send(status,body,headers);return
        if self.path not in (("/media/program.mp4","/media/program-alt.mp4") if remote_mode else ("/media/program.mp4",)) or requested not in ranges:
            log({**row,"kind":"unexpected","status":404});self.send(404,b"not admitted");return
        kind=ranges[requested];a,b=map(int,re.fullmatch(r"bytes=(\d+)-(\d+)",requested).groups());payload=data[a:b+1]
        with lock:
            ordinal=counts.get(kind,0)+1;counts[kind]=ordinal
        delayed=(remote_mode and kind in ("1","2") and ordinal==1) or (not browser_mode and kind in ("1","4") and ordinal==1);cancel=(kind=="1" and (ordinal>=2 if remote_mode else (page_mode or ordinal in ((1,3) if browser_mode else (2,)))))
        log({**row,"kind":kind,"ordinal":ordinal,"status":206,"delayed":delayed,"cancelProbe":cancel,"bytes":len(payload)})
        self.send_response(206);self.send_header("Content-Range",f"bytes {a}-{b}/{len(data)}");self.send_header("Content-Length",str(len(payload)));self.send_header("Cache-Control","no-store");self.send_header("Connection","close");self.end_headers()
        try:
            if delayed or cancel:
                self.wfile.write(payload[:1]);self.wfile.flush()
                log({"event":"partial","kind":kind,"ordinal":ordinal})
                if cancel:
                    deadline=time.monotonic()+5
                    while time.monotonic()<deadline:
                        readable,_,_=select.select([self.connection],[],[],.05)
                        if readable:
                            try:
                                if self.connection.recv(1,socket.MSG_PEEK)==b"":
                                    log({"event":"client-closed","kind":kind,"ordinal":ordinal});self.close_connection=True;return
                            except (ConnectionResetError,OSError):
                                log({"event":"client-closed","kind":kind,"ordinal":ordinal});self.close_connection=True;return
                    log({"event":"cancel-not-observed","kind":kind,"ordinal":ordinal})
                else:time.sleep(1.8 if remote_mode else 1.6)
                self.wfile.write(payload[1:])
            else:self.wfile.write(payload)
            self.wfile.flush();log({"event":"complete","kind":kind,"ordinal":ordinal})
        except (BrokenPipeError,ConnectionResetError,OSError):
            log({"event":"client-closed","kind":kind,"ordinal":ordinal})
        finally:self.close_connection=True
http.server.ThreadingHTTPServer(("127.0.0.1",4187),Handler).serve_forever()
