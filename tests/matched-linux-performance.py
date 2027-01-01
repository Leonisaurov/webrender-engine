#!/usr/bin/env python3
"""Standalone L7 vs standalone Chrome: matched actual X11 document pixels."""
import os,sys,subprocess,signal,time,threading,tempfile,json,re,statistics,math,hashlib,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit,parse_qs
from PIL import Image,ImageChops
from Xlib import X,display
W,H=640,400
browser,bundle,output=map(Path,sys.argv[1:4]);browser=browser.resolve();bundle=bundle.resolve();output.mkdir(parents=True,exist_ok=True)
chrome=os.environ['CHROMIUM_PATH'];native_version=subprocess.check_output([str(browser),'--version'],text=True).strip()
assert 'source=6d2e60d1d034c2198858fa71a8d454d134476fe4' in native_version,native_version
search=Path('public/target-sites/search-compatibility.html').read_text()
def boxes(n,kind):
    style='display:grid;grid-template-columns:repeat(8,72px);gap:4px' if kind=='grid' else 'display:flex;flex-wrap:wrap;gap:4px'
    return '<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:#fff;color-scheme:light}main{position:absolute;top:48px;left:16px;width:608px;'+style+'}.cell{box-sizing:border-box;width:72px;height:22px;background:#2868ac;border:2px solid #17243b}.cell:nth-child(3n){background:#77b255}</style><main>'+('<div class=cell></div>'*n)+'</main>'
cases={'search-form':search,'flex-48':boxes(48,'flex'),'grid-96':boxes(96,'grid')}
# A unique same-document marker per request, at actual guest corners. Noninteractive
# fixed overlays leave document flow unchanged. Bottom-right marker verifies viewport.
def colors(k):return ((212,(k*19)%173+30,(k*43)%181+30),(19,(k*31)%173+30,(k*71)%181+30))
def html(case,k):
    a,b=colors(k)
    css='<style>html,body{overflow:hidden!important}#bench-origin,#bench-end{position:fixed;width:24px;height:24px;z-index:2147483647;pointer-events:none;border:0;margin:0;padding:0}#bench-origin{top:8px;left:8px;background:rgb(%d,%d,%d)}#bench-end{right:8px;bottom:8px;background:rgb(%d,%d,%d)}</style>'%(*a,*b)
    return (cases[case]+css+'<div id=bench-origin></div><div id=bench-end></div>').encode()
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        u=urlsplit(self.path);case=u.path.strip('/');k=parse_qs(u.query).get('k',[''])[0]
        if case not in cases or not k.isdigit():self.send_error(404);return
        data=html(case,int(k));self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:'+str(server.server_port)
x=display.Display();root=x.screen().root;geo=root.get_geometry();SW,SH=geo.width,geo.height
def screen():
    shot=root.get_image(0,0,SW,SH,X.ZPixmap,0xffffffff)
    return Image.frombytes('RGB',(SW,SH),shot.data,'raw','BGRX')
def locate(im,color):
    # 24×24 solid markers; sample 16px lattice then find exact top-left.
    for yy in range(8,SH,16):
        for xx in range(8,SW,16):
            if im.getpixel((xx,yy))!=color:continue
            a,b=xx,yy
            while a>0 and im.getpixel((a-1,b))==color:a-=1
            while b>0 and im.getpixel((a,b-1))==color:b-=1
            if a+23<SW and b+23<SH and all(im.getpixel(q)==color for q in [(a,b),(a+23,b),(a,b+23),(a+23,b+23)]):return a,b
    return None
def measure_pss(pid):
    # Sum actual proportional memory across process tree; do not count Xvfb or harness.
    processes={}
    for p in Path('/proc').iterdir():
        if not p.name.isdigit():continue
        try:s=(p/'stat').read_text();parts=s[s.rfind(')')+2:].split();processes[int(p.name)]=int(parts[1])
        except (OSError,ValueError,IndexError):pass
    owned={pid}
    while True:
        new={d for d,parent in processes.items() if parent in owned}-owned
        if not new:break
        owned|=new
    pss=[]
    for d in sorted(owned):
        try:
            m=re.search(r'^Pss:\s+(\d+)\s+kB$',Path(f'/proc/{d}/smaps_rollup').read_text(),re.M)
            if m:pss.append((d,int(m[1])))
        except OSError:pass
    assert any(d==pid for d,_ in pss),('missing root PSS',pid)
    return {'pssKiB':sum(v for _,v in pss),'countRead':len(pss),'observedDescendants':len(owned),'perProcessKiB':pss}
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
seq=0;chrome_size=[640,487]
def next_url(case):
    global seq
    seq+=1;return base+'/'+case+'?k='+str(seq),seq
