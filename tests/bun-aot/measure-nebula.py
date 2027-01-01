import subprocess, time, os, pathlib, json, resource, statistics, hashlib
out=pathlib.Path('artifacts/bun-nebula'); out.mkdir(parents=True,exist_ok=True)
report={'source':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'version':subprocess.check_output(['bun','--version'],text=True).strip(),'platform':subprocess.check_output(['uname','-a'],text=True).strip(),'workloads':{}}
def pct(v,p): return sorted(v)[min(len(v)-1, int((len(v)-1)*p+0.999999))]
def summary(v): return {'p50':statistics.median(v),'p95':pct(v,0.95),'n':len(v)}
def compile_(cmd,name):
  print('COMMAND',cmd,flush=True)
  start=time.monotonic()
  p=subprocess.run(cmd,capture_output=True,text=True,timeout=240)
  elapsed=time.monotonic()-start
  (out/(name+'.log')).write_text(p.stdout+'\n'+p.stderr)
  print(name, 'exit=',p.returncode, 'seconds=',elapsed, (p.stdout+'\n'+p.stderr)[-6000:],flush=True)
  return {'exit':p.returncode,'seconds':elapsed,'command':cmd}
def execute(cmd,name):
  start=time.monotonic()
  before=resource.getrusage(resource.RUSAGE_CHILDREN)
  with open(out/(name+'.stdout'),'w+') as f, open(out/(name+'.stderr'),'w+') as err:
    p=subprocess.Popen(cmd,stdout=f,stderr=err)
    peak=0; samples=0
    while p.poll() is None:
      try:
        for line in pathlib.Path('/proc/'+str(p.pid)+'/smaps_rollup').read_text().splitlines():
          if line.startswith('Pss:'):
            peak=max(peak,int(line.split()[1]));samples+=1;break
      except (FileNotFoundError,ProcessLookupError,PermissionError,OSError): pass
      if time.monotonic()-start>60: p.kill();p.wait();raise RuntimeError('timeout '+name)
      time.sleep(.005)
    f.seek(0); value=f.read();err.seek(0); errors=err.read()
  after=resource.getrusage(resource.RUSAGE_CHILDREN)
  if p.returncode: raise RuntimeError(name+' exit '+str(p.returncode)+' '+errors[-5000:])
  return {'wall_ms':(time.monotonic()-start)*1000,'cpu_ms':(after.ru_utime+after.ru_stime-before.ru_utime-before.ru_stime)*1000,'peak_sampled_pss_kib':peak,'pss_samples':samples,'results':json.loads(next(line[len('BUN_NEBULA_RESULT '):] for line in value.splitlines() if line.startswith('BUN_NEBULA_RESULT ')))}
def transpile_adapters():
  hashes={}
  for path in ['android/engine/canvas-recorder.ts','android/engine/text-backend.ts']:
    # Bun's own transpiler erases types; compare exact generated module bytes.
    cmd=['bun','-e','const t=new Bun.Transpiler({loader:"ts"}); console.log(t.transformSync(await Bun.file(process.argv[1]).text()));',path]
    ran=subprocess.run(cmd,capture_output=True)
    if ran.returncode!=0: raise RuntimeError('transpile '+path+' '+ran.stderr.decode())
    hashes[path]=hashlib.sha256(ran.stdout).hexdigest()
  return hashes

def aot_type_overlay():
  # Diagnostic virtual checkout only: preserve exact originals for JIT modes.
  # All replacements are erasable TypeScript annotations, not runtime logic.
  replacements={
    'android/engine/canvas-recorder.ts':[
      ("return value?.stops?.[0]?.color ?? (value?.kind === 'gradient' || value?.kind === 'pattern' ? 'transparent' : '#000000');","return (value as { stops?: { color: string }[] })?.stops?.[0]?.color ?? ((value as { kind?: string })?.kind === 'gradient' || (value as { kind?: string })?.kind === 'pattern' ? 'transparent' : '#000000');"),
      ('const x = segment[index], y = segment[index + 1];','const x = segment[index] as number, y = segment[index + 1] as number;'),
      ('current = [segment[segment.length - 2], segment[segment.length - 1]];','current = [segment[segment.length - 2] as number, segment[segment.length - 1] as number];')],
    'android/engine/text-backend.ts':[
      ('const nativeFont = (style: FontStyle): NativeMeasurement | null => {',"const nativeFont = (style: FontStyle): ({ kind: 'font' } & NativeTextMetrics) | null => {"),
      ('const backend: TextBackend = {','const backend: TextBackend & { invalidateCache(): void } = {')]
  }
  originals={}
  before=transpile_adapters()
  for name,pairs in replacements.items():
    p=pathlib.Path(name); old=p.read_text();new=old
    for a,b in pairs:
      assert new.count(a)==1,(name,a)
      new=new.replace(a,b)
    originals[p]=old
    p.write_text(new)
  diff=subprocess.check_output(['git','diff','--','android/engine/canvas-recorder.ts','android/engine/text-backend.ts'],text=True)
  (out/'type-only-aot-overlay.diff').write_text(diff)
  after=transpile_adapters()
  (out/'type-only-transpile-hashes.json').write_text(json.dumps({'original':before,'overlay':after},indent=2))
  print('TRANSPILE_HASHES',json.dumps({'original':before,'overlay':after}),flush=True)
  if before!=after:
    for p,old in originals.items(): p.write_text(old)
    raise RuntimeError('original and annotation overlay produce different transpiled module bytes')
  return originals

