import http.server, os, pathlib, subprocess, sys, threading, time
binary,bundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path=="/fail":
            self.send_error(503);return
        data=b'<html><title>Recovered fixture</title><body><h1>Recovered</h1></body></html>'
        self.send_response(200);self.send_header("Content-Type","text/html");self.send_header("Content-Length",str(len(data)));self.end_headers();self.wfile.write(data)
    def log_message(self,*args):pass
srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),Handler);threading.Thread(target=srv.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{srv.server_port}"
wm=subprocess.Popen(["openbox","--sm-disable"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);time.sleep(.4)
def x(*args):
    return subprocess.check_output(["xdotool",*map(str,args)],text=True).strip()
def waitlog(log,needle,t=35):
    deadline=time.monotonic()+t
    while time.monotonic()<deadline:
        if needle in log.read_text(errors="replace"):return True
        time.sleep(.15)
    return False
def run(target,kind,test_bundle=bundle):
    evidence=dest/(kind+"-private");log=dest/(kind+".log")
    evidence.mkdir()
    with log.open("w") as f:
        p=subprocess.Popen([binary,test_bundle,target,"--no-update-check","--evidence-dir",str(evidence)],stdout=f,stderr=subprocess.STDOUT)
    try:
        if kind=="fixture":
            assert waitlog(log,"ERROR_STAGE Network document request"),log.read_text()
        elif kind=="renderer":
            assert waitlog(log,"ERROR_STAGE Engine document layout and paint"),log.read_text()
            assert "InternalError: Stack overflow" in log.read_text()
            assert "DO_NOT_LEAK_TEST_TOKEN" not in log.read_text()
        else:
            assert waitlog(log,"DOCUMENT_HTTP"),log.read_text()
            deadline=time.monotonic()+30
            while time.monotonic()<deadline and not any(v in log.read_text(errors="replace") for v in ("ERROR_STAGE","CHROME_STATUS ready")):time.sleep(.2)
        data=log.read_text(errors="replace")
        assert any(v in data for v in ("ERROR_STAGE","CHROME_STATUS ready")),data
        if "ERROR_STAGE" in data:
            wid=x("search","--sync","--onlyvisible","--name","Aurora").splitlines()[-1]
            for y in (78,28,90,18,68):
                x("mousemove","--window",wid,320,y,"click",1)
                if waitlog(log,"ERROR_DETAIL_OPENED",1):break
            assert "ERROR_DETAIL_OPENED" in log.read_text(),log.read_text()
            subprocess.run(["import","-window",wid,str(dest/(kind+"-error.png"))],check=True)
            # Close error popover, then physically open DevTools while no
            # document exists. The native Console must retain the safe host error.
            x("key","Escape");time.sleep(.5);x("windowfocus","--sync",wid);x("key","F12")
            assert waitlog(log,"DEVTOOLS_NO_DOCUMENT browser_diagnostic=1"),log.read_text()
            dt=x("search","--sync","--onlyvisible","--name","^Aurora DevTools$").splitlines()[-1]
            x("windowfocus","--sync",dt);time.sleep(.25);x("mousemove","--window",dt,180,210,"click",1);x("key","ctrl+a","ctrl+c");time.sleep(.15)
            console=subprocess.check_output(["xclip","-selection","clipboard","-o"],text=True,timeout=5)
            assert "Aurora browser diagnostic" in console,console
            assert "HTTP status 503" in console if kind=="fixture" else "InternalError: Stack overflow" in console,console
            assert "DO_NOT_LEAK_TEST_TOKEN" not in console
            subprocess.run(["import","-window",dt,str(dest/(kind+"-console.png"))],check=True)
            x("key","alt+F4");time.sleep(.4)
            if kind=="fixture":
                x("mousemove","--window",wid,500,250,"click",1);time.sleep(.3);x("windowfocus","--sync",wid);x("key","ctrl+l");time.sleep(.4);x("key","ctrl+a");x("type",url+"/ok");x("key","Return")
                assert waitlog(log,"CHROME_STATUS ready"),log.read_text()
        elif kind=="fixture":raise AssertionError(data)
        print(kind, "error" if "ERROR_STAGE" in data else "rendered")
    finally:
        p.terminate()
        try:p.wait(timeout=3)
        except subprocess.TimeoutExpired:p.kill();p.wait()
        # Do not upload page captures/display lists of the live site.
        import shutil;shutil.rmtree(evidence,ignore_errors=True)
try:
    run(url+"/fail","fixture")
    # Test-only bundle fault injection at the same actual engine call and promise boundary.
    altered=dest/"engine-fault.js";altered.write_bytes(pathlib.Path(bundle).read_bytes()+b"\n;globalThis.AuroraAndroid = {...globalThis.AuroraAndroid, load: async function(){throw new InternalError(\'stack overflow DO_NOT_LEAK_TEST_TOKEN\');}};\n")
    try:run(url+"/ok","renderer",str(altered))
    finally:altered.unlink(missing_ok=True)
    for kind in ("fixture","renderer"):
        text=(dest/(kind+".log")).read_text(errors="replace")
        print("\\n".join(line for line in text.splitlines() if line.startswith(("ERROR_STAGE","ERROR action=","ERROR_DETAIL_OPENED","CHROME_STATUS ready"))))
finally:wm.terminate();srv.shutdown()
