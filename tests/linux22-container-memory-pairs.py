#!/usr/bin/env python3
"""Exact L22 baseline/candidate local authored controls, read-only allocator sampling."""
import hashlib,http.server,json,os,pathlib,re,subprocess,sys,threading
from PIL import Image,ImageChops
old_binary,old_bundle,new_binary,new_bundle,out=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:6])
out.mkdir(parents=True,exist_ok=True)
variants={'baseline':(old_binary,old_bundle),'candidate':(new_binary,new_bundle)}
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
 'container-balanced':fixture('container-balanced',48,70,'container'),
 'container-medium':fixture('container-medium',96,180,'container'),
 'container-moderate':fixture('container-moderate',140,450,'container'),
 'container-moderate-upper':fixture('container-moderate-upper',160,520,'container'),
 'container-pressure':fixture('container-pressure',180,680,'container'),
}
for doc,css in fixtures.values():assert len(doc)<2*1024*1024 and len(css)<2*1024*1024
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  key=self.path.lstrip('/')
  if key.endswith('.css'):
   item=fixtures.get(key[:-4]);mime='text/css';body=item[1] if item else None
  else:
   item=fixtures.get(key);mime='text/html';body=item[0] if item else None
  if body is None:self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
pattern=re.compile(r'^RECONCILE_MEMORY phase=([a-z-]+) malloc=(\d+) used=(\d+) limit=(\d+) remaining_us=(-?\d+)$',re.M)
report={}
try:
 for key in fixtures:
  row={'htmlBytes':len(fixtures[key][0]),'cssBytes':len(fixtures[key][1])}
  for mode,(exe,code) in variants.items():
   target=out/key/mode;target.mkdir(parents=True,exist_ok=True)
   env=dict(os.environ,AURORA_NATIVE_BUNDLE_MODE='auto',AURORA_CONTAINER_RECONCILE_MEMORY='sample')
   proc=subprocess.run([str(exe),str(code),origin+'/'+key,'--no-update-check','--smoke','--evidence-dir',str(target)],capture_output=True,text=True,timeout=35,env=env)
   log=proc.stdout+proc.stderr;(target/'run.log').write_text(log)
   samples=[dict(phase=m[1],malloc=int(m[2]),used=int(m[3]),limit=int(m[4]),remainingUs=int(m[5])) for m in pattern.finditer(log)]
   assert samples and all(s['limit']==201326592 for s in samples),(key,mode,log[-2000:])
   assert 'BUNDLE_EVAL mode=trusted-bytecode' in log,(key,mode,log[-2000:])
   assert samples[-1]['phase']=='terminal',(key,mode,samples[-1])
   frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
   result=dict(frame=bool(frame),returncode=proc.returncode,peakMalloc=max(s['malloc'] for s in samples),peakUsed=max(s['used'] for s in samples),sampleCount=len(samples),last=samples[-1])
   if frame:
    assert proc.returncode==0
    assert (target/'frame-001.png').is_file()
    assert set(('before-parse','after-parse','after-sheets','before-style','after-style','after-layout','after-paint','terminal')).issubset(s['phase'] for s in samples)
    result.update(ms=int(frame[2]),commands=int(frame[1]))
   else:
    assert proc.returncode!=0
   (target/'samples.json').write_text(json.dumps(samples,indent=2));row[mode]=result
   print('L22_RECONCILE_MEMORY',key,mode,json.dumps(result,sort_keys=True),flush=True)
  a,b=row['baseline'],row['candidate']
  if a['frame'] and b['frame']:
   assert a['commands']==b['commands'],(key,a,b)
   old=Image.open(out/key/'baseline/frame-001.png').convert('RGBA')
   new=Image.open(out/key/'candidate/frame-001.png').convert('RGBA')
   assert old.size==new.size
   row['differingPixels']=sum(p!=q for p,q in zip(old.getdata(),new.getdata()))
   assert row['differingPixels']==0,(key,row['differingPixels'])
  report[key]=row;(out/'report.json').write_text(json.dumps(report,indent=2))
 for key in ('small','container-balanced','container-medium','container-moderate','container-moderate-upper'):
  a=report[key]['baseline'];b=report[key]['candidate']
  assert a['frame'] and b['frame'],(key,a,b)
 for key,row in report.items():
  a,b=row['baseline'],row['candidate']
  if a['frame'] and b['frame']:
   allowance=a['peakMalloc']*1.05+1024*1024
   assert b['peakMalloc']<=allowance,(key,a['peakMalloc'],b['peakMalloc'],allowance)
 print('PASS L22 fixed-volume matched native frames and sampled peak guard, no GC intervention',flush=True)
finally:
 server.shutdown();server.server_close()
