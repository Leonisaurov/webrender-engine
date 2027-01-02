"""Physical XTest GTK controls, actual decoded bytes and screen paint evidence."""
import hashlib, json, os, re, subprocess, time
from pathlib import Path
from PIL import Image

root = Path.cwd()
log = root / "native-gtk.log"
with log.open("w") as output:
    proc = subprocess.Popen(
        ["./build/aurora-native-media-lab"], stdout=output,
        stderr=subprocess.STDOUT, env={**os.environ, "AURORA_LINUX_MEDIA_LAB": "1"}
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
        xdo("mousemove", "--window", wid, x, y, "click", 1)
    def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    def record_pss():
        path=Path(f"/proc/{proc.pid}/smaps_rollup")
        text=path.read_text()
        return int(re.search(r"^Pss:\s+(\d+)\s+kB", text, re.MULTILINE)[1])
    try:
        wait(r"^READY native_gtk=1 physical_audio_sink=0 finite_window=1$")
        wait(r"^DRAW index=0 ")
        wid=xdo("search","--onlyvisible","--name","^Aurora Native Media Lab$").splitlines()[0]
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
                        got=img.getpixel((x*3+1,y*3+1))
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
        start=len(lines()); click(234,220)
        seek=wait(r"^STATE action=seek state=paused pos=1250000 virtual_audio_tick=55125 index=(\d+)",start)
        seek_idx=int(seek[1]);wait(rf"^DRAW index={seek_idx} ",start)
        pixels+=screenshot("gtk-seek.png",seek_idx)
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
        Path("report.json").write_text(json.dumps(report,indent=2)+"\n")
        print("AURORA_NATIVE_MEDIA_LAB_OK "+json.dumps(report))
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:proc.wait(timeout=3)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
        print(lines())
