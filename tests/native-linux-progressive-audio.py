"""Actual progressive native HTML audio controls: independent AAC fixture."""
import hashlib,json,os,re,subprocess,time
from pathlib import Path
from PIL import Image
mode=os.environ.get("AURORA_AUDIO_PROGRESSIVE_CASE","play")
log=Path("native-progressive-audio.log")
with log.open("w") as output:
    p=subprocess.Popen(["../aurora-browser-media-test","../aurora-engine.js","--media-progressive-audio-fixture","--evidence-dir","evidence"],stdout=output,stderr=subprocess.STDOUT,env={**os.environ,"AURORA_LINUX_MEDIA_LAB":"1"})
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
        for path in sorted(Path("evidence").glob("frame-*.json"),reverse=True):
            try:data=json.loads(path.read_text())
            except (ValueError,OSError):continue
            assert not any(x.get("op")=="image" for x in data),"Audio-only cannot allocate video image"
            play=[x for x in data if x.get("op")=="text" and x.get("text") in ("▶","Ⅱ")]
            if play:
                cmd=play[-1];return (int(cmd["x"]-8),int(cmd["y"]-20),288,40),path
        return None
    try:
        first=wait(r"^MEDIA_FEED_RECEIPT fragment=0 final=0 .*video_frames=0 pcm_ticks=(\d+) retained_rgb=0")
        first_ticks=int(first.group(1));assert first_ticks>20000
        wait(r"^MEDIA_PART_START index=2 live_jobs=1");wait(r"^MEDIA_DOM_NATIVE_OWNER_OPEN$")
        area=wait(r"^AREA (\d+) (\d+) (\d+) (\d+)$");ax,ay,aw,ah=map(int,area.groups())
        deadline=time.monotonic()+3
        while latest() is None:
            assert time.monotonic()<deadline,lines();time.sleep(.02)
        (vx,vy,vw,vh),_=latest()
        wid=xdo("search","--onlyvisible","--name","^Aurora.*Native HTML audio fixture").splitlines()[0];xdo("windowfocus",wid)
        def click(x,y):xdo("mousemove","--window",wid,x,y,"click",1)
        def screenshot(name):
            geom=dict(line.split("=",1) for line in xdo("getwindowgeometry","--shell",wid).splitlines() if "=" in line)
            wx,wy,ww,wh=(int(geom[k]) for k in ("X","Y","WIDTH","HEIGHT"))
            until=time.monotonic()+1.5
            while True:
                command=latest();assert command
                with Image.open(command[1].with_suffix(".png")) as ref:expected=ref.convert("RGB").crop((vx,vy,vx+vw,vy+vh))
                subprocess.run(["import","-window","root",name+"-root.png"],check=True)
                with Image.open(name+"-root.png") as im:img=im.convert("RGB").crop((wx,wy,wx+ww,wy+wh))
                img.save(name+".png")
                if img.crop((ax+vx,ay+vy,ax+vx+vw,ay+vy+vh)).tobytes()==expected.tobytes():return vw*vh
                assert time.monotonic()<until,"Actual GTK audio control pixels differ from native frame";time.sleep(.05)
        pixels=screenshot("progressive-audio-initial")
        playx,controly=ax+vx+14,ay+vy+vh-18
        start=len(lines());click(playx,controly)
        wait(r"^MEDIA_DOM_EVENT play$",start);wait(r"^AUDIO_WRITE ",start)
        assert "MEDIA_PART_AUTH index=2" not in lines()
        if mode=="close":
            start=len(lines());t=time.monotonic();xdo("key","ctrl+w");wait(r"^TAB_CLOSED id=1 count=1",start)
            elapsed=time.monotonic()-t;assert elapsed<2.5
            wait(r"^MEDIA_CANCEL_QUIESCED$",start);wait(r"^MEDIA_PART_JOIN cancelled=1 response=0 live_jobs=0$",start)
            wait(r"^MEDIA_FEED_CANCEL before_final=1 decoder_owners=0$",start);wait(r"^AUDIO_DEVICE_CLOSED accepted_frames=\d+ pcm_owner=0 retained_pcm_bytes=0$")
            wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$")
            q=lines().index("MEDIA_CANCEL_QUIESCED");assert "AUDIO_WRITE " not in lines()[q:] and "MEDIA_FEED_FINAL" not in lines()
            xdo("key","ctrl+q");assert p.wait(timeout=6)==0
            print("PROGRESSIVE_AUDIO_CANCEL_OK",elapsed)
        else:
            time.sleep(.14)
            start=len(lines());click(playx,controly)
            pause=wait(r"^STATE action=pause state=paused pos=(\d+) virtual_audio_tick=(\d+) index=-1$",start)
            pos,ptick=map(int,pause.groups());assert 0<ptick<first_ticks
            wait(r"^MEDIA_DOM_EVENT pause$",start)
            pixels+=screenshot("progressive-audio-paused")
            quiet=len(lines());time.sleep(.15);assert "AUDIO_WRITE " not in lines()[quiet:]
            start=len(lines());click(ax+vx+115,controly)
            seek=wait(r"^STATE action=seek state=paused pos=(\d+) virtual_audio_tick=(\d+) index=-1$",start)
            spos,stick=map(int,seek.groups());assert 0<stick<first_ticks and abs(spos-pos)>30000,(pos,spos)
            wait(r"^MEDIA_DOM_EVENT seeking$",start);wait(r"^MEDIA_DOM_EVENT seeked$",start)
            pixels+=screenshot("progressive-audio-buffered-seek")
            assert "AUDIO_WRITE " not in lines()[start:] and "MEDIA_PART_AUTH index=2" not in lines(),"Seek must be before new fragment"
            start=len(lines());click(playx,controly);wait(r"^MEDIA_DOM_EVENT playing$",start);wait(r"^AUDIO_WRITE ",start)
            stall=wait(r"^MEDIA_CLOCK_WAIT pos=(\d+) ticks=(\d+)$",start)
            wpos,wtick=map(int,stall.groups());assert wtick<=first_ticks and wtick>=first_ticks-1
            wait(r"^MEDIA_DOM_EVENT waiting$",start)
            quiet=len(lines());time.sleep(.25);assert "AUDIO_WRITE " not in lines()[quiet:]
            pixels+=screenshot("progressive-audio-waiting")
            assert "MEDIA_FEED_FINAL" not in lines()
            wait(r"^MEDIA_CLOCK_RESUME pos=\d+ ticks=\d+$",quiet)
            wait(r"^MEDIA_FEED_FINAL video_frames=0 pcm_ticks=\d+")
            end=wait(r"^STATE action=snapshot state=ended pos=(\d+) virtual_audio_tick=(\d+) index=-1$")
            duration,etick=map(int,end.groups());wait(r"^MEDIA_DOM_EVENT ended$")
            pixels+=screenshot("progressive-audio-ended")
            xdo("key","ctrl+w");wait(r"^AUDIO_DEVICE_CLOSED accepted_frames=\d+ pcm_owner=0 retained_pcm_bytes=0$");wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$")
            xdo("key","ctrl+q");assert p.wait(timeout=6)==0
            s=lines();ref=Path("ref.f32").read_bytes()
            assert Path("decoded.yuv").stat().st_size==0 and Path("decoded.bgra").stat().st_size==0
            assert Path("decoded.f32").read_bytes()==ref
            assert Path("audio-consumed.f32").read_bytes()==ref[:ptick*4]+ref[stick*4:etick*4]
            total=0;cursor=0;seek_rows=0
            for line in s.splitlines():
                jump=re.match(r"AUDIO_CURSOR action=seek start=(\d+) device_total=(\d+)",line)
                if jump:
                    cursor,accepted=map(int,jump.groups());assert cursor==stick and total==accepted==ptick;seek_rows+=1
                row=re.match(r"AUDIO_WRITE from=(\d+) to=(\d+) accepted=(\d+) device_total=(\d+)",line)
                if row:
                    lo,hi,n,cum=map(int,row.groups());assert lo==cursor and n==hi-lo and cum==total+n;cursor=hi;total=cum
            assert seek_rows==1 and total==ptick+etick-stick and cursor==etick
            receipts=re.findall(r"^MEDIA_FEED_RECEIPT fragment=(\d+) final=(\d+) bytes=(\d+) retained_encoded=0 video_frames=0 pcm_ticks=(\d+) retained_rgb=0",s,re.M)
            assert len(receipts)>=2 and receipts[-1][1]=="1" and all(x[1]=="0" for x in receipts[:-1])
            assert re.search(r"^TRACK handler=soun packets=\d+ decoded=\d+ timebase=44100 decoder=aac$",s,re.M)
            assert "handler=vide" not in s and "MEDIA_DOM_FRAME index=0" not in s
            for path in Path("evidence").glob("frame-*.json"):assert not any(x.get("op")=="image" for x in json.loads(path.read_text())),path
            report={"actualHtmlAudio":True,"noVideoFrames":True,"physicalPauseAndBufferedSeekBeforeFinal":True,"exactGtkControlPixels":pixels,"decodedPcmTicks":len(ref)//4,"acceptedPcmTicks":total,"firstBufferTicks":first_ticks,"pausePositionUs":pos,"seekPositionUs":spos,"seekTick":stick,"durationUs":duration,"endTick":etick,"firstWaitTick":wtick,"waits":s.count("MEDIA_CLOCK_WAIT "),"resumes":s.count("MEDIA_CLOCK_RESUME "),"fragmentReceipts":receipts,"pcmExact":True,"pcmSha256":hashlib.sha256(Path("audio-consumed.f32").read_bytes()).hexdigest(),"hardwareOutput":False}
            assert report["waits"]>=1 and report["resumes"]>=1
            Path("report.json").write_text(json.dumps(report,indent=2)+"\n")
            print("PROGRESSIVE_NATIVE_AUDIO_OK "+json.dumps(report))
    finally:
        if p.poll() is None:
            p.terminate()
            try:p.wait(timeout=3)
            except subprocess.TimeoutExpired:p.kill();p.wait()
        print(lines())
