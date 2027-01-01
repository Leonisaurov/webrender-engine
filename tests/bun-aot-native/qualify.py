"""Test-only fixed source L12 AOT/JIT + real GTK Cairo/Pango; no production integration."""
import subprocess,time,os,pathlib,json,hashlib,statistics,re,sys,signal
from PIL import Image,ImageChops
out=pathlib.Path(sys.argv[1]).resolve();out.mkdir(parents=True,exist_ok=True)
baseline,bundle,host=map(lambda p:pathlib.Path(p).resolve(),sys.argv[2:5])
def compile_(cmd,name):
 t=time.monotonic();p=subprocess.run(cmd,text=True,capture_output=True,timeout=240)
 (out/(name+'.compile.log')).write_text(p.stdout+'\n'+p.stderr)
 print('COMPILE',name,p.returncode,round(time.monotonic()-t,3),(p.stdout+'\n'+p.stderr)[-3000:],flush=True)
 if p.returncode:raise RuntimeError('compile '+name)
 return {'ms':(time.monotonic()-t)*1000,'bytes':(out/('worker-'+name)).stat().st_size}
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


def pss(pid):
 try:
  return next(int(x.split()[1]) for x in pathlib.Path(f'/proc/{pid}/smaps_rollup').read_text().splitlines() if x.startswith('Pss:'))
 except (OSError,StopIteration,ProcessLookupError):return 0
def children(pid):
 try:return list(map(int,pathlib.Path(f'/proc/{pid}/task/{pid}/children').read_text().split()))
 except (OSError,ValueError):return []
def execute(cmd,label,expect=0):
 d=out/label;d.mkdir();log=d/'native.log';t=time.monotonic();peak=0;hostpeak=0;childpeak=0;firstdraw=None;samples=0
 with log.open('w') as f:
  p=subprocess.Popen(list(map(str,cmd)),stdout=f,stderr=subprocess.STDOUT,env={**os.environ,'GSK_RENDERER':'cairo'})
  while p.poll() is None:
   own=pss(p.pid);workers=sum(pss(x) for x in children(p.pid));peak=max(peak,own+workers);hostpeak=max(hostpeak,own);childpeak=max(childpeak,workers);samples+=1
   if firstdraw is None and 'GTK_DRAW_CALLBACK_OK' in log.read_text(errors='replace'):firstdraw=(time.monotonic()-t)*1000
   if time.monotonic()-t>65:
    p.terminate();p.wait(timeout=4);raise RuntimeError('timeout '+label)
   time.sleep(.01)
 text=log.read_text(errors='replace');worker=re.search(r'^AOT_WORKER_PID (\d+)$',text,re.M)
 if worker:
  try:os.kill(int(worker[1]),0);raise AssertionError('worker remains '+label)
  except ProcessLookupError:pass
 if expect==0 and p.returncode:raise RuntimeError(label+' failed '+text[-5000:])
 if expect!=0 and p.returncode==0:raise RuntimeError(label+' unexpectedly accepted')
 records=[json.loads(x[len('IPC_METRIC '):]) for x in text.splitlines() if x.startswith('IPC_METRIC ')]
 replay=[json.loads(x[len('NATIVE_REPLAY '):]) for x in text.splitlines() if x.startswith('NATIVE_REPLAY ')]
 return {'exit':p.returncode,'wallMs':(time.monotonic()-t)*1000,'firstDrawMsObserved':firstdraw,'peakCombinedPssKiB':peak,'peakHostPssKiB':hostpeak,'peakWorkerPssKiB':childpeak,'samples':samples,'ipc':records,'replay':replay,'log':str(log)}
def compare(a,b):
 x,y=(Image.open(p).convert('RGB') for p in (a,b));assert x.size==y.size==(960,700)
 delta=ImageChops.difference(x,y);count=sum(1 for v in delta.getdata() if v!=(0,0,0))
 return {'differentPixels':count,'totalPixels':960*700,'exact':count==0}
