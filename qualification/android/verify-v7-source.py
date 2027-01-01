import hashlib,io,json,pathlib,sys,zipfile,re
expected={"sourceSha":"758806603cc9826ff6cc9a7eb9253fdc39f866b5","sourceTree":"f8f978c1ded8dc143dbb27a02f151c47d4c9f762","qualificationRuns":[53129409486,53129409560,53129409664],"android":{"run":53129409508,"job":164522255782,"conclusion":"failure","failure":"Emulator port is outside of the supported port range [5554, 5584], was 5586","earlyArtifact":18398070357,"finalArtifact":18398022755},"magnifierExact":{"run":53132135269,"job":164530868723,"headSha":"ff5c30f5078544777356a78c01452ce09d2bb5e1","artifact":18397764355},"unsignedApkSha256":"553281e8803e8fa67464776a5a82ec4094b259ce7a103e81b2750a4842347682","signedApkSha256":"c0355efe828bd27daf4e8c2f12aa9fc97f28aa91604047c68fb6979094a78f4e","signedApkSize":4790524}
source=json.load(open('qualification/android/source-v7.json'))
assert source==expected,'Exact v7 release evidence required'
full=source['android']; retry=source['magnifierExact']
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
    if run in [53129409486,53129409664]:
        assert r['run_attempt']>=2
        first=read(f'first-attempt-{run}.json')
        assert first['total_count']==len(first['jobs'])
        failures=[j for j in first['jobs'] if j['conclusion']=='failure']
        assert failures
        for j in failures:
            assert j['run_id']==run and j['head_sha']==source['sourceSha'] and j['run_attempt']==1
            log=(folder/f"job-{j['id']}.log").read_text(errors='replace')
            # Fail closed unless the historical first failure is the
            # observed DevTools startup timeout rather than a failed assertion.
            assert re.search(r'DevTools[^\n]*(?:20000|20,?000|20s|20 seconds)|(?:20000|20,?000|20s|20 seconds)[^\n]*DevTools',log,re.I), (run,j['id'])
            assert 'AssertionError' not in log,(run,j['id'])
            print('PRIOR_DEVTOOLS_STARTUP_FAILURE_PRESERVED',run,j['id'])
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
assert steps['Local cross-stylesheet magnifier provenance, actual click and IME search']=='failure'
required=['Verify exact integration checkout','Run Aurora browser regressions','Exact nested recorder, native clip and shared Canvas registry gates','Build QuickJS-NG and package both APKs with APKC','Verify APK archives and signatures','Upload compiled APK candidate (qualification pending)','Launch smoke app and run Android instrumentation','Cold boot native comparison and Lua playground','Cold boot dedicated Sunny Cluck native game','Verified native clip boundary','Controlled native URI, redirect, search and HTTP errors','Original inline SVG signed arc and compact path parity','Native hidden-input visibility and physical GET submission','Verify exact published v0.1.4 baseline APK before test','Cold process baseline and fixed actual screen qualification','Exact native navigation hint runtime and fourteen physical interactions','Native trusted SVG image MIME and exact bounded pixels','Upload APKs and emulator results']
assert all(steps.get(n)=='success' for n in required),steps
rj,rs=job(retry['job'])
assert rj['run_id']==retry['run'] and rj['conclusion']=='success'
assert all(rs.get(n)=='success' for n in ['Checkout immutable original product source','Verify exact original product tree','Verify and extract exact APKs from original native run','Actual local magnifier provenance, click, Next and native IME','Require original actual native marker and screenshots','Upload exact original APK native evidence'])
fl=(folder/f"job-{full['job']}.log").read_text(errors='replace')
rl=(folder/f"job-{retry['job']}.log").read_text(errors='replace')
for marker in ['CHECKED_OUT_SHA='+source['sourceSha'],full['failure'],'INSTRUMENTATION_RESULT: result=QUICKJS_INSTRUMENTATION_OK','AURORA_ANDROID_LAB_INSTRUMENTATION_OK','AURORA_ANDROID_UPDATE_FIXTURES_OK','AURORA_ANDROID_HORIZONTES_CATALOG_OK','AURORA_ANDROID_HORIZONTES_ORIGINAL_OK','AURORA_ANDROID_SUNNY_CLUCK_OK','AURORA_NATIVE_CLIP_BOUNDARY_FIXED_OK','AURORA_ANDROID_NAVIGATION_FIXED_OK','AURORA_ANDROID_NATIVE_SIGNED_ARCS_OK','AURORA_NATIVE_HIDDEN_INPUT_FIXED_OK','PUBLIC_V5_BUBBLE_COLD_DEFECT_REPRODUCED','FIXED_BUBBLE_COLD_RESTORATION_AND_IMMERSIVE_OK','FIXED_BUBBLE_FRESH_TAB_AND_REATTACH_OK','FIXED_BUBBLE_DISABLE_PERSISTENCE_OK','CLEAN_NAVIGATION_HINT_OK','AURORA_NATIVE_SVG_IMAGE_FIXED_OK','INSTRUMENTATION_CODE: -1']:
    assert marker in fl,marker
