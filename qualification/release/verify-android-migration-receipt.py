#!/usr/bin/env python3
"""Read-only receipt verification. Historical migration validity is not fast-path admission."""
import hashlib,io,json,os,pathlib,re,subprocess,sys,zipfile,copy
REPO='Leonisaurov/webrender-engine'
REPO_ID=1478474112
CERT='58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df'
# A workflow ID alone is not a reviewed implementation. Pin the actual blobs
# in their respective immutable repositories; the historical profile never
# admits the native aggregate failure as fast-path success.
PROFILES={'historical-v12-reviewed-migration':{
 'version':12,
 'native':(477566375,'.github/workflows/android-v12-dom-editor-reconciliation.yml','35183efd67b4a27072d5046f05a31b1e0b340cb5'),
 'migration':(477591027,'.github/workflows/android-signed-v12-update.yml','33f04ad8694fe0a8d416e1925a4ddd20ae32e2a1'),
 'migrationBlobs':{'qualification/android/verify-v12-source.py':'d9edb5d16a6831f0f08b9d9831733f469e39a126','qualification/android/signed-v12-update.sh':'aa118363bd2d26c5b84005730153ad1ef570bb79'},
 'nativeOutcome':'failure','fastAdmissible':False}}
def require(v,msg):
 if not v:raise ValueError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def git(root,*args):return subprocess.check_output(['git','-C',str(root),*args],text=True).strip()
def hex_value(v,n):return isinstance(v,str) and bool(re.fullmatch('[a-f0-9]{'+str(n)+'}',v)) and any(c!='0' for c in v)
def positive(v):return type(v) is int and v>0
def exact_keys(d,keys):
 require(isinstance(d,dict) and set(d)==set(keys.split()),'receipt shape differs')
def canonical(raw):
 data=json.loads(raw.decode('utf-8'));require(raw==json.dumps(data,ensure_ascii=False,indent=2).encode()+b'\n','noncanonical JSON');return data
def validate_receipt(r):
 exact_keys(r,'schema platform profile versionCode versionName sourceRevision sourceTree rawApkSize unsignedApkSha256 packageSize packageSha256 signerSha256 previousPackageSha256 native migration')
 require(r['schema']==1 and r['platform']=='android' and r['profile'] in PROFILES,'unreviewed receipt profile')
 p=PROFILES[r['profile']];require(r['versionCode']==p['version'] and r['versionName']=='0.1.'+str(r['versionCode']-1),'version differs')
 for k in ('sourceRevision','sourceTree'):require(hex_value(r[k],40),k)
 for k in ('unsignedApkSha256','packageSha256','previousPackageSha256'):require(hex_value(r[k],64),k)
 require(r['signerSha256']==CERT,'signer differs')
 for k in ('rawApkSize','packageSize'):require(positive(r[k]) and r[k]<=32*1024*1024,k)
 for kind in ('native','migration'):
  a=r[kind];exact_keys(a,'workflowId head runId jobId artifactId artifactName artifactSha256 outcome')
  require(a['workflowId']==p[kind][0] and hex_value(a['head'],40),'unreviewed workflow or source')
  for k in ('runId','jobId','artifactId'):require(positive(a[k]),k)
  require(bool(re.fullmatch(r'aurora-[A-Za-z0-9-]{1,100}',a['artifactName'])) and hex_value(a['artifactSha256'],64),'artifact descriptor differs')
  require(a['outcome']==(p['nativeOutcome'] if kind=='native' else 'success'),'qualification outcome differs')
 require(r['native']['head']==r['sourceRevision'],'native source differs')
 return p
def verify_metadata(desc,run,job,artifact):
 require(run['id']==desc['runId'] and run['head_sha']==desc['head'] and run['workflow_id']==desc['workflowId'] and run['status']=='completed' and run['event']=='push' and run['conclusion']==desc['outcome'],'run identity/outcome differs')
 require(run['repository']['id']==REPO_ID and run['head_repository']['id']==REPO_ID,'foreign repository')
 require(job['id']==desc['jobId'] and job['run_id']==desc['runId'] and job['conclusion']==desc['outcome'],'job identity/outcome differs')
 require(artifact['id']==desc['artifactId'] and artifact['name']==desc['artifactName'] and artifact['expired'] is False and artifact['digest']=='sha256:'+desc['artifactSha256'],'artifact identity/digest/expiry differs')
 ar=artifact['workflow_run'];require(ar['id']==desc['runId'] and ar['head_sha']==desc['head'] and ar['repository_id']==REPO_ID and ar['head_repository_id']==REPO_ID,'artifact provenance differs')
def api(path,dest=None):
 require(bool(re.fullmatch(r'(runs|jobs|artifacts)/[1-9]\d*(/zip)?',path)),'unexpected API path')
 args=['curl','--fail','--silent','--show-error','--location','--proto','=https','--proto-redir','=https','-H','Authorization: Bearer '+os.environ['GH_TOKEN'],'https://api.github.com/repos/'+REPO+'/actions/'+path]
 if dest:subprocess.run([*args,'-o',str(dest)],check=True);return
 return json.loads(subprocess.check_output(args))
