#!/usr/bin/env python3
"""Canonical future Android release evidence contract. Not a publishing gate.

The production profile registry is intentionally empty until an independently
reviewed stable native and signed-migration workflow has emitted this contract.
Never accept a profile supplied in release data. Historical exceptions are not
eligible. This module verifies data from authenticated same-repo Actions APIs;
it does not fetch, sign, publish, or alter any release.
"""
import importlib.util,json,pathlib,re
from types import MappingProxyType
spec=importlib.util.spec_from_file_location('prior',pathlib.Path(__file__).with_name('verify-android-migration-receipt.py'))
old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old)
CERT=old.CERT
APPROVED_PROFILES=MappingProxyType({})
def exact(o,keys):old.exact_keys(o,keys)
def require(v,msg):old.require(v,msg)
def digest(v,n=64):return old.hex_value(v,n)
def positive(n):return old.positive(n)
def canonical(o):return (json.dumps(o,ensure_ascii=False,indent=2)+'\n').encode()
def descriptor(d):
 exact(d,'workflowId head runId jobId artifactId artifactName artifactSha256 outcome')
 require(all(positive(d[k]) for k in ('workflowId','runId','jobId','artifactId')) and digest(d['head'],40) and digest(d['artifactSha256']) and d['outcome']=='success','all-green immutable run required')
 require(isinstance(d['artifactName'],str) and bool(re.fullmatch(r'aurora-[A-Za-z0-9-]{1,100}',d['artifactName'])),'invalid artifact name')
def check_descriptor(d):
 exact(d,'workflowId head runId jobId outcome')
 require(all(positive(d[k]) for k in ('workflowId','runId','jobId')) and digest(d['head'],40) and d['outcome']=='success','all-green source check required')
def validate_contract(r,registry=APPROVED_PROFILES):
 exact(r,'schema platform profile sourceRevision sourceTree versionCode versionName previousVersionCode previousPackageSha256 rawApkSize unsignedApkSha256 packageSize packageSha256 signerSha256 native migration checks')
 require(r['schema']==2 and r['platform']=='android' and r['profile'] in registry,'unapproved future evidence profile')
 profile=registry[r['profile']]
 require(digest(r['sourceRevision'],40) and digest(r['sourceTree'],40),'exact source and tree required')
 require(positive(r['versionCode']) and positive(r['previousVersionCode']) and r['versionCode']==r['previousVersionCode']+1 and r['previousVersionCode']>=4 and r['versionName']=='0.1.'+str(r['versionCode']-1),'nonmonotonic version or wrong signing cohort')
 for k in ('previousPackageSha256','unsignedApkSha256','packageSha256'):require(digest(r[k]),k)
 require(r['signerSha256']==CERT,'unapproved certificate')
 for k in ('rawApkSize','packageSize'):require(positive(r[k]) and r[k]<=32*1024*1024,k)
 for kind in ('native','migration'):
  descriptor(r[kind]);require(r[kind]['workflowId']==profile[kind]['workflowId'],'unreviewed workflow')
 require(r['native']['head']==r['sourceRevision'],'native source mismatch')
 require(set(r['checks'])==set(profile['checks']),'required checks missing or unknown')
 for name,d in r['checks'].items():
  check_descriptor(d);require(d['workflowId']==profile['checks'][name]['workflowId'] and d['head']==r['sourceRevision'],'check uses wrong workflow/source')
 return profile
def verify_checkout(root,revision,tree,policy):
 require(old.git(root,'rev-parse','HEAD')==revision,'source checkout differs')
 if tree:require(old.git(root,'rev-parse','HEAD^{tree}')==tree,'source tree differs')
 for path,blob in policy['blobs'].items():require(digest(blob,40) and old.git(root,'rev-parse','HEAD:'+path)==blob,'reviewed workflow or evidence implementation differs')
def green_steps(job,names):
 require(isinstance(names,(tuple,list)) and len(names)>0,'reviewed required steps missing')
 byname={}
 for s in job['steps']:
  name=s['name'];require(name not in byname,'duplicate job step')
  byname[name]=s['conclusion']
 require(all(byname.get(n)=='success' for n in names),'required physical or native gate not successful')
def verify_check(d,run,job,policy):
 require(run['id']==d['runId'] and run['head_sha']==d['head'] and run['workflow_id']==d['workflowId'] and run['event']=='push' and run['status']=='completed' and run['conclusion']=='success','check provenance/outcome mismatch')
 require(run['repository']['id']==old.REPO_ID and run['head_repository']['id']==old.REPO_ID,'foreign check')
 require(job['id']==d['jobId'] and job['run_id']==d['runId'] and job['conclusion']=='success','check job failed')
 green_steps(job,policy['requiredSteps'])
def verify_all_metadata(r,profile,observed):
 require(set(observed)=={'native','migration',*profile['checks']},'metadata set incomplete')
 for kind in ('native','migration'):
  o=observed[kind];old.verify_metadata(r[kind],o['run'],o['job'],o['artifact']);green_steps(o['job'],profile[kind]['requiredSteps'])
 for name,d in r['checks'].items():
  o=observed[name];verify_check(d,o['run'],o['job'],profile['checks'][name])
