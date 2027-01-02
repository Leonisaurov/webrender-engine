#!/usr/bin/env python3
"""Launch Aurora's exact authenticated local JavaScript/Lua demo.

No directory server, arbitrary URL, persistent service or automatic script
consent. Run beside the beta browser and matching aurora-engine.js.
"""
import hashlib
import subprocess
import sys
import threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT=Path(__file__).resolve().parent
HOST="127.0.0.1"
PORT=4189
ORIGIN=f"http://{HOST}:{PORT}"
PATH="/aurora-js1d-linux/external.html"
# Original repository-authored byte-for-byte assets; hashes are the same
# values as in the native admission policy. No filesystem reads are served.
ASSETS={
    "/aurora-js1d-linux/external.html": ("text/html", "<!doctype html><html><head><title>External Shared DOM Fixture</title><style>html,body{margin:0;background:#102030;color:white}.tile{position:absolute;width:72px;height:40px;background:#aa2222}.tile.ok{background:#228844}#trigger,#arm{position:absolute;top:300px;width:150px;height:55px;background:#445566;color:white;font-size:20px}#trigger{left:160px}#arm{left:350px}\n#jsStart{left:46px;top:51px}#luaSawJS{left:156px;top:51px}#jsSawLua{left:266px;top:51px}#luaIsolated{left:376px;top:51px}#jsIsolated{left:486px;top:51px}#jsClick{left:46px;top:131px}#luaClick{left:156px;top:131px}#jsMicro{left:266px;top:131px}#luaMicro{left:376px;top:131px}#jsTimer{left:486px;top:131px}#luaTimer{left:46px;top:211px}#armed{left:156px;top:211px}#stale{left:266px;top:211px}#jsBoundary{left:376px;top:211px}#luaBoundary{left:486px;top:211px}</style></head><body><div class=\"tile\" id=\"jsStart\"></div><div class=\"tile\" id=\"luaSawJS\"></div><div class=\"tile\" id=\"jsSawLua\"></div><div class=\"tile\" id=\"luaIsolated\"></div><div class=\"tile\" id=\"jsIsolated\"></div><div class=\"tile\" id=\"jsClick\"></div><div class=\"tile\" id=\"luaClick\"></div><div class=\"tile\" id=\"jsMicro\"></div><div class=\"tile\" id=\"luaMicro\"></div><div class=\"tile\" id=\"jsTimer\"></div><div class=\"tile\" id=\"luaTimer\"></div><div class=\"tile\" id=\"armed\"></div><div class=\"tile\" id=\"stale\"></div><div class=\"tile\" id=\"jsBoundary\"></div><div class=\"tile\" id=\"luaBoundary\"></div><div id=\"trigger\">Click</div><div id=\"arm\">Arm stale</div>\n<script src=\"/aurora-js1d-linux/ext-js.js\"></script><script type=\"text/lua\" src=\"/aurora-js1d-linux/ext-lua.lua\"></script><script src=\"http://127.0.0.1:4191/forbidden.js\"></script><script src=\"/aurora-js1d-linux/forbidden.js\"></script><script>\nif(document.getElementById('luaSawJS').classList.contains('ok'))mark('jsSawLua');\nif(window.POLY_PRIVATE==='js-only')mark('jsIsolated');\n</script></body></html>\n".encode("utf-8"), "ea55b9f035e5fe81241ed1b26e0d099731076686ba6608ef6ce867321168e2d5"),
    "/aurora-js1d-linux/ext-js.js": ("text/javascript", "\nfunction mark(id){document.getElementById(id).classList.add('ok')}\nwindow.POLY_PRIVATE='js-only';mark('jsStart');\nlet denied=0;try{localStorage.setItem('x','x')}catch(e){denied++}\ntry{document.createElement('div')}catch(e){denied++}\nif(denied===2&&typeof __auroraNativeLuaModule==='undefined'&&typeof AuroraAndroid==='undefined')mark('jsBoundary');\ndocument.getElementById('trigger').addEventListener('click',()=>{\n if(window.POLY_PRIVATE==='js-only'&&document.getElementById('luaSawJS').classList.contains('ok'))mark('jsClick');\n queueMicrotask(()=>mark('jsMicro'));setTimeout(()=>mark('jsTimer'),650);\n});\ndocument.getElementById('arm').addEventListener('click',()=>{mark('armed');setTimeout(()=>mark('stale'),2500)});\n".encode("utf-8"), "28610b16ff785b5c743d5c31ef68bd2ef20e2b80f50781e1ae614459e9ef79dd"),
    "/aurora-js1d-linux/ext-lua.lua": ("text/lua", "\nfunction mark(id) document:getElementById(id).classList:add(\"ok\") end\nif document:getElementById(\"jsStart\").classList:contains(\"ok\") then mark(\"luaSawJS\") end\nif POLY_PRIVATE == nil then mark(\"luaIsolated\") end\nPOLY_PRIVATE = \"lua-only\"\nif io == nil and os == nil and window == nil and AuroraAndroid == nil and not pcall(function() require(\"/leak-module\") end) then mark(\"luaBoundary\") end\ndocument:getElementById(\"trigger\"):addEventListener(\"click\", function(e)\n if e.type == \"click\" and POLY_PRIVATE == \"lua-only\" and document:getElementById(\"jsStart\").classList:contains(\"ok\") then mark(\"luaClick\") end\n queueMicrotask(function() mark(\"luaMicro\") end)\n setTimeout(function() mark(\"luaTimer\") end,700)\nend)\ndocument:getElementById(\"arm\"):addEventListener(\"click\",function() setTimeout(function() mark(\"stale\") end,2500) end)\n".encode("utf-8"), "196d08d1def50c89a1886590400d25b3784130792584155310366b837eab0a82"),
}
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        if self.headers.get("Host") != f"{HOST}:{PORT}":
            self.send_error(403);return
        asset=ASSETS.get(self.path)
        if asset is None:
            self.send_error(404);return
        content_type,body,_=asset
        self.send_response(200)
        self.send_header("Content-Type",content_type+"; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.end_headers()
        try:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError):pass

def main():
    if len(sys.argv)!=1:
        print("Usage: python3 aurora-local-script-demo.py",file=sys.stderr);return 2
    browser=ROOT/"aurora-browser"
    bundle=ROOT/"aurora-engine.js"
    if not browser.is_file() or not bundle.is_file():
        print("Place this launcher beside aurora-browser and its matching aurora-engine.js.",file=sys.stderr);return 2
    for _,body,digest in ASSETS.values():
        if hashlib.sha256(body).hexdigest()!=digest:
            print("Local demonstration asset integrity check failed.",file=sys.stderr);return 2
    try:server=ThreadingHTTPServer((HOST,PORT),Handler)
    except OSError:
        print("Local port 4189 unavailable; close the other service or demo before retrying.",file=sys.stderr);return 2
    service=threading.Thread(target=server.serve_forever,daemon=True);service.start()
    print("Aurora local demonstration: "+ORIGIN+PATH,flush=True)
    print("Scripts are OFF. Use Settings → Ejecutar scripts locales una vez.",flush=True)
    process=None
    try:
        process=subprocess.Popen([str(browser),str(bundle),ORIGIN+PATH,"--no-update-check"])
        return process.wait()
    except KeyboardInterrupt:
        if process and process.poll() is None:
            process.terminate()
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:process.kill();process.wait()
        return 130
    except OSError as e:
        print("Aurora launch failed: "+str(e),file=sys.stderr);return 2
    finally:
        server.shutdown();server.server_close();service.join(timeout=2)
if __name__=="__main__":
    raise SystemExit(main())