def archive(desc,path,artifact):
 b=path.read_bytes();require(len(b)==artifact['size_in_bytes'] and sha(b)==desc['artifactSha256'],'archive bytes differ');return b
def member(raw,name,limit):
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  names=[i for i in z.infolist() if i.filename==name or i.filename.endswith('/'+name)]
  require(len(names)==1 and 0<names[0].file_size<=limit,'missing, duplicate or oversized '+name)
  return z.read(names[0])
def payload(raw):
 out={};seen=set();total=0
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  for i in z.infolist():
   require(i.filename not in seen and not i.filename.startswith('/') and '..' not in pathlib.PurePosixPath(i.filename).parts,'invalid APK entry');seen.add(i.filename)
   if re.fullmatch(r'META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))',i.filename,re.I):continue
   total+=i.file_size;require(i.file_size<=16*1024*1024 and total<=64*1024*1024,'APK payload limit')
   out[i.filename]=(i.compress_type,i.file_size,sha(z.read(i)))
 return out
def feed_check(feed,code,apk):
 require(set(feed)=={'schema','package','versionCode','versionName','size','sha256','signerSha256','apk'},'feed shape differs')
 require(feed['schema']==2 and feed['package']=='dev.aurora.browser' and feed['versionCode']==code and feed['versionName']=='0.1.'+str(code-1) and feed['size']==len(apk) and feed['sha256']==sha(apk) and feed['signerSha256']==CERT and feed['apk']=='https://leonisaurov.github.io/webrender-engine/android/aurora-'+str(code)+'.apk','feed binding differs')
def cert_evidence(archive,code):
 cert=member(archive,'v'+str(code)+'-certificate.txt',32768).decode()
 require(re.findall(r'^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]+)$',cert,re.M)==[CERT],'official signer evidence differs')
 for s in (1,2,3):require(re.search(r'^Verified using v'+str(s)+r' scheme.*: true$',cert,re.M),'signature scheme missing')
 badging=member(archive,'v'+str(code)+'-badging.txt',128*1024).decode()
 require("package: name='dev.aurora.browser' versionCode='"+str(code)+"' versionName='0.1."+str(code-1)+"'" in badging,'official package evidence differs')
 entries=member(archive,'v'+str(code)+'-entries.txt',65536).decode().splitlines()
 for abi in ('arm64-v8a','x86_64'):require('lib/'+abi+'/libaurora_qjs_jni.so' in entries,'official ABI evidence missing')
def verify_evidence(r,profile,source,migration,raw_archive,migration_archive):
 n=r['versionCode'];p=n-1
 prior=(migration/'qualification/android'/f'aurora-{p}.apk').read_bytes();signed=(migration/'qualification/android'/f'aurora-{n}.apk').read_bytes()
 original=member(raw_archive,'aurora-browser-smoke.apk',32*1024*1024)
 require(len(prior)>0 and sha(prior)==r['previousPackageSha256'],'prior signed bytes differ')
 require(len(signed)==r['packageSize'] and sha(signed)==r['packageSha256'],'signed bytes differ')
 require(len(original)==r['rawApkSize'] and sha(original)==r['unsignedApkSha256'],'raw bytes differ')
 require(member(raw_archive,'SOURCE_SHA',1024).decode().strip()==r['sourceRevision'],'raw source marker differs')
 require(len(payload(original))==28 and payload(original)==payload(signed),'non-signature APK payload differs')
 raw=member(migration_archive,f'source-v{n}.json',65536);require(raw==(migration/'qualification/android'/f'source-v{n}.json').read_bytes(),'migration source record differs')
 source_record=json.loads(raw)
 for key,value in [('sourceSha',r['sourceRevision']),('sourceTree',r['sourceTree']),('rawApkSha256',r['unsignedApkSha256']),('signedApkSha256',r['packageSha256']),('signedSigner',CERT)]:require(source_record[key]==value,'migration record binding '+key)
 proof=member(migration_archive,'source-verification.txt',128*1024).decode()
 require(f'SIGNED_V{n}_EXACT_SOURCE_PAYLOAD_28_ENTRIES_OK {r["sourceRevision"]} {r["sourceTree"]}' in proof,'qualified source receipt missing')
 require('V12_RELEASE_SPECIFIC_NATIVE_AND_TEST_ONLY_REPLAY_EVIDENCE_OK' in proof,'release-specific gate missing')
 for code,apk,name in [(p,prior,f'live-v{p}-feed.json'),(n,signed,f'candidate-v{n}-feed.json')]:
  raw=member(migration_archive,name,32768);require(raw==(migration/'qualification/android'/f'update-v2-v{code}.json').read_bytes(),'migration feed differs');feed_check(json.loads(raw),code,apk);cert_evidence(migration_archive,code)
 require(json.loads(member(migration_archive,f'current-public-v{p}-feed.json',32768))==json.loads(member(migration_archive,f'live-v{p}-feed.json',32768)),'prior public feed differs')
 legacy=member(migration_archive,'legacy-v3-feed.json',32768);require(json.loads(legacy)==json.loads(pathlib.Path('public/android/update.json').read_bytes()),'legacy signing cohort differs')
 log=member(migration_archive,'physical-update.log',1024*1024).decode().splitlines()
 for marker in (f'SIGNED_V{p}_TO_V{n}_IN_PLACE_STATE_RETAINED',f'SIGNED_V{n}_REJECTS_SAME_SIGNER_DOWNGRADE',f'SIGNED_V{n}_COLD_BUBBLE_RESTORATION_OK',f'SIGNED_V{n}_ZEN_TABS_OK',f'SIGNED_V{n}_DARK_CHROME_OK',f'SIGNED_V{n}_NATIVE_HORIZONTES_PHYSICAL_PALETTES_OK'):require(marker in log,'physical migration marker missing '+marker)
 first=member(migration_archive,f'first-install-v{p}.txt',8192)
 require(first.strip() and first==member(migration_archive,f'first-install-v{n}.txt',8192),'firstInstallTime changed')
 require(b'INSTALL_FAILED_VERSION_DOWNGRADE' in member(migration_archive,f'v{n}-rejected-downgrade.txt',8192),'downgrade refusal missing')
 return {'schema':1,'migrationVerified':True,'fastAdmissible':profile['fastAdmissible'] and r['native']['outcome']=='success','sourceRevision':r['sourceRevision'],'sourceTree':r['sourceTree'],'versionCode':n,'packageSha256':r['packageSha256'],'previousPackageSha256':r['previousPackageSha256'],'signerSha256':CERT,'payloadEntries':28,'migrationRunId':r['migration']['runId'],'nativeOutcome':r['native']['outcome']}