for candidate in [1,2]:
    for action in ['CLICK','HASH','REDIRECT','TIMER','MICROTASK','OVERWRITE','CANCEL']:
        assert f'NAVIGATION_HINT_UI_OK:candidate-{candidate}:{action}' in fl
for marker in ['PRODUCT_SHA='+source['sourceSha'],'PRODUCT_TREE='+source['sourceTree'],'aurora-browser-smoke.apk 4787362 '+source['unsignedApkSha256'],'NATIVE_MAGNIFIER_PIXELS cyan=[67, 67, 67, 67, 29] red=[0, 0, 0, 0, 0] requests=1/0 baseline=false','NATIVE_MAGNIFIER_ENTER_PATH physical-ime-key','AURORA_NATIVE_MAGNIFIER_ORIGIN_FIXED_OK','INSTRUMENTATION_CODE: -1','EXACT_V7_ORIGINAL_APKS_MAGNIFIER_OK']:
    assert marker in rl,marker
assert 'AURORA_NATIVE_MAGNIFIER_ORIGIN_FIXED_OK' not in fl
print('ORIGINAL_MAGNIFIER_EMULATOR_PORT_FAILURE_PRESERVED; ALL OTHER NATIVE AND BROWSER STEPS PASSED')
print('EXACT_ORIGINAL_PRODUCT_AND_APK_MAGNIFIER_GATE_OK',retry['run'])
artifacts={
    full['earlyArtifact']:('8430ae1dbb4e3b927485e577a2e1d2c9cabbedec6b3704660721340809635f1c',source['sourceSha'],full['run']),
    full['finalArtifact']:('5c6de2696c1fccd16e3ce36eec8ced5e4aa790aa875bd8db263c84806b152090',source['sourceSha'],full['run']),
    retry['artifact']:('2fbf81c369351504c6f1411cb5c71579e2f9ba9a96f16e6e3a7f32050fb5648d',retry['headSha'],retry['run'])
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
        names=[n for n in z.namelist() if n.endswith('magnifier-origin-instrumentation.log')]
        assert len(names)==1,z.namelist()
        native=z.read(names[0]).decode(errors='replace')
        for marker in ['NATIVE_MAGNIFIER_PIXELS cyan=[67, 67, 67, 67, 29] red=[0, 0, 0, 0, 0] requests=1/0 baseline=false','NATIVE_MAGNIFIER_ENTER_PATH physical-ime-key','AURORA_NATIVE_MAGNIFIER_ORIGIN_FIXED_OK','INSTRUMENTATION_CODE: -1']:
            assert marker in native,marker
    print('SOURCE_ARTIFACT_BYTES_OK',aid,len(data),sha)
assert originals[0]==originals[1]
signed=pathlib.Path('qualification/android/aurora-7.apk').read_bytes()
assert len(signed)==source['signedApkSize'] and digest(signed)==source['signedApkSha256']
def payload(apk):
    z=zipfile.ZipFile(io.BytesIO(apk))
    names=[n for n in z.namelist() if not (n.upper().startswith('META-INF/') and (n.upper().endswith(('.SF','.RSA','.DSA','.EC')) or n.upper()=='META-INF/MANIFEST.MF'))]
    assert len(set(names))==len(names)
    return {n:digest(z.read(n)) for n in names}
a,b=payload(originals[0]),payload(signed)
assert len(a)==len(b)==28 and a==b
print('SIGNED_APK_ORIGINAL_NONSIGNATURE_PAYLOAD_IDENTICAL',len(a),source['unsignedApkSha256'],source['signedApkSha256'])
out.joinpath('source-qualification-disposition.txt').write_text('Original Android run passed all prior native and browser steps but the new magnifier emulator never started because port 5586 was unsupported. Exact product/tree checkout and original APK reuse passed actual physical magnifier pixels and click/Next/IME GET. Core, Graphics, Media exact source success (Core and Media exact retry after startup failure). Both original APK archive members and signed non-signature payload byte-identical.\n')
