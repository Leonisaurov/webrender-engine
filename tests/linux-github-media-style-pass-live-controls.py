import http.server,json,os,pathlib,re,subprocess,sys,tempfile,threading
binary,bundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def large_style(cards,rules):
 css=['html,body{margin:0}.card{display:block;height:36px}.row{display:inline-block;width:16px;height:16px;background:#ee1111}.row + .row{background:#11ee11}']
 for i in range(rules):
  css.append(f'.utility-{i}{{color:rgb({i%255},{(i*13)%255},{(i*19)%255});padding:{i%4}px}}')
  if i%13==0:css.append(f'[data-state="state-{i}"] > span{{border-color:transparent}}')
 body=''.join(f'<section class="card utility-{i%rules}" data-state="state-{i%rules}"><span class="row"></span><span class="row">a</span><span class="row"></span></section>' for i in range(cards))
 return ('<!doctype html><title>Stress styles</title><style>'+''.join(css)+'</style><main>'+body+'</main>').encode()
def dense(count,threeD=False):
 css='html,body{margin:0}main{position:relative;width:640px;height:400px}i{position:absolute;width:12px;height:12px;background:linear-gradient(135deg,#e22,#2e2);border:1px solid #777;border-radius:2px;box-shadow:0 0 2px #555}'
 if threeD:css+='main{perspective:600px}i{transform:rotateY(15deg)}'
 body=''.join(f'<i style="left:{(i%42)*15}px;top:{(i//42)*15}px"></i>' for i in range(count))
 return ('<!doctype html><title>Stress paint</title><style>'+css+'</style><main>'+body+'</main>').encode()
def padded(html,size=532187):
 return html+b'<!--'+b'x'*max(0,size-len(html)-7)+b'-->'
def many_elements(count):
 html=('<!doctype html><title>Many nodes</title><style>body{margin:0;font:12px sans-serif}span{display:inline-block;width:20px;height:14px}</style><main>'+''.join(f'<span data-index="{i}" title="sample data">x</span>' for i in range(count))+'</main>').encode()
 return padded(html)
fixtures={'small':large_style(40,300),'near-root-size':padded(large_style(650,2000)),'styles-pressure':padded(large_style(1400,2000)), 'many-nodes':many_elements(9000), 'hidden-nodes':padded(b'<!doctype html><style>section{display:none}</style><section>'+b'<div><span>x</span></div>'*10000+b'</section>')}
def token_control(nodes,count):
 css='html,body{margin:0}.item{display:block;height:10px;color:var(--t0,#222)}:root{'+''.join(f'--t{i}:#{i%0xffffff:06x};' for i in range(count))+'--alias:var(--t0);}'
 return ('<!doctype html><title>Token control</title><style>'+css+'</style><main>'+('<div class="item">x</div>'*nodes)+'</main>').encode()
fixtures['token-control']=token_control(400,2500)
def media_control(n=160,groups=24,rules=16):
 features=['(width >= 400px) and (resolution >= 1dppx)','(width < 400px) or (prefers-color-scheme: dark)','(any-pointer: coarse) and (hover: none)','not (prefers-reduced-motion: reduce)','(400px <= width < 1000px)','(orientation: portrait) or (display-mode: standalone)','(min-resolution: 2dppx)','(pointer: fine) and (color: 8)']
 css='html,body{margin:0}.item{display:block;width:160px;height:12px;background:#8cc}'+''.join('@media '+features[i%len(features)]+'{'+''.join('.item[data-i="'+str((i+j)%23)+'"]{padding-left:'+str(j%6)+'px;background-color:rgb('+str(i)+','+str(j)+',34)}' for j in range(rules))+'}' for i in range(groups))
 return ('<!doctype html><title>Media condition control</title><style>'+css+'</style><main>'+''.join('<div class="item" data-i="'+str(i%23)+'"></div>' for i in range(n))+'</main>').encode()
fixtures['media-control']=media_control()
seen=[]
fixtures["guard-challenge"]=b'<!doctype html><p>verify you are human</p><img src="/guard-subresource">'
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  seen.append(self.path)
  if self.path=="/guard-redirect":self.send_response(302);self.send_header("Location","/guard-target");self.end_headers();return
  data=fixtures.get(self.path.strip('/'),fixtures['small']);self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