def wait_image(p,k,start,require_size=True,timeout=20):
    a,b=colors(k);deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        if p.poll() is not None:raise RuntimeError('browser exited: '+str(p.returncode))
        im=screen();o=locate(im,a)
        if o:
            end=locate(im,b)
            if end:
                size=(end[0]-o[0]+40,end[1]-o[1]+40)
                if not require_size or size==(W,H):
                    return (time.monotonic()-start)*1000,im.crop((o[0]-8,o[1]-8,o[0]-8+size[0],o[1]-8+size[1])),size
                raise AssertionError(('incorrect visible guest viewport',size))
        time.sleep(.01)
    raise RuntimeError('timed out waiting for both visible content markers')
def start(mode,url,tmp):
    log=open(tmp/'process.log','wb')
    if mode=='aurora':cmd=[str(browser),str(bundle),url,'--no-update-check']
    else:
        cmd=[chrome,'--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--force-device-scale-factor=1','--window-position=0,0','--window-size=%d,%d'%tuple(chrome_size),'--user-data-dir='+str(tmp/'profile'),url]
    t=time.monotonic();p=subprocess.Popen(cmd,stdout=log,stderr=subprocess.STDOUT,start_new_session=True);return p,log,t
def stop(p,log):
    try:os.killpg(p.pid,signal.SIGTERM)
    except ProcessLookupError:pass
    try:p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:os.killpg(p.pid,signal.SIGKILL)
        except ProcessLookupError:pass
        p.wait(timeout=3)
    log.close()
def nav(mode,url,p):
    # Both real GUI address bars; exclude typing, start before actual Enter.
    windows=xd('search','--onlyvisible','--pid',p.pid).splitlines()
    if mode=='aurora':windows=xd('search','--onlyvisible','--name','^Aurora — ').splitlines()
    assert windows,('no actual browser window',mode,p.pid)
    def area(w):
        g=xd('getwindowgeometry',w);m=re.search(r'Geometry: (\d+)x(\d+)',g);return int(m[1])*int(m[2]) if m else 0
    wid=max(windows,key=area)
    xd('windowfocus','--sync',wid);xd('key','ctrl+l');time.sleep(.15)
    xd('key','ctrl+a');xd('key','BackSpace');time.sleep(.10)
    # X11 selection transfers the full URL atomically rather than lossy zero-delay
    # synthetic keys. Both physical address bars receive the same clipboard paste.
    subprocess.run(['xclip','-selection','clipboard','-in'],input=url.encode(),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=3)
    xd('key','ctrl+v');time.sleep(.20)
    # Verify the actual address selection against a distinct sentinel clipboard
    # before Enter; this also prevents accidental search or append navigation.
    subprocess.run(['xclip','-selection','clipboard','-in'],input=b'AURORA_BENCH_SENTINEL',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=3)
    xd('key','ctrl+a');xd('key','ctrl+c');time.sleep(.12)
    actual=subprocess.check_output(['xclip','-selection','clipboard','-out'],timeout=3).decode()
    assert actual==url,('address input mismatch',mode,actual,url)
    xd('key','End');time.sleep(.05)
    t=time.monotonic();xd('key','Return');return t
rows=[];visual=[]
def append(case,mode,state,i,ms,p,size):
    # Fixed short post-frame stabilization, not included in latency.
    time.sleep(.4);mem=measure_pss(p.pid)
    rows.append({'case':case,'mode':mode,'state':state,'rep':i,'visibleMs':ms,'viewport':size,**mem})
