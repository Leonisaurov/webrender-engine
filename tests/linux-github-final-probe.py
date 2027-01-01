import os, pathlib, re, subprocess, sys, tempfile, time, json
binary,bundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
# A single top-level anonymous ordinary visit; no credentials, challenge
# handling, retries or live site page bytes are kept in the evidence artifact.
with tempfile.TemporaryDirectory(prefix="aurora-github-probe-") as tmp:
    p=subprocess.run([binary,bundle,"https://github.com/","--no-update-check","--smoke","--evidence-dir",tmp],capture_output=True,text=True,timeout=35)
    log=p.stdout+p.stderr
    identity=re.search(r'BROWSER_IDENTITY ([^\n]+)',log)
    http=re.search(r'DOCUMENT_HTTP status=(\d+) bytes=(\d+) challenge=(\d+)',log)
    mode=re.search(r'BUNDLE_EVAL mode=([^ ]+) stage_us=(\d+)',log)
    frame=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
    error=re.search(r'ERROR action=navigate ([^\n]{0,80})',log)
    result=dict(identity=identity.group(1) if identity else None,http=dict(status=int(http.group(1)),bytes=int(http.group(2)),challenge=bool(int(http.group(3)))) if http else None,bundle=dict(mode=mode.group(1),stage_us=int(mode.group(2))) if mode else None,navigation=dict(frame=True,commands=int(frame.group(1)),ms=int(frame.group(2))) if frame else dict(frame=False,error='InternalError: interrupted' if error and 'InternalError' in error.group(1) and 'interrupted' in error.group(1) else 'Other navigation failure'),returncode=p.returncode)
    (dest/"probe.json").write_text(json.dumps(result,indent=2))
    print("ACTUAL_GITHUB_PROBE",json.dumps(result,sort_keys=True))
    assert identity and http and int(http.group(1))==200 and int(http.group(3))==0, "No qualified HTTP 200 non-challenge response; do not repeat automatically"
    assert mode and mode.group(1)=='trusted-bytecode',"v14 bundled bytecode path not exercised"
    assert frame or error,"No navigation terminal evidence"
