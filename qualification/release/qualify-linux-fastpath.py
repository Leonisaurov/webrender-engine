#!/usr/bin/env python3
"""Reviewed Linux-only fast path. No external site probing or deployment."""
import hashlib,json,os,pathlib,re,subprocess,sys,time
ROOT=pathlib.Path.cwd(); TMP=pathlib.Path(os.environ['RUNNER_TEMP'])/'native-release-fastpath'
REPO='Leonisaurov/webrender-engine'; REPO_ID=1478474112
WEB_WORKFLOW_ID=473796773
# New native release workflows must be added by a reviewed source change
# (or use this existing qualified workflow); arbitrary success is insufficient.
NATIVE_WORKFLOW_IDS={477528030}
PUBLIC='preview/github-pages'; STAGE='preview/native-release-qualification'
def run(*args,**kw):return subprocess.run(args,check=True,**kw)
def git(*args):return subprocess.check_output(['git',*args],text=True).strip()
def require(ok,message):
 if not ok:raise RuntimeError(message)
def sha(s,n):return isinstance(s,str) and bool(re.fullmatch('[a-f0-9]{'+str(n)+'}',s)) and any(c!='0' for c in s)
def integer(n):return type(n) is int and n>0
def api(path,output=None):
 token=os.environ['GH_TOKEN'];url='https://api.github.com/repos/'+REPO+'/'+path
 args=['curl','--fail','--silent','--show-error','--location','--proto','=https','--proto-redir','=https','-H','Authorization: Bearer '+token,url]
 if output:
  run(*args,'-o',str(output));return
 return json.loads(subprocess.check_output(args))
def verify_run(r,id,head,workflow):
 require(r['id']==id and r['head_sha']==head and r['workflow_id']==workflow and r['event']=='push' and r['status']=='completed' and r['conclusion']=='success','run source/workflow/conclusion differs')
 require(r['repository']['id']==REPO_ID and r['head_repository']['id']==REPO_ID,'foreign run repository')
def verify_artifact(a,id,run_id,head,name,digest):
 require(a['id']==id and a['name']==name and not a['expired'] and a['digest']=='sha256:'+digest,'artifact identity/digest/expiry differs')
 require(a['workflow_run']['id']==run_id and a['workflow_run']['head_sha']==head and a['workflow_run']['head_repository_id']==REPO_ID,'artifact run provenance differs')
