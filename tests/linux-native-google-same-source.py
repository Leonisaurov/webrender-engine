#!/usr/bin/env python3
"""Capture one allowed public homepage in runner memory and serve same sanitized source to both renderers.
Raw HTML/CSS/asset bytes are never committed, uploaded, or printed.
"""
import hashlib,json,re,sys,subprocess,tempfile,threading,time,shutil,io
from pathlib import Path
from urllib.parse import urljoin,urlsplit
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from bs4 import BeautifulSoup
from PIL import Image
import importlib.util
spec=importlib.util.spec_from_file_location("live_diff",Path(__file__).with_name("linux-native-live-diff.py"));diff=importlib.util.module_from_spec(spec);spec.loader.exec_module(diff)
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
ua="Aurora-Linux-L1";home="https://www.google.com/";hosts={"www.google.com","www.gstatic.com","ssl.gstatic.com","fonts.gstatic.com","fonts.googleapis.com"}
report={"homepage":home,"userAgent":ua,"source":"single ordinary HTTPS capture; sanitized same source replay; no queries or script execution","viewport":[640,400],"transforms":[],"resources":[]}
sha=lambda x:hashlib.sha256(x).hexdigest()
def finish():
    (out/"same-source.json").write_text(json.dumps(report,indent=2)+"\n");print("GOOGLE_SAME_SOURCE",json.dumps(report),flush=True)