def expected_migration_record(r):
 return {'schema':2,'platform':'android','sourceRevision':r['sourceRevision'],'sourceTree':r['sourceTree'],'versionCode':r['versionCode'],'previousVersionCode':r['previousVersionCode'],'rawApkSha256':r['unsignedApkSha256'],'packageSha256':r['packageSha256'],'previousPackageSha256':r['previousPackageSha256'],'signerSha256':r['signerSha256'],'payloadEntries':28,'nativeRunId':r['native']['runId'],'nativeArtifactId':r['native']['artifactId'],'nativeArtifactSha256':r['native']['artifactSha256']}
def expected_markers(r):
 n,p=r['versionCode'],r['previousVersionCode']
 return (f'SIGNED_V{p}_TO_V{n}_IN_PLACE_STATE_RETAINED',f'SIGNED_V{n}_REJECTS_SAME_SIGNER_DOWNGRADE',f'SIGNED_V{n}_COLD_BUBBLE_RESTORATION_OK',f'SIGNED_V{n}_ZEN_TABS_OK',f'SIGNED_V{n}_DARK_CHROME_OK',f'SIGNED_V{n}_NATIVE_HORIZONTES_PHYSICAL_PALETTES_OK')
def verify_migration_record(r,record_bytes,log,first_before,first_after,downgrade):
 require(record_bytes==canonical(expected_migration_record(r)),'canonical migration evidence does not bind native artifact/source/APKs')
 require(all(m in log.splitlines() for m in expected_markers(r)),'actual physical migration marker missing')
 require(first_before.strip() and first_before==first_after,'firstInstallTime changed')
 require(b'INSTALL_FAILED_VERSION_DOWNGRADE' in downgrade,'actual downgrade refusal missing')
def verify_payload(r,raw,previous,signed):
 require(len(raw)==r['rawApkSize'] and old.sha(raw)==r['unsignedApkSha256'],'native raw APK differs')
 require(0<len(previous)<=32*1024*1024 and old.sha(previous)==r['previousPackageSha256'],'prior signed APK differs')
 require(len(signed)==r['packageSize'] and old.sha(signed)==r['packageSha256'],'candidate signed APK differs')
 a,b=old.payload(raw),old.payload(signed)
 require(len(a)==28 and a==b,'exact 28 non-signature APK entries differ')
 # Identity of bytes is necessary but insufficient. Signature proof must be
 # supplied by official SDK separately in the reviewed migration job.
def verify_artifacts(r,profile,observed,native_archive,migration_archive,previous,signed):
 verify_all_metadata(r,profile,observed)
 for name,b in [('native',native_archive),('migration',migration_archive)]:
  a=observed[name]['artifact'];require(len(b)==a['size_in_bytes'] and old.sha(b)==r[name]['artifactSha256'],'official archive bytes differ')
 raw=old.member(native_archive,'aurora-browser-smoke.apk',32*1024*1024)
 require(old.member(native_archive,'SOURCE_SHA',1024).decode().strip()==r['sourceRevision'],'raw source differs')
 verify_payload(r,raw,previous,signed)
 n,p=r['versionCode'],r['previousVersionCode']
 for code,apk,name in [(p,previous,f'live-v{p}-feed.json'),(n,signed,f'candidate-v{n}-feed.json')]:
  old.feed_check(json.loads(old.member(migration_archive,name,32768)),code,apk);old.cert_evidence(migration_archive,code)
 oldfeed=old.member(migration_archive,f'current-public-v{p}-feed.json',32768)
 require(json.loads(oldfeed)==json.loads(old.member(migration_archive,f'live-v{p}-feed.json',32768)),'previous public channel differs')
 legacy=old.member(migration_archive,'legacy-v3-feed.json',32768)
 require(json.loads(legacy)==json.loads(pathlib.Path('public/android/update.json').read_bytes()),'retired schema 1 changed')
 verify_migration_record(r,old.member(migration_archive,'migration-evidence-v2.json',65536),old.member(migration_archive,'physical-update.log',1024*1024).decode(),old.member(migration_archive,f'first-install-v{p}.txt',8192),old.member(migration_archive,f'first-install-v{n}.txt',8192),old.member(migration_archive,f'v{n}-rejected-downgrade.txt',8192))
 # This is not a deployment approval. Future integration must also qualify
 # the exact prior Pages artifact and native-only target distribution delta.
 return {'schema':2,'migrationEvidenceVerified':True,'nativeEvidenceVerified':True,'sourceRevision':r['sourceRevision'],'sourceTree':r['sourceTree'],'versionCode':n,'packageSha256':r['packageSha256'],'previousPackageSha256':r['previousPackageSha256'],'unsignedApkSha256':r['unsignedApkSha256'],'signerSha256':CERT,'native':r['native'],'migration':r['migration'],'checks':r['checks'],'payloadEntries':28}
