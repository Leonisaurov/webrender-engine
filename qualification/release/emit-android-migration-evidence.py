#!/usr/bin/env python3
"""Stable future migration preparation and final record emitter, no signing."""
import importlib.util,json,os,pathlib,subprocess,sys
spec=importlib.util.spec_from_file_location('contract',pathlib.Path(__file__).with_name('canonical-android-evidence.py'))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
old=c.old
def canonical_file(path):
 raw=path.read_bytes();obj=json.loads(raw);c.require(raw==c.canonical(obj),'noncanonical migration plan');return obj
def validate_plan(plan,registry=c.APPROVED_PROFILES):
 c.exact(plan,'schema platform profile sourceRevision sourceTree versionCode versionName previousVersionCode previousPackageSha256 rawApkSize unsignedApkSha256 packageSize packageSha256 signerSha256 native checks')
 c.require(plan['profile'] in registry,'no approved stable migration profile')
 # The migration job cannot know its future artifact ID/digest. Validate all
 # immutable inputs against the same contract with a placeholder descriptor
 # used only for schema validation. Never publish this placeholder.
 approved=registry[plan['profile']]
 d={'workflowId':approved['migration']['workflowId'],'head':'1'*40,'runId':1,'jobId':1,'artifactId':1,'artifactName':'aurora-validation-placeholder','artifactSha256':'1'*64,'outcome':'success'}
 c.validate_contract({**plan,'migration':d},registry)
 return approved
def inputs(plan,root):
 p,n=plan['previousVersionCode'],plan['versionCode']
 directory=root/'qualification/android'
 return directory/f'aurora-{p}.apk',directory/f'aurora-{n}.apk',directory/f'update-v2-v{p}.json',directory/f'update-v2-v{n}.json'
def inspect_native(plan,profile,source,raw_path):
 c.verify_checkout(source,plan['sourceRevision'],plan['sourceTree'],profile['native'])
 for name,desc in plan['checks'].items():
  for path,blob in profile['checks'][name]['blobs'].items():c.require(old.git(source,'rev-parse','HEAD:'+path)==blob,'source check implementation differs')
  c.verify_check(desc,old.api('runs/'+str(desc['runId'])),old.api('jobs/'+str(desc['jobId'])),profile['checks'][name])
 d=plan['native'];run=old.api('runs/'+str(d['runId']));job=old.api('jobs/'+str(d['jobId']));a=old.api('artifacts/'+str(d['artifactId']))
 old.verify_metadata(d,run,job,a);c.green_steps(job,profile['native']['requiredSteps'])
 archive_path=raw_path.with_suffix('.zip')
 old.api('artifacts/'+str(d['artifactId'])+'/zip',archive_path)
 b=old.archive(d,archive_path,a);archive_path.unlink()
 c.require(old.member(b,'SOURCE_SHA',1024).decode().strip()==plan['sourceRevision'],'raw artifact source differs')
 raw=old.member(b,'aurora-browser-smoke.apk',32*1024*1024)
 c.require(len(raw)==plan['rawApkSize'] and old.sha(raw)==plan['unsignedApkSha256'],'raw apk digest differs')
 raw_path.write_bytes(raw)
def verify_official_apk(path,code,out,tools):
 prefix=f'v{code}'
 cert=subprocess.check_output([str(tools/'apksigner'),'verify','--verbose','--print-certs',str(path)])
 badging=subprocess.check_output([str(tools/'aapt2'),'dump','badging',str(path)])
 import zipfile
 with zipfile.ZipFile(path) as z:
  c.require(z.testzip() is None,'signed APK CRC check failed')
  entries=('\n'.join(z.namelist())+'\n').encode()
 # Check precisely the same official evidence parser required by final verifier.
 import io
 mem=io.BytesIO()
 with zipfile.ZipFile(mem,'w') as z:
  for suffix,data in [('certificate.txt',cert),('badging.txt',badging),('entries.txt',entries)]:
   name=prefix+'-'+suffix;z.writestr(name,data);(out/name).write_bytes(data)
 old.cert_evidence(mem.getvalue(),code)
