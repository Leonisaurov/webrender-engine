import importlib.util, pathlib, subprocess, os, json, hashlib, statistics
root=pathlib.Path('artifacts/bun-ipc');root.mkdir(parents=True,exist_ok=True)
spec=importlib.util.spec_from_file_location('measure_nebula','tests/bun-aot/measure-nebula.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);mod.out=root
data={'source':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'version':subprocess.check_output(['bun','--revision'],text=True).strip(),'compile':{},'modes':{},'negative':[]}
def stat(v):return {'p50':statistics.median(v),'p95':mod.pct(v,.95),'n':len(v)}
def execute(mode,i,args):
  dest=root/(mode+'-'+str(i)+'.frame.json')
  env={**os.environ,'AURORA_IPC_FRAME':str(dest)}
  result=subprocess.run([str(root/'native-ipc'),str(root/('worker-'+mode)),*args],text=True,capture_output=True,timeout=80,env=env)
  (root/(mode+'-'+str(i)+'.stdout')).write_text(result.stdout)
  (root/(mode+'-'+str(i)+'.stderr')).write_text(result.stderr)
  if result.returncode:raise RuntimeError(mode+' '+str(i)+' code '+str(result.returncode)+' '+result.stderr[-4000:])
  if args:return result.stdout.strip()
  content=dest.read_bytes()
  frame=json.loads(content)
  if len(frame['boxes'])<100 or len(frame['commands'])<50:raise RuntimeError('insufficient scene')
  return {'sha256':hashlib.sha256(content).hexdigest(),'bytes':len(content),'boxes':len(frame['boxes']),'commands':len(frame['commands']),'records':[json.loads(line) for line in result.stdout.splitlines()]}
try:
 subprocess.run(['cc','-std=c17','-Wall','-Wextra','-Werror','-O2','tests/bun-aot/native-ipc.c','-o',str(root/'native-ipc')],check=True)
 for mode,flags in [('jit',['--no-aot']),('aot',['--aot','--disallow-code-generation-from-strings=strict']),('hardened',['--aot','--disallow-code-generation-from-strings=strict','--aot-harden=proof-checks,bounds-checks'])]:
  dest=root/('worker-'+mode)
  originals=mod.aot_type_overlay()
  try:rec=mod.compile_(['bun','build','--compile',*flags,'tests/bun-aot/nebula.ts','--outfile',str(dest)],mode)
  finally:
   for p,old in originals.items():p.write_text(old)
  assert not subprocess.check_output(['git','diff','--','android/engine/canvas-recorder.ts','android/engine/text-backend.ts'])
  data['compile'][mode]=rec
  if rec['exit']!=0:raise RuntimeError('worker compile failed '+mode)
  rec['bytes']=dest.stat().st_size
 modes=['jit','aot','hardened']
 for m in modes:data['modes'][m]=[]
 for n in range(3):
  order=modes[n:]+modes[:n]
  for m in order:data['modes'][m].append(execute(m,n,[]))
 hashes={r['sha256'] for rs in data['modes'].values() for r in rs}
 if len(hashes)!=1:raise RuntimeError('native host frame payload differences')
 for m,rs in data['modes'].items():
  warm=[r for s in rs for r in s['records'] if r['id']>1]
  totals={name:stat([r['roundtrip_us'] for r in warm if r['op']==op]) for name,op in [('ping',1),('render',2),('replay',3)]}
  totals['render_worker']=stat([r['worker_us'] for r in warm if r['op']==2])
  totals['render_transport_residual']=stat([max(0,r['roundtrip_us']-r['worker_us']) for r in warm if r['op']==2])
  totals['first_ping_including_startup']=stat([s['records'][0]['roundtrip_us'] for s in rs])
  print('IPC_RESULT',m,json.dumps({'frame':{k:rs[0][k] for k in ['sha256','bytes','boxes','commands']},'measurements_us':totals}),flush=True)
  data[m+'_summary_us']=totals
 for m in ['aot','hardened']:
  for kind in ['oversize','unknown','replay-first']:
   r=execute(m,'negative-'+kind,[kind])
   if 'NEGATIVE_PASS '+kind not in r:raise RuntimeError('negative proof missing')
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
