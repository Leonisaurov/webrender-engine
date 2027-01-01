"""Matched native Linux navigation: exact L11 vs candidate, no external traffic."""
import hashlib, http.server, io, json, os, re, statistics, subprocess, sys, tempfile, threading, time
from pathlib import Path
from PIL import Image, ImageChops

baseline,candidate,bundle,profile,out=map(Path,sys.argv[1:6]);out.mkdir(parents=True,exist_ok=True)
backends=os.environ.get('GDK_BACKEND','x11')
rounds=int(os.environ.get('AURORA_PROFILE_ROUNDS','8'))
img=Image.new('RGB',(40,26),'#008a71'); im=io.BytesIO();img.save(im,format='PNG')
png=im.getvalue()
basecss='body{margin:0;background:white;color:#183434;font-family:sans-serif}h1{font-size:24px;margin:12px}p{margin:4px 12px}'
simple='<h1>Simple fixture</h1><p>Aurora native navigation</p><p>Static text, no assets.</p>'
text=''.join(f'<p style="font-family:{("sans-serif","serif","monospace")[i%3]};font-size:{10+i%13}px;letter-spacing:{(i%5-2)*0.35}px;font-weight:{("normal","bold")[i%2]};font-style:{("normal","italic")[i%2]}">Line {i:03d}: alpha βeta ñandú 12345 / mixed metrics</p>' for i in range(100))
image='<h1>Image fixture</h1><img src="/asset.png" width="40" height="26"><div style="background:url(/asset.png) no-repeat;width:40px;height:26px"></div><p>Image and intrinsic geometry</p>'
pages={key:('<!doctype html><html><head><meta charset="utf-8"><title>'+key+'</title><style>'+basecss+'</style></head><body>'+body+'</body></html>').encode() for key,body in {'simple':simple,'text':text,'image':image}.items()}
hits=[]
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        hits.append(self.path)
        if self.path=='/asset.png': payload=png;mime='image/png'
        elif self.path[1:] in pages:payload=pages[self.path[1:]];mime='text/html; charset=utf-8'
        else:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'

def sample_pss(pid):
    try:
        m=re.search(r'^Pss:\s+(\d+) kB$',Path(f'/proc/{pid}/smaps_rollup').read_text(),re.M)
        return int(m.group(1)) if m else 0
    except (FileNotFoundError,ProcessLookupError,PermissionError,OSError):return 0

def run(which,kind,label,instrumented=False):
    binary=baseline if which=='base' else candidate
    d=out/label;d.mkdir()
    start=time.monotonic();before=len(hits);pss=[]
    with (d/'native.log').open('w') as f:
        p=subprocess.Popen([str(binary),str(profile if instrumented else bundle),origin+'/'+kind,str(d),'--smoke','--no-update-check'],stdout=f,stderr=subprocess.STDOUT,env={**os.environ,'GSK_RENDERER':'cairo'})
        while p.poll() is None:
            if time.monotonic()-start>35:p.kill();p.wait();raise AssertionError('timeout '+label)
            pss.append(sample_pss(p.pid));time.sleep(.025)
    log=(d/'native.log').read_text(errors='replace')
    if p.returncode:raise AssertionError(label+' failed '+log[-3500:])
    match=re.search(r'^FRAME (\d+) action=navigate .*? size=(\d+x\d+).*? requests=(\d+) images=(\d+).*? ms=(\d+) ',log,re.M)
    assert match,(label,log[-5000:])
    f=d/f'frame-{int(match[1]):03}.png';assert f.exists(),label
    diag=re.search(r'^PAGE_DIAGNOSTICS (.*)$',log,re.M);assert diag,label
    data=json.loads(diag[1]);md=data['getModuleDiagnostics'];assert md['scriptEvaluations']==md['moduleEvaluations']==0
    stages=None
    if instrumented:
        item=next(x for x in data['getEngineWarnings'] if x.startswith('LINUX_PROFILE '))
        stages=json.loads(item[len('LINUX_PROFILE '):]);assert stages['measure']['count']>0
    request_paths=hits[before:]
    assert request_paths.count('/'+kind)==1
    assert (match[4]=='0' and request_paths==['/'+kind]) if kind!='image' else (int(match[4])>=1 and '/asset.png' in request_paths)
    return {'ms':int(match[5]),'requests':int(match[3]),'images':int(match[4]),'size':match[2],'pssPeakKiB':max(pss,default=0),'frame':str(f),'list':str(f.with_suffix('.json')),'stages':stages,'hits':request_paths}

def compare(a,b):
    assert a['size']==b['size']
    ia,ib=(Image.open(x['frame']).convert('RGB') for x in (a,b))
    assert ImageChops.difference(ia,ib).getbbox() is None,(a['frame'],b['frame'])
    # commands and exact coordinates must also match; no time-based animations.
    assert json.loads(Path(a['list']).read_text())==json.loads(Path(b['list']).read_text()),(a['list'],b['list'])
    assert a['requests']==b['requests'] and a['images']==b['images']
    if a['stages']:
        for stage,v in a['stages']['stages'].items(): assert v['count']==b['stages']['stages'][stage]['count'],(stage,a,b)
        assert a['stages']['measure']['count']==b['stages']['measure']['count']

report={'backend':backends,'rounds':rounds,'scenes':{}}
try:
    for kind in pages:
        # Warm OS/font caches independently, exclude from measurements.
        a=run('base',kind,kind+'-warm-base');b=run('candidate',kind,kind+'-warm-candidate');compare(a,b)
        pairs=[]
        for i in range(rounds):
            order=('base','candidate') if i%2==0 else ('candidate','base')
            results={key:run(key,kind,f'{kind}-{i}-{key}') for key in order}
            compare(results['base'],results['candidate']);pairs.append(results)
        # Separately characterize stage timings/counts, using one identical
        # instrumented bundle on both binaries (never a release artifact).
        pa=run('base',kind,kind+'-profile-base',True);pb=run('candidate',kind,kind+'-profile-candidate',True);compare(pa,pb)
        med={key:statistics.median(p[key]['ms'] for p in pairs) for key in ('base','candidate')}
        pss={key:statistics.median(p[key]['pssPeakKiB'] for p in pairs) for key in ('base','candidate')}
        ratio=statistics.median((p['candidate']['ms']-p['base']['ms'])/max(p['base']['ms'],1) for p in pairs)
        report['scenes'][kind]={'medianMs':med,'medianPairChange':ratio,'medianObservedPeakPssKiB':pss,'pairs':pairs,'profile':{'base':pa,'candidate':pb}}
        print('LINUX_MATCHED_NAV_PROFILE',kind,json.dumps({'medianMs':med,'medianPairChange':ratio,'medianObservedPeakPssKiB':pss,'baseStages':pa['stages'],'candidateStages':pb['stages'],'pixels':'exact','displayLists':'exact'}),flush=True)
finally:
    server.shutdown();(out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
print('LINUX_MATCHED_NAV_PROFILE_OK',flush=True)
