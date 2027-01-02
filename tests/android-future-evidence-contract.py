#!/usr/bin/env python3
"""Controlled contract fixtures only: no signed APK or actual CI is manufactured."""
import importlib.util,pathlib,copy,io,zipfile,json
spec=importlib.util.spec_from_file_location('policy',pathlib.Path('qualification/release/canonical-android-evidence.py'))
p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
def refused(fn):
 try:fn()
 except (ValueError,KeyError,TypeError):return
 raise AssertionError('Unqualified contract accepted')
def check_desc(i,head):return {'workflowId':i,'head':head,'runId':i+100,'jobId':i+200,'outcome':'success'}
def desc(i,head):
 return {**check_desc(i,head),'artifactId':i+300,'artifactName':'aurora-controlled-fixture','artifactSha256':'d'*64}
def policy(i):return {'workflowId':i,'blobs':{'.github/workflows/controlled-fixture.yml':'1'*40},'requiredSteps':['Actual required native or migration test']}
registry={'controlled-test-only':{'native':policy(1),'migration':policy(2),'checks':{'core':policy(3),'graphics':policy(4),'media':policy(5)}}}
sha='a'*40
r={'schema':2,'platform':'android','profile':'controlled-test-only','sourceRevision':sha,'sourceTree':'b'*40,'versionCode':13,'versionName':'0.1.12','previousVersionCode':12,'previousPackageSha256':'e'*64,'rawApkSize':5000000,'unsignedApkSha256':'f'*64,'packageSize':5001000,'packageSha256':'a'*64,'signerSha256':p.CERT,'native':desc(1,sha),'migration':desc(2,'c'*40),'checks':{name:check_desc(i,sha) for name,i in [('core',3),('graphics',4),('media',5)]}}
refused(lambda:p.validate_contract(r)) # no production profile, even syntactically complete
profile=p.validate_contract(r,registry)
def evidence(d):
 x={'run':{'id':d['runId'],'head_sha':d['head'],'workflow_id':d['workflowId'],'status':'completed','event':'push','conclusion':'success','repository':{'id':p.old.REPO_ID},'head_repository':{'id':p.old.REPO_ID}},'job':{'id':d['jobId'],'run_id':d['runId'],'conclusion':'success','steps':[{'name':'Actual required native or migration test','conclusion':'success'}]}}
 if 'artifactId' in d:x['artifact']={'id':d['artifactId'],'name':d['artifactName'],'expired':False,'digest':'sha256:'+d['artifactSha256'],'workflow_run':{'id':d['runId'],'head_sha':d['head'],'repository_id':p.old.REPO_ID,'head_repository_id':p.old.REPO_ID}}
 return x
obs={name:evidence(d) for name,d in [('native',r['native']),('migration',r['migration']),*r['checks'].items()]}
p.verify_all_metadata(r,profile,obs)
for path,value in [(('native','run','conclusion'),'failure'),(('migration','run','status'),'in_progress'),(('native','artifact','expired'),True),(('migration','artifact','digest'),'sha256:'+'0'*64),(('graphics','job','conclusion'),'failure'),(('media','run','head_sha'),'0'*40),(('core','run','workflow_id'),42),(('native','job','steps'),[]),(('migration','job','steps'),[{'name':'Actual required native or migration test','conclusion':'skipped'}]),(('migration','artifact','workflow_run'),{'id':0,'head_sha':'0'*40,'repository_id':0,'head_repository_id':0})]:
 bad=copy.deepcopy(obs);v=bad
 for k in path[:-1]:v=v[k]
 v[path[-1]]=value
 refused(lambda:p.verify_all_metadata(r,profile,bad))
for change in [{'native':{**r['native'],'outcome':'failure'}},{'migration':{**r['migration'],'outcome':'cancelled'}},{'checks':{'core':r['checks']['core']}},{'sourceRevision':'0'*40},{'versionCode':12},{'previousVersionCode':10},{'signerSha256':'a'*64},{'profile':'unreviewed'},{'exception':True}]:
 refused(lambda:p.validate_contract({**r,**change},registry))
historical=json.loads(pathlib.Path('qualification/release/fixtures/android-v12-historical-receipt.json').read_text())
refused(lambda:p.validate_contract(historical,registry))
record=p.canonical(p.expected_migration_record(r));log='\n'.join(p.expected_markers(r));first=b'fixture timestamp\n';downgrade=b'INSTALL_FAILED_VERSION_DOWNGRADE'
p.verify_migration_record(r,record,log,first,first,downgrade)
for args in [(record+b' ',log,first,first,downgrade),(record,log.replace(p.expected_markers(r)[0],''),first,first,downgrade),(record,log,first,b'other\n',downgrade),(record,log,first,first,b'not refused')]:
 refused(lambda:p.verify_migration_record(r,*args))
# Harmless synthetic ZIP fixtures exercise byte/compression/entry equality only;
# these are not Android packages, never signed, and never accepted for release.
def archive(signature,changed=False):
 out=io.BytesIO()
 with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
  for i in range(28):z.writestr('fixture/'+str(i),str(i)+('changed' if changed and i==0 else ''))
  z.writestr('META-INF/FIXTURE.SF',signature)
 return out.getvalue()
raw,signed,previous=archive('old'),archive('new'),archive('previous')
r={**r,'rawApkSize':len(raw),'unsignedApkSha256':p.old.sha(raw),'packageSize':len(signed),'packageSha256':p.old.sha(signed),'previousPackageSha256':p.old.sha(previous)}
p.verify_payload(r,raw,previous,signed)
refused(lambda:p.verify_payload(r,raw,previous,signed+b'x'))
changed=archive('new',True)
refused(lambda:p.verify_payload({**r,'packageSize':len(changed),'packageSha256':p.old.sha(changed)},raw,previous,changed))
print('ANDROID_FUTURE_EVIDENCE_CONTRACT_FIXTURES_OK production_profiles=0 historical_failure_refused=true actual_release_eligible=false')
