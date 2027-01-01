import hashlib,io,json,pathlib,sys,zipfile
expected={"sourceSha":"24f4256b18a001dbc33132473a5de23d3473fa65","sourceTree":"566417c37792346fa46c4fb31723c280da4787ea","qualificationRuns":[53121472881,53121472853,53121472854],"android":{"run":53121472908,"job":164497492877,"conclusion":"failure","failure":"AssertionError [ERR_ASSERTION]: raster resources use the Android image decoder destination","earlyArtifact":18393538803,"finalArtifact":18395825274},"browserTestOnly":{"run":53124459946,"job":164506873278,"headSha":"1edf79bda908be175e5c6ca123845be92bdc26d7","artifact":18394923671},"unsignedApkSha256":"41940c7e8494562c572e9603d4c43d93753b1bbfdfe01692a8c13716f8b2e11b","signedApkSha256":"c6f9934d608d16079f879ad2d8617996a68f73a3c599b9cd471bcecea532a7d9","signedApkSize":4790524}
source=json.load(open('qualification/android/source-v6.json'))
assert source==expected,'Exact v6 release evidence required'
full=source['android']; retry=source['browserTestOnly']
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree']); sys.exit(0)
if sys.argv[1]=='--list':
    for run in source['qualificationRuns']+[full['run'],retry['run']]:print('run',run)
    for job in [full['job'],retry['job']]:print('job',job)
    for aid in [full['earlyArtifact'],full['finalArtifact'],retry['artifact']]:print('artifact',aid)
    sys.exit(0)
folder=pathlib.Path(sys.argv[1]); out=pathlib.Path('qualification-evidence')
def read(name):return json.loads((folder/name).read_text())
def digest(data):return hashlib.sha256(data).hexdigest()
for run in source['qualificationRuns']:
    r=read(f'run-{run}.json')
    assert r['id']==run and r['head_sha']==source['sourceSha'] and r['status']=='completed' and r['conclusion']=='success'
    print('EXACT_SOURCE_GATE_OK',run,r['name'])
f=read(f"run-{full['run']}.json")
assert f['head_sha']==source['sourceSha'] and f['status']=='completed' and f['conclusion']=='failure'
r=read(f"run-{retry['run']}.json")
assert r['head_sha']==retry['headSha'] and r['status']=='completed' and r['conclusion']=='success'
def job(jid):
    j=read(f'job-{jid}.json')
    assert j['id']==jid and j['status']=='completed'
    return j,{s['name']:s['conclusion'] for s in j['steps']}
fj,steps=job(full['job'])
assert fj['run_id']==full['run'] and fj['conclusion']=='failure'
assert steps['Run Aurora browser regressions']=='failure'
required=['Verify exact integration checkout','Exact nested recorder, native clip and shared Canvas registry gates','Build QuickJS-NG and package both APKs with APKC','Verify APK archives and signatures','Upload compiled APK candidate (qualification pending)','Launch smoke app and run Android instrumentation','Cold boot native comparison and Lua playground','Cold boot dedicated Sunny Cluck native game','Verified native clip boundary','Controlled native URI, redirect, search and HTTP errors','Original inline SVG signed arc and compact path parity','Native hidden-input visibility and physical GET submission','Verify exact published v0.1.4 baseline APK before test','Cold process baseline and fixed actual screen qualification','Exact native navigation hint runtime and fourteen physical interactions','Native trusted SVG image MIME and exact bounded pixels','Upload APKs and emulator results']
assert all(steps.get(n)=='success' for n in required),steps
rj,rs=job(retry['job'])
assert rj['run_id']==retry['run'] and rj['conclusion']=='success'
assert all(rs.get(n)=='success' for n in ['Prove exact unchanged v6 product source','Focus trusted engine image and isolated guest boundaries','Run Aurora browser regressions','Upload exact full browser regression log'])
fl=(folder/f"job-{full['job']}.log").read_text(errors='replace')
rl=(folder/f"job-{retry['job']}.log").read_text(errors='replace')
for marker in ['CHECKED_OUT_SHA='+source['sourceSha'],full['failure'],'INSTRUMENTATION_RESULT: result=QUICKJS_INSTRUMENTATION_OK','AURORA_ANDROID_LAB_INSTRUMENTATION_OK','AURORA_ANDROID_UPDATE_FIXTURES_OK','AURORA_ANDROID_HORIZONTES_CATALOG_OK','AURORA_ANDROID_HORIZONTES_ORIGINAL_OK','AURORA_ANDROID_SUNNY_CLUCK_OK','AURORA_NATIVE_CLIP_BOUNDARY_FIXED_OK','AURORA_ANDROID_NAVIGATION_FIXED_OK','AURORA_ANDROID_NATIVE_SIGNED_ARCS_OK','AURORA_NATIVE_HIDDEN_INPUT_FIXED_OK','PUBLIC_V5_BUBBLE_COLD_DEFECT_REPRODUCED','FIXED_BUBBLE_COLD_RESTORATION_AND_IMMERSIVE_OK','FIXED_BUBBLE_FRESH_TAB_AND_REATTACH_OK','FIXED_BUBBLE_DISABLE_PERSISTENCE_OK','CLEAN_NAVIGATION_HINT_OK','AURORA_NATIVE_SVG_IMAGE_FIXED_OK','INSTRUMENTATION_CODE: -1']:
    assert marker in fl,marker
