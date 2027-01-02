"""Normal browser (not media fixture executable) controlled native media admission."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import hashlib,json,os,re,subprocess,sys,threading,time
from PIL import Image
root=Path(sys.argv[1]).resolve()
kind=sys.argv[2];mode=sys.argv[3]
assert kind in ("audio","video") and mode in ("play","close","navigate","default","wrong-document","wrong-source","redirect","corrupt","cross-spec","disable","bad-manifest","decoder-invalid","default-noenv","system-alsa")
log=Path("normal-media.log");requests=[]
source="/media/clip.mp4"
package=os.getenv("AURORA_MEDIA_PACKAGE")
ui=bool(package) or os.getenv("AURORA_MEDIA_UI_TEST")=="1"
wrong=mode=="wrong-source"
sha=lambda b:hashlib.sha256(b).hexdigest()
manifest_bytes=(root/"fragment-manifest.json").read_bytes()
invalid_init=b"Not an audio or video file."
if mode=="decoder-invalid":
    entries=json.loads(manifest_bytes);entries[0].update(bytes=len(invalid_init),sha256=sha(invalid_init));manifest_bytes=json.dumps(entries).encode()
manifest_sha=sha(manifest_bytes)
declared_manifest="http://127.0.0.1:9/media/fragment-manifest.json" if mode=="cross-spec" else "/media/fragment-manifest.json"
decl=f' data-aurora-fragment-manifest="{declared_manifest}" data-aurora-fragment-sha256="{manifest_sha}"' if ui else ""
markup=f"""<!doctype html><html><head><title>Owned {kind} player</title><style>html,body{{margin:0;background:white}}h1{{font:16px sans-serif;margin:0}}a{{position:absolute;top:28px;left:10px;width:70px;height:26px;background:#eee}}{kind}{{display:block;position:absolute;left:120px;top:64px;width:288px;height:{40 if kind=="audio" else 192}px;object-fit:fill}}</style></head><body><h1>Owner media workshop</h1><a href="/other.html">Next page</a><{kind} id="playback" src="{"/media/unapproved.mp4" if wrong else source}" width="288" height="{40 if kind=="audio" else 192}" controls preload="auto"{decl}></{kind}></body></html>""".encode()
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append(self.path)
        if self.path=="/player.html":
            self.send_response(200);body=markup+(b"<!-- changed -->" if ui and mode=="wrong-document" and requests.count("/player.html")>1 else b"");mime="text/html; charset=utf-8"
        elif self.path=="/other.html":
            self.send_response(200);body=b"<!doctype html><title>Other ordinary page</title><h1>Other ordinary page</h1>";mime="text/html; charset=utf-8"
        elif self.path=="/media/fragment-manifest.json":
            self.send_response(200);body=manifest_bytes+(b" " if mode=="bad-manifest" else b"");mime="application/json"
        elif re.fullmatch(r"/media/fragment-(?:init\.mp4|[0-7]\.m4s)",self.path):
            path=root/self.path.split("/")[-1]
            if not path.is_file():self.send_error(404);return
            if self.path.endswith("fragment-1.m4s"):
                time.sleep(5.0 if mode=="disable" else 3.5)
                if mode=="redirect":self.send_response(302);self.send_header("Location","/forbidden-target");self.end_headers();return
            elif self.path.endswith("fragment-2.m4s"):time.sleep(3.5)
            body=invalid_init if mode=="decoder-invalid" and self.path.endswith("fragment-init.mp4") else path.read_bytes()
            if mode=="corrupt" and self.path.endswith("fragment-1.m4s"):body=body[:-1]+bytes([body[-1]^1])
            self.send_response(200);mime="application/octet-stream"
        else:self.send_error(404);return
        self.send_header("Cache-Control","no-store");self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(body)));self.end_headers()
        try:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError):pass
