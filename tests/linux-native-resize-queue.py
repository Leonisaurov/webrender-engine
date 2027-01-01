"""Actual GTK resize storm, matched exact L11 and native-only queue candidate."""
import json,os,re,subprocess,sys,threading,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image,ImageChops
base,candidate,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:5]);out.mkdir(parents=True,exist_ok=True)
basebundle=Path(sys.argv[5]).resolve() if len(sys.argv)>5 else bundle
html=('<!doctype html><html><head><title>Resize stress fixture</title><style>body{margin:0;background:#172337;color:white;font-family:sans-serif}p{margin:2px 8px}input{position:fixed;right:14px;bottom:12px;width:94px;height:29px;background:white;color:black;border:1px solid black;padding:2px;box-sizing:border-box}</style></head><body>'+''.join(f'<p style="font-size:{10+i%12}px">Document line {i:03d}: native viewport across the resize storm</p>' for i in range(88))+'<input id="target" value="edit"></body></html>').encode()
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path!='/fixture':self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type','text/html; charset=UTF-8');self.send_header('Content-Length',str(len(html)));self.end_headers();self.wfile.write(html)
    def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/fixture'
env={**os.environ,'GSK_RENDERER':'cairo','XDG_DATA_HOME':str(out/'data'),'XDG_CONFIG_HOME':str(out/'config')}
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'openbox.log').open('w'),stderr=subprocess.STDOUT,env=env);time.sleep(.5)
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def frame_rows(log):return [(int(x[1]),x[2],x[3]) for x in re.finditer(r'^FRAME (\d+) action=(\S+) .*? size=(\d+x\d+) ',log,re.M)]
def run(binary,label,storm,barrier=False):
    d=out/label;d.mkdir();lp=d/'browser.log'
    p=subprocess.Popen([str(binary),str(basebundle if binary==base else bundle),url,str(d),'--no-update-check'],stdout=lp.open('w'),stderr=subprocess.STDOUT,env=env)
    def log():return lp.read_text(errors='replace')
    def wait(pattern,off=0,timeout=20):
        until=time.monotonic()+timeout
        while time.monotonic()<until:
            m=re.search(pattern,log()[off:],re.M)
            if m:return m
            if p.poll() is not None:raise AssertionError(label+' exited '+log()[-4000:])
            time.sleep(.025)
        raise AssertionError(label+' timeout '+pattern+' '+log()[-5000:])
    try:
        wait(r'^FRAME \d+ action=navigate .*size=640x400')
        wid=xd('search','--name','^Aurora — Resize stress fixture$').splitlines()[-1]
        xd('windowactivate','--sync',wid);xd('mousemove','--window',wid,300,200)
        off=len(log());start=time.monotonic()
        # Synchronous WM geometry acknowledgements, spaced so GTK sees real
        # successive allocations while the worker performs expensive layout.
        if storm:
            for i in range(76):
                xd('windowsize','--sync',wid,650+i%50*3,420+i%29*3);time.sleep(.018)
        xd('windowsize','--sync',wid,910,570)
        # A final unique size; baseline may drop it after queue saturation.
        # Candidate must apply it and drain. Allow baseline full old queue.
        last_change=time.monotonic();count=0;deadline=time.monotonic()+70
        while time.monotonic()<deadline:
            rows=frame_rows(log()[off:])
            if len(rows)!=count:count=len(rows);last_change=time.monotonic()
            if rows and time.monotonic()-last_change>1.5:break
            if p.poll() is not None:raise AssertionError('browser exited')
            time.sleep(.05)
        else:raise AssertionError(label+' queue did not drain')
        elapsed=time.monotonic()-start;rows=frame_rows(log()[off:]);assert rows,label
        last=rows[-1];resize_frames=[r for r in rows if r[1]=='resize']
        assert resize_frames,label
        final=d/f'frame-{last[0]:03}.png';assert final.exists()
        data={'finalSize':last[2],'resizeFrames':len(resize_frames),'coalesced':log()[off:].count('RESIZE_COALESCED'),'queueBusy':log()[off:].count('Input queue busy'),'elapsedIncludingIdleSeconds':elapsed,'finalFrame':str(final)}
        if barrier:
            assert last[2]=='910x570'
            # Ensure a discrete page interaction is ordered after its geometry
            # and before a later resize. The target is only hit at the first
            # (wide) allocation, not the subsequent smaller allocation.
            off=len(log());xd('windowsize','--sync',wid,850,540)
            wait(r'^RESIZE_(?:QUEUED|COALESCED) id=1 size=850x540$',off)
            xd('mousemove','--window',wid,790,510,'click',1)
            xd('windowsize','--sync',wid,680,410)
            wait(r'^FRAME \d+ action=resize .*size=680x410',off)
            tap=wait(r'^TAB_FRAME id=1 frame=\d+ action=tap .* input=(\{[^\n]+\})$',off);state=json.loads(tap[1]);assert state.get('focusedId')=='target',state
            order=frame_rows(log()[off:]);sizes=[(a,b) for _,a,b in order]
            first=sizes.index(('resize','850x540'));t=next(i for i,x in enumerate(sizes) if x[0]=='tap');small=sizes.index(('resize','680x410'))
            assert first<t<small,sizes
            data['inputBarrier']=True
        return data
    finally:
        if p.poll() is None:p.terminate();p.wait(timeout=10)

try:
    initial=run(base,'baseline-storm',True)
    control=run(base,'baseline-single',False)
    improved=run(candidate,'candidate-storm',True,True)
    print('NATIVE_RESIZE_BURST_RESULT',json.dumps({'old':initial,'control':control,'new':improved}),flush=True)
    assert control['finalSize']==improved['finalSize']=='910x570'
    assert initial['resizeFrames']>=5,'baseline did not receive significant actual allocations'
    assert improved['coalesced']>=8 and improved['resizeFrames'] < initial['resizeFrames']*.6,(initial,improved)
    assert improved['queueBusy']==0
    a,b=(Image.open(x['finalFrame']).convert('RGB') for x in (control,improved))
    assert ImageChops.difference(a,b).getbbox() is None,'final raster differs from exact single-resize baseline'
    (out/'report.json').write_text(json.dumps({'baseline':initial,'control':control,'candidate':improved,'pixels':'exact'},indent=2)+'\n')
    print('NATIVE_RESIZE_BURST_PASS',flush=True)
finally:
    server.shutdown();wm.terminate();wm.wait(timeout=10)
