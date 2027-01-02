"""Physical XTest GTK controls, actual decoded bytes and screen paint evidence."""
import hashlib, json, os, re, subprocess, time
from pathlib import Path
from PIL import Image

root = Path.cwd()
audio_test = os.environ.get("AURORA_MEDIA_AUDIO_TEST_MODE") == "1"
browser_test = os.environ.get("AURORA_MEDIA_BROWSER_TEST_MODE") == "1"
log = root / "native-gtk.log"
with log.open("w") as output:
    proc = subprocess.Popen(
        (["./aurora-browser-media-test","aurora-engine.js","--media-fixture","--evidence-dir","browser-evidence"] if browser_test else ["./build/aurora-native-media-lab"]), stdout=output,
        stderr=subprocess.STDOUT, env={**os.environ, "AURORA_LINUX_MEDIA_LAB": "1",
            "AURORA_LINUX_MEDIA_AUDIO_TEST": "1" if audio_test else "0"}
    )
    def lines():
        return log.read_text(errors="replace")
    def wait(pattern, start=0, limit=8):
        deadline = time.monotonic() + limit
        while time.monotonic() < deadline:
            text = lines()
            m = re.search(pattern, text[start:], re.MULTILINE)
            if m:
                return m
            if proc.poll() is not None:
                raise AssertionError(f"native process exited early ({proc.returncode}):\n{text}")
            time.sleep(.02)
        raise AssertionError(f"missing {pattern!r} from {start}:\n{lines()}")
    def xdo(*args):
        return subprocess.check_output(["xdotool", *map(str,args)], text=True).strip()
    def click(x,y):
        xdo("mousemove", "--window", wid, x+host_x, y+host_y, "click", 1)
    def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    def record_pss():
        path=Path(f"/proc/{proc.pid}/smaps_rollup")
        text=path.read_text()
        return int(re.search(r"^Pss:\s+(\d+)\s+kB", text, re.MULTILINE)[1])
    try:
        wait(r"^READY native_gtk=1 physical_audio_sink=0 finite_window=1$")
        if audio_test:
            wait(r"^AUDIO_DEVICE_OPEN backend=alsa-file-null physical=0 rate=44100 channels=1 format=FLOAT_LE$")
        else:
            assert not Path("audio-consumed.f32").exists()
        wait(r"^DRAW index=0 ")
        wid=xdo("search","--onlyvisible","--name","^Aurora" if browser_test else "^Aurora Native Media Lab$").splitlines()[0]
        host_x=host_y=0
        if browser_test:
            assert "MEDIA_HOST_ATTACHED actual_browser_tab=1 dom_binding=0" in lines()
            bounds=wait(r"^MEDIA_HOST_BOUNDS (\d+) (\d+) 288 192$")
            host_x,host_y=map(int,bounds.groups())
        m=wait(r"^DECODED video_frames=(\d+) pcm_ticks=(\d+) retained_rgb_bytes=(\d+) duration_us=(\d+) encoded_bytes=(\d+)$")
        frame_count,pcm_ticks,retained,duration,encoded=map(int,m.groups())
        assert 20 <= frame_count <= 48 and pcm_ticks>100000 and retained==frame_count*96*64*4
        raw=Path("decoded.bgra").read_bytes()
        assert len(raw)==retained
        pss_start=record_pss()
        # Native libavcodec receives exactly the shared parser's packets and
        # independent FFmpeg CLI demux/decode supplies the reference bytes.
        assert Path("decoded.yuv").read_bytes()==Path("ref.yuv").read_bytes(),"decoded YUV differs from independent reference"
        assert Path("decoded.f32").read_bytes()==Path("ref.f32").read_bytes(),"decoded PCM differs from independent reference"
        assert Path("decoded.f32").stat().st_size == 4*pcm_ticks
        def screenshot(name,index):
            # Observe pixels from the actual X server root, crop only to the
            # reported mapped native window geometry, and require matching
            # decoded pixels. GTK draw callback can precede frame presentation.
            geometry=dict(line.split("=",1) for line in
                          xdo("getwindowgeometry","--shell",wid).splitlines() if "=" in line)
            wx,wy,ww,wh=(int(geometry[k]) for k in ("X","Y","WIDTH","HEIGHT"))
            assert ww>=384 and wh>=280,(wx,wy,ww,wh)
            frame=raw[index*96*64*4:(index+1)*96*64*4]
            deadline=time.monotonic()+3
            root_name=name.replace(".png","-root.png")
            while True:
                subprocess.run(["import","-window","root",root_name],check=True)
                with Image.open(root_name) as root_img:
                    img=root_img.convert("RGB").crop((wx,wy,wx+ww,wy+wh))
                img.save(name)
                mismatches=[];checked=0
                for y in range(1,63,3):
                    for x in range(1,95,3):
                        off=(y*96+x)*4
                        expected=(frame[off+2],frame[off+1],frame[off])
                        got=img.getpixel((host_x+x*3+1,host_y+y*3+1))
                        if got!=expected:mismatches.append((x,y,got,expected))
                        checked+=1
                if not mismatches:return checked
                if time.monotonic()>=deadline:
                    raise AssertionError((name,index,"screen pixels differ",len(mismatches),mismatches[:5],geometry))
                time.sleep(.05)
        pixels=screenshot("gtk-initial.png",0)
        start=len(lines()); click(42,220)
        wait(r"^STATE action=play state=playing ",start)
        wait(r"^DRAW index=[3-9]\d? ",start)
        start=len(lines()); click(142,220)
        paused=wait(r"^STATE action=pause state=paused pos=(\d+) virtual_audio_tick=(\d+) index=(\d+)",start)
        paused_pos,paused_tick,paused_idx=map(int,paused.groups())
        assert 0<paused_pos<duration
        time.sleep(.12)
        pause_start=len(lines())
        pixels+=screenshot("gtk-paused.png",paused_idx)
        time.sleep(.30)
        assert not re.search(r"^DRAW ",lines()[pause_start:],re.M),"draw advanced while physically paused"
        assert not re.search(r"^AUDIO_WRITE ",lines()[pause_start:],re.M),"PCM advanced while physically paused"
        start=len(lines()); click(234,220)
        seek=wait(r"^STATE action=seek state=paused pos=1250000 virtual_audio_tick=55125 index=(\d+)",start)
        seek_idx=int(seek[1]);wait(rf"^DRAW index={seek_idx} ",start)
        pixels+=screenshot("gtk-seek.png",seek_idx)
        if audio_test:
            assert not re.search(r"^AUDIO_WRITE ",lines()[start:],re.M),"paused seek submitted audio"
        start=len(lines());click(42,220)
        resumed=wait(r"^STATE action=play state=playing pos=(\d+) ",start)
        assert 1250000 <= int(resumed[1]) < 1260000
        ended=wait(r"^STATE action=snapshot state=ended pos=(\d+) virtual_audio_tick=(\d+) index=(\d+)",start)
        end_pos,end_tick,end_index=map(int,ended.groups())
        assert end_pos==duration and end_tick<=pcm_ticks
        assert end_index==frame_count-1
        pixels+=screenshot("gtk-ended.png",end_index)
        pss_end=record_pss()
        start=len(lines());click(42,220)
        wait(r"^STATE action=play state=playing pos=[0-9]+ virtual_audio_tick=[0-9]+ index=0",start)
        wait(r"^DRAW index=0 ",start)
        wait(r"^DRAW index=1 ",start)
        start=len(lines());click(334,220)
        wait(r"^STATE action=dispose state=disposed ",start)
        # Actual close cancels timer and frees held decoded frames/runtime.
        if browser_test:
            wait(r"^CLOSED cancelled=1 timer=0 retained=0 runtime_freed=1$")
            assert proc.poll() is None,"cancel must close only the media pane, not the browser"
            xdo("windowfocus",wid)
            start=len(lines());xdo("key","ctrl+t");wait(r"^TAB_CREATED id=2 count=2",start)
            start=len(lines());xdo("key","ctrl+w");wait(r"^TAB_CLOSED id=2 count=1",start)
            assert not re.search(r"^AUDIO_WRITE ",lines()[start:],re.M)
            xdo("key","ctrl+q")
        assert proc.wait(timeout=5)==0
        assert "CLOSED cancelled=1 timer=0 retained=0 runtime_freed=1" in lines()
        report={
          "scope":"isolated finite local Linux GTK lab; no physical audio output",
          "videoFrames":frame_count,"pcmTicksDecoded":pcm_ticks,
          "decodedYuvSha256":sha("decoded.yuv"),"referenceYuvSha256":sha("ref.yuv"),
          "decodedPcmSha256":sha("decoded.f32"),"referencePcmSha256":sha("ref.f32"),
          "exactGtkPixels":pixels,"durationUs":duration,"endVirtualAudioTick":end_tick,
          "pausePositionUs":paused_pos,"pauseVirtualAudioTick":paused_tick,"seekFrame":seek_idx,
          "retainedRgbBytes":retained,"encodedBytes":encoded,
          "wholeProcessPssKiB":[pss_start,pss_end],
          "nativePlayPauseSeekEosReplayCancel":True,"timerSourcesAfterClose":0,
          "disabledAndAlteredRefused":True,
        }
        if audio_test:
            pcm=Path("ref.f32").read_bytes()
            accepted=bytearray()
            cursor=0;total=0;last_host=0
            receipts=[];resets=[];segments=[];segment_start=0
            paused_observed=False;ended_observed=False;disposed_observed=False
            write_re=re.compile(r"^AUDIO_WRITE from=(\d+) to=(\d+) accepted=(\d+) device_total=(\d+) delay=(-?\d+) available=(\d+) host_us=(\d+)$")
            reset_re=re.compile(r"^AUDIO_CURSOR action=(seek|play) start=(\d+) device_total=(\d+)$")
            state_re=re.compile(r"^STATE action=(\w+) state=(\w+) pos=(\d+) virtual_audio_tick=(\d+) index=(\d+)$")
            for line in lines().splitlines():
                m=write_re.fullmatch(line)
                if m:
                    lo,hi,n,cumulative,delay,avail,host=map(int,m.groups())
                    assert lo==cursor and 0<=lo<hi<=pcm_ticks
                    assert n==hi-lo and cumulative==total+n and host>=last_host
                    accepted+=pcm[4*lo:4*hi];cursor=hi;total=cumulative;last_host=host
                    receipts.append({"from":lo,"to":hi,"accepted":n,"delay":delay,"available":avail,"hostUs":host})
                m=reset_re.fullmatch(line)
                if m:
                    action,start,cumulative=m.groups();start=int(start);cumulative=int(cumulative)
                    assert cumulative==total
                    segments.append([segment_start,cursor]);segment_start=cursor=start
                    resets.append([action,start])
                m=state_re.fullmatch(line)
                if m:
                    action,state,pos,tick,index=m.groups();tick=int(tick)
                    if action=="pause" and state=="paused":
                        assert cursor==tick==paused_tick;paused_observed=True
                    if action=="seek" and state=="paused":
                        assert cursor==tick==55125
                    if state=="ended":
                        assert cursor==tick==end_tick;ended_observed=True
                    if state=="disposed":
                        assert cursor==tick;disposed_observed=True
            segments.append([segment_start,cursor])
            assert paused_observed and ended_observed and disposed_observed
            assert resets==[["seek",55125],["play",0]],resets
            assert segments[:2]==[[0,paused_tick],[55125,end_tick]],segments
            assert segments[2][0]==0 and segments[2][1]>0,segments
            assert receipts and total==sum(hi-lo for lo,hi in segments)
            closed=re.search(r"^AUDIO_DEVICE_CLOSED accepted_frames=(\d+) pcm_owner=0 retained_pcm_bytes=0$",lines(),re.M)
            assert closed and int(closed[1])==total
            actual=Path("audio-consumed.f32").read_bytes()
            assert len(actual)==4*total and actual==accepted,("ALSA file PCM differs",len(actual),4*total)
            assert total>55000
            Path("audio-expected.f32").write_bytes(accepted)
            Path("audio-receipts.json").write_text(json.dumps(receipts,indent=2)+"\n")
            report.update({
                "scope":"isolated native GTK lab with actual ALSA file PCM / null slave; no speaker or hardware audio clock",
                "audioDevice":"ALSA file PCM with null slave, exact F32_LE mono 44100 Hz",
                "audioPacingClock":"same portable monotonic playback clock; null device has no hardware clock",
                "audioDeviceFramesAccepted":total,"audioDeviceWriteBatches":len(receipts),
                "audioDeviceDelayFramesRange":[min(x["delay"] for x in receipts),max(x["delay"] for x in receipts)],
                "audioDeviceAvailableFramesRange":[min(x["available"] for x in receipts),max(x["available"] for x in receipts)],
                "audioSegmentsFromReferenceTicks":segments,"audioDevicePCMExact":True,
                "audioDeviceSha256":sha("audio-consumed.f32"),"expectedDeviceSha256":sha("audio-expected.f32"),
                "audioNoWritesWhilePaused":True,"audioDeviceClosed":True,
            })
        if browser_test:
            report.update({"scope":"actual Linux browser native tab host fixture; not DOM MediaElement, no remote playback or hardware audio",
                           "browserContinuedAfterCancel":True,"hostWidgetOffset":[host_x,host_y],"browserTabLifecycleAfterCancel":True})
        Path("report.json").write_text(json.dumps(report,indent=2)+"\n")
        print("AURORA_NATIVE_MEDIA_LAB_OK "+json.dumps(report))
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:proc.wait(timeout=3)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
        print(lines())
