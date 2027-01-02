import hashlib,io,json,pathlib,sys,zipfile,re
expected=json.loads(r'''{"sourceSha":"80ee0f23be12dfe3b85ffadb4d27afa17e8c82c9","sourceTree":"c27b249767c13e869f20b6b765b8d026bdc04aee","rawApkSize":4825819,"rawApkSha256":"ab39741e8c3878fb9bb6ba6401281041be0ef5f9e5d53aa4224345b0d665f808","rawSigner":"b85d0a20e5023f2a4c3c230bcc024c65879159944bcdab029392568269c5ba1b","signedApkSize":4827388,"signedApkSha256":"10b3a57a7557227c08c22d1b15416b6f9c8c6277c36e4c8fbf4d5d659ebccc17","signedSigner":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","qualificationRuns":[{"id":53262618701,"head":"8e65fe41787f9dd36df481c7e2d03814ad4047d9"},{"id":53262618729,"head":"8e65fe41787f9dd36df481c7e2d03814ad4047d9"}],"groups":[{"kind":"candidate","run":53268109626,"job":164962154346,"head":"80ee0f23be12dfe3b85ffadb4d27afa17e8c82c9","conclusion":"failure","artifact":18453988537,"size":12896280,"sha":"0310b1c2ab14647d10a6eb31507729abc24247649965205515d7f7d384fe8da9"},{"kind":"previousCumulative","run":53266167397,"job":164956033348,"head":"c99f9b74699500256385116eaa5bc0c82c572b85","conclusion":"success","artifact":18453920885,"size":13262924,"sha":"d2605606d289f06b03433892e4bed731416ad3efce7bace1c65ec20202d38e21"},{"kind":"pointer","run":53269808294,"job":164967531713,"head":"422ff7e3bbd3a10ea359cb27a08e14a35a2d6069","conclusion":"failure","artifact":18453748212,"size":9356809,"sha":"71b971c6da2a4cedddab7f53664653632181bb9ca8defd411cc75e2b0edb24b9"},{"kind":"context","run":53270296075,"job":164969112769,"head":"fd2bee258d1641ada64567f97915d16d06c3e163","conclusion":"success","artifact":18455066431,"size":9031533,"sha":"a0b7dc747891ecc00a80c4899634944886830c60419113e427743308d71052bd"}],"knownLimitation":"General Android guest FILE_READER/API aggregate can exceed existing execution budget; no limit changed, no aggregate success claimed."}''')
source=json.load(open('qualification/android/source-v12.json'))
assert source==expected
groups=source['groups']
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree']);sys.exit()
if sys.argv[1]=='--list':
    for r in source['qualificationRuns']:print('run',r['id'])
    for g in groups:print('run',g['run']);print('job',g['job']);print('artifact',g['artifact'])
    sys.exit()
root=pathlib.Path(sys.argv[1])
def load(kind,id):return json.loads((root/f'{kind}-{id}.json').read_text())
def logs(id):return (root/f'job-{id}.log').read_text(errors='replace')
def actual(id,marker):return any(marker in line and '\x1b' not in line for line in logs(id).splitlines())
def step(job,name,value='success'):
    assert any(x['name']==name and x['conclusion']==value for x in job['steps']),(name,value)
def failed(job,expected):assert {s['name'] for s in job['steps'] if s['conclusion']=='failure'}==set(expected)
for r in source['qualificationRuns']:
    a=load('run',r['id']);assert a['head_sha']==r['head'] and a['conclusion']=='success'
archives={}
for g in groups:
    a=load('run',g['run']);assert a['head_sha']==g['head'] and a['conclusion']==g['conclusion']
    artifact=load('artifact',g['artifact'])
    assert artifact['workflow_run']['head_sha']==g['head'] and artifact['workflow_run']['id']==g['run']
    assert artifact['size_in_bytes']==g['size'] and artifact['digest']=='sha256:'+g['sha']
    archive=(root/f"artifact-{g['artifact']}.zip").read_bytes()
    assert len(archive)==g['size'] and hashlib.sha256(archive).hexdigest()==g['sha']
    archives[g['kind']]=archive