with tempfile.TemporaryDirectory(prefix="aurora-google-capture-") as td:
    tmp=Path(td);cache={};assets={}
    def fetch(url,limit=2*1024*1024):
        # Exactly one request per URL, no redirects, cookies, credentials or retries.
        if url in cache:return cache[url]
        u=urlsplit(url)
        if u.scheme!="https" or u.hostname not in hosts or u.username or u.password or u.port not in (None,443) or len(cache)>=13:return (0,"",b"")
        dest=tmp/("http-"+str(len(cache)))
        p=subprocess.run(["curl","--silent","--compressed","--noproxy","*","--proto","=https","--max-time","12","--max-filesize",str(limit),"--user-agent",ua,"--output",str(dest),"--write-out","%{http_code}\n%{content_type}",url],capture_output=True,text=True,timeout=16)
        parts=p.stdout.split("\n",1);status=int(parts[0]) if parts[0].isdigit() else 0;mime=parts[1].split(";")[0].strip().lower() if len(parts)>1 else "";data=dest.read_bytes() if p.returncode==0 and dest.exists() else b""
        if len(data)>limit:data=b""
        cache[url]=(status,mime,data)
        return cache[url]
    status,mime,raw=fetch(home)
    report["http"]={"status":status,"mime":mime,"bytes":len(raw),"sha256":sha(raw)}
    if status!=200 or mime!="text/html" or not raw:
        report["outcome"]="normal-home-unavailable";finish();sys.exit(0)
    soup=BeautifulSoup(raw,"html.parser")
    visible_text=' '.join(soup.find_all(string=lambda s:s.parent.name not in ("script","style","template","head","title"))).lower()
    challenge=bool(re.search(r"unusual traffic|not a robot|verify (?:that )?you(?: are|.re) human|verify your browser|complete (?:the )?captcha|before you continue to google|antes de ir a google",visible_text))
    challenge=challenge or any("/sorry" in str(f.get("action","")) or "consent.google." in str(f.get("action","")) for f in soup.find_all("form"))
    if challenge or not soup.find(["textarea","input"],attrs={"name":"q"}):
        report["outcome"]="site-restriction-or-home-unverified";finish();sys.exit(0)
    def local_resource(value,base):
        v=value.strip()
        if not v or v.startswith("#"):return v
        if v.lower().startswith("data:image/"):return v
        u=urljoin(base,v);key="/asset/"+sha(u.encode())[:24]
        if key in assets:return key
        st,mt,dat=fetch(u)
        entry={"status":st,"mime":mt,"bytes":len(dat),"sha256":sha(dat)}
        report["resources"].append(entry)
        if st!=200 or not dat:return "/blocked-resource"
        # Freeze GIF first frame for exactly matched timing. Do not run SVG scripts or external references.
        if mt=="image/gif":
            try:
                im=Image.open(io.BytesIO(dat));im.seek(0);buf=io.BytesIO();im.convert("RGBA").save(buf,format="PNG");dat=buf.getvalue();mt="image/png";entry["transform"]="gif-first-frame"
            except Exception:return "/blocked-resource"
        if mt=="text/css":
            # Reserve key against cycles before rewriting only bounded URL tokens.
            assets[key]=(mt,b"")
            dat=rewrite_css(dat.decode("utf-8",errors="replace"),u).encode()
        elif mt=="image/svg+xml":
            ss=BeautifulSoup(dat,"xml") if False else BeautifulSoup(dat,"html.parser")
            if ss.find(["script","foreignobject","image","iframe","object","embed","animate","animatetransform","animatemotion","set"]):return "/blocked-resource"
            if any(str(el.get("href",el.get("xlink:href","#"))).startswith(("http:","https:","//")) for el in ss.find_all()):return "/blocked-resource"
            if re.search(rb"\bon[a-z]+\s*=",dat,re.I):return "/blocked-resource"
        elif mt not in {"image/png","image/jpeg","image/webp","image/x-icon","image/vnd.microsoft.icon","font/woff","font/woff2","application/font-woff","application/font-woff2"}:return "/blocked-resource"
        entry["servedSHA256"]=sha(dat);entry["servedMime"]=mt;assets[key]=(mt,dat);return key
    urls=re.compile(r"url\(\s*(?:'([^']*)'|\"([^\"]*)\"|([^)'\"]*))\s*\)",re.I)
    def rewrite_css(css,base):
        css=urls.sub(lambda m:'url("'+local_resource(next(v for v in m.groups() if v is not None),base)+'")' if next(v for v in m.groups() if v is not None) else 'url("")',css)
        # Remaining quoted @imports are treated as stylesheet requests.
        css=re.sub(r'(@import\s+)(["\'])(.*?)\2',lambda m:m[1]+'"'+local_resource(m[3],base)+'"',css,flags=re.I)
        return css
    for el in list(soup.find_all(["script","iframe","frame","object","embed","base","portal","audio","video"])):
        el.decompose()
    for el in list(soup.find_all("meta")):
        if el.get("http-equiv"):el.decompose()
    for el in list(soup.find_all("link")):
        rel=[str(v).lower() for v in el.get("rel",[])]
        if "stylesheet" not in rel or not el.get("href"):el.decompose()
        else:el["href"]=local_resource(el["href"],home);el.attrs.pop("integrity",None);el.attrs.pop("crossorigin",None)
    for el in soup.find_all():
        for k in list(el.attrs):
            if k.lower().startswith("on") or k.lower() in ("srcset","ping","nonce","integrity","crossorigin","formaction","formtarget","autoplay","download"):del el.attrs[k]
        if el.name=="form":el["action"]="#";el.attrs.pop("target",None)
        if el.name in ("a","area"):el["href"]="#";el.attrs.pop("target",None)
        if el.name=="input" and str(el.get("type","")).lower()=="hidden":el["value"]=""
        if el.name=="img" or (el.name=="input" and str(el.get("type","")).lower()=="image"):
            if el.get("src"):el["src"]=local_resource(el["src"],home)
        elif el.get("src"):del el.attrs["src"]
        if el.get("style"):el["style"]=rewrite_css(el["style"],home)
        if el.name=="style" and el.string is not None:el.string.replace_with(rewrite_css(str(el.string),home))
    # Enforce no active document/network behavior during Chromium replay. Aurora only sees local resources.
    data=str(soup).encode("utf-8")
    report["sanitized"]={"bytes":len(data),"sha256":sha(data),"controls":len(soup.find_all(["input","textarea","button"])),"svg":len(soup.find_all("svg")),"assets":len(assets)}
    report["transforms"]=["script and active embeds removed","form and link destinations disabled","hidden values cleared for privacy","external resources rewritten to bounded local assets","GIF first frame when encountered","same sanitized HTML/assets for both renderers"]
    class Server(BaseHTTPRequestHandler):
        def log_message(self,*_):pass
        def do_GET(self):
            if self.path=="/":mt,body="text/html; charset=utf-8",data
            elif self.path in assets:mt,body=assets[self.path]
            else:self.send_error(404);return
            self.send_response(200);self.send_header("Content-Type",mt);self.send_header("Content-Length",str(len(body)));self.send_header("Cache-Control","no-store")
            self.send_header("Content-Security-Policy","default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; form-action 'none'; base-uri 'none'; script-src 'none'")
            self.end_headers();self.wfile.write(body)
    server=ThreadingHTTPServer(("127.0.0.1",0),Server);threading.Thread(target=server.serve_forever,daemon=True).start();url=f"http://127.0.0.1:{server.server_port}/"
    try:
        subprocess.run(["node","tests/linux-native-google-same-reference.mjs",url,str(out)],check=True,timeout=45)
        report["reference"]=json.loads((out/"reference.json").read_text())
        evidence=tmp/"native";evidence.mkdir();log=tmp/"native.log";proc=subprocess.Popen([str(binary),str(bundle),url,"--evidence-dir",str(evidence)],stdout=log.open("w"),stderr=subprocess.STDOUT)
        try:
            deadline=time.monotonic()+35
            while time.monotonic()<deadline:
                text=log.read_text(errors="replace")
                m=re.search(r"^FRAME (\d+) action=navigate url=\S+ size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=\d+/\d+ ms=(\d+)",text,re.M)
                if m:
                    n=int(m[1]);src=evidence/f"frame-{n:03}.png"
                    if not src.exists():time.sleep(.1);continue
                    shutil.copyfile(src,out/"native-home.png")
                    report["native"]={"size":[int(m[2]),int(m[3])],"commands":int(m[4]),"requests":int(m[5]),"images":int(m[6]),"ms":int(m[7]),"pngSHA256":sha(src.read_bytes())}
                    rows=json.loads((evidence/f"frame-{n:03}.json").read_text())
                    report["native"]["controlTextCommands"]=[{k:x.get(k) for k in ("op","text","x","y","font") if k in x} for x in rows if x.get("op")=="text" and x.get("text") in ("Google Search","I'm Feeling Lucky","Gmail","Images","Sign in")]
                    diagnostics=[json.loads(v) for v in re.findall(r"^PAGE_DIAGNOSTICS (.*)$",text,re.M)]
                    report["native"]["scriptEvaluations"]=[d.get("getModuleDiagnostics",{}) for d in diagnostics]
                    report["difference"]=diff.compare(out/"native-home.png",out/"reference-home.png",out)
                    report["outcome"]="same-source-observed";break
                if proc.poll() is not None or "ERROR action=navigate" in text:break
                time.sleep(.1)
            else:report["outcome"]="native-frame-unavailable"
            report.setdefault("outcome","native-frame-unavailable")
        finally:
            if proc.poll() is None:proc.terminate()
            try:proc.wait(timeout=5)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
    finally:server.shutdown();server.server_close();finish()