def expect_rejected(fn):
 try:fn()
 except (ValueError,KeyError,TypeError,zipfile.BadZipFile):return
 raise RuntimeError('tamper unexpectedly accepted')
def main():
 r=canonical(pathlib.Path(sys.argv[1]).read_bytes());p=validate_receipt(r);source=pathlib.Path(sys.argv[2]);migration=pathlib.Path(sys.argv[3]);out=pathlib.Path(sys.argv[4]);out.mkdir()
 require(git(source,'rev-parse','HEAD')==r['sourceRevision'] and git(source,'rev-parse','HEAD^{tree}')==r['sourceTree'],'native checkout differs')
 require(git(migration,'rev-parse','HEAD')==r['migration']['head'],'migration checkout differs')
 for kind,root in [('native',source),('migration',migration)]:
  _,path,blob=p[kind];require(git(root,'rev-parse','HEAD:'+path)==blob,'unreviewed workflow implementation')
 for path,blob in p['migrationBlobs'].items():require(git(migration,'rev-parse','HEAD:'+path)==blob,'unreviewed migration verifier')
 archives={}
 for kind in ('native','migration'):
  desc=r[kind];run=api('runs/'+str(desc['runId']));job=api('jobs/'+str(desc['jobId']));artifact=api('artifacts/'+str(desc['artifactId']))
  verify_metadata(desc,run,job,artifact)
  if kind=='migration':
   for step in ('Verify immutable evidence provenance and actual combined source qualification','Verify candidate commit/tree and manifest version','Verify both signed archives and exact current/proposed feeds','Actual same-signer update, preserved preferences, downgrade and native sample','Require complete actual signed migration'):
    require(any(s['name']==step and s['conclusion']=='success' for s in job['steps']),'actual migration step absent')
  for obj,key,bad in [(run,'workflow_id',0),(run,'head_sha','0'*40),(job,'conclusion','cancelled'),(artifact,'expired',True),(artifact,'digest','sha256:'+'0'*64)]:
   original=obj[key];obj[key]=bad;expect_rejected(lambda:verify_metadata(desc,run,job,artifact));obj[key]=original
  dest=out/(kind+'.zip');api('artifacts/'+str(desc['artifactId'])+'/zip',dest);archives[kind]=archive(desc,dest,artifact)
  dest.unlink()
 result=verify_evidence(r,p,source,migration,archives['native'],archives['migration'])
 for k,v in [('profile','unreviewed'),('sourceRevision','0'*40),('signerSha256','0'*64)]:
  bad=copy.deepcopy(r);bad[k]=v;expect_rejected(lambda:validate_receipt(bad))
 bad=copy.deepcopy(r);bad['packageSha256']='a'*64;expect_rejected(lambda:verify_evidence(bad,p,source,migration,archives['native'],archives['migration']))
 require(result['migrationVerified'] and not result['fastAdmissible'],'historical aggregate failure must not be admitted')
 (out/'verified-receipt.json').write_text(json.dumps(result,indent=2)+'\n')
 print('ACTUAL_ANDROID_SIGNED_MIGRATION_RECEIPT_VERIFIED_NOT_FAST_ELIGIBLE',json.dumps(result))
 print('ANDROID_RECEIPT_TAMPER_REJECTED')
if __name__=='__main__':
 try: main()
 except Exception as e:
  print('ANDROID_MIGRATION_RECEIPT_REFUSED',type(e).__name__,str(e) if isinstance(e,ValueError) else 'verification failed')
  sys.exit(1)