try:
    # Calibrate normal Chromium toolbar height by real visible corner markers;
    # no headless/app mode, no CDP readiness asymmetry in actual measurements.
    for attempt in range(4):
        with tempfile.TemporaryDirectory(prefix='aurora-chrome-calibrate-') as td:
            temp=Path(td);url,k=next_url('flex-48');p,log,t=start('chromium',url,temp)
            try:_,_,size=wait_image(p,k,t,require_size=False)
            except:
                screen().save(output/'calibration-screen.png');shutil.copy(temp/'process.log',output/'calibration.log')
                print('CALIBRATION_EXPECTED_COLORS',colors(k),'found',*[locate(screen(),c) for c in colors(k)],flush=True)
                print('CALIBRATION_WINDOW_LIST',xd('search','--onlyvisible','--name','.*'),flush=True)
                raise
            finally:stop(p,log)
            if size==(W,H):break
            chrome_size[0]+=W-size[0];chrome_size[1]+=H-size[1]
    else:raise RuntimeError('failed to calibrate Chromium viewport')
    print('CHROMIUM_WINDOW_CALIBRATED',chrome_size,flush=True)
    for idx,case in enumerate(cases):
        for i in range(6):
            for mode in (['chromium','aurora'] if i%2==0 else ['aurora','chromium']):
                with tempfile.TemporaryDirectory(prefix='aurora-perf-cold-') as td:
                    temp=Path(td);url,k=next_url(case);p,log,t=start(mode,url,temp)
                    try:
                        ms,im,size=wait_image(p,k,t);append(case,mode,'cold',i,ms,p,size)
                        print('COLD',case,mode,i,round(ms,2),rows[-1]['pssKiB'],flush=True)
                    except:
                        shutil.copy(temp/'process.log',output/f'{case}-{mode}-failure.log');screen().save(output/'failure-screen.png');raise
                    finally:stop(p,log)
        results={}
        # Separate warmed process batches, no simultaneous browser or occlusion.
        for mode in (['chromium','aurora'] if idx%2==0 else ['aurora','chromium']):
            with tempfile.TemporaryDirectory(prefix='aurora-perf-warm-') as td:
                temp=Path(td);url,k=next_url(case);p,log,t=start(mode,url,temp)
                try:
                    wait_image(p,k,t)
                    for i in range(-3,20):
                        url,k=next_url(case);t=nav(mode,url,p);ms,im,size=wait_image(p,k,t)
                        if i>=0:
                            append(case,mode,'warm',i,ms,p,size);print('WARM',case,mode,i,round(ms,2),rows[-1]['pssKiB'],flush=True)
                    # Exclude measurement corner overlays (vary by request) from visual
                    # comparison, retain full unaltered actual screenshot in artifact.
                    im.save(output/f'{case}-{mode}.png');results[mode]=im
                except:
                    shutil.copy(temp/'process.log',output/f'{case}-{mode}-failure.log');screen().save(output/'failure-screen.png');raise
                finally:stop(p,log)
        n,a=results['chromium'],results['aurora'];assert n.size==a.size==(W,H)
        exact=changed=total=0
        for i,(p,q) in enumerate(zip(n.getdata(),a.getdata())):
            xx,yy=i%W,i//W
            if (8<=xx<32 and 8<=yy<32) or (W-32<=xx<W-8 and H-32<=yy<H-8):continue
            total+=1;delta=max(abs(v-w) for v,w in zip(p,q));exact+=delta==0;changed+=delta>16
        visual.append({'case':case,'pixelsExcludingMarkers':total,'exact':exact,'changedOver16':changed,'changedOver16Percent':100*changed/total})
    def stats(a):
        a=sorted(a);return {'n':len(a),'median':statistics.median(a),'p95':a[math.ceil(.95*len(a))-1],'min':a[0],'max':a[-1]}
    summary=[]
    for case in cases:
        for state in ('cold','warm'):
            for mode in ('chromium','aurora'):
                group=[r for r in rows if (r['case'],r['state'],r['mode'])==(case,state,mode)]
                summary.append({'case':case,'state':state,'mode':mode,'visibleMs':stats([r['visibleMs'] for r in group]),'pssKiB':stats([r['pssKiB'] for r in group]),'processCount':stats([r['countRead'] for r in group])})
    report={'source':os.environ.get('GITHUB_SHA'),'nativeVersion':native_version,'chromeVersion':subprocess.check_output([chrome,'--version'],text=True).strip(),'host':{'uname':os.uname()._asdict() if hasattr(os.uname(),'_asdict') else list(os.uname()),'cpu':next((v.split(':',1)[1].strip() for v in Path('/proc/cpuinfo').read_text().splitlines() if v.startswith('model name')),'unknown'),'memory':Path('/proc/meminfo').read_text().splitlines()[0]},'viewport':[W,H],'chromeOuterWindow':chrome_size,'method':'Real X11 Xvfb UI, production native L7 archive, normal standalone Chrome GUI. Isolated network namespace with only loopback interface; local static HTML/CSS, no page scripts/assets; actual native release with diagnostic evidence output disabled; both documents have overflow hidden and fixed corner readiness overlays; same corner marker overlays and actual content pixels. Cold time spawn to both visible markers (6 reps, p95=max), warm time Enter after real address-bar clipboard paste to matching markers (3 discarded warmups then20 reps); sampling 10ms + X capture/search. Cold order alternated, separate warm process batches order alternated by case. Actual process-tree PSS 400ms after visible frame, excludes Xvfb/harness. Chrome GPU disabled, native normal Cairo path; no hardware acceleration or display presentation claims. Not a JS/media or universal browser benchmark. Pixel differences are recorded excluding marker regions.','visual':visual,'summary':summary,'rows':rows}
    (output/'report.json').write_text(json.dumps(report,indent=2))
    print(json.dumps({k:v for k,v in report.items() if k!='rows'},indent=2),flush=True)
finally:server.shutdown();server.server_close();x.close()