for candidate in [1,2]:
    for action in ['CLICK','HASH','REDIRECT','TIMER','MICROTASK','OVERWRITE','CANCEL']:
        assert f'NAVIGATION_HINT_UI_OK:candidate-{candidate}:{action}' in fl
for marker in ['PRODUCT_SHA='+source['sourceSha'],'test "$(git rev-parse HEAD^^^{tree})" = "'+source['sourceTree']+'"','TEST_ONLY_SHA='+retry['headSha'],'Android trusted Inspector: hit, ancestor path, viewport bounds, pagination, styles, stale generation, teardown passed','Android relative URL resolution passed without a host URL global']:
    assert marker in rl,marker
print('ORIGINAL_BROWSER_ASSERTION_FAILURE_PRESERVED; ALL REQUIRED NATIVE STEPS PASSED')
print('UNCHANGED_PRODUCT_TEST_ONLY_FULL_BROWSER_GATE_OK',retry['run'])
artifacts={
    full['earlyArtifact']:('e86e8877f84f25eb8081397b8d8a452b53a3b4ac50a1705890d3e54062115a53',source['sourceSha'],full['run']),
    full['finalArtifact']:('1368a6a0239887d4d1172b0dcccdb6d1fcc5ff40ad112e0964a9f4d706b9d4c3',source['sourceSha'],full['run']),
    retry['artifact']:('2f3473877fbe0d05dd8eead3d88262c4c4a6f52e182b21a07c9da2fea89d1626',retry['headSha'],retry['run'])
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
        original=z.read(names[0]); assert digest(original)==source['unsignedApkSha256']; originals.append(original)
    else:
        assert any(n.endswith('.log') for n in z.namelist()),z.namelist()
    print('SOURCE_ARTIFACT_BYTES_OK',aid,len(data),sha)
assert originals[0]==originals[1]
signed=pathlib.Path('qualification/android/aurora-6.apk').read_bytes()
assert len(signed)==source['signedApkSize'] and digest(signed)==source['signedApkSha256']
def payload(apk):
    z=zipfile.ZipFile(io.BytesIO(apk))
    names=[n for n in z.namelist() if not (n.upper().startswith('META-INF/') and (n.upper().endswith(('.SF','.RSA','.DSA','.EC')) or n.upper()=='META-INF/MANIFEST.MF'))]
    assert len(set(names))==len(names)
    return {n:digest(z.read(n)) for n in names}
a,b=payload(originals[0]),payload(signed)
assert len(a)==len(b)==28 and a==b
print('SIGNED_APK_ORIGINAL_NONSIGNATURE_PAYLOAD_IDENTICAL',len(a),source['unsignedApkSha256'],source['signedApkSha256'])
out.joinpath('source-qualification-disposition.txt').write_text('Original Android run had browser regression assertion failure; all native steps passed. Strict test-only successor proved unchanged product tree and full browser regression pass. Core, Graphics, Media exact source success. Both original APK archives and signed non-signature payload verified byte-identical.\n')
