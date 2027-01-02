import hashlib,io,json,pathlib,sys,zipfile,re,struct
expected=json.loads(r'''{"sourceSha":"d94a5a820694c4a92b7f176314f45f8746aef09a","sourceTree":"fb6129eaea12c9cf1f081018f884afbfe0eff8d5","qualificationRuns":[53241716562,53241716581,53241716548,53241716569,53241716582,53241716611],"groups":[{"run":53241716578,"job":164878315958,"conclusion":"failure","artifact":18443934044,"size":13971095,"sha":"fa8b2818be6e873bd634e30efd229c8711ceba2133557f384ea18c12f449ca04"},{"run":53241716554,"job":164878315718,"conclusion":"failure","artifact":18443212241,"size":9203187,"sha":"ba19cf804ba6cc98df1ccd61188bc7589a9bb54c305b64c03678dcc429c5879d"},{"run":53245559276,"job":164890623009,"headSha":"34917d8c59c8e4e52f6d2e0afa9b82c65d3c1462","conclusion":"success","artifact":18444968592,"size":5129267,"sha":"90815ceb0e78a32c4a11c5aeac77fc3e91ced30ea9ea8d4c91e7743997e0f390"},{"run":53246315889,"job":164893087446,"headSha":"4b00a326181a9ed6cfddfedf588462a07c2283b9","conclusion":"success","artifact":18445536743,"size":9502339,"sha":"5732d938a2501c02eaeb000ef6efe91347a0572aa9f76ff4ae2d4eba86cb5cf4"}],"unsignedApkSize":4811291,"unsignedApkSha256":"20e7b6f7305424b6f147a8f90a5bcc94aac4e537454f9a682106ede7a36528ab","ordinaryApkSha256":"52c39d0d68a7d92c67a9a8748cc798ebd1755bd23d56d4a195432a33851af932","signedApkSize":4815100,"signedApkSha256":"86c5ee3a59d665488c9d557f6f2f44e2ee24912e4ba679e09d9978ad1bc1c661"}''')
source=json.load(open('qualification/android/source-v11.json'))
assert source==expected
groups=source['groups']
if len(sys.argv)==1:
    print(source['sourceSha'],source['sourceTree']);sys.exit()
if sys.argv[1]=='--list':
    for id in source['qualificationRuns']+[g['run'] for g in groups]:print('run',id)
    for g in groups:print('job',g['job']);print('artifact',g['artifact'])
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
    a=load('run',g['run']);head=g.get('headSha',source['sourceSha'])
    assert a['head_sha']==head and a['conclusion']==g['conclusion']
    artifact=load('artifact',g['artifact'])
    assert artifact['workflow_run']['head_sha']==head and artifact['workflow_run']['id']==g['run']
    assert artifact['size_in_bytes']==g['size'] and artifact['digest']=='sha256:'+g['sha']
    archive=(root/f"artifact-{g['artifact']}.zip").read_bytes()
    assert len(archive)==g['size'] and hashlib.sha256(archive).hexdigest()==g['sha']
    archives[g['artifact']]=archive
full,ordinary,bubble,scroll=groups
j=load('job',full['job'])
assert j['conclusion']=='failure' and {s['name'] for s in j['steps'] if s['conclusion']=='failure'}=={'Cold process baseline and fixed actual screen qualification'}
for name in ['Run Aurora browser regressions','Launch smoke app and run Android instrumentation','Cold boot actual native context menu','Cold boot native comparison and Lua playground','Cold boot dedicated Sunny Cluck native game','Verified native clip boundary','Controlled native URI, redirect, search and HTTP errors','Original inline SVG signed arc and compact path parity','Native hidden-input visibility and physical GET submission','Exact native navigation hint runtime and fourteen physical interactions','Native trusted SVG image MIME and exact bounded pixels','Local cross-stylesheet magnifier provenance, actual click and IME search','Focused native search and caret regression']:step(j,name)
j=load('job',ordinary['job']);assert j['conclusion']=='failure' and {s['name'] for s in j['steps'] if s['conclusion']=='failure'}=={'Actual ordinary scroll and form submission'}
step(j,'Ordinary finish-choice labels and grid')
assert actual(ordinary['job'],'INSTRUMENTATION_RESULT: failure=java.lang.AssertionError: Browser owns window')
j=load('job',bubble['job']);assert j['conclusion']=='success'
step(j,'Correct only stale test version assertion in external replay script')
step(j,'Actual original v5 baseline and exact v11 bubble lifecycle')
step(j,'Require every original actual bubble marker and disabled-persistence proof')
for marker in ['EXACT_V11_ORIGINAL_APK_BYTES aurora-browser-smoke.apk 4811291 '+source['unsignedApkSha256'],'EXACT_TEST_ONLY_VERSION_ASSERTION_CORRECTED','FIXED_BUBBLE_COLD_RESTORATION_AND_IMMERSIVE_OK','FIXED_BUBBLE_FRESH_TAB_AND_REATTACH_OK','FIXED_BUBBLE_DISABLE_PERSISTENCE_OK','EXACT_V11_ORIGINAL_APK_BUBBLE_LIFECYCLE_OK']:assert actual(bubble['job'],marker),marker
j=load('job',scroll['job']);assert j['conclusion']=='success'
step(j,'Fetch immutable exact artifacts and verify archive hashes')
step(j,'Replay original scroll gate on actual Activity')
assert actual(scroll['job'],source['ordinaryApkSha256'])
assert actual(scroll['job'],'NATIVE_FINISH_CHOICE_OK two columns, actual images, label activation, Space, scroll, GET serialization')
assert actual(scroll['job'],'INSTRUMENTATION_CODE: -1')
def apk(group):
    with zipfile.ZipFile(io.BytesIO(archives[group['artifact']])) as z:
        n=[n for n in z.namelist() if n.endswith('/aurora-browser-smoke.apk') or n=='aurora-browser-smoke.apk'];assert len(n)==1,n
        return z.read(n[0])