candidate,previous,pointer,context=groups
j=load('job',candidate['job']);assert j['conclusion']=='failure'
failed(j,['Launch smoke app and run Android runtime instrumentation','Actual ordinary context menu after DOM inspector reconciliation'])
for name in ['Build QuickJS-NG and package both APKs with APKC','Verify APK archives and signatures','Exact recorder, native clip and shared Canvas registry gates','Independent reference geometry and exact pixel from identical owned fixture','Cold boot focused native inspector DOM edit and pixels','Actual page theme switches and cold persistence in both host modes','Cold boot native comparison and Lua playground','Actual native DevTools picker and console language','Actual Canvas paint recovery in same native activity']:step(j,name)
for marker in ['AURORA_ANDROID_NATIVE_DOM_EDIT_OK','AURORA_NATIVE_PAGE_THEME_OK','AURORA_NATIVE_PAINT_RECOVERY_UI_OK','AURORA_POINTER_CAPTURE_FAIL','INSTRUMENTATION_RESULT: failure=java.lang.AssertionError: Browser owns window']:assert actual(candidate['job'],marker),marker
assert actual(candidate['job'],source['rawApkSha256']) and actual(candidate['job'],'AURORA_ANDROID_SIGNING_MODE=ephemeral') and actual(candidate['job'],source['rawSigner'])
j=load('job',previous['job']);assert j['conclusion']=='success'
for name in ['Actual ordinary local form ownership','Actual ordinary local preference controls','Actual local same-origin root favicon and fallback','Actual local nested scroll title and paint culling','Actual Canvas paint recovery in same native activity']:step(j,name)
for marker in ['NATIVE_ORDINARY_FORM_OWNERSHIP_OK','NATIVE_ORDINARY_PREFERENCE_HIT_OK','AURORA_ANDROID_ROOT_FAVICON_OK','AURORA_ANDROID_NATIVE_NESTED_SCROLL_CULLING_OK']:assert actual(previous['job'],marker),marker
j=load('job',pointer['job']);assert j['conclusion']=='failure'
failed(j,['Launch smoke app and run Android runtime instrumentation'])
assert actual(pointer['job'],'AURORA_POINTER_CAPTURE_OK set/has/got/lost and move/up retargeting')
assert actual(pointer['job'],'Android guest script exceeded its execution budget')
assert actual(pointer['job'],'AURORA_FILE_API_PROBE_FAIL')
j=load('job',context['job']);assert j['conclusion']=='success'
step(j,'Actual ordinary context menu after real MainActivity readiness')
for marker in ['CONTEXT_INITIAL_WINDOW_READY package=dev.aurora.browser','AURORA_NATIVE_CONTEXT_MENU_OK','INSTRUMENTATION_CODE: -1','VERIFIED_THEME_PNG context-menu-context-password.png']:assert actual(context['job'],marker),marker
def archive_entry(kind,suffix):
    with zipfile.ZipFile(io.BytesIO(archives[kind])) as z:
        names=[n for n in z.namelist() if n==suffix or n.endswith('/'+suffix)];assert len(names)==1,names
        return z.read(names[0])
raw=archive_entry('candidate','aurora-browser-smoke.apk')
assert archive_entry('candidate','SOURCE_SHA').decode().strip()==source['sourceSha']
signed=pathlib.Path('qualification/android/aurora-12.apk').read_bytes()
assert len(raw)==source['rawApkSize'] and hashlib.sha256(raw).hexdigest()==source['rawApkSha256']
assert len(signed)==source['signedApkSize'] and hashlib.sha256(signed).hexdigest()==source['signedApkSha256']
signature=re.compile(r'^META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))$',re.I)
def entries(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        result={}
        for info in z.infolist():
            if signature.match(info.filename):continue
            assert info.filename not in result
            result[info.filename]=(info.compress_type,info.file_size,hashlib.sha256(z.read(info)).hexdigest())
        return result
assert len(entries(raw))==28 and entries(raw)==entries(signed)
print('SIGNED_V12_EXACT_SOURCE_PAYLOAD_28_ENTRIES_OK',source['sourceSha'],source['sourceTree'])
print('V12_RELEASE_SPECIFIC_NATIVE_AND_TEST_ONLY_REPLAY_EVIDENCE_OK')
print('Original aggregate failures retained:',source['knownLimitation'])
