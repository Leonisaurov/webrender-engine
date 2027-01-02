"""Refused media transfer stays in browser without allocating a decoder."""
import os,re,subprocess,time
from pathlib import Path
fragment=os.environ.get("AURORA_MEDIA_FRAGMENT_TEST")=="1"
with open("native-http-negative.log","w") as out:
    p=subprocess.Popen(["../aurora-browser-media-test" if fragment else "../../aurora-browser-media-test","../../aurora-engine.js","--media-fragment-fixture" if fragment else "--media-http-fixture","--evidence-dir","evidence"],
       stdout=out,stderr=subprocess.STDOUT,env={**os.environ,"AURORA_LINUX_MEDIA_LAB":"1"})
    try:
        limit=time.monotonic()+12
        while time.monotonic()<limit:
            log=Path("native-http-negative.log").read_text(errors="replace")
            if ("MEDIA_FRAGMENT_REFUSED" if fragment else "MEDIA_HTTP_REFUSED") in log:break
            if p.poll() is not None:raise AssertionError(log)
            time.sleep(.03)
        else:raise AssertionError(log)
        assert "MEDIA_DOM_NATIVE_OWNER_OPEN" not in log and "AUDIO_DEVICE_OPEN" not in log
        assert not Path("audio-consumed.f32").exists()
        if fragment:assert "MEDIA_FEED_CANCEL before_final=1 decoder_owners=0" in log and Path("decoded.f32").stat().st_size>0
        else:assert not Path("decoded.f32").exists()
        wid=subprocess.check_output(["xdotool","search","--onlyvisible","--name","^Aurora"],text=True).splitlines()[0]
        subprocess.run(["xdotool","windowfocus",wid,"key","ctrl+q"],check=True)
        assert p.wait(timeout=6)==0
        print("MEDIA_HTTP_NEGATIVE_OK "+log,flush=True)
    finally:
        if p.poll() is None:p.terminate();p.wait(timeout=5)
