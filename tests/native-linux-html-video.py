"""Actual shared MediaController HTML video and Linux recorder/Cairo pixels."""
import hashlib,json,os,re,struct,subprocess,time
from pathlib import Path
from PIL import Image
log=Path("native-html-video.log")
gain_test=os.environ.get("AURORA_MEDIA_GAIN_TEST")=="1"
audio_only=os.environ.get("AURORA_MEDIA_AUDIO_ONLY")=="1"
fragment_mode=os.environ.get("AURORA_MEDIA_FRAGMENT_TEST")=="1"
http_mode=os.environ.get("AURORA_MEDIA_HTTP_TEST")=="1" or fragment_mode
expected_requests=int(os.environ.get("AURORA_MEDIA_FRAGMENT_REQUESTS","2")) if http_mode else 0
with log.open("w") as output:
    p=subprocess.Popen(["./aurora-browser-media-test" if audio_only else "../aurora-browser-media-test","../aurora-engine.js","--media-audio-fixture" if audio_only else ("--media-fragment-fixture" if fragment_mode else ("--media-http-fixture" if http_mode else "--media-dom-fixture")),"--evidence-dir","evidence"],stdout=output,stderr=subprocess.STDOUT,env={**os.environ,"AURORA_LINUX_MEDIA_LAB":"1"})
    def lines():return log.read_text(errors="replace")
    def wait(regex,start=0,limit=12):
        until=time.monotonic()+limit
        while time.monotonic()<until:
            s=lines();m=re.search(regex,s[start:],re.M)
            if m:return m
            if p.poll() is not None:raise AssertionError(f"browser exited {p.returncode}:\n{s}")
            time.sleep(.025)
        raise AssertionError(f"missing {regex}:\n{lines()}")
    def xdo(*args):return subprocess.check_output(["xdotool",*map(str,args)],text=True).strip()
    def click(x,y):xdo("mousemove","--window",wid,x,y,"click",1)
    def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    def image_command():
        for path in sorted(Path("evidence").glob("frame-*.json"),reverse=True):
            try:data=json.loads(path.read_text())
            except (ValueError,OSError):continue
            if audio_only:
                assert not any(x.get("op")=="image" for x in data),"Audio-only must not generate a video image command"
                play=[x for x in data if x.get("op")=="text" and x.get("text") in ("▶","Ⅱ")]
                if play:
                    cmd=play[-1];return {"x":cmd["x"]-8,"y":cmd["y"]-20,"width":288,"height":40,"imageId":None},path
            found=[x for x in data if x.get("op")=="image" and x.get("imageId")=="aurora-native-media-fixture"]
            if found:return found[-1],path
        return None
    try:
        wait(r"^MEDIA_DOM_STATIC_DOCUMENT no_network=1")
        wait(r"^MEDIA_DOM_NATIVE_OWNER_OPEN$")
        if fragment_mode:wait(r"^MEDIA_FEED_FINAL video_frames=30 pcm_ticks=134144")
        elif http_mode:wait(r"^MEDIA_HTTP_RECEIPT status=200 redirects=1 attempts=2 bytes=\d+ transport_us=\d+")
        if not audio_only:wait(r"^MEDIA_DOM_FRAME index=0 ")
        area=wait(r"^AREA (\d+) (\d+) (\d+) (\d+)$")
        ax,ay,aw,ah=map(int,area.groups())
        target="http://127.0.0.1:4187/fixture.html" if http_mode else "https://aurora-media.invalid/fixture.html"
        wait(r"^FRAME \d+ action=\w+ url="+re.escape(target)+r" .* requests="+str(expected_requests)+" images="+("0" if audio_only else "1"))
        t=time.monotonic()+6
        while image_command() is None:
            if time.monotonic()>t:raise AssertionError("No actual media image display command")
            time.sleep(.02)
        cmd,path=image_command()
        vx,vy,vw,vh=[int(cmd[k]) for k in ("x","y","width","height")]
        assert vw==288 and vh==(40 if audio_only else 192),cmd
        wid=xdo("search","--onlyvisible","--name","^Aurora.*Native HTML "+("audio" if audio_only else "video")+" fixture").splitlines()[0]
        xdo("windowfocus",wid)
        raw=Path("decoded.bgra").read_bytes()
        assert len(raw)==(0 if audio_only else 737280)
        if audio_only:assert Path("decoded.yuv").stat().st_size==0
        else:assert Path("decoded.yuv").read_bytes()==Path("ref.yuv").read_bytes()
        assert Path("decoded.f32").read_bytes()==Path("ref.f32").read_bytes()
        def screenshot(name,index):
            geom=dict(line.split("=",1) for line in xdo("getwindowgeometry","--shell",wid).splitlines() if "=" in line)
            wx,wy,ww,wh=(int(geom[k]) for k in ("X","Y","WIDTH","HEIGHT"))
            frame=raw[index*96*64*4:(index+1)*96*64*4]
            deadline=time.monotonic()+3
            if audio_only:
                # The independently decoded PCM is the acoustic reference.
                # Compare real GTK control pixels to latest actual native Cairo
                # output (not a video frame); ensure no image command at all.
                while True:
                    latest=image_command()
                    assert latest
                    ref_path=latest[1].with_suffix(".png")
                    with Image.open(ref_path) as ref:expected=ref.convert("RGB").crop((vx,vy,vx+vw,vy+vh))
                    subprocess.run(["import","-window","root",name+"-root.png"],check=True)
                    with Image.open(name+"-root.png") as r:img=r.convert("RGB").crop((wx,wy,wx+ww,wy+wh))
                    img.save(name+".png")
                    actual=img.crop((ax+vx,ay+vy,ax+vx+vw,ay+vy+vh))
                    if actual.tobytes()==expected.tobytes():return vw*vh
                    if time.monotonic()>=deadline:raise AssertionError("Actual audio controls differ from native Cairo frame")
                    time.sleep(.05)
            while True:
                subprocess.run(["import","-window","root",name+"-root.png"],check=True)
                with Image.open(name+"-root.png") as r:
                    img=r.convert("RGB").crop((wx,wy,wx+ww,wy+wh))
                img.save(name+".png")
                probes=[];bad=[]
                # Shared HTML controls occupy the bottom 40 CSS px.
                for y in range(2,44,3):
                    for x in range(2,94,3):
                        i=(y*96+x)*4;expected=(frame[i+2],frame[i+1],frame[i])
                        got=img.getpixel((ax+vx+x*3+1,ay+vy+y*3+1))
                        probes.append(got)
                        if got!=expected:bad.append((x,y,got,expected))
                if not bad:return len(probes)
                if time.monotonic()>=deadline:raise AssertionError((name,index,len(bad),bad[:5],cmd,geom))
                time.sleep(.05)
        pixels=screenshot("html-initial",0)
        playx,controly=ax+vx+14,ay+vy+vh-18
        start=len(lines());click(playx,controly)
        wait(r"^MEDIA_DOM_EVENT play$",start);wait(r"^MEDIA_DOM_EVENT playing$",start)
        if audio_only:wait(r"^AUDIO_WRITE ",start);time.sleep(.35)
        else:wait(r"^MEDIA_DOM_FRAME index=[3-9] ",start)
        if gain_test:
            start=len(lines());click(ax+vx+vw-20,controly)
            wait(r"^AUDIO_GAIN volume_ppm=1000000 muted=1 ",start)
            wait(r"^MEDIA_DOM_EVENT volumechange$",start)
            wait(r"^AUDIO_WRITE ",start);time.sleep(.18)
            start=len(lines());click(ax+vx+vw-96+25,controly)
            wait(r"^AUDIO_GAIN volume_ppm=500000 muted=1 ",start)
            wait(r"^AUDIO_GAIN volume_ppm=500000 muted=0 ",start)
            wait(r"^MEDIA_DOM_EVENT volumechange$[\s\S]*^MEDIA_DOM_EVENT volumechange$",start)
            wait(r"^AUDIO_WRITE ",start);time.sleep(.20)
        start=len(lines());click(playx,controly)
        pause=wait(r"^STATE action=pause state=paused pos=(\d+) virtual_audio_tick=(\d+) index=(-?\d+)",start)
        pos,ptick,pidx=map(int,pause.groups())
        wait(r"^MEDIA_DOM_EVENT pause$",start);pixels+=screenshot("html-paused",pidx)
        quiet=len(lines());time.sleep(.3);assert "AUDIO_WRITE " not in lines()[quiet:]
        if gain_test:
            start=len(lines());click(ax+vx+vw-46,controly)
            wait(r"^AUDIO_GAIN volume_ppm=1000000 muted=0 ",start)
            wait(r"^MEDIA_DOM_EVENT volumechange$",start)
            assert "AUDIO_WRITE " not in lines()[start:],"paused gain emitted audio"
        start=len(lines());click(ax+vx+98,controly)
        seek=wait(r"^STATE action=seek state=paused pos=(\d+) virtual_audio_tick=(\d+) index=(-?\d+)",start)
        spos,stick,sidx=map(int,seek.groups());assert 1100000<spos<1400000
        wait(r"^MEDIA_DOM_EVENT seeking$",start);wait(r"^MEDIA_DOM_EVENT seeked$",start)
        pixels+=screenshot("html-seek",sidx)
        assert "AUDIO_WRITE " not in lines()[start:]
        start=len(lines());click(playx,controly)
        end=wait(r"^STATE action=snapshot state=ended pos=(\d+) virtual_audio_tick=(\d+) index=(-?\d+)",start)
        duration,etick,eidx=map(int,end.groups());assert eidx==(-1 if audio_only else 29)
        wait(r"^MEDIA_DOM_EVENT ended$",start)
        pixels+=screenshot("html-ended",eidx)
        start=len(lines());click(playx,controly)
        wait(r"^STATE action=play state=playing pos=\d+ virtual_audio_tick=\d+ index="+("-1" if audio_only else "0"),start)
        if audio_only:wait(r"^AUDIO_WRITE ",start);time.sleep(.12)
        else:wait(r"^MEDIA_DOM_FRAME index=1 ",start)
        # Closing the real document tab cancels the worker-owned backend.
        xdo("key","ctrl+w")
        wait(r"^TAB_CLOSED id=1 count=1",start)
        wait(r"^CLOSED cancelled=0 timer=0 retained=0 runtime_freed=1$")
        assert p.poll() is None
        xdo("key","ctrl+q");assert p.wait(timeout=6)==0
        s=lines();accepted=bytearray();pcm=Path("ref.f32").read_bytes();total=0
        volume=1000000;muted=False;mix_counts={"unity":0,"mute":0,"half":0}
        for line in s.splitlines():
            gain=re.match(r"AUDIO_GAIN volume_ppm=(\d+) muted=(\d+) cursor=(\d+) device_total=(\d+)",line)
            if gain:
                volume,muted,cursor,receipt_total=map(int,gain.groups());assert receipt_total==total
            row=re.match(r"AUDIO_WRITE from=(\d+) to=(\d+) accepted=(\d+) device_total=(\d+)",line)
            if row:
                lo,hi,n,cum=map(int,row.groups());assert hi-lo==n and total+n==cum
                if muted:accepted+=bytes(n*4);mix_counts["mute"]+=n
                elif volume==1000000:accepted+=pcm[lo*4:hi*4];mix_counts["unity"]+=n
                else:
                    accepted+=b"".join(struct.pack("<f",v[0]*(volume/1e6)) for v in struct.iter_unpack("<f",pcm[lo*4:hi*4]))
                    if volume==500000:mix_counts["half"]+=n
                total=cum
        if gain_test:assert mix_counts["mute"]>3000 and mix_counts["half"]>3000 and mix_counts["unity"]>3000,mix_counts
        assert total>50000 and Path("audio-consumed.f32").read_bytes()==accepted
        assert re.search(rf"^AUDIO_DEVICE_CLOSED accepted_frames={total} pcm_owner=0 retained_pcm_bytes=0$",s,re.M)
        requests=[int(v) for v in re.findall(r"^FRAME .* requests=(\d+)",s,re.M)]
        assert requests and max(requests)==expected_requests
        report={"actualHtmlVideo":not audio_only,"actualHtmlAudio":audio_only,"sharedMediaController":True,"displayListImageId":cmd["imageId"],"exactGtkPixels":pixels,"videoFrames":0 if audio_only else 30,"decodedPcmTicks":Path("decoded.f32").stat().st_size//4,"audioDeviceFramesAccepted":total,"actualPcmExact":True,"audioSha256":sha("audio-consumed.f32"),"pauseUs":pos,"seekUs":spos,"durationUs":duration,"domEvents":re.findall(r"^MEDIA_DOM_EVENT (\w+)$",s,re.M),"networkRequests":max(requests),"finiteHttpFixture":http_mode,"httpRedirect":http_mode and not fragment_mode,"incrementalNativeDecode":fragment_mode,"progressivePlayback":False,"tabCloseReleasedOwner":True,"hardwareOutput":False,"gainControlTest":gain_test,"mixFrames":mix_counts,"unsupported":["rate change","arbitrary media","remote streaming"]}
        if fragment_mode:
            receipts=re.findall(r"^MEDIA_FEED_RECEIPT fragment=(\d+) final=(\d+) bytes=(\d+) retained_encoded=0 video_frames=(\d+) pcm_ticks=(\d+) retained_rgb=(\d+)",s,re.M)
            rows=[list(map(int,row)) for row in receipts]
            assert len(rows)>=2 and rows[-1][1]==1 and rows[0][1]==0 and rows[0][3]>0 and rows[0][4]>0
            assert all(row[1]==0 for row in rows[:-1]) and all(row[3]<=48 and row[5]<=48*96*64*4 for row in rows)
            assert s.index("MEDIA_FEED_RECEIPT fragment=0")<s.index("MEDIA_PART_AUTH index=2")
            assert s.index("MEDIA_FEED_FINAL")<s.index("MEDIA_DOM_NATIVE_OWNER_OPEN")
            report["incrementalReceipts"]=rows
        Path("report.json").write_text(json.dumps(report,indent=2)+"\n")
        print("AURORA_NATIVE_HTML_VIDEO_OK "+json.dumps(report))
    finally:
        if p.poll() is None:
            p.terminate()
            try:p.wait(timeout=3)
            except subprocess.TimeoutExpired:p.kill();p.wait()
        print(lines())
