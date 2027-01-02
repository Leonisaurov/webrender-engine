import hashlib,io,json,pathlib,sys,zipfile,re
expected=json.loads(r'''{"sourceSha":"d1d0a2264bb9fedf81c98b17ad44050c89ba2a18","sourceTree":"647dc50bce6bd5fb1dba7cf7b24e7e7aaa53f03a","qualificationRuns":[53221680807,53221680782,53221680902],"android":{"run":53221680836,"job":164813589031,"conclusion":"failure","earlyArtifact":18434274183,"archiveSha256":"1adcd70fdf7a68a483c0d4c43111775889bbc2d4e93a1166f5b2b451f8d23aff"},"replays":[{"run":53225093650,"job":164824691535,"headSha":"d0e89e02be58c7810f4f68c73b8dd76968837187","artifact":18434489874},{"run":53226126143,"job":164828055962,"headSha":"e73787fb281001c7030e7c296be2dae7a9cafe4a","artifact":18436651554}],"unsignedApkSha256":"bb9957222aa42fc600098358f9f22c8576b8fc3057c8b0f1b2c3a1b421b5aeca","unsignedApkSize":4803299,"signedApkSha256":"496800e48f6d2c0256253320ebfb96996c58d7a23245992909dfe481287568a9","signedApkSize":4806908,"candidateSigner":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","priorPublic":"80127e15362ec43610037c8156100271df4ae15c"}''')
source=json.load(open('qualification/android/source-v9.json'))
assert source==expected
full=source['android']; repl=source['replays']
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree']);sys.exit()
if sys.argv[1]=='--list':
    for id in source['qualificationRuns']+[full['run']]+[a['run'] for a in repl]:print('run',id)
    for id in [full['job']]+[a['job'] for a in repl]:print('job',id)
    print('artifact',full['earlyArtifact']);sys.exit()
root=pathlib.Path(sys.argv[1])
def load(kind,id):return json.loads((root/f'{kind}-{id}.json').read_text())
def logs(id):return (root/f'job-{id}.log').read_text(errors='replace')
for id in source['qualificationRuns']:
    a=load('run',id);assert a['head_sha']==source['sourceSha'] and a['conclusion']=='success',(id,a['conclusion'])
a=load('run',full['run']);assert a['head_sha']==source['sourceSha'] and a['conclusion']=='failure'
job=load('job',full['job']);failed={s['name'] for s in job['steps'] if s['conclusion']=='failure'}
assert failed=={'Launch smoke app and run Android instrumentation','Cold boot native comparison and Lua playground','Isolate native comparison and diagnostics on hardware Canvas','Verified native clip boundary'},failed
orig=logs(full['job'])
for marker in ['Aurora address field, Load button, or status view is missing','Actual viewport capture available','Native surface missing Clip boundary fixture','NATIVE_POST_FORM_OK']:
    assert marker in orig,marker
r0,r1=repl
for r,conclusion in [(r0,'failure'),(r1,'success')]:
    a=load('run',r['run']);assert a['head_sha']==r['headSha'] and a['conclusion']==conclusion
    obs=logs(r['job'])
    for marker in ['EXACT_D1D0_APK_UNSIGNED_ENTRIES 28','ORIGINAL_ARCHIVE_UNCHANGED','comparison-pixel-difference: red=10506 white=32966','AURORA_ANDROID_ACTUAL_PIXEL_DIFF_OK','actual-guest-scheme:123456']:assert marker in obs,marker
j0=load('job',r0['job']);d0={s['name']:s['conclusion'] for s in j0['steps']}
for name in ['Launch smoke app and run Android instrumentation','Verified native clip boundary']:assert d0[name]=='success',name
obs=logs(r0['job'])
for marker in ['AURORA_ACTIVITY_HTTP_NAVIGATION_OK','AURORA_NATIVE_CLIP_BOUNDARY_FIXED_OK 8 exact native visible pixels','native-address-submit:physical-ime-go']:assert marker in obs,marker
j1=load('job',r1['job']);assert j1['conclusion']=='success';assert any(s['name']=='Cold boot native comparison and Lua playground' and s['conclusion']=='success' for s in j1['steps'])
obs=logs(r1['job'])
for marker in ['comparison-wipe-aurora-scroll-ok','comparison-wipe-reference-scroll-ok','comparison-modes-ok','AURORA_ANDROID_DEVTOOLS_BUBBLE_OK','AURORA_ANDROID_CATALOG_RENDER_OK','INSTRUMENTATION_CODE: -1','VERIFIED_THEME_PNG lab-dark-comparison-pixel-diff.png']:assert marker in obs,marker
artifact=load('artifact',full['earlyArtifact'])
assert artifact['workflow_run']['head_sha']==source['sourceSha'] and artifact['workflow_run']['id']==full['run']
assert artifact['digest']=='sha256:'+full['archiveSha256']
archive=(root/f"artifact-{full['earlyArtifact']}.zip").read_bytes();assert hashlib.sha256(archive).hexdigest()==full['archiveSha256']
with zipfile.ZipFile(io.BytesIO(archive)) as z:
    n=[n for n in z.namelist() if n.endswith('/aurora-browser-smoke.apk') or n=='aurora-browser-smoke.apk']; assert len(n)==1
    unsigned=z.read(n[0])
signed=pathlib.Path('qualification/android/aurora-9.apk').read_bytes()
assert len(unsigned)==source['unsignedApkSize'] and hashlib.sha256(unsigned).hexdigest()==source['unsignedApkSha256']
assert len(signed)==source['signedApkSize'] and hashlib.sha256(signed).hexdigest()==source['signedApkSha256']
signature=re.compile(r'^META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))$',re.I)
def entries(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        vals={}
        for info in z.infolist():
            if signature.match(info.filename):continue
            assert info.filename not in vals
            vals[info.filename]=(info.compress_type,info.file_size,hashlib.sha256(z.read(info)).hexdigest())
        return vals
assert len(entries(unsigned))==28 and entries(unsigned)==entries(signed)
print('SIGNED_V9_SOURCE_PAYLOAD_AND_REPLAY_EVIDENCE_OK',source['sourceSha'],source['sourceTree'],len(entries(signed)))
