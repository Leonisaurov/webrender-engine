#!/usr/bin/env python3
"""Emitter contract fixture and prior real receipt; no emulator/signing."""
import importlib.util,pathlib,tempfile,json,subprocess
spec=importlib.util.spec_from_file_location('emitter',pathlib.Path('qualification/release/emit-android-migration-evidence.py'))
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)
c=e.c
def refused(fn):
 try:fn()
 except (ValueError,KeyError,TypeError,FileNotFoundError):return
 raise AssertionError('unqualified evidence accepted')
def check(i,head):return {'workflowId':i,'head':head,'runId':i+100,'jobId':i+200,'outcome':'success'}
def policy(i):return {'workflowId':i,'blobs':{'.github/workflows/fixture.yml':'1'*40},'requiredSteps':['Fixture only']}
reg={'fixture-only':{'native':policy(1),'migration':policy(2),'checks':{'core':policy(3),'graphics':policy(4),'media':policy(5)}}}
sha='a'*40
plan={'schema':2,'platform':'android','profile':'fixture-only','sourceRevision':sha,'sourceTree':'b'*40,'versionCode':13,'versionName':'0.1.12','previousVersionCode':12,'previousPackageSha256':'e'*64,'rawApkSize':5000000,'unsignedApkSha256':'f'*64,'packageSize':5001000,'packageSha256':'a'*64,'signerSha256':c.CERT,'native':{**check(1,sha),'artifactId':301,'artifactName':'aurora-test','artifactSha256':'d'*64},'checks':{name:check(i,sha) for name,i in [('core',3),('graphics',4),('media',5)]}}
refused(lambda:e.validate_plan(plan))
e.validate_plan(plan,reg)
for patch in ({'versionCode':12},{'sourceRevision':'branch'},{'signerSha256':'0'*64},{'checks':{}},{'native':{**plan['native'],'outcome':'failure'}},{'migration':{}},{'profile':'unreviewed'}):
 refused(lambda:e.validate_plan({**plan,**patch},reg))
with tempfile.TemporaryDirectory() as name:
 out=pathlib.Path(name)
 (out/'physical-update.log').write_text('\n'.join(c.expected_markers(plan))+'\n')
 (out/'first-install-v12.txt').write_text('fixture timestamp\n')
 (out/'first-install-v13.txt').write_text('fixture timestamp\n')
 (out/'v13-rejected-downgrade.txt').write_text('INSTALL_FAILED_VERSION_DOWNGRADE\n')
 assert e.emit_record(plan,out)==c.canonical(c.expected_migration_record(plan))
 (out/'first-install-v13.txt').write_text('different\n');refused(lambda:e.emit_record(plan,out))
 (out/'first-install-v13.txt').write_text('fixture timestamp\n')
 (out/'physical-update.log').write_text('');refused(lambda:e.emit_record(plan,out))
 d={'workflowId':477598610,'head':'6aa761d6db2863b59e74860fe970529345c0c1e2','runId':53272723525,'jobId':164976949020,'artifactId':18454209528,'artifactName':'android-receipt-review','artifactSha256':'b5be09d754e1fe47ba1ee7758d2f8fdd1f48e6bebe5ae8c54c86decb1edea773','outcome':'success'}
 run=e.old.api('runs/'+str(d['runId']));job=e.old.api('jobs/'+str(d['jobId']));meta=e.old.api('artifacts/'+str(d['artifactId']))
 e.old.verify_metadata(d,run,job,meta)
 path=out/'prior-receipt.zip';e.old.api('artifacts/'+str(d['artifactId'])+'/zip',path)
 raw=e.old.archive(d,path,meta);record=json.loads(e.old.member(raw,'verified-receipt.json',8192))
 assert record['migrationVerified'] is True and record['fastAdmissible'] is False and record['nativeOutcome']=='failure' and record['versionCode']==12 and record['migrationRunId']==53271577716 and record['payloadEntries']==28
 refused(lambda:e.validate_plan(record,reg))
 print('ACTUAL_HISTORICAL_MIGRATION_RECEIPT_REMAINS_INELIGIBLE_FOR_V2')
subprocess.run(['bash','-n','qualification/release/signed-migration-runtime.sh'],check=True)
runtime=pathlib.Path('qualification/release/signed-migration-runtime.sh').read_text()
assert 'ro.kernel.qemu' in runtime and 'adb install -r "$signed_apk"' in runtime and 'INSTALL_FAILED_VERSION_DOWNGRADE' in runtime and 'IN_PLACE_STATE_RETAINED' in runtime
workflow=pathlib.Path('.github/workflows/android-canonical-signed-migration.yml').read_text()
assert 'workflow_call:' in workflow and 'workflow_dispatch:' not in workflow and 'push:' not in workflow and 'reactivecircus/android-emulator-runner@' in workflow
print('ANDROID_STABLE_MIGRATION_EMITTER_CONTROLLED_FIXTURES_OK no_real_v2_migration=true')
