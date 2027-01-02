"""Actual GTK progressive media, fixed authenticated loopback, no remote URL."""
import hashlib,json,os,re,subprocess,time
from pathlib import Path
from PIL import Image
log=Path("native-progressive.log")
mode=os.environ.get("AURORA_PROGRESSIVE_CASE","play")
with log.open("w") as output:
    p=subprocess.Popen(["../aurora-browser-media-test","../aurora-engine.js","--media-progressive-fixture","--evidence-dir","evidence"],stdout=output,stderr=subprocess.STDOUT,env={**os.environ,"AURORA_LINUX_MEDIA_LAB":"1"})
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
    def command():
        for path in sorted(Path("evidence").glob("frame-*.json"),reverse=True):
            try:data=json.loads(path.read_text())
            except (ValueError,OSError):continue
            found=[x for x in data if x.get("op")=="image" and x.get("imageId")=="aurora-native-media-fixture"]
            if found:return found[-1]
        return None
    try:
        wait(r"^MEDIA_FEED_RECEIPT fragment=0 final=0 .*video_frames=10 pcm_ticks=46080")
        wait(r"^MEDIA_PART_START index=2 live_jobs=1")
        wait(r"^MEDIA_DOM_NATIVE_OWNER_OPEN$")
        area=wait(r"^AREA (\d+) (\d+) (\d+) (\d+)$");ax,ay,aw,ah=map(int,area.groups())
        end=time.monotonic()+3
        while command() is None:
            assert time.monotonic()<end,lines();time.sleep(.02)
        cmd=command();vx,vy,vw,vh=map(int,(cmd["x"],cmd["y"],cmd["width"],cmd["height"]));assert (vw,vh)==(288,192),cmd
        wid=xdo("search","--onlyvisible","--name","^Aurora.*Native HTML video fixture").splitlines()[0];xdo("windowfocus",wid)
        start=len(lines());xdo("mousemove","--window",wid,ax+vx+14,ay+vy+vh-18,"click",1)
        wait(r"^MEDIA_DOM_EVENT play$",start);wait(r"^AUDIO_WRITE ",start);wait(r"^MEDIA_DOM_FRAME index=[1-9] ",start)
        assert "MEDIA_FEED_FINAL" not in lines()
        if mode in ("close","navigate","corrupt"):
            start=len(lines());t=time.monotonic()
            if mode=="close":
                xdo("key","ctrl+w");wait(r"^TAB_CLOSED id=1 count=1",start)
            elif mode=="navigate":
                xdo("key","ctrl+r");wait(r"^MEDIA_NAV_CANCELLED live_jobs=0$",start)
            else:wait(r"^MEDIA_PROGRESSIVE_REFUSED$",start)
            elapsed=time.monotonic()-t
            wait(r"^MEDIA_FEED_CANCEL before_final=1 decoder_owners=0$",start)
            wait(r"^AUDIO_DEVICE_CLOSED accepted_frames=\d+ pcm_owner=0 retained_pcm_bytes=0$",start)
            wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$",start)
            assert "MEDIA_FEED_FINAL" not in lines() and "MEDIA_FEED_RECEIPT fragment=1" not in lines()
            assert "MEDIA_CLOCK_RESUME" not in lines(), "Cancellation/corruption is not playback resumption"
            quiesced=lines().index("MEDIA_CANCEL_QUIESCED")
            assert "AUDIO_WRITE " not in lines()[quiesced:],"Cancellation emitted PCM after clock quiescence"
            if mode!="corrupt":
                assert elapsed<2.5,elapsed
                assert re.search(r"^MEDIA_PART_JOIN cancelled=1 response=0 live_jobs=0$",lines(),re.M)
                assert quiesced<lines().index("MEDIA_PART_JOIN"),"Clock must pause before network join"
            quiet=len(lines());time.sleep(.25);assert "AUDIO_WRITE " not in lines()[quiet:]
            xdo("key","ctrl+q");assert p.wait(timeout=6)==0
            print("PROGRESSIVE_CANCEL_OK",mode,elapsed)
        else:
            first=wait(r"^MEDIA_CLOCK_WAIT pos=(\d+) ticks=(\d+)$");pos,ticks=map(int,first.groups());assert 900000<=pos<=1100000
            wait(r"^MEDIA_DOM_EVENT waiting$")
            idxs=re.findall(r"^MEDIA_DOM_FRAME index=(\d+) pos=",lines(),re.M);assert int(idxs[-1])==9
            # Compare actual GTK root pixels to already-decoded frame before final.
            geom=dict(line.split("=",1) for line in xdo("getwindowgeometry","--shell",wid).splitlines() if "=" in line)
            wx,wy,ww,wh=(int(geom[k]) for k in ("X","Y","WIDTH","HEIGHT"))
            frame=Path("decoded.bgra").read_bytes()[9*96*64*4:10*96*64*4];assert len(frame)==96*64*4
            deadline=time.monotonic()+1
            while True:
                subprocess.run(["import","-window","root","pre-final-root.png"],check=True)
                with Image.open("pre-final-root.png") as im:img=im.convert("RGB").crop((wx,wy,wx+ww,wy+wh))
                img.save("pre-final.png")
                good=all(img.getpixel((ax+vx+x*3+1,ay+vy+y*3+1))==(frame[i+2],frame[i+1],frame[i]) for y in range(2,44,3) for x in range(2,94,3) for i in [(y*96+x)*4])
                if good:break
                assert time.monotonic()<deadline,"Actual GTK frame mismatch";time.sleep(.05)
            assert "MEDIA_PART_AUTH index=2" not in lines() and "MEDIA_FEED_FINAL" not in lines()
            # Ensure actual sink stops accepting PCM while waiting, not just a status label.
            quiet=len(lines());time.sleep(.35);assert "AUDIO_WRITE " not in lines()[quiet:]
            wait(r"^MEDIA_CLOCK_RESUME pos=\d+ ticks=\d+$",quiet)
            wait(r"^MEDIA_DOM_EVENT playing$",quiet)
            wait(r"^MEDIA_FEED_FINAL video_frames=30 pcm_ticks=134144")
            last=wait(r"^STATE action=snapshot state=ended pos=(\d+) virtual_audio_tick=(\d+) index=29$")
            duration,accepted=map(int,last.groups())
            wait(r"^MEDIA_DOM_EVENT ended$")
            xdo("key","ctrl+w");wait(r"^AUDIO_DEVICE_CLOSED accepted_frames="+str(accepted)+r" pcm_owner=0 retained_pcm_bytes=0$")
            wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$")
            xdo("key","ctrl+q");assert p.wait(timeout=6)==0
            s=lines();ref=Path("ref.f32").read_bytes()
            assert Path("decoded.f32").read_bytes()==ref and Path("decoded.yuv").read_bytes()==Path("ref.yuv").read_bytes()
            assert Path("audio-consumed.f32").read_bytes()==ref[:accepted*4]
            cursor=0
            for lo,hi,n,total in re.findall(r"^AUDIO_WRITE from=(\d+) to=(\d+) accepted=(\d+) device_total=(\d+)",s,re.M):
                lo,hi,n,total=map(int,(lo,hi,n,total));assert lo==cursor and hi-lo==n and total==hi;cursor=hi
            assert cursor==accepted and accepted>100000
            receipts=re.findall(r"^MEDIA_FEED_RECEIPT fragment=(\d+) final=(\d+) bytes=(\d+) retained_encoded=0 video_frames=(\d+) pcm_ticks=(\d+) retained_rgb=(\d+)",s,re.M)
            assert [int(row[3]) for row in receipts]==[10,20,30] and all(int(row[5])<=48*96*64*4 for row in receipts)
            assert s.index("AUDIO_WRITE ")<s.index("MEDIA_FEED_FINAL") and s.index("MEDIA_DOM_FRAME index=1 ")<s.index("MEDIA_FEED_FINAL")
            report={"actualGTKBeforeFinal":True,"matchingPixelProbes":len(range(2,44,3))*len(range(2,94,3)),"actualVirtualALSAExact":True,"acceptedPcmTicks":accepted,"firstWaitPositionUs":pos,"firstWaitTicks":ticks,"durationUs":duration,"receipts":receipts,"waits":s.count("MEDIA_CLOCK_WAIT "),"resumes":s.count("MEDIA_CLOCK_RESUME "),"hardwareOutput":False,"maxInFlightRequests":1}
            assert report["waits"]>=1 and report["resumes"]>=1
            Path("report.json").write_text(json.dumps(report,indent=2)+"\n")
            print("PROGRESSIVE_NATIVE_PLAYBACK_OK "+json.dumps(report))
    finally:
        if p.poll() is None:
            p.terminate()
            try:p.wait(timeout=3)
            except subprocess.TimeoutExpired:p.kill();p.wait()
        print(lines())
