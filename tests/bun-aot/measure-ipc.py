import importlib.util, pathlib, subprocess, os, json, hashlib, statistics, time, signal
root=pathlib.Path('artifacts/bun-hardening');root.mkdir(parents=True,exist_ok=True)
spec=importlib.util.spec_from_file_location('measure_nebula','tests/bun-aot/measure-nebula.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);mod.out=root
data={'source':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'version':subprocess.check_output(['bun','--revision'],text=True).strip(),'compile':{},'modes':{},'negative':[]}
def stat(v):return {'p50':statistics.median(v),'p95':mod.pct(v,.95),'n':len(v)}
def execute(mode,i,args):
  dest=root/(mode+'-'+str(i)+'.frame.json')
  env={**os.environ,'AURORA_IPC_FRAME':str(dest)}
  stdout=root/(mode+'-'+str(i)+'.stdout');stderr=root/(mode+'-'+str(i)+'.stderr')
  peaks={'host_pss_kib':0,'worker_pss_kib':0,'combined_pss_kib':0,'combined_rss_kib':0,'samples':0}
  def mem(pid):
   try:
    lines=pathlib.Path('/proc/'+str(pid)+'/smaps_rollup').read_text().splitlines()
    return {k:int(next(l.split()[1] for l in lines if l.startswith(k+':'))) for k in ['Pss','Rss']}
   except (OSError,StopIteration,ValueError):return {'Pss':0,'Rss':0}
  with stdout.open('w+') as o,stderr.open('w+') as e:
   proc=subprocess.Popen([str(root/'native-ipc'),str(root/('worker-'+mode)),*args],text=True,stdout=o,stderr=e,env=env,start_new_session=True)
   deadline=time.monotonic()+80
   while proc.poll() is None:
    try:
     children=[int(x) for x in pathlib.Path('/proc/'+str(proc.pid)+'/task/'+str(proc.pid)+'/children').read_text().split()]
    except (OSError,ValueError):children=[]
    hm=mem(proc.pid);wm={'Pss':0,'Rss':0}
    for pid in children:
     m=mem(pid);wm['Pss']+=m['Pss'];wm['Rss']+=m['Rss']
    if wm['Pss']>0:
     peaks['samples']+=1
     for k,v in [('host_pss_kib',hm['Pss']),('worker_pss_kib',wm['Pss']),('combined_pss_kib',hm['Pss']+wm['Pss']),('combined_rss_kib',hm['Rss']+wm['Rss'])]:peaks[k]=max(peaks[k],v)
    if time.monotonic()>deadline:
     os.killpg(proc.pid,signal.SIGKILL);proc.wait();raise RuntimeError('native host deadline '+mode)
    time.sleep(.005)
   o.seek(0);result_stdout=o.read();e.seek(0);result_stderr=e.read()
  if proc.returncode:raise RuntimeError(mode+' '+str(i)+' code '+str(proc.returncode)+' '+result_stderr[-4000:])
  if args:return result_stdout.strip()
  if peaks['samples']<5:raise RuntimeError('insufficient host+worker memory samples')
  content=dest.read_bytes()
  frame=json.loads(content)
  if len(frame['boxes'])<100 or len(frame['commands'])<50:raise RuntimeError('insufficient scene')
  return {'sha256':hashlib.sha256(content).hexdigest(),'bytes':len(content),'boxes':len(frame['boxes']),'commands':len(frame['commands']),'records':[json.loads(line) for line in result_stdout.splitlines()],'memory':peaks}
try:
 subprocess.run(['cc','-std=c17','-Wall','-Wextra','-Werror','-O2','tests/bun-aot/native-ipc.c','-o',str(root/'native-ipc')],check=True)
 for mode,flags in [('jit',['--no-aot']),('aot',['--aot','--disallow-code-generation-from-strings=strict']),('proof',['--aot','--disallow-code-generation-from-strings=strict','--aot-harden=proof-checks']),('bounds',['--aot','--disallow-code-generation-from-strings=strict','--aot-harden=bounds-checks']),('hardened',['--aot','--disallow-code-generation-from-strings=strict','--aot-harden=proof-checks,bounds-checks'])]:
  dest=root/('worker-'+mode)
  originals=mod.aot_type_overlay()
  try:rec=mod.compile_(['bun','build','--compile',*flags,'tests/bun-aot/nebula.ts','--outfile',str(dest)],mode)
  finally:
   for p,old in originals.items():p.write_text(old)
  assert not subprocess.check_output(['git','diff','--','android/engine/canvas-recorder.ts','android/engine/text-backend.ts'])
  data['compile'][mode]=rec
  if rec['exit']!=0:raise RuntimeError('worker compile failed '+mode)
  rec['bytes']=dest.stat().st_size
 modes=['jit','aot','proof','bounds','hardened']
 for m in modes:data['modes'][m]=[]
 for n in range(5):
  order=modes[n:]+modes[:n]
  if n%2:order.reverse()
  for m in order:data['modes'][m].append(execute(m,n,[]))
 hashes={r['sha256'] for rs in data['modes'].values() for r in rs}
 if len(hashes)!=1:raise RuntimeError('native host frame payload differences')
 for m,rs in data['modes'].items():
  warm=[r for s in rs for r in s['records'] if r['id']>1]
  totals={name:stat([r['roundtrip_us'] for r in warm if r['op']==op]) for name,op in [('ping',1),('render',2),('replay',3)]}
  totals['render_worker']=stat([r['worker_us'] for r in warm if r['op']==2])
  totals['render_transport_residual']=stat([max(0,r['roundtrip_us']-r['worker_us']) for r in warm if r['op']==2])
  totals['first_ping_including_startup']=stat([s['records'][0]['roundtrip_us'] for s in rs])
  memory={k:stat([r['memory'][k] for r in rs]) for k in ['host_pss_kib','worker_pss_kib','combined_pss_kib','combined_rss_kib','samples']}
  data[m+'_memory']=memory
  print('IPC_RESULT',m,json.dumps({'frame':{k:rs[0][k] for k in ['sha256','bytes','boxes','commands']},'measurements_us':totals,'memory':memory,'binary_bytes':data['compile'][m]['bytes']}),flush=True)
  data[m+'_summary_us']=totals
 for m in ['aot','proof','bounds','hardened']:
  for kind in ['oversize','unknown','replay-first','duplicate','truncated','eof','cancel']:
   r=execute(m,'negative-'+kind,[kind])
   if ('TEARDOWN_PASS ' if kind in ['eof','cancel'] else 'NEGATIVE_PASS ')+kind not in r:raise RuntimeError('negative/teardown proof missing')
   data['negative'].append([m,kind,r])
 print('IPC_PASS',json.dumps({'hash':next(iter(hashes)),'negative':data['negative']}),flush=True)
 data['status']='pass'
except Exception as e:
 data['status']='fail';data['error']=str(e);print('IPC_FAIL',repr(e),flush=True)
finally:
 (root/'summary.json').write_text(json.dumps(data,indent=2))
 for p in root.glob('worker-*'):p.unlink()
 if (root/'native-ipc').exists():(root/'native-ipc').unlink()
raise SystemExit(0 if data['status']=='pass' else 1)
