import hashlib,io,json,pathlib,sys,zipfile,re
expected=json.loads(r'''{"sourceSha":"2362a7605e88aeafef2280b04dc6f931aa3fc829","sourceTree":"4c376818018fdf2f22dd1add581844da620ef582","qualificationRuns":[53234980924,53234980939,53234980914],"android":{"run":53234980889,"job":164856702877,"conclusion":"failure","artifact":18440157857,"size":4752757,"sha":"87f7e180c0f56c50bdabb8d00fbada228e75f006ed84fca854b5a863bcc1f9e5"},"svg":{"run":53238780034,"headSha":"add4f97e042f18be8f707479dcaa44bb1827aafa","job":164868917200,"failedGeneric":164868916986,"conclusion":"failure","artifact":18441094820,"size":9055476,"sha":"6f92cdaa2a1fac61d8c4db9d771327be4ef34a99fbf64b2fe4838311de81612f"},"generic":{"run":53239418381,"headSha":"da2649cde9cfbd3df3222cc4dd1ad8ea87bcb817","job":164870921171,"conclusion":"success","artifact":18442217342,"size":1068273,"sha":"43610e1d2605beedf60ce47c85cb811804e493db184fa2c6d51670a3272b2d09"},"performance":{"run":53235109803,"headSha":"36636530f35e235e2065563c03994193bcda0f2b","job":164857109386,"conclusion":"success","artifact":18439963046,"size":3757,"sha":"8d79f76eb2b6088b07ee8537d4e34f269f7b6d5311cd5bee3682e34b23895a0a"},"unsignedApkSize":4809593,"unsignedApkSha256":"8654ab25fae2ea242c42dd40c21fe598aa5e711388df9c69dc17440a06ad6dd4","signedApkSize":4811004,"signedApkSha256":"68ea6f292172c73aa6131856c4a2bdc6481266f72bbb69d93e8bae8f3a85845b","candidateSigner":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df"}''')
source=json.load(open('qualification/android/source-v10.json'))
assert source==expected
groups=[source[k] for k in ('android','svg','generic','performance')]
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree']);sys.exit()
if sys.argv[1]=='--list':
    for id in source['qualificationRuns']+[g['run'] for g in groups]:print('run',id)
    for id in [g['job'] for g in groups]+[source['svg']['failedGeneric']]:print('job',id)
    for g in groups:print('artifact',g['artifact'])
    sys.exit()
root=pathlib.Path(sys.argv[1])
def load(kind,id):return json.loads((root/f'{kind}-{id}.json').read_text())
def logs(id):return (root/f'job-{id}.log').read_text(errors='replace')
def actual(id,marker):return any(marker in line and '\x1b' not in line for line in logs(id).splitlines())
def step(job,name,value='success'):
    assert any(x['name']==name and x['conclusion']==value for x in job['steps']),(name,value)
for id in source['qualificationRuns']:
    a=load('run',id);assert a['head_sha']==source['sourceSha'] and a['conclusion']=='success',(id,a['conclusion'])
archives={}
for g in groups:
    a=load('run',g['run'])
    head=g.get('headSha',source['sourceSha'])
    assert a['head_sha']==head and a['conclusion']==g['conclusion']
    artifact=load('artifact',g['artifact'])
    assert artifact['workflow_run']['head_sha']==head and artifact['workflow_run']['id']==g['run']
    assert artifact['size_in_bytes']==g['size'] and artifact['digest']=='sha256:'+g['sha']
    archive=(root/f"artifact-{g['artifact']}.zip").read_bytes()
    assert len(archive)==g['size'] and hashlib.sha256(archive).hexdigest()==g['sha']
    archives[g['artifact']]=archive
full,svg,generic,perf=groups
job=load('job',full['job']);assert job['conclusion']=='failure'
failed={s['name'] for s in job['steps'] if s['conclusion']=='failure'}
assert failed=={'Launch smoke app and run Android instrumentation','Native trusted SVG image MIME and exact bounded pixels'},failed
for name in ['Run Aurora browser regressions','Cold boot actual native context menu','Cold boot native comparison and Lua playground','Cold boot dedicated Sunny Cluck native game','Verified native clip boundary','Controlled native URI, redirect, search and HTTP errors','Original inline SVG signed arc and compact path parity','Native hidden-input visibility and physical GET submission','Cold process baseline and fixed actual screen qualification','Exact native navigation hint runtime and fourteen physical interactions','Local cross-stylesheet magnifier provenance, actual click and IME search','Focused native search and caret regression']:
    step(job,name)
assert actual(full['job'],'INSTRUMENTATION_STATUS: failure=java.lang.reflect.InvocationTargetException')
assert actual(full['job'],'svg-image-failure:SVG image probe 40,85 expected cc2040 got d23b57')
j=load('job',svg['failedGeneric']);assert j['conclusion']=='failure'
step(j,'Exact original payload generic native instrumentation with nested failure trace','failure')
assert actual(svg['failedGeneric'],'/file-reader.html] Android guest script exceeded its execution budget')
j=load('job',svg['job']);assert j['conclusion']=='success'
step(j,'Exact original payload SVG native instrumentation with settled geometry and unaltered probes')
assert actual(svg['job'],'AURORA_NATIVE_SVG_IMAGE_FIXED_OK five valid exact native pixels; five refused')
assert actual(svg['job'],'INSTRUMENTATION_CODE: -1')
j=load('job',generic['job']);assert j['conclusion']=='success'
step(j,'Same emulator full generic instruments ABBA, independently fresh app installs, unchanged guard')
for i,which in enumerate(('old','new','new','old'),1):
    assert actual(generic['job'],f'{i}\t{which}\t0\t-1\tINSTRUMENTATION_RESULT: fileApiProbes=AURORA_FILE_API_PROBES_OK')
j=load('job',perf['job']);assert j['conclusion']=='success'
step(j,'Actual matched Android Activity ABBA measurements')
assert actual(perf['job'],'NATIVE_PAIRED_ABBA_RGB_EXACT 36')
for g in (svg,generic,perf):
    assert actual(g['job'],'EXACT_CANDIDATE_ARCHIVE 18440157857 sha256:'+full['sha'])
    assert any('Z EXACT_PAYLOAD ' in line and line.endswith('/new.apk 28') for line in logs(g['job']).splitlines())
with zipfile.ZipFile(io.BytesIO(archives[full['artifact']])) as z:
    n=[n for n in z.namelist() if n.endswith('/aurora-browser-smoke.apk') or n=='aurora-browser-smoke.apk'];assert len(n)==1
    unsigned=z.read(n[0])
signed=pathlib.Path('qualification/android/aurora-10.apk').read_bytes()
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

print('SIGNED_V10_SOURCE_PAYLOAD_AND_REPLAY_EVIDENCE_OK',source['sourceSha'],source['sourceTree'],len(entries(signed)))
print('Original full native run and initial generic replay remain failed; independently exact SVG and matched ABBA generic reruns succeeded. No blanket waiver or relabel.')