def main():
 start=time.monotonic();target=git('rev-parse','HEAD');base=git('rev-parse','HEAD^1');branch=os.environ['GITHUB_REF_NAME']
 require(branch in (PUBLIC,STAGE) and os.environ.get('GITHUB_EVENT_NAME')=='push','not an eligible push')
 if branch==PUBLIC:require(os.environ.get('EXPECTED_PREVIOUS_REF')==base,'public push is not direct previous distribution first parent')
 changes=[line.split('\t') for line in git('diff','--name-status','--no-renames',base,target).splitlines()]
 receipts=[p for status,p in changes if status=='A' and re.fullmatch(r'qualification/release/receipts/linux-[1-9]\d{0,9}\.json',p)]
 require(len(receipts)==1,'no single reviewed Linux release receipt; full qualification required')
 p=ROOT/receipts[0]; raw=p.read_text(encoding='utf-8'); rec=json.loads(raw)
 keys={'schema','platform','versionCode','sourceRevision','packageSha256','nativeRunId','nativeArtifactId','nativeArtifactSha256','nativeJobId','nativeWorkflowId','nativeArtifactName','previousDistribution','webSource','webRunId','webArtifactId','webArtifactSha256'}
 require(set(rec)==keys and raw==json.dumps(rec,ensure_ascii=False,indent=2)+'\n','unknown/duplicate/noncanonical receipt')
 require(rec['schema']==1 and rec['platform']=='linux' and integer(rec['versionCode']) and rec['versionCode']<=2147483647,'invalid Linux receipt')
 require(receipts[0]=='qualification/release/receipts/linux-'+str(rec['versionCode'])+'.json','receipt name/version mismatch')
 require(rec['previousDistribution']==base and sha(base,40) and sha(rec['webSource'],40) and sha(rec['sourceRevision'],40),'exact prior distribution/source required')
 for k in ('packageSha256','nativeArtifactSha256','webArtifactSha256'):require(sha(rec[k],64),'invalid '+k)
 for k in ('nativeRunId','nativeArtifactId','nativeJobId','nativeWorkflowId','webRunId','webArtifactId'):require(integer(rec[k]),'invalid '+k)
 require(rec['nativeWorkflowId'] in NATIVE_WORKFLOW_IDS,'native workflow not reviewed for fast release')
 require(bool(re.fullmatch(r'aurora-linux-[A-Za-z0-9-]{1,100}',rec['nativeArtifactName'])),'invalid native artifact name')
 name='aurora-linux-x86_64-'+str(rec['versionCode'])+'.tar.gz'
 require(sorted(changes)==sorted([['A',receipts[0]],['A','public/linux/'+name],['M','public/linux/update.json']]),'unexpected source/asset delta; full qualification required')
 if branch==STAGE:
  live=api('git/ref/heads/preview/github-pages');require(live['object']['sha']==base,'release stage is not based on current public branch')
 wr=api('actions/runs/'+str(rec['webRunId']));verify_run(wr,rec['webRunId'],base,WEB_WORKFLOW_ID)
 require(wr['head_branch']==PUBLIC and wr['path'].split('@')[0]=='.github/workflows/aurora-pages-preview.yml','previous run not public Pages')
 jobs=api('actions/runs/'+str(rec['webRunId'])+'/jobs?per_page=100')
 require(any(j['name']=='deploy' and j['conclusion']=='success' for j in jobs['jobs']),'previous deployment not successful')
 wa=api('actions/artifacts/'+str(rec['webArtifactId']));verify_artifact(wa,rec['webArtifactId'],rec['webRunId'],base,'github-pages',rec['webArtifactSha256'])
 nr=api('actions/runs/'+str(rec['nativeRunId']));verify_run(nr,rec['nativeRunId'],rec['sourceRevision'],rec['nativeWorkflowId'])
 nj=api('actions/jobs/'+str(rec['nativeJobId']));require(nj['id']==rec['nativeJobId'] and nj['run_id']==rec['nativeRunId'] and nj['conclusion']=='success','exact native qualification job failed')
 na=api('actions/artifacts/'+str(rec['nativeArtifactId']));verify_artifact(na,rec['nativeArtifactId'],rec['nativeRunId'],rec['sourceRevision'],rec['nativeArtifactName'],rec['nativeArtifactSha256'])
 TMP.mkdir()
 for name_,data in [('web-run',wr),('web-artifact',wa),('native-run',nr),('native-artifact',na),('receipt',rec)]:(TMP/(name_+'.json')).write_text(json.dumps(data,indent=2)+'\n')
 api('actions/artifacts/'+str(rec['webArtifactId'])+'/zip',TMP/'web.zip')
 api('actions/artifacts/'+str(rec['nativeArtifactId'])+'/zip',TMP/'native.zip')
 run(sys.executable,'qualification/release/safe-release-artifact.py','pages',str(TMP/'web.zip'),'dist',rec['webArtifactSha256'])
 run(sys.executable,'qualification/release/safe-release-artifact.py','package',str(TMP/'native.zip'),str(TMP/'qualified.tar.gz'),rec['nativeArtifactSha256'],'--name',name)
 run('node','scripts/native-release-overlay.mjs',base,target,rec['webSource'],'dist',str(TMP/'qualified.tar.gz'),str(TMP/'receipt.json'))
 run('node','tests/pages-linux-release.mjs')
 run('node','tests/native-release-served-smoke.mjs',rec['webSource'])
 print('NATIVE_RELEASE_FASTPATH_SECONDS',round(time.monotonic()-start,3))
if __name__=='__main__':
 try:main()
 except Exception as e:
  # Never print subprocess exception argv: curl headers may contain token.
  print('NATIVE_RELEASE_FASTPATH_REFUSED',type(e).__name__,str(e) if isinstance(e,RuntimeError) else 'verification failed')
  sys.exit(1)
