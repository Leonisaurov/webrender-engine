
import hashlib,io,json,pathlib,sys,zipfile,re
expected={"sourceSha":"355585495365b298af5b540e845f615ae4ab886b","sourceTree":"91f5192bc7a11a90e7917df50045b261ec7839e7","qualificationRuns":[53112181703,53112181714,53112181713],"androidFull":{"run":53112181789,"job":164468372531,"conclusion":"failure","earlyArtifact":18390997442,"finalArtifact":18392065616,"failure":"FileReader guest execution budget; original broad instrumentation failed, separate native regular/sunny/clip/navigation/SVG/hidden input passed"},"androidGenericExact":{"run":53113731840,"attempt":2,"job":164475825217,"headSha":"a10fd8699d1cf03752c88a5c2d271e15e50adf25","artifact":18392280049,"failedAttempt1":{"job":164473157302,"artifact":18390009884,"conclusion":"failure","failure":"actual FileReader guest script execution budget; instrumentation code 0"}},"unsignedApkSha256":"1fea8f05a6bd418601e0404f212a5428c2a0d5a8e031861ea37287bc99f97baa","signedApkSha256":"6958fd96b03bb45c3a59d2d49511367f4ad1f77234c1e07508eacb3bd60a25b8"}
# Python literal JSON contains only integers, strings, lists and dicts.
source=json.load(open('qualification/android/source-v5.json'))
assert source==expected, 'exact release provenance required'
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree'])
    sys.exit(0)

folder=pathlib.Path(sys.argv[1])
out=pathlib.Path('qualification-evidence')
def read(name):return json.loads((folder/name).read_text())
def digest(data):return hashlib.sha256(data).hexdigest()
for run in source['qualificationRuns']:
    r=read(f'run-{run}.json')
    assert r['id']==run and r['head_sha']==source['sourceSha'] and r['status']=='completed' and r['conclusion']=='success'
    print('EXACT_SOURCE_GATE_OK',run,r['name'])
full=source['androidFull']; retry=source['androidGenericExact']
f=read(f"run-{full['run']}.json")
assert f['head_sha']==source['sourceSha'] and f['status']=='completed' and f['conclusion']=='failure'
r=read(f"run-{retry['run']}.json")
assert r['head_sha']==retry['headSha'] and r['run_attempt']==retry['attempt'] and r['status']=='completed' and r['conclusion']=='success'
def job(job_id):
    j=read(f'job-{job_id}.json')
    assert j['id']==job_id and j['status']=='completed'
    return j,{s['name']:s['conclusion'] for s in j['steps']}
fj,steps=job(full['job'])
assert fj['run_id']==full['run'] and fj['conclusion']=='failure'
assert steps['Launch smoke app and run Android instrumentation']=='failure'
required=['Verify exact integration checkout','Exact nested recorder, native clip and shared Canvas registry gates','Build QuickJS-NG and package both APKs with APKC','Verify APK archives and signatures','Upload compiled APK candidate (qualification pending)','Run Aurora browser regressions','Cold boot native comparison and Lua playground','Cold boot dedicated Sunny Cluck native game','Verified native clip boundary','Controlled native URI, redirect, search and HTTP errors','Original inline SVG signed arc and compact path parity','Native hidden-input visibility and physical GET submission','Upload APKs and emulator results']
assert all(steps.get(name)=='success' for name in required),steps
first=retry['failedAttempt1']
badj,bads=job(first['job'])
assert badj['run_id']==retry['run'] and badj['conclusion']=='failure' and badj['run_attempt']==1
assert bads.get('Launch smoke app and run Android instrumentation')=='failure'
rj,rs=job(retry['job'])
assert rj['run_id']==retry['run'] and rj['conclusion']=='success' and rj['run_attempt']==2
assert all(rs.get(name)=='success' for name in ['Checkout exact qualified Aurora source','Verify exact integration checkout','Build QuickJS-NG and package both APKs with APKC','Verify APK archives and signatures','Launch smoke app and run Android instrumentation','Upload APKs and emulator results'])
fl=(folder/f"job-{full['job']}.log").read_text(errors='replace')
rl=(folder/f"job-{retry['job']}.log").read_text(errors='replace')
bl=(folder/f"job-{first['job']}.log").read_text(errors='replace')
for marker in ['CHECKED_OUT_SHA='+source['sourceSha'],'CHECKED_OUT_TREE='+source['sourceTree'],'INSTRUMENTATION_RESULT: fileApiProbes=AURORA_FILE_API_PROBE_FAIL','AURORA_FILE_READER_FAIL','Android guest script exceeded its execution budget','file-reader.html','INSTRUMENTATION_CODE: 0']:
    assert marker in bl,marker