report={'sourceFoundation':'fdb951debe6e18b3c4de93ec523a478b9f7908fc','compile':{},'runs':{},'backend':os.environ.get('GDK_BACKEND','?'),'baseline':[]}
try:
 if os.environ.get('AURORA_REUSE_WORKERS')!='1':
  originals=aot_type_overlay()
  try:
   for mode,flags in [('jit',['--no-aot']),('aot',['--aot','--disallow-code-generation-from-strings=strict'])]:
    report['compile'][mode]=compile_(['bun','build','--compile',*flags,'tests/bun-aot-native/fixed-worker.ts','--outfile',str(out/('worker-'+mode))],mode)
  finally:
   for path,old in originals.items():path.write_text(old)
  assert not subprocess.check_output(['git','diff','--','android/engine/canvas-recorder.ts','android/engine/text-backend.ts'])
 else:
  raise RuntimeError('unexpected worker reuse mode')
 for i in range(3):
  order=['base','jit','aot'] if i%2==0 else ['aot','jit','base']
  for mode in order:
   label=f'{mode}-{i}';dest=out/label/'frame.png'
   if mode=='base':
    row=execute([baseline,bundle,'linux/native/fixture.html','960','700',dest,'--window-smoke'],label)
    report['baseline'].append(row)
   else:
    row=execute([host,out/('worker-'+mode),dest],label);assert len(row['replay'])==8
    report['runs'].setdefault(mode,[]).append(row)
 ref=out/'base-0'/'frame.png';refjson=json.loads(pathlib.Path(str(ref)+'.json').read_text())
 reference=out/'jit-0'/'frame.png';referencejson=json.loads(pathlib.Path(str(reference)+'.json').read_text())['commands']
 for mode in ('jit','aot'):
  for i in range(3):
   p=out/f'{mode}-{i}'/'frame.png'
   assert compare(reference,p)['exact'],'JIT/AOT raster mismatch'
   obj=json.loads(pathlib.Path(str(p)+'.json').read_text())
   assert obj['commands']==referencejson,'JIT/AOT command mismatch'
 report['nativeBaselinePixels']=compare(ref,reference);report['nativeBaselineCommandsExact']=refjson==referencejson
 print('AOT_NATIVE_BASELINE_MATCH',json.dumps({k:report[k] for k in ['nativeBaselinePixels','nativeBaselineCommandsExact']}),flush=True)
 for mode,rows in report['runs'].items():
  first=[x['firstDrawMsObserved'] for x in rows if x['firstDrawMsObserved'] is not None]
  renders=[r for row in rows for r in row['ipc'] if r['op']==2];cached=[r for row in rows for r in row['ipc'] if r['op']==3]
  summary={'firstDrawMsMedian':statistics.median(first),'combinedPssKiBMedian':statistics.median(x['peakCombinedPssKiB'] for x in rows),'hostPssKiBMedian':statistics.median(x['peakHostPssKiB'] for x in rows),'workerPssKiBMedian':statistics.median(x['peakWorkerPssKiB'] for x in rows),'renderRttMsMedian':statistics.median(r['roundtrip_us'] for r in renders)/1000,'cachedRttMsMedian':statistics.median(r['roundtrip_us'] for r in cached)/1000,'cairoReplayMsMedian':statistics.median(r['cairo_us'] for row in rows for r in row['replay'])/1000,'metricCalls':sorted({r['metric_calls'] for r in renders}),'workerBinaryBytes':report['compile'][mode]['bytes']}
  report[mode+'Summary']=summary;print('AOT_NATIVE_GTK_RESULT',mode,json.dumps(summary),flush=True)
 report['baselineSummary']={'firstDrawMsMedian':statistics.median(x['firstDrawMsObserved'] for x in report['baseline']),'combinedPssKiBMedian':statistics.median(x['peakCombinedPssKiB'] for x in report['baseline'])}
 print('NATIVE_QUICKJS_BASELINE',json.dumps(report['baselineSummary']),flush=True)
 cancel=execute([host,out/'worker-aot',out/'cancel'/'unused.png','cancel'],'cancel');assert 'AOT_NATIVE_CANCEL_REAPED' in pathlib.Path(cancel['log']).read_text()
 report['cancel']='worker killed and reaped'
 nebula=execute([host,out/'worker-aot',out/'nebula'/'frame.png','nebula'],'nebula',expect=1)
 report['originalNebulaNegative']=nebula
 print('AOT_ORIGINAL_NEBULA_REFUSAL',pathlib.Path(nebula['log']).read_text()[-2500:],flush=True)
 assert report['nativeBaselinePixels']['exact'] and report['nativeBaselineCommandsExact'],'real L12 baseline parity not established'
 print('AOT_NATIVE_GTK_FIXED_FIXTURE_PASS',flush=True)
finally:
 (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
 for p in out.glob('worker-*'):
  if p.is_file():p.unlink()
