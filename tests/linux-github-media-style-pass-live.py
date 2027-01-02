import hashlib,json,pathlib,re,struct,subprocess,sys,tempfile
binary,bundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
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
# One ordinary unauthenticated top-level root request. No challenge retry.
with tempfile.TemporaryDirectory(prefix="aurora-github-root-") as tmp:
 p=subprocess.run([binary,bundle,"https://github.com/","--no-update-check","--smoke","--evidence-dir",tmp],capture_output=True,text=True,timeout=35)
 log=p.stdout+p.stderr
 identity=re.search(r'BROWSER_IDENTITY ([^\n]+)',log)
 http=re.search(r'DOCUMENT_HTTP status=(\d+) bytes=(\d+) challenge=(\d+)',log)
 mode=re.search(r'BUNDLE_EVAL mode=([^ ]+) stage_us=(\d+)',log)
 stage=re.search(r'ERROR_STAGE ([^\n]{0,120})',log)
 navigation=parse(log,p)
 navigation['stage']=stage.group(1) if stage else None
 success_memory=re.search(r'ENGINE_SUCCESS_MEMORY memory_used=(\d+) malloc=(\d+) malloc_limit=(\d+)',log)
 navigation['successMemory']=[int(x) for x in success_memory.groups()] if success_memory else None
 # Map numeric trusted-bundle coordinates to repository source modules. Never record page text.
 source=pathlib.Path(bundle).read_text().splitlines()
 modules=[]
 for i,line in enumerate(source):
  m=re.match(r'\s*//\s+((?:src|android|linux)/[\w./-]+\.(?:ts|js))\s*$',line)
  if m:modules.append((i+1,m.group(1)))
 coordinates=[]
 for frame in navigation['stack']:
  m=re.match(r'(outer|cause) aurora-engine\.js:(\d+)(?::(\d+))?',frame)
  if not m:continue
  offset=int(m.group(2))
  prior=[v for v in modules if v[0]<=offset]
  module=prior[-1][1] if prior else None
  coordinates.append(dict(kind=m.group(1),line=offset,column=int(m.group(3)) if m.group(3) else None,module=module))
  if 1<=offset<=len(source):
   print('TRUSTED_SOURCE_FRAME',m.group(1),module,offset,source[offset-1].strip()[:200],flush=True)
 navigation['mappedStack']=coordinates
 result=dict(identity=identity.group(1) if identity else None,http=dict(status=int(http.group(1)),bytes=int(http.group(2)),challenge=bool(int(http.group(3)))) if http else None,bundle=dict(mode=mode.group(1),stage_us=int(mode.group(2))) if mode else None,navigation=navigation)
 if not identity or not http or int(http.group(1))!=200 or int(http.group(3))!=0:
  (dest/'probe.json').write_text(json.dumps(result,indent=2));print('GITHUB_ROOT_OBSERVATION_NO_RETRY',json.dumps(result,sort_keys=True),flush=True)
  raise SystemExit('No qualified HTTP200 non-challenge response; no retry')
 assert mode and mode.group(1)=='trusted-bytecode',"Embedded bytecode not exercised"
 assert navigation['frame'] or navigation['error'],"No terminal evidence"
 if navigation['frame']:
  assert p.returncode==0
  image=pathlib.Path(tmp)/'frame-001.png'
  assert image.is_file()
  data=image.read_bytes();assert data[:8]==b'\x89PNG\r\n\x1a\n';navigation['frameSha256']=hashlib.sha256(data).hexdigest();navigation['frameDimensions']=list(struct.unpack('>II',data[16:24]))
 (dest/'probe.json').write_text(json.dumps(result,indent=2))
 print('GITHUB_CONTAINER_LOOKUP_ROOT_OBSERVATION',json.dumps(result,sort_keys=True),flush=True)
