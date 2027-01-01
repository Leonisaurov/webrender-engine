#!/usr/bin/env python3
"""Actual fixed same-origin adaptive qualification server; original assets only."""
import http.server, json, pathlib, re, threading, time, select, socket
root=pathlib.Path("android/runtime/smoke-test-app/assets/native-media/adaptive")
out=pathlib.Path("artifacts/android-portable-media")
identity=json.loads((root/"identity.json").read_text())
lock=threading.Lock()
def log(row):
    with lock:
        with (out/"adaptive-http-requests.jsonl").open("a") as f:f.write(json.dumps(row)+"\n")
assets={"/media/adaptive-master.m3u8":"master.m3u8","/media/adaptive-low.m3u8":"low.m3u8","/media/adaptive-high.m3u8":"high.m3u8","/media/adaptive.mpd":"manifest.mpd"}
programs={"/media/adaptive-"+r+".mp4":r for r in ("low","high","bad")}
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def log_message(self,*args):pass
    def headers_for(self,code,length,headers):
        self.send_response(code)
        for k,v in headers.items():self.send_header(k,v)
        self.send_header("Content-Length",str(length));self.send_header("Cache-Control","no-store");self.send_header("Connection","close");self.end_headers();self.close_connection=True
    def do_GET(self):
        row={"path":self.path,"range":self.headers.get("Range"),"cookie":self.headers.get("Cookie"),"authorization":self.headers.get("Authorization"),"time":time.monotonic()}
        if self.path in assets:
            data=(root/assets[self.path]).read_bytes();log({**row,"event":"manifest","status":200});self.headers_for(200,len(data),{});self.wfile.write(data);self.wfile.flush();return
        if self.path=="/media/adaptive-cancel":
            log({**row,"event":"cancel-probe","status":200});self.headers_for(200,64,{});self.wfile.write(b"x");self.wfile.flush()
            until=time.monotonic()+5
            while time.monotonic()<until:
                ready,_,_=select.select([self.connection],[],[],.05)
                if ready:
                    try:
                        if self.connection.recv(1,socket.MSG_PEEK)==b"":log({"event":"client-closed","probe":True});return
                    except (ConnectionResetError,OSError):log({"event":"client-closed","probe":True});return
            return
        if self.path not in programs:
            log({**row,"event":"unexpected","status":404});self.headers_for(404,0,{});return
        rep=programs[self.path];r=identity["reps"][rep];ranges={f"bytes={r['initRange']['start']}-{r['initRange']['end']}":-1}
        for i,f in enumerate(r["fragments"]):ranges[f"bytes={f['start']}-{f['end']}"]=i
        if row["range"] not in ranges:log({**row,"event":"unexpected-range","status":416});self.headers_for(416,0,{});return
        i=ranges[row["range"]];a,b=map(int,re.fullmatch(r"bytes=(\d+)-(\d+)",row["range"]).groups());raw=(root/(rep+".mp4")).read_bytes();data=raw[a:b+1]
        # Actual measured throughput changes. No rendition choice is sent.
        delay=0 if i<0 or rep=="bad" else .01 if rep=="low" and i==0 else 1.8 if rep=="high" and i==1 else 1.2 if rep=="low" else .02
        log({**row,"event":"range","status":206,"rendition":rep,"segment":i,"bytes":len(data),"delay":delay})
        self.headers_for(206,len(data),{"Content-Range":f"bytes {a}-{b}/{len(raw)}"})
        try:
            if delay:
                self.wfile.write(data[:1]);self.wfile.flush()
                deadline=time.monotonic()+delay
                while time.monotonic()<deadline:
                    ready,_,_=select.select([self.connection],[],[],min(.05,max(0,deadline-time.monotonic())))
                    if ready:
                        try:
                            if self.connection.recv(1,socket.MSG_PEEK)==b"":
                                log({"event":"client-closed","rendition":rep,"segment":i,"phase":"partial"});return
                        except (ConnectionResetError,OSError):
                            log({"event":"client-closed","rendition":rep,"segment":i,"phase":"partial"});return
                self.wfile.write(data[1:])
            else:self.wfile.write(data)
            self.wfile.flush();log({"event":"range-complete","rendition":rep,"segment":i})
        except (BrokenPipeError,ConnectionResetError,OSError):log({"event":"client-closed","rendition":rep,"segment":i})
http.server.ThreadingHTTPServer(("127.0.0.1",4187),Handler).serve_forever()
