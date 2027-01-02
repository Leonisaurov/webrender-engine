#!/usr/bin/env python3
"""Original local authored pages; matched baseline/candidate with no GC threshold change."""
import hashlib,http.server,json,os,pathlib,re,subprocess,sys,tempfile,threading
from PIL import Image,ImageChops
binary,bundle,out=map(pathlib.Path,sys.argv[1:4])
binary=binary.resolve();bundle=bundle.resolve();out=out.resolve();out.mkdir(parents=True,exist_ok=True)
old_binary,old_bundle=map(lambda p:pathlib.Path(p).resolve(),sys.argv[4:6])
variants={'baseline':(old_binary,old_bundle),'candidate':(binary,bundle)}
def fixture(name,nodes,rules,kind):
    html=['<!doctype html><title>Authored memory control</title><style>html,body{margin:0}main{width:640px;display:block}.group{container-type:inline-size;width:600px}.cell{display:block;width:90px;height:10px;background:#8899aa;margin:1px}</style><link rel="stylesheet" href="/'+name+'.css"><main>']
    for group in range((nodes+11)//12):
        html.append('<section class="group" data-group="'+str(group)+'">')
        for index in range(group*12,min(nodes,(group+1)*12)):
            html.append('<div class="cell u'+str(index%max(1,rules))+'" data-kind="k'+str(index%17)+'" data-index="'+str(index%53)+'"></div>')
        html.append('</section>')
    html.append('</main>')
    doc=''.join(html).encode()
    # Size padding is inert authored content, not a copy of any web page.
    if name!='small':doc+=b'<!--'+b'a'*max(0,530000-len(doc)-7)+b'-->'
    css=[]
    for i in range(rules):
        if kind=='index':
            selector=f'.u{i},.u{i}-unused[data-kind="k{i%17}"]'
        elif kind in ('maps','pseudo'):
            selector=f'.cell[data-kind="k{i%17}"],.cell[data-index="{i%53}"]'
        else:
            selector=f'.group > [data-index="{i%53}"][data-kind="k{i%17}"], :where(main) [data-kind="k{i%17}"]:not([data-impossible]), .group > [data-index="{(i+1)%53}"]'
        decl=f'background-color:rgb({i%255},{(i*7)%255},{(i*3)%255});padding-left:{i%3}px;border-left:{i%2}px solid #345;outline-color:#abc;letter-spacing:{i%4}px;--local{i%23}:{i%7}px;color:#345'
        if kind=='maps':decl+=f';margin-left:{i%5}px;max-width:{100+i%5}px;min-height:2px;box-shadow:none;opacity:1;transform:none'
        text=selector+'{'+decl+'}'
        if kind=='container' and i%3!=0:text=f'@container (min-width:{320+i%17}px) and (max-width:{900+i%19}px){{'+text+'}'
        css.append(text)
        if kind=='pseudo' and i%31==0: css.append(f'.u{i}::before{{content:\"\";display:inline-block;width:8px;height:8px;background:#893}}')
    return doc,''.join(css).encode()
fixtures={
 'small':fixture('small',48,70,'index'),
 'index-heavy':fixture('index-heavy',240,1600,'index'),
 'map-heavy':fixture('map-heavy',180,420,'maps'),
 'pseudo-sparse':fixture('pseudo-sparse',96,180,'pseudo'),
 'container-balanced':fixture('container-balanced',48,70,'container'),
 'container-medium':fixture('container-medium',96,180,'container'),
 'container-heavy':fixture('container-heavy',240,1100,'container'),
 'container-limit':fixture('container-limit',360,2100,'container'),
 'container-moderate-heavy':fixture('container-moderate-heavy',180,680,'container'),
 'container-upper-mid':fixture('container-upper-mid',200,850,'container'),
}
for doc,css in fixtures.values():assert len(doc)<2*1024*1024 and len(css)<2*1024*1024
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        key=self.path.lstrip('/')
        if key.endswith('.css'):
            item=fixtures.get(key[:-4]); mime='text/css';body=item[1] if item else None
        else:
            item=fixtures.get(key);mime='text/html';body=item[0] if item else None
        if body is None:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
pattern=re.compile(r'^STYLE_MEMORY phase=([a-z-]+) mode=(sample|collect) malloc=(\d+) used=(\d+) limit=(\d+) objects=(\d+) props=(\d+) shapes=(\d+) strings=(\d+) collected=(\d+) after_malloc=(\d+) after_used=(\d+) gc_us=(\d+) remaining_us=(-?\d+) stats=(\{.*\})$',re.M)
terminal=re.compile(r'^STYLE_MEMORY_TERMINAL result=(success|failure) mode=(sample|collect) malloc=(\d+) used=(\d+) after_malloc=(\d+) after_used=(\d+) limit=(\d+) remaining_us=(-?\d+)$',re.M)
fields=['malloc','used','limit','objects','props','shapes','strings','collected','afterMalloc','afterUsed','gcUs','remainingUs']
report={}
try:
    for key in ('small','container-balanced','container-medium','container-moderate-heavy','container-upper-mid'):
        doc,css=fixtures[key]
        row={'htmlBytes':len(doc),'cssBytes':len(css)}
        for mode in ('baseline','candidate'):
            target=out/key/mode;target.mkdir(parents=True,exist_ok=True)
            env=dict(os.environ,AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_STYLE_MEMORY_MODE='sample')
            exe,code=variants[mode]
            proc=subprocess.run([str(exe),str(code),origin+'/'+key,'--no-update-check','--smoke','--evidence-dir',str(target)],capture_output=True,text=True,timeout=35,env=env)
            log=proc.stdout+proc.stderr
            (target/'run.log').write_text(log)
            samples=[dict(phase=m[1],mode=m[2],**dict(zip(fields,map(int,m.groups()[2:14]))),stats=json.loads(m[15])) for m in pattern.finditer(log)]
            assert samples and all(s['limit']==201326592 for s in samples),(key,mode,log[-3000:])
            assert 'BUNDLE_EVAL mode=trusted-bytecode' in log
            terminal_match=terminal.search(log);assert terminal_match,(key,mode,log[-3000:])
            result=dict(zip(['malloc','used','afterMalloc','afterUsed','limit','remainingUs'],map(int,terminal_match.groups()[2:])))
            result.update(result=terminal_match[1],returncode=proc.returncode,peakMalloc=max(s['malloc'] for s in samples),peakUsed=max(s['used'] for s in samples),collections=sum(s['collected'] for s in samples),reclaimedDuring=sum(max(0,s['malloc']-s['afterMalloc']) for s in samples if s['collected']),gcUs=sum(s['gcUs'] for s in samples if s['collected']),samples=len(samples),last=samples[-1])
            signature=[]; prior=None
            for sample in samples:
                if sample['phase']=='before-signature':prior=sample
                elif sample['phase']=='after-signature' and prior is not None:
                    a=prior['stats']['candidates'];b=sample['stats']['candidates']
                    signature.append({'calls':b['fingerprintCalls']-a['fingerprintCalls'],'chars':b['fingerprintChars']-a['fingerprintChars'],'elapsedUs':prior['remainingUs']-sample['remainingUs']})
                    prior=None
            result['signaturePhases']=signature
            result['unfinishedSignature']=prior is not None
            frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
            if frame:
                assert proc.returncode==0 and result['result']=='success'
                image=target/'frame-001.png';assert image.is_file()
                result.update(frame=True,commands=int(frame[1]),ms=int(frame[2]),pngHash=hashlib.sha256(image.read_bytes()).hexdigest())
            else:
                assert proc.returncode!=0
                result.update(frame=False,stage=(re.search(r'^ERROR_STAGE (.+)$',log,re.M) or [None,'unknown'])[1])
            (target/'samples.json').write_text(json.dumps(samples,indent=2))
            row[mode]=result
            print('AUTHORED_STYLE_MEMORY',key,mode,json.dumps(result,sort_keys=True),flush=True)
        if row['baseline']['frame'] and row['candidate']['frame']:
            a=Image.open(out/key/'baseline/frame-001.png').convert('RGBA');b=Image.open(out/key/'candidate/frame-001.png').convert('RGBA')
            assert a.size==b.size
            differences=sum(p!=q for p,q in zip(a.getdata(),b.getdata()))
            row['differingPixels']=differences;assert differences==0,(key,differences)
        assert row['baseline']['collections']==0 and row['candidate']['collections']==0
        report[key]=row
        (out/'report.json').write_text(json.dumps(report,indent=2))
    assert report['small']['baseline']['frame'] and report['small']['candidate']['frame'] and report['small']['differingPixels']==0
    small=report['small'];assert small['baseline']['frame'] and small['candidate']['frame'] and small['differingPixels']==0
    for variant in ('baseline','candidate'):
        assert small[variant]['last']['stats']['evaluation']['nodes']==0
    for key in ('container-balanced','container-medium','container-moderate-heavy','container-upper-mid'):
        row=report[key];assert row['baseline']['frame'] and row['candidate']['frame'] and row['differingPixels']==0
        a=row['baseline']['last']['stats'];b=row['candidate']['last']['stats']
        x=a['evaluation'];y=b['evaluation']
        assert x['overflow']==y['overflow']==0
        for kind in ('leaves','resolved','colon','lengths'):
            assert x[kind]==y[kind],(key,kind,x,y)
        assert 0<y['nodes']<x['nodes']/2,(key,x,y)
        assert a['containers']==b['containers'],(key,a['containers'],b['containers'])
        assert a['candidates']['candidateEntries']==b['candidates']['candidateEntries']
    # A renderer already approaching a memory guard must not silently trade
    # a large peak increase for time. Compare only completed matched frames;
    # pressure samples at unequal progress remain evidence, not equivalence.
    for key in ('small','container-balanced','container-medium','container-moderate-heavy','container-upper-mid'):
        row=report[key];a=row['baseline'];b=row['candidate']
        if a['frame'] and b['frame']:
            allowance=a['peakMalloc']*1.05+1024*1024
            assert b['peakMalloc']<=allowance,(key,a['peakMalloc'],b['peakMalloc'],allowance)
    print('PASS compact immutable boolean syntax, live semantics/exact pixels and near-neutral sampled matched peak',flush=True)

finally:
    server.shutdown();server.server_close()