def prepare(plan,root,source,out,tmp,tools):
 profile=validate_plan(plan)
 c.verify_checkout(root,old.git(root,'rev-parse','HEAD'),None,profile['migration'])
 out.mkdir();tmp.mkdir()
 prior,signed,prior_feed,new_feed=inputs(plan,root)
 raw_path=tmp/'native-raw.apk'
 inspect_native(plan,profile,source,raw_path)
 c.verify_payload(plan,raw_path.read_bytes(),prior.read_bytes(),signed.read_bytes())
 p,n=plan['previousVersionCode'],plan['versionCode']
 for code,apk,feed,name in [(p,prior,prior_feed,f'live-v{p}-feed.json'),(n,signed,new_feed,f'candidate-v{n}-feed.json')]:
  old.feed_check(canonical_file(feed),code,apk.read_bytes());verify_official_apk(apk,code,out,tools)
  (out/name).write_bytes(feed.read_bytes())
 # Public predecessor and legacy feed must match the current actual public channel.
 for page,name in [('update-v2.json',f'current-public-v{p}-feed.json'),('update.json','legacy-v3-feed.json')]:
  subprocess.run(['curl','--fail','--silent','--show-error','--proto','=https','https://leonisaurov.github.io/webrender-engine/android/'+page,'-o',str(out/name)],check=True)
 c.require(json.loads((out/f'current-public-v{p}-feed.json').read_bytes())==canonical_file(prior_feed),'actual public prior feed mismatch')
 c.require(json.loads((out/'legacy-v3-feed.json').read_bytes())==json.loads((root/'public/android/update.json').read_bytes()),'legacy feed changed')
 # Store exact immutable plan SHA; emitter rechecks the APKs and native raw bytes.
 (tmp/'prepared-plan.sha256').write_text(old.sha(c.canonical(plan))+'\n')
def emit_record(plan,out):
 n,p=plan['versionCode'],plan['previousVersionCode']
 record=c.canonical(c.expected_migration_record(plan))
 c.verify_migration_record(plan,record,(out/'physical-update.log').read_text(),(out/f'first-install-v{p}.txt').read_bytes(),(out/f'first-install-v{n}.txt').read_bytes(),(out/f'v{n}-rejected-downgrade.txt').read_bytes())
 return record
def finalize(plan,root,out,tmp):
 validate_plan(plan)
 c.require((tmp/'prepared-plan.sha256').read_text().strip()==old.sha(c.canonical(plan)),'prepared plan identity differs')
 prior,signed,_,_=inputs(plan,root);c.verify_payload(plan,(tmp/'native-raw.apk').read_bytes(),prior.read_bytes(),signed.read_bytes())
 # Finalizer does not synthesize success markers; they must come from the
 # real runtime script after the emulator action returned successfully.
 record=emit_record(plan,out)
 (out/'migration-evidence-v2.json').write_bytes(record)
 print('ANDROID_MIGRATION_EVIDENCE_V2_EMITTED',old.sha(record))
def main():
 root=pathlib.Path.cwd();plan=canonical_file(root/'qualification/android/migration-plan-v2.json')
 if sys.argv[1]=='validate':
  validate_plan(plan);print(plan['sourceRevision'],plan['previousVersionCode'],plan['versionCode']);return
 if sys.argv[1]=='prepare':prepare(plan,root,*map(pathlib.Path,sys.argv[2:]));return
 if sys.argv[1]=='finalize':finalize(plan,root,*map(pathlib.Path,sys.argv[2:]));return
 raise ValueError('unsupported emitter operation')
if __name__=='__main__':
 try:main()
 except Exception as e:
  print('ANDROID_MIGRATION_EVIDENCE_REFUSED',type(e).__name__,str(e) if isinstance(e,ValueError) else 'verification failed')
  sys.exit(1)
