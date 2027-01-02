import json,pathlib,re,subprocess,sys,tempfile,shutil
binary,bundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
# One ordinary anonymous root visit after proven controlled correction.
# No credentials, challenges, retries, HTML/asset mirroring or page script execution.
with tempfile.TemporaryDirectory(prefix="aurora-github-root-") as tmp:
 p=subprocess.run([binary,bundle,"https://github.com/","--no-update-check","--smoke","--evidence-dir",tmp],capture_output=True,text=True,timeout=35)
 log=p.stdout+p.stderr
 identity=re.search(r'BROWSER_IDENTITY ([^\n]+)',log)
 http=re.search(r'DOCUMENT_HTTP status=(\d+) bytes=(\d+) challenge=(\d+)',log)
 mode=re.search(r'BUNDLE_EVAL mode=([^ ]+) stage_us=(\d+)',log)
 frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
 error=re.search(r'ERROR action=navigate ([^\n]{0,200})',log)
 stage=re.search(r'ERROR_STAGE ([^\n]{0,120})',log)
 stack=re.findall(r'^\s*aurora-engine\.js:\d+(?::\d+)?$',log,re.M)[:6]
 result=dict(identity=identity.group(1) if identity else None,http=dict(status=int(http.group(1)),bytes=int(http.group(2)),challenge=bool(int(http.group(3)))) if http else None,bundle=dict(mode=mode.group(1),stage_us=int(mode.group(2))) if mode else None,navigation=dict(frame=True,commands=int(frame.group(1)),ms=int(frame.group(2))) if frame else dict(frame=False,error='InternalError: interrupted' if error and 'InternalError' in error.group(1) and 'interrupted' in error.group(1) else 'Other navigation failure',stage=stage.group(1) if stage else None,stack=[s.strip() for s in stack]),returncode=p.returncode)
 (dest/'probe.json').write_text(json.dumps(result,indent=2))
 print('GITHUB_RULE_INDEX_LIVE',json.dumps(result,sort_keys=True),flush=True)
 assert identity and http and int(http.group(1))==200 and int(http.group(3))==0,"No qualified HTTP200 non-challenge response; no retry"
 assert mode and mode.group(1)=='trusted-bytecode',"Embedded bytecode not exercised"
 assert frame or error,"No navigation terminal evidence"
 if frame:
  assert p.returncode==0
  image=pathlib.Path(tmp)/'frame-001.png'
  assert image.is_file()
  shutil.copyfile(image,dest/'actual-first-frame.png')
