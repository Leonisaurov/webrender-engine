#!/usr/bin/env python3
"""HTTP fixtures for Android network bridge instrumentation."""

from argparse import ArgumentParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import sleep


class AuroraFixtureHandler(SimpleHTTPRequestHandler):
    server_version = "AuroraFixture/1.0"

    def do_GET(self):
        route = self.path.split("?", 1)[0]
        if route == "/script-navigation.html":
            payload = (
                b'<!doctype html><html><body><p>Redirecting from page script</p>'
                b'<script>location.assign("/script-navigation-destination.html")</script>'
                b'</body></html>'
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/script-navigation-destination.html":
            payload = b'<!doctype html><html><body><p>SCRIPT_NAVIGATION_OK</p></body></html>'
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/js1d-dom-token-list.html":
            payload = (
                b'<!doctype html><html><body><button id="run" style="position:absolute;left:0;top:0;width:220px;height:70px">CLASSLIST_READY</button>'
                b'<div id="out" style="position:absolute;left:0;top:90px">idle</div>'
                b'<script>(function(){const button=document.getElementById("run"),out=document.getElementById("out"),coldStart=performance.now(),tokens=button.classList,coldClassListMs=performance.now()-coldStart,order=[],observer=new MutationObserver(()=>{});let phase=0;observer.observe(button,{attributes:true});out.textContent=tokens===button.classList?"JS1D_CLASSLIST_IDENTITY_OK":"JS1D_CLASSLIST_IDENTITY_FAIL";'
                b'const runBatch=()=>{const start=performance.now();for(let i=0;i<80;i++)tokens.toggle("js1d-bench",Boolean(i&1));const rect=button.getBoundingClientRect();if(!(rect.width>0&&rect.height>0))throw new Error("geometry read returned an empty box");return performance.now()-start;};'
                b'const runBatches=(mode,done)=>{tokens.remove("js1d-bench");let warmup=0,batch=0,last="none";const samples=[];const step=()=>{try{if(warmup<3){runBatch();warmup++;last="warmup-80-toggles+geometry";}else if(batch<21){samples.push(runBatch());batch++;last="measured-80-toggles+geometry";}else{const rect=button.getBoundingClientRect();done({samples,warmup,geometryOk:rect.width>0&&rect.height>0,finalState:button.classList.value});return;}out.textContent="JS1D_PROGRESS:mode="+mode+":warmup="+warmup+"/3:batch="+batch+"/21:last="+last+":callback=delivered:microtasks="+order.join(",")+":samples="+JSON.stringify(samples);setTimeout(step,0);}catch(error){out.textContent="JS1D_ERROR:mode="+mode+":warmup="+warmup+":batch="+batch+":last="+last+":callback=delivered:microtasks="+order.join(",")+":samples="+JSON.stringify(samples)+":"+error.name+":"+error.message;throw error;}};out.textContent="JS1D_PROGRESS:mode="+mode+":warmup=0/3:batch=0/21:last=none:callback=scheduled:microtasks="+order.join(",")+":samples=[]";setTimeout(step,0);};'
                b'button.addEventListener("pointerdown",function(){phase++;out.textContent="JS1D_HANDLER_ENTERED";try{tokens.add("hit");Promise.resolve().then(()=>order.push("promise"));queueMicrotask(()=>order.push("microtask"));'
                b'if(phase===1){setTimeout(()=>runBatches("uninstrumented",result=>{out.textContent="JS1D_UNINSTRUMENTED_CLASSLIST:"+JSON.stringify(result.samples)+":COLD_MS="+coldClassListMs+":WARMUP="+result.warmup+":GEOMETRY_OK="+result.geometryOk+":FINAL_STATE="+encodeURIComponent(result.finalState);} ),0);return;}'
                b'const cancelled=setTimeout(()=>order.push("cancelled"),1000);setTimeout(function(){clearTimeout(cancelled);runBatches("instrumented",result=>{observer.disconnect();const finalState=button.classList.value,encodedFinalState=encodeURIComponent(finalState),geometryOk=result.geometryOk,marker="JS1D_NATIVE_CLASSLIST:"+encodedFinalState+":"+order.join(",")+":"+JSON.stringify(result.samples)+":COLD_MS="+coldClassListMs+":REACQUIRED_CLASSLIST_OK="+button.classList.contains("hit")+":CANCELLED_TIMER_RAN="+order.includes("cancelled")+":WARMUP="+result.warmup+":GEOMETRY_OK="+geometryOk+":FINAL_STATE="+encodedFinalState;const postDueTimerId=setTimeout(()=>{out.textContent=marker+":POST_DUE_TIMER_ID="+postDueTimerId+":POST_DUE_CANCELLED_TIMER_RAN="+order.includes("cancelled");},1200);out.textContent=marker+":POST_DUE_TIMER_ID="+postDueTimerId;});},0);out.textContent="JS1D_TIMER_QUEUED";'
                b'}catch(error){out.textContent="JS1D_SETUP_ERROR:"+error.name+":"+error.message;throw error;}if(phase===2)throw new Error("expected callback diagnostic");});})();</script>'
                b'</body></html>'
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/js1d-stale-source.html":
            payload = b'<!doctype html><html><body><p>JS1D_STALE_SOURCE_READY</p><script>setTimeout(()=>{document.body.textContent="JS1D_STALE_CALLBACK_RAN"},1500)</script></body></html>'
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/js1d-replacement.html":
            payload = b'<!doctype html><html><body><p>JS1D_NEW_DOCUMENT_OK</p><script>setTimeout(()=>{document.body.textContent="JS1D_NEW_CALLBACK_OK"},0)</script></body></html>'
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/replacement.css":
            payload = b'@import url("nested/replacement-nested.css");'
            self.send_response(200)
            self.send_header("Content-Type", "text/css; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/replacement-delayed.css":
            print("android fixture: replacement-delayed request started", flush=True)
            sleep(1.0)
            payload = b'@import url("nested/replacement-nested.css");'
            self.send_response(200)
            self.send_header("Content-Type", "text/css; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            print("android fixture: replacement-delayed response sent", flush=True)
            return
        if route == "/nested/replacement-nested.css":
            print("android fixture: replacement nested import requested", flush=True)
            payload = b'#cssom-replace-probe { background-color: rgb(1, 2, 3); }'
            self.send_response(200)
            self.send_header("Content-Type", "text/css; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/binary.bin":
            payload = bytes((0, 255, 65, 195, 169))
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/redirect.json":
            self.send_response(302)
            self.send_header("Location", "/fetch.json")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path.split("?", 1)[0] == "/cors.json":
            payload = b'{"cors":"allowed"}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def do_OPTIONS(self):
        if self.path.split("?", 1)[0] != "/cors-echo":
            self.send_error(404)
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "x-aurora-cors")
        self.send_header("Access-Control-Max-Age", "0")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        route = self.path.split("?", 1)[0]
        if route not in ("/echo", "/cors-echo", "/binary-echo"):
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        if length < 0 or length > 512 * 1024:
            self.send_error(413)
            return
        body = self.rfile.read(length)
        payload = body if route == "/binary-echo" else b"POST_OK:" + body
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream" if route == "/binary-echo" else "text/plain; charset=utf-8")
        if route == "/cors-echo":
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Expose-Headers", "X-Aurora-Server")
            self.send_header("X-Aurora-Server", "fixture")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, _format, *_args):
        return


def main():
    parser = ArgumentParser()
    parser.add_argument("--directory", required=True, type=Path)
    parser.add_argument("--port", required=True, type=int)
    args = parser.parse_args()
    handler = lambda *handler_args, **handler_kwargs: AuroraFixtureHandler(
        *handler_args, directory=str(args.directory), **handler_kwargs
    )
    server = ThreadingHTTPServer(("0.0.0.0", args.port), handler)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