def parse(log,p):
 err=re.search(r'^ERROR action=navigate ((?:Engine error|InternalError|TypeError|RangeError|ReferenceError|SyntaxError|Error): [^\n]{0,180})$',log,re.M)
 frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
 phase=re.search(r'^  load-phase: ([a-z- ]{1,80})$',log,re.M)
 inner=re.search(r'^  inner-type: ((?:InternalError|TypeError|RangeError|ReferenceError|SyntaxError|Error))$',log,re.M)
 stack=re.findall(r'^  (?:outer|cause) aurora-engine\.js:\d+(?::\d+)?$',log,re.M)
 status=re.search(r'^  load-status: ([a-z ]{1,80})$',log,re.M)
 kind=re.search(r'^  cause-kind: (null|undefined|string|object|number|boolean|other)$',log,re.M)
 counts=re.search(r'^  style-counts: (\d+)/(\d+)$',log,re.M)
 limits=re.search(r'ENGINE_FAILURE_LIMITS memory_used=(\d+) malloc=(\d+) malloc_limit=(\d+) deadline_remaining_us=(-?\d+)',log)
 return dict(status=status.group(1) if status else None,causeKind=kind.group(1) if kind else None,styleCounts=[int(x) for x in counts.groups()] if counts else None,postFailureMemoryAndDeadline=[int(x) for x in limits.groups()] if limits else None,returncode=p.returncode,frame=bool(frame),commands=int(frame.group(1)) if frame else None,ms=int(frame.group(2)) if frame else None,error=err.group(1) if err else None,phase=phase.group(1) if phase else None,inner=inner.group(1) if inner else None,stack=[s.strip() for s in stack[:16]])
results={}
try:
 for key in ['fault','fault-null','fault-undefined','fault-string','small','token-control','media-control']:
  with tempfile.TemporaryDirectory(prefix='aurora-diagnostic-pressure-') as tmp:
   chosen=bundle
   if key.startswith('fault'):
    chosen=str(pathlib.Path(tmp)/'fault-engine.js')
    value={'fault':"new RangeError('Android display list exceeds the 1 MiB serialization limit DO_NOT_LEAK_TEST_TOKEN')",'fault-null':'null','fault-undefined':'undefined','fault-string':"'DO_NOT_LEAK_TEST_TOKEN'"}[key]
    injected="\n;globalThis.AuroraAndroid = {...globalThis.AuroraAndroid, load: async function(){function inner(){throw "+value+";} try{inner()}catch(cause){const wrapped=new Error('Android page load failed during display-list serialization; Aurora status=pintando; style elements visited/computed=42/40; status=DO_NOT_LEAK_TEST_TOKEN: '+cause);Object.defineProperty(wrapped,'cause',{value:cause});throw wrapped;}}};\n"
    pathlib.Path(chosen).write_bytes(pathlib.Path(bundle).read_bytes()+injected.encode())
   url=f'http://127.0.0.1:{server.server_port}/{key}'
   p=subprocess.run([binary,chosen,url,'--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=40)
   log=p.stdout+p.stderr
   result=parse(log,p)
   assert "DO_NOT_LEAK_TEST_TOKEN" not in log,"Sentinel leaked"
   if key=='fault':
    assert result['error']=='Error: Display list serialization limit exceeded' and result['phase']=='display-list serialization' and result['inner']=='RangeError' and any(s.startswith('cause ') for s in result['stack']),result
   if key.startswith('fault-'):
    assert result['error']=='Error: Unclassified engine failure' and result['causeKind']==key[6:] and result['status']=='pintando' and result['styleCounts']==[42,40],result
   if key in ['small','token-control','media-control']:assert result['frame'] and result['returncode']==0,result
   assert result['frame'] or result['error'],result
   result['htmlBytes']=len(fixtures.get(key,fixtures['small']));results[key]=result;print('CONTROLLED_GITHUB_PRESSURE',key,json.dumps(result,sort_keys=True),flush=True)
 for path,reason in [('guard-redirect','redirect'),('guard-challenge','verification response')]:
  with tempfile.TemporaryDirectory(prefix='aurora-guard-') as tmp:
   proc=subprocess.run([binary,bundle,f'http://127.0.0.1:{server.server_port}/{path}','--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=35,env=dict(os.environ,AURORA_SINGLE_ROOT_OBSERVATION='1'))
   log=proc.stdout+proc.stderr
   assert 'Root observation stopped at '+reason in log and not re.search(r'^FRAME \d+ action=navigate',log,re.M),path
 assert '/guard-target' not in seen and '/guard-subresource' not in seen,seen
 results['oneShotStopGuard']={'redirectNotFollowed':True,'challengeSubresourcesNotRequested':True}
 print('ONE_SHOT_STOP_GUARDS PASS',flush=True)
 (dest/'controlled.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