assert 'CHECKED_OUT_SHA='+source['sourceSha'] in fl
for marker in ['INSTRUMENTATION_RESULT: fileApiProbes=AURORA_FILE_API_PROBE_FAIL','Android guest script exceeded its execution budget','file-reader.html','INSTRUMENTATION_CODE: 0','INSTRUMENTATION_RESULT: updater=AURORA_ANDROID_UPDATE_FIXTURES_OK','AURORA_ANDROID_HORIZONTES_CATALOG_OK','AURORA_ANDROID_HORIZONTES_ORIGINAL_OK','AURORA_ANDROID_LAB_INSTRUMENTATION_OK','INSTRUMENTATION_CODE: -1']:
    assert marker in fl,marker
for marker in ['CHECKED_OUT_SHA='+source['sourceSha'],'CHECKED_OUT_TREE='+source['sourceTree'],'INSTRUMENTATION_RESULT: fileApiProbes=AURORA_FILE_API_PROBES_OK','INSTRUMENTATION_RESULT: result=QUICKJS_INSTRUMENTATION_OK','INSTRUMENTATION_CODE: -1']:
    assert marker in rl,marker
print('ORIGINAL_ANDROID_BROAD_FAILURE_PRESERVED; ALL OTHER REQUIRED STEPS PASSED')
print('EXACT_SOURCE_GENERIC_RERUN_ACTUAL_INSTRUMENTATION_OK',retry['run'],retry['attempt'])
artifacts={
  full['earlyArtifact']:('80969cacdd663bb296d2f9bfe20abed9a91b3f37b2db1864df230ce3089cf634',source['sourceSha'],full['run']),
  full['finalArtifact']:('f49424c8eea074daa7be04b003aa94b69fd5e88e13ae1782480186719e57d527',source['sourceSha'],full['run']),
  first['artifact']:('3ccf7818107c45182d8250c5dc9366fa0a404fc0bfcd5d155389935afee68f93',retry['headSha'],retry['run']),
  retry['artifact']:('1371258cf5358b679ac307fcc448f35905643c1a815400757f2cdcda8d807af2',retry['headSha'],retry['run'])
}
originals=[]
for aid,(sha,head,rid) in artifacts.items():
    a=read(f'artifact-{aid}.json')
    assert a['id']==aid and a['digest']=='sha256:'+sha and a['workflow_run']['head_sha']==head and a['workflow_run']['id']==rid and not a['expired']
    data=(folder/f'artifact-{aid}.zip').read_bytes()
    assert digest(data)==sha and len(data)==a['size_in_bytes']
    z=zipfile.ZipFile(io.BytesIO(data))
    if aid in (full['earlyArtifact'],full['finalArtifact']):
        names=[n for n in z.namelist() if n.rsplit('/',1)[-1]=='aurora-browser-smoke.apk']
        assert len(names)==1
        original=z.read(names[0])
        assert digest(original)==source['unsignedApkSha256']
        originals.append(original)
    if aid==first['artifact']:
        logs='\n'.join(z.read(n).decode(errors='replace') for n in z.namelist() if n.endswith(('.log','.txt')) and z.getinfo(n).file_size<20*1024*1024)
        for marker in ['AURORA_FILE_API_PROBE_FAIL','Android guest script exceeded its execution budget','INSTRUMENTATION_CODE: 0']:
            assert marker in logs,marker
    if aid==retry['artifact']:
        logs='\n'.join(z.read(n).decode(errors='replace') for n in z.namelist() if n.endswith(('.log','.txt')) and z.getinfo(n).file_size<20*1024*1024)
        for marker in ['AURORA_FILE_API_PROBES_OK','QUICKJS_INSTRUMENTATION_OK','INSTRUMENTATION_CODE: -1']:
            assert marker in logs,marker
    print('SOURCE_ARTIFACT_BYTES_OK',aid,len(data),sha)
assert originals[0]==originals[1]
signed=pathlib.Path('qualification/android/aurora-5.apk').read_bytes()
assert len(signed)==4786428 and digest(signed)==source['signedApkSha256']
def payload(apk):
    z=zipfile.ZipFile(io.BytesIO(apk))
    names=[n for n in z.namelist() if not (n.upper().startswith('META-INF/') and (n.upper().endswith(('.SF','.RSA','.DSA','.EC')) or n.upper()=='META-INF/MANIFEST.MF'))]
    assert len(set(names))==len(names)
    return {n:digest(z.read(n)) for n in names}
a,b=payload(originals[0]),payload(signed)
assert len(a)==len(b)==28 and a==b
print('SIGNED_APK_ORIGINAL_NONSIGNATURE_PAYLOAD_IDENTICAL',len(a),source['unsignedApkSha256'],source['signedApkSha256'])
out.joinpath('source-qualification-disposition.txt').write_text(
    'Original broad Android run failure: FileReader Android guest script exceeded its execution budget; actual instrumentation code 0.\n'
    'Dedicated run 53113731840 attempt 1 also failed actual FileReader guest budget, code 0. All other required Android steps passed on exact source. Dedicated run 53113731840 attempt 2 exact checkout/tree passed actual FileReader/API probes, QUICKJS_INSTRUMENTATION_OK and code -1.\n'
    'Core, Graphics, Media exact source success. Both original APK artifacts verified byte-identical; signed candidate has same 28 non-signature entries.\n'
)