def attempt(name):
  source='tests/bun-aot/'+name+'.ts'
  rec={'compile':{},'execution':{},'status':'incomplete'}
  report['workloads'][name]=rec
  # Fail closed if the explicit AOT compilation is not supported. No JIT substitution.
  for mode,flag in [('jit',['--no-aot']),('overlay-jit',['--no-aot']),('aot',['--aot','--disallow-code-generation-from-strings=strict']),('hardened',['--aot','--disallow-code-generation-from-strings=strict','--aot-harden=proof-checks,bounds-checks'])]:
    dst=str(out/(name+'-'+mode))
    cmd=['bun','build','--compile',*flag,source,'--outfile',dst]
    originals=aot_type_overlay() if mode!='jit' else {}
    try:
      rec['compile'][mode]=compile_(cmd,name+'-'+mode)
    finally:
      for p,old in originals.items(): p.write_text(old)
    assert not subprocess.check_output(['git','diff','--','android/engine/canvas-recorder.ts','android/engine/text-backend.ts'])
    if rec['compile'][mode]['exit']==0:
      rec['compile'][mode]['bytes']=os.path.getsize(dst)
      rec['compile'][mode]['file']=subprocess.check_output(['file',dst],text=True).strip()
  variants={'run':['bun','run',source]}
  for mode in ['jit','overlay-jit','aot','hardened']:
    if rec['compile'][mode]['exit']==0: variants[mode]=[str(out/(name+'-'+mode))]
  results={k:[] for k in variants}
  refs=None
  for n in range(7):
    modes=list(variants)
    modes=modes[n%len(modes):]+modes[:n%len(modes)]
    if n%2:modes.reverse()
    for mode in modes:
      try:
        r=execute(variants[mode],name+'-'+mode+'-'+str(n))
        actual=[(x['name'],x['geometry']) for x in r['results']]
        if refs is None:refs=actual
        if actual!=refs:raise RuntimeError('cross-runtime geometry differs')
        results[mode].append(r)
      except Exception as e:
        rec['execution'][mode]={'error':str(e)}
        print('execution failure',name,mode,str(e),flush=True)
    if any('error' in rec['execution'].get(k,{}) for k in variants):break
  for mode,rs in results.items():
    if len(rs)!=7:continue
    rec['execution'][mode]={'raw':rs,'process':{k:summary([r[k] for r in rs]) for k in ['wall_ms','cpu_ms','peak_sampled_pss_kib']},'stages':{x['name']:{k:summary([t[k] for r in rs for z in r['results'] if z['name']==x['name'] for t in z['times']]) for k in ['cascade','layout','total','load','imageWait','secondFlush','paint','serialization']} for x in rs[0]['results']}}
    print('RESULT',name,mode,json.dumps({'process':rec['execution'][mode]['process'],'stages':rec['execution'][mode]['stages']}),flush=True)
  rec['status']='pass' if all(len(results.get(k,[]))==7 for k in ['run','jit','overlay-jit','aot']) else 'fail'
  (out/'summary.json').write_text(json.dumps(report,indent=2))
  return rec['status']=='pass'
if __name__ == '__main__':
  if report['version']!='1.5.0':raise RuntimeError('exact pinned version not installed')
  try:
    success=attempt('nebula')
  except Exception as e:
    report['fatal']=str(e);print('FATAL',repr(e),flush=True);success=False
  finally:
    (out/'summary.json').write_text(json.dumps(report,indent=2))
    print('BUN_AOT_VERDICT',json.dumps({k:v['status'] for k,v in report['workloads'].items()}),flush=True)
  # retain measurement and failure logs, not large executable artifacts
  for p in out.iterdir():
    if p.name in ['nebula-jit','nebula-overlay-jit','nebula-aot','nebula-hardened']:p.unlink()
  raise SystemExit(0 if success else 1)
  