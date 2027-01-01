import hashlib,io,json,pathlib,sys,zipfile,re
expected=json.loads(r'''{"sourceSha":"5902139103b4622c46996988feab89a173dfe72e","sourceTree":"f2e66eccbf70501a9c4e1d36d68012144eb9b633","qualificationRuns":[53191171514,53191171505,53191171554],"android":{"run":53191171525,"job":164716648574,"conclusion":"failure","failure":"Missing physical node: content-desc=Aurora screens","earlyArtifact":18422590700,"finalArtifact":18423041975},"coldExact":{"run":53208859210,"job":164772781131,"headSha":"15e2f286d05fcfa4f5a46a32a3bda2fd473af4cc","artifact":18429207322},"liveUnavailable":{"run":53208198257,"job":164770706501,"headSha":"969cfd7069219d01a8e9bf7431a6402e4da43ed6","artifact":18428184174,"disposition":"Live page did not render; no retry"},"unsignedApkSha256":"45c5327e8ae3046dc03c7d597b8cf01c5b56f229aa85cc7b94637063c31d428b","unsignedTestSha256":"f69888f370ec53f01bba9bb432c4d4e20b598b052797c13e4462a38f31f31da8","signedApkSha256":"7086c4aac070b25ad384d7e75a18b4ba9bf01b75d1505d5856946f6002eec252","signedApkSize":4798716}''')
source=json.load(open('qualification/android/source-v8.json'))
assert source==expected,'Exact v8 release evidence required'
full=source['android']; cold=source['coldExact']; live=source['liveUnavailable']
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree']);sys.exit(0)
if sys.argv[1]=='--list':
    for run in source['qualificationRuns']+[full['run'],cold['run'],live['run']]:print('run',run)
    for job in [full['job'],cold['job'],live['job']]:print('job',job)
    for aid in [full['earlyArtifact'],full['finalArtifact'],cold['artifact'],live['artifact']]:print('artifact',aid)
    sys.exit(0)
folder=pathlib.Path(sys.argv[1]);out=pathlib.Path('qualification-evidence')
def read(name):return json.loads((folder/name).read_text())
def digest(data):return hashlib.sha256(data).hexdigest()
def job(jid,rid,head,conclusion):
    j=read(f'job-{jid}.json')
    assert j['id']==jid and j['run_id']==rid and j['head_sha']==head and j['status']=='completed' and j['conclusion']==conclusion
    return {s['name']:s['conclusion'] for s in j['steps']}
def verify_run(rid,head,conclusion):
    r=read(f'run-{rid}.json');assert r['id']==rid and r['head_sha']==head and r['status']=='completed' and r['conclusion']==conclusion
    return r
for rid in source['qualificationRuns']:
    r=verify_run(rid,source['sourceSha'],'success'); print('EXACT_SOURCE_GATE_OK',rid,r['name'])
verify_run(full['run'],source['sourceSha'],'failure')
verify_run(cold['run'],cold['headSha'],'success')
verify_run(live['run'],live['headSha'],'failure')
steps=job(full['job'],full['run'],source['sourceSha'],'failure')
assert steps['Cold process baseline and fixed actual screen qualification']=='failure' and steps['Live HTML DuckDuckGo focus-only observation (no submitted query)']=='skipped'
assert [n for n,c in steps.items() if c=='failure']==['Cold process baseline and fixed actual screen qualification']
required=['Verify exact integration checkout','Run Aurora browser regressions','Exact nested recorder, native clip and shared Canvas registry gates','Build QuickJS-NG and package both APKs with APKC','Verify APK archives and signatures','Upload compiled APK candidate (qualification pending)','Launch smoke app and run Android instrumentation','Cold boot native comparison and Lua playground','Cold boot dedicated Sunny Cluck native game','Verified native clip boundary','Controlled native URI, redirect, search and HTTP errors','Original inline SVG signed arc and compact path parity','Native hidden-input visibility and physical GET submission','Verify exact published v0.1.4 baseline APK before test','Exact native navigation hint runtime and fourteen physical interactions','Native trusted SVG image MIME and exact bounded pixels','Local cross-stylesheet magnifier provenance, actual click and IME search','Focused native search and caret regression','Upload APKs and emulator results']
assert all(steps.get(n)=='success' for n in required),steps
rs=job(cold['job'],cold['run'],cold['headSha'],'success')
for n in ['Checkout immutable original product source','Verify exact original product tree','Checkout test-only harness successor separately','Verify harness identity and only observed startup modal handling','Verify and extract exact APKs from original native run','Verify the immutable published historical v5 baseline','Cold historical baseline and exact v8 fixed bubble','Require exact original native marker','Upload exact original APK native evidence']:assert rs[n]=='success',n
ls=job(live['job'],live['run'],live['headSha'],'failure')
assert ls['First ordinary live HTML DuckDuckGo observation; no submission']=='failure'
def log(j):return (folder/f'job-{j}.log').read_text(errors='replace')
fl,rl,ll=map(log,[full['job'],cold['job'],live['job']])
for marker in ['CHECKED_OUT_SHA='+source['sourceSha'],full['failure'],'INSTRUMENTATION_RESULT: result=QUICKJS_INSTRUMENTATION_OK','AURORA_ANDROID_LAB_INSTRUMENTATION_OK','AURORA_ANDROID_UPDATE_FIXTURES_OK','AURORA_ANDROID_HORIZONTES_CATALOG_OK','AURORA_ANDROID_HORIZONTES_ORIGINAL_OK','AURORA_ANDROID_SUNNY_CLUCK_OK','AURORA_NATIVE_CLIP_BOUNDARY_FIXED_OK','AURORA_ANDROID_NAVIGATION_FIXED_OK','AURORA_ANDROID_NATIVE_SIGNED_ARCS_OK','AURORA_NATIVE_HIDDEN_INPUT_FIXED_OK','CLEAN_NAVIGATION_HINT_OK','AURORA_NATIVE_SVG_IMAGE_FIXED_OK','NATIVE_POST_FORM_OK physical focused tap, override/hidden encoding, 303/307, Next, physical-ime-key','AURORA_NATIVE_MAGNIFIER_ORIGIN_FIXED_OK','FOCUSED_GLYPH_PAIR normal=67 active=67','FOCUSED_CARET_NATIVE empty=23 middle=37 end=47','FOCUSED_CARET_ACTIVE_REPLACEMENTS 4','FOCUSED_CARET_IDLE_REPLACEMENTS 0','AURORA_FOCUSED_SEARCH_FIXED','INSTRUMENTATION_CODE: -1']:
    assert marker in fl,marker
for candidate in [1,2]:
    for action in ['CLICK','HASH','REDIRECT','TIMER','MICROTASK','OVERWRITE','CANCEL']:
        assert f'NAVIGATION_HINT_UI_OK:candidate-{candidate}:{action}' in fl
for marker in ['PRODUCT_SHA='+source['sourceSha'],'PRODUCT_TREE='+source['sourceTree'],'aurora-browser-smoke.apk 4794847 '+source['unsignedApkSha256'],'aurora-runtime-smoke-test.apk 3917985 '+source['unsignedTestSha256'],'STARTUP_UPDATE_DISMISSED_PHYSICALLY_WITHOUT_INSTALL','PUBLIC_V5_BUBBLE_COLD_DEFECT_REPRODUCED','FIXED_BUBBLE_COLD_RESTORATION_AND_IMMERSIVE_OK','FIXED_BUBBLE_FRESH_TAB_AND_REATTACH_OK','FIXED_BUBBLE_DISABLE_PERSISTENCE_OK','EXACT_V8_ORIGINAL_APKS_cold-bubble_OK']:
    assert marker in rl,marker