server=ThreadingHTTPServer(("127.0.0.1",0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
origin=f"http://127.0.0.1:{server.server_port}"
doc=origin+"/player.html"
sha=lambda b:hashlib.sha256(b).hexdigest()
spec={"document":doc,"documentSha256":("0"*64 if mode=="wrong-document" else sha(markup)),"source":origin+source if mode!="cross-spec" else "http://127.0.0.1:9/media/clip.mp4","manifest":origin+"/media/fragment-manifest.json","manifestSha256":sha((root/"fragment-manifest.json").read_bytes()),"kind":kind}
if not ui:Path("permission.json").write_text(json.dumps(spec))
cmd=([str(Path(package)/"run.sh")] if package else ["../aurora-browser","../aurora-engine.js"])+[doc,"--no-update-check"]
if mode!="default-noenv":cmd+=["--evidence-dir","evidence"]
if mode!="default" and not ui:cmd+=["--experimental-media-spec","permission.json"]
env={**os.environ,"XDG_CONFIG_HOME":str(Path("config").resolve()),"XDG_DATA_HOME":str(Path("data").resolve())}
if package:
    env.pop("AURORA_LINUX_MEDIA_LAB",None)
    if mode not in ("default-noenv","system-alsa"):env["AURORA_LINUX_MEDIA_TEST_SINK"]="1"
    else:env.pop("AURORA_LINUX_MEDIA_TEST_SINK",None)
    if mode=="system-alsa":
        # Standard ALSA system default path, CI-only null/file configuration.
        # No test sink environment in the browser; this exercises actual default branch.
        config=Path("system-alsa.conf").resolve();accepted=Path("system-accepted.f32").resolve()
        config.write_text(f'pcm.!default {{ type file slave.pcm {{ type null }} file "{accepted}" format "raw" }}\n')
        env["ALSA_CONFIG_PATH"]=str(config)
else:env["AURORA_LINUX_MEDIA_LAB"]="1"
assert not package or not Path("permission.json").exists()
if mode=="cross-spec" and not ui:
    p=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=env,text=True,timeout=5)
    assert p.returncode==2 and "Explicit matching normal-media" in p.stdout and not requests,p.stdout
    print("NORMAL_MEDIA_CROSS_SPEC_REFUSED");server.shutdown();sys.exit(0)
with log.open("w") as output:
    p=subprocess.Popen(cmd,stdout=output,stderr=subprocess.STDOUT,env=env)
    def lines():return log.read_text(errors="replace")
    def wait(regex,start=0,limit=12):
        until=time.monotonic()+limit
        while time.monotonic()<until:
            m=re.search(regex,lines()[start:],re.M)
            if m:return m
            if p.poll() is not None:raise AssertionError(f"browser exited {p.returncode}:\n{lines()}")
            time.sleep(.025)
        raise AssertionError(f"missing {regex}:\n{lines()}")
    def xdo(*args):return subprocess.check_output(["xdotool",*map(str,args)],text=True).strip()
    def latest():
        for f in sorted(Path("evidence").glob("frame-*.json"),reverse=True):
            try:data=json.loads(f.read_text())
            except (ValueError,OSError):continue
            if kind=="audio":
                assert not any(x.get("op")=="image" for x in data)
                controls=[x for x in data if x.get("op")=="text" and x.get("text") in ("▶","Ⅱ")]
                if controls:
                    c=controls[-1];return (int(c["x"]-8),int(c["y"]-20),288,40),f
            else:
                frames=[x for x in data if x.get("op")=="image" and x.get("imageId")=="aurora-native-media-fixture"]
                if frames:
                    c=frames[-1];return tuple(int(c[k]) for k in ("x","y","width","height")),f
        return None
    try:
        if mode=="default-noenv":
            deadline=time.monotonic()+10
            while True:
                try:wid=xdo("search","--onlyvisible","--name","^Aurora.*Owned "+kind+" player").splitlines()[0];break
                except subprocess.CalledProcessError:assert time.monotonic()<deadline;time.sleep(.05)
            time.sleep(.4);assert requests.count("/player.html")==1 and requests.count("/favicon.ico")<=1 and set(requests)<={"/player.html","/favicon.ico"} and "MEDIA_DECODER_CHILD" not in lines(),requests
            xdo("windowfocus",wid);xdo("key","ctrl+q");assert p.wait(timeout=6)==0
            print("PACKAGED_MEDIA_DEFAULT_NOENV_OK");sys.exit(0)
        wait(r"^DOCUMENT_RESPONSE status=200 ")
        wait(r"^FRAME \d+ action=\w+ url="+re.escape(doc)+r" ")
        area=wait(r"^AREA (\d+) (\d+) (\d+) (\d+)$");ax,ay,aw,ah=map(int,area.groups())
        wid=xdo("search","--onlyvisible","--name","^Aurora.*Owned "+kind+" player").splitlines()[0];xdo("windowfocus",wid)
        def media_button(active,eligible):
            before=lines();shown=re.findall(r"^CHROME_REVEALED ([01])$",before,re.M)
            xdo("mousemove","--window",wid,400,240)
            if shown and shown[-1]=="1":wait(r"^CHROME_REVEALED 0$",len(before));time.sleep(.20)
            off=len(lines());xdo("mousemove","--window",wid,320,1)
            x,y,w,h=map(int,wait(r"^CHROME_UPDATE_BUTTON (\d+) (\d+) (\d+) (\d+)$",off).groups())
            xdo("mousemove","--window",wid,x+w//2,y+h//2,"click",1)
            wait(r"^MEDIA_CONTROL_STATE eligible="+str(eligible)+r" active="+str(active)+r"$",off)
            x,y,w,h=map(int,wait(r"^MEDIA_CONTROL_BOUNDS (\d+) (\d+) (\d+) (\d+)$",off).groups())
            if eligible:
                off=len(lines());xdo("mousemove","--window",wid,x+w//2,y+h//2,"click",1)
                wait(r"^MEDIA_CONTROL_ACTION enable="+str(1-active)+r" document=\d+$",off)
                return off
            xdo("key","Escape")
        if ui:
            assert not any(x.startswith("/media/") for x in requests),requests
            if mode=="cross-spec":media_button(0,0)
            elif mode!="default":
                off=media_button(0,1)
                if mode=="wrong-document":
                    wait(r"^FRAME \d+ action=\w+ url="+re.escape(doc)+r" ",off)
                elif mode in ("bad-manifest","decoder-invalid"):
                    wait(r"^MEDIA_FRAGMENT_REFUSED$",off)
            if mode=="decoder-invalid":
                assert package and "MEDIA_DECODER_ERROR_CONTAINED" in lines() and "MEDIA_DECODER_CHILD" in lines() and "MEDIA_DECODER_REAP exit=1 signal=0" in lines()
                assert requests.count("/media/fragment-init.mp4")==1 and "/media/fragment-0.m4s" not in requests
                assert p.poll() is None
                # Browser remains usable after its child rejects plain non-media bytes.
                start=len(lines());xdo("key","ctrl+l");xdo("key","ctrl+a");xdo("type","--clearmodifiers",origin+"/other.html");xdo("key","Return")
                wait(r"^FRAME \d+ action=\w+ url="+re.escape(origin+"/other.html")+r" ",start)
                xdo("key","ctrl+q");assert p.wait(timeout=6)==0
                print("PACKAGED_MEDIA_DECODER_FAILURE_CONTAINED");sys.exit(0)
            if mode=="bad-manifest":
                assert requests.count("/media/fragment-manifest.json")==1 and not any("fragment-init" in x for x in requests)
                xdo("key","ctrl+q");assert p.wait(timeout=6)==0
                print("NORMAL_MEDIA_BAD_MANIFEST_REFUSED")
                sys.exit(0)
        if mode in ("default","wrong-document","wrong-source","cross-spec"):
            time.sleep(.5)
            assert not any(x.startswith("/media/") for x in requests),requests
            assert "MEDIA_DOM_NATIVE_OWNER_OPEN" not in lines()
            if mode!="wrong-source":assert "MEDIA_DOCUMENT_ADMITTED" not in lines()
            xdo("key","ctrl+q");assert p.wait(timeout=6)==0
            print("NORMAL_MEDIA_SOURCE_REFUSED",mode)
        else:
            wait(r"^MEDIA_DOCUMENT_ADMITTED exact_document=1 same_origin=1 one_use=1$")
            first=wait(r"^MEDIA_FEED_RECEIPT fragment=0 final=0 .*video_frames="+("0" if kind=="audio" else "10")+r" pcm_ticks=(\d+)")
            first_ticks=int(first.group(1))
            wait(r"^MEDIA_DOM_NATIVE_OWNER_OPEN$");wait(r"^MEDIA_PART_START index=2 live_jobs=1$")
            if ui:wait(r"^FRAME \d+ action=\w+ url="+re.escape(doc)+r" ",off)
            until=time.monotonic()+3
            while latest() is None:
                assert time.monotonic()<until,lines();time.sleep(.02)
            (vx,vy,vw,vh),_=latest();assert (vw,vh)==(288,40 if kind=="audio" else 192)
            def click(x,y):xdo("mousemove","--window",wid,x,y,"click",1)
            def screenshot(name,index=None):
                geom=dict(line.split("=",1) for line in xdo("getwindowgeometry","--shell",wid).splitlines() if "=" in line)
                wx,wy,ww,wh=(int(geom[k]) for k in ("X","Y","WIDTH","HEIGHT"))
                until=time.monotonic()+1.5
                while True:
                    subprocess.run(["import","-window","root",name+"-root.png"],check=True)
                    with Image.open(name+"-root.png") as im:img=im.convert("RGB").crop((wx,wy,wx+ww,wy+wh))
                    img.save(name+".png")
                    if kind=="audio":
                        current=latest();assert current
                        with Image.open(current[1].with_suffix(".png")) as ref:expected=ref.convert("RGB").crop((vx,vy,vx+vw,vy+vh))
                        if img.crop((ax+vx,ay+vy,ax+vx+vw,ay+vy+vh)).tobytes()==expected.tobytes():return vw*vh
                    else:
                        frame=Path("decoded.bgra").read_bytes()[index*96*64*4:(index+1)*96*64*4]
                        assert len(frame)==96*64*4
                        if all(img.getpixel((ax+vx+x*3+1,ay+vy+y*3+1))==(frame[i+2],frame[i+1],frame[i]) for y in range(2,44,3) for x in range(2,94,3) for i in [(y*96+x)*4]):return 434
                    assert time.monotonic()<until,"GTK media pixels differ";time.sleep(.025)
            pixels=screenshot("initial",0)
            playx,controly=ax+vx+14,ay+vy+vh-18;start=len(lines());click(playx,controly);wait(r"^MEDIA_DOM_EVENT play$",start);wait(r"^AUDIO_WRITE ",start)
            assert "MEDIA_PART_AUTH index=2" not in lines()
            if mode=="system-alsa":
                assert kind=="audio" and package
                wait(r"^AUDIO_DEVICE_OPEN backend=alsa-default physical=unmeasured rate=44100 channels=1 format=FLOAT_LE$")
                wait(r"^MEDIA_CLOCK_WAIT ",start);wait(r"^MEDIA_CLOCK_RESUME ",start);wait(r"^MEDIA_FEED_FINAL ")
                end=wait(r"^STATE action=snapshot state=ended pos=(\d+) virtual_audio_tick=(\d+) index=-1$")
                etick=int(end.group(2));wait(r"^MEDIA_DOM_EVENT ended$")
                pixels+=screenshot("system-default-ended")
                xdo("key","ctrl+w");wait(r"^MEDIA_DECODER_REAP exit=0 signal=0$")
                xdo("key","ctrl+q");assert p.wait(timeout=6)==0
                assert not Path("decoded.f32").exists() and not Path("audio-consumed.f32").exists()
                assert Path("system-accepted.f32").read_bytes()==(root/"ref.f32").read_bytes()[:etick*4]
                print("PACKAGED_MEDIA_SYSTEM_DEFAULT_ALSA_OK",etick,pixels)
            elif mode in ("close","navigate","redirect","corrupt","disable"):
                t=time.monotonic();start=len(lines())
                if mode=="close":xdo("key","ctrl+w");wait(r"^TAB_CLOSED id=1 count=1",start)
                elif mode=="disable":
                    start=media_button(1,1)
                    wait(r"^FRAME \d+ action=\w+ url="+re.escape(doc)+r" ",start)
                elif mode=="navigate":
                    click(ax+32,ay+40)
                    wait(r"^DOCUMENT_RESPONSE status=200 ",start);wait(r"^FRAME \d+ action=\w+ url="+re.escape(origin+"/other.html")+r" ",start)
                    assert "/other.html" in requests
                else:wait(r"^MEDIA_PROGRESSIVE_REFUSED$",start)
                elapsed=time.monotonic()-t
                wait(r"^MEDIA_CANCEL_QUIESCED$",start);wait(r"^MEDIA_FEED_CANCEL before_final=1 decoder_owners=0$",start);wait(r"^AUDIO_DEVICE_CLOSED accepted_frames=\d+ pcm_owner=0 retained_pcm_bytes=0$",start)
                wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$",start)
                assert "MEDIA_FEED_FINAL" not in lines() and "MEDIA_FEED_RECEIPT fragment=1" not in lines()
                q=lines().index("MEDIA_CANCEL_QUIESCED");assert "AUDIO_WRITE " not in lines()[q:]
                if mode in ("close","navigate","disable"):
                    assert elapsed<2.5 and re.search(r"^MEDIA_PART_JOIN cancelled=1 response=0 live_jobs=0$",lines(),re.M)
                assert "/forbidden-target" not in requests
                xdo("key","ctrl+q");assert p.wait(timeout=6)==0
                if package:assert "MEDIA_DECODER_CHILD" in lines() and "MEDIA_DECODER_REAP exit=0 signal=0" in lines()
                print("NORMAL_MEDIA_CANCEL_OK",mode,elapsed)
            else:
                time.sleep(.14);start=len(lines());click(playx,controly)
                pause=wait(r"^STATE action=pause state=paused pos=(\d+) virtual_audio_tick=(\d+) index=(-?\d+)$",start)
                pos,ptick,idx=map(int,pause.groups());assert 0<ptick<first_ticks
                wait(r"^MEDIA_DOM_EVENT pause$",start);pixels+=screenshot("paused",idx)
                quiet=len(lines());time.sleep(.15);assert "AUDIO_WRITE " not in lines()[quiet:]
                start=len(lines());click(ax+vx+115,controly)
                seek=wait(r"^STATE action=seek state=paused pos=(\d+) virtual_audio_tick=(\d+) index=(-?\d+)$",start)
                spos,stick,sidx=map(int,seek.groups());assert 0<stick<first_ticks and abs(spos-pos)>30000
                wait(r"^MEDIA_DOM_EVENT seeked$",start);pixels+=screenshot("buffered-seek",sidx)
                assert "AUDIO_WRITE " not in lines()[start:] and "MEDIA_PART_AUTH index=2" not in lines()
                start=len(lines());click(playx,controly);wait(r"^MEDIA_DOM_EVENT playing$",start);wait(r"^AUDIO_WRITE ",start)
                stall=wait(r"^MEDIA_CLOCK_WAIT pos=(\d+) ticks=(\d+)$",start);wpos,wtick=map(int,stall.groups())
                wait(r"^MEDIA_DOM_EVENT waiting$",start)
                if kind=="video":pixels+=screenshot("waiting",9)
                else:pixels+=screenshot("waiting")
                quiet=len(lines());time.sleep(.25);assert "AUDIO_WRITE " not in lines()[quiet:]
                assert "MEDIA_FEED_FINAL" not in lines()
                wait(r"^MEDIA_CLOCK_RESUME pos=\d+ ticks=\d+$",quiet);wait(r"^MEDIA_FEED_FINAL video_frames=\d+ pcm_ticks=\d+")
                end=wait(r"^STATE action=snapshot state=ended pos=(\d+) virtual_audio_tick=(\d+) index=(-?\d+)$")
                duration,etick,eidx=map(int,end.groups());assert eidx==(-1 if kind=="audio" else 29);wait(r"^MEDIA_DOM_EVENT ended$")
                pixels+=screenshot("ended",eidx)
                xdo("key","ctrl+w");wait(r"^AUDIO_DEVICE_CLOSED accepted_frames=\d+ pcm_owner=0 retained_pcm_bytes=0$");wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$")
                xdo("key","ctrl+q");assert p.wait(timeout=6)==0
                ref=(root/"ref.f32").read_bytes();assert Path("decoded.f32").read_bytes()==ref
                if package:assert "MEDIA_DECODER_CHILD" in lines() and "MEDIA_DECODER_REAP exit=0 signal=0" in lines()
                if kind=="audio":assert Path("decoded.yuv").stat().st_size==0 and Path("decoded.bgra").stat().st_size==0
                else:assert Path("decoded.yuv").read_bytes()==(root/"ref.yuv").read_bytes()
                assert Path("audio-consumed.f32").read_bytes()==ref[:ptick*4]+ref[stick*4:etick*4]
                report={"normalBrowser":True,"actualFetchedDocument":doc,"kind":kind,"physicalSeekBeforeFinal":True,"exactGtkPixels":pixels,"decodedPcmTicks":len(ref)//4,"acceptedPcmTicks":ptick+etick-stick,"firstBufferTicks":first_ticks,"pauseUs":pos,"seekUs":spos,"waitUs":wpos,"durationUs":duration,"pcmExact":True,"hardwareOutput":False,"requests":requests}
                assert lines().count("MEDIA_CLOCK_WAIT ")>=1 and lines().count("MEDIA_CLOCK_RESUME ")>=1
                assert source not in requests and requests.count("/player.html")== (2 if ui else 1) and requests.count("/media/fragment-manifest.json")==1
                Path("report.json").write_text(json.dumps(report,indent=2)+"\n");print("NORMAL_MEDIA_PLAYBACK_OK "+json.dumps(report))
    finally:
        if p.poll() is None:
            p.terminate()
            try:p.wait(timeout=3)
            except subprocess.TimeoutExpired:p.kill();p.wait()
        server.shutdown()
        print(lines())