unsigned=apk(full)
ordinary_apk=apk(ordinary)
assert hashlib.sha256(ordinary_apk).hexdigest()==source['ordinaryApkSha256']
assert apk(scroll)==ordinary_apk
signed=pathlib.Path('qualification/android/aurora-11.apk').read_bytes()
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

# The broad APK is the exact release payload, without normalization.
a,b,c=entries(unsigned),entries(signed),entries(ordinary_apk)
assert len(a)==28 and a==b and a.keys()==c.keys()
allowed={
 'lib/arm64-v8a/libaurora_qjs_jni.so':(5267064,{'.debug_info','.debug_str','.debug_line','.symtab','.note.gnu.build-id'},'e237c5cc9d915bd7cffbfb229f781f1b1bc9f8822f675a1ea2cf0b9149b2edd6'),
 'lib/x86_64/libaurora_qjs_jni.so':(5574376,{'.debug_info','.debug_str','.debug_line','.note.gnu.build-id'},'0cfda3271eec18f701a971c090a4a69d1959d2e892f2dcf8920326cbb467fffe')
}
assert {n for n in a if a[n]!=c[n]}==set(allowed)
def sections(raw):
    assert raw[:6]==b'\x7fELF\x02\x01'
    shoff=struct.unpack_from('<Q',raw,40)[0]
    ents,names,strings=struct.unpack_from('<HHH',raw,58)
    assert ents==64 and 0<strings<names and shoff+ents*names<=len(raw)
    def header(i):return struct.unpack_from('<IIQQQQIIQQ',raw,shoff+ents*i)
    sh=header(strings);table=raw[sh[4]:sh[4]+sh[5]]
    result={}
    for i in range(names):
        name,typ,flags,addr,offset,size,link,info,align,ent=header(i)
        end=table.index(b'\0',name);name=table[name:end].decode('ascii')
        assert name not in result
        result[name]=(typ,flags,addr,offset,size,link,info,align,ent)
    return result
with zipfile.ZipFile(io.BytesIO(unsigned)) as broadzip,zipfile.ZipFile(io.BytesIO(ordinary_apk)) as ordinaryzip:
    for path,(size,expected,normalized) in allowed.items():
        raw=broadzip.read(path);other=ordinaryzip.read(path)
        assert len(raw)==len(other)==size and a[path][:2]==c[path][:2]
        left,right=sections(raw),sections(other)
        assert left==right
        differing=set()
        x,y=bytearray(raw),bytearray(other)
        for name in expected:
            typ,flags,addr,off,n,*_=left[name]
            assert 0<n and off+n<=size
            if name=='.note.gnu.build-id': assert n==36 and typ==7
            else: assert not flags&2 and typ!=8
            assert raw[off:off+n]!=other[off:off+n]
            differing.add(name)
            x[off:off+n]=y[off:off+n]=bytes(n)
        assert differing==expected and x==y
        # The independently pinned normalization also zeroed the already identical
        # x86 symbol table. This occurs strictly AFTER raw outside-range equivalence.
        if path.startswith('lib/x86_64/'):
            typ,flags,addr,off,n,*_=left['.symtab']
            assert typ==2 and not flags&2 and 0<n and off+n<=size
            assert raw[off:off+n]==other[off:off+n] and x[off:off+n]==y[off:off+n]
            x[off:off+n]=y[off:off+n]=bytes(n)
        assert hashlib.sha256(x).hexdigest()==normalized
        print('V11_ORDINARY_NATIVE_ELF_DEBUG_METADATA_ONLY',path, sorted(differing), normalized)
print('V11_ORDINARY_NATIVE_ELF_EXECUTABLE_AND_DATA_BYTES_EXACT; ALL 26 OTHER ENTRIES BYTE IDENTICAL')
print('SIGNED_V11_SOURCE_PAYLOAD_AND_REPLAY_EVIDENCE_OK',source['sourceSha'],source['sourceTree'],len(entries(signed)))
print('Original broad stale-version and ordinary window-ownership failures remain failed; exact independent bubble and ordinary replays succeeded.')