assert live['disposition'] in ll and 'INSTRUMENTATION_CODE: 0' in ll
print('ORIGINAL_HISTORICAL_V5_MENU_FAILURE_PRESERVED; ALL OTHER REQUIRED CONTROLLED GATES PASSED')
print('EXACT_ORIGINAL_PRODUCT_AND_APK_COLD_BUBBLE_GATE_OK',cold['run'])
print('LIVE_DDG_NOT_QUALIFIED_NO_RETRY',live['run'])
artifacts={
    full['earlyArtifact']:('84e5eae902088f29e3ad3bf51cbfbb9469ffa0efae3f9776cb233dc4964248a8',source['sourceSha'],full['run']),
    full['finalArtifact']:('348dac43704b7a4f61462b559f49859845fd6d5063e14be50338f31f1d2d8f9b',source['sourceSha'],full['run']),
    cold['artifact']:('135c4e23bac9eedcb943b5b143138044395258da5c9a96d79d08fe8097446355',cold['headSha'],cold['run']),
    live['artifact']:('2866905daad191d04acdd746cbdfb4f6f67e3b27ac4422db7bee831276c4b63f',live['headSha'],live['run'])
}
originals=[]
for aid,(sha,head,rid) in artifacts.items():
    a=read(f'artifact-{aid}.json')
    assert a['id']==aid and a['digest']=='sha256:'+sha and a['workflow_run']['head_sha']==head and a['workflow_run']['id']==rid and not a['expired']
    data=(folder/f'artifact-{aid}.zip').read_bytes()
    assert digest(data)==sha and len(data)==a['size_in_bytes']
    z=zipfile.ZipFile(io.BytesIO(data))
    def member(suffix):
        names=[n for n in z.namelist() if n==suffix or n.endswith('/'+suffix)]
        assert len(names)==1,(suffix,names)
        return z.read(names[0])
    original=member('aurora-browser-smoke.apk')
    assert digest(original)==source['unsignedApkSha256']; originals.append(original)
    if aid!=full['earlyArtifact']: assert digest(member('aurora-runtime-smoke-test.apk'))==source['unsignedTestSha256']
    if aid==cold['artifact']:
        b=member('bubble-cold.log').decode(errors='replace')
        for marker in ['STARTUP_UPDATE_DISMISSED_PHYSICALLY_WITHOUT_INSTALL','PUBLIC_V5_BUBBLE_COLD_DEFECT_REPRODUCED','FIXED_BUBBLE_COLD_RESTORATION_AND_IMMERSIVE_OK','FIXED_BUBBLE_FRESH_TAB_AND_REATTACH_OK','FIXED_BUBBLE_DISABLE_PERSISTENCE_OK']:assert marker in b,marker
    if aid==live['artifact']:
        l=member('focused-search-live-logcat-final.txt').decode(errors='replace')
        assert 'UnknownHostException: Unable to resolve host' in l
    print('SOURCE_ARTIFACT_BYTES_OK',aid,len(data),sha)
assert all(x==originals[0] for x in originals)
signed=pathlib.Path('qualification/android/aurora-8.apk').read_bytes()
assert len(signed)==source['signedApkSize'] and digest(signed)==source['signedApkSha256']
def payload(apk):
    z=zipfile.ZipFile(io.BytesIO(apk))
    members=[i for i in z.infolist() if not (i.filename.upper().startswith('META-INF/') and (i.filename.upper().endswith(('.SF','.RSA','.DSA','.EC')) or i.filename.upper()=='META-INF/MANIFEST.MF'))]
    assert len({i.filename for i in members})==len(members)
    return {i.filename:(digest(z.read(i)),i.compress_type) for i in members}
a,b=payload(originals[0]),payload(signed)
assert len(a)==len(b)==28 and a==b
print('SIGNED_APK_ORIGINAL_NONSIGNATURE_PAYLOAD_IDENTICAL',len(a),source['unsignedApkSha256'],source['signedApkSha256'])
out.joinpath('source-qualification-disposition.txt').write_text('Original Android run passed all controlled browser and native product gates including actual POST and focused search/caret. Historical published v5 update modal interrupted the cold bubble test before candidate installation. Exact original product/tree/compiled APKs and explicit physical updater dismissal without installing closed that gate. Core, Graphics, Media exact success. Live DDG observation unavailable; no retry. All original archive members and signed non-signature payload identical.\n')
