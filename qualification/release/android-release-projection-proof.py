#!/usr/bin/env python3
"""Retrospective Android distribution-only projection. Never deploy/sign."""
import hashlib,io,json,pathlib,re,subprocess,sys,zipfile,html.parser
BASE='0bb9b03639bed951ac10c6a4612572ac940cb0d8'
RELEASE='27e29d1cddbc02219287b5211a707509488643f6'
MIGRATION='8dcabdf4d458c3945e9ec8fd79e7bde48b536638'
SOURCE='d94a5a820694c4a92b7f176314f45f8746aef09a'
TREE='fb6129eaea12c9cf1f081018f884afbfe0eff8d5'
CERT='58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df'
RAW='20e7b6f7305424b6f147a8f90a5bcc94aac4e537454f9a682106ede7a36528ab'
SIGNED='86c5ee3a59d665488c9d557f6f2f44e2ee24912e4ba679e09d9978ad1bc1c661'
# The canonical feed is checked directly from both Git and migration evidence.
def sha(b):return hashlib.sha256(b).hexdigest()
def git(*a):return subprocess.check_output(['git',*a])
def show(ref,path):return git('show',ref+':'+path)
def canonical(b):
 obj=json.loads(b.decode('utf-8'));assert b==json.dumps(obj,ensure_ascii=False,indent=2).encode()+b'\n';return obj
def zipmember(z,name,limit):
 names=[n for n in z.namelist() if n==name or n.endswith('/'+name)]
 assert len(names)==1,(name,names)
 info=z.getinfo(names[0]);assert 0<info.file_size<=limit
 return z.read(info)
def directory(ref,platform):
 out={}
 for line in git('ls-tree','-r','-z',ref,'--','public/'+platform).decode().split('\0'):
  if not line:continue
  m=re.fullmatch(r'(100644|100755) blob ([a-f0-9]{40})\tpublic/'+platform+r'/([^/]+)',line);assert m,line
  out[m[3]]=show(ref,'public/'+platform+'/'+m[3])
 return out
def exact_folder(folder,expected):
 actual={p.name:p for p in folder.iterdir()};assert actual.keys()==expected.keys()
 for name,path in actual.items():assert path.is_file() and not path.is_symlink() and path.read_bytes()==expected[name],name
def inventory(root):
 out={}
 for p in sorted(root.rglob('*')):
  assert not p.is_symlink()
  if p.is_file():out[p.relative_to(root).as_posix()]=sha(p.read_bytes())
 return out
signature=re.compile(r'^META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))$',re.I)
def payload(raw):
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  out={};seen=set();total=0
  for i in z.infolist():
   assert i.filename not in seen;seen.add(i.filename)
   assert not i.filename.startswith('/') and '..' not in pathlib.PurePosixPath(i.filename).parts
   if signature.match(i.filename):continue
   assert i.file_size<=16*1024*1024;total+=i.file_size;assert total<=64*1024*1024
   out[i.filename]=(i.compress_type,i.file_size,sha(z.read(i)))
  return out
def checked_apk(path,code,version,tools):
 result=subprocess.check_output([str(tools/'apksigner'),'verify','--verbose','--print-certs',str(path)],text=True)
 assert re.findall(r'^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]+)$',result,re.M)==[CERT]
 for scheme in (1,2,3):assert re.search(r'^Verified using v'+str(scheme)+r' scheme.*: true$',result,re.M)
 badging=subprocess.check_output([str(tools/'aapt2'),'dump','badging',str(path)],text=True)
 assert "package: name='dev.aurora.browser' versionCode='"+str(code)+"' versionName='"+version+"'" in badging
 assert "native-code: 'arm64-v8a' 'x86_64'" in badging or ("'arm64-v8a'" in badging and "'x86_64'" in badging)
 print('VERIFIED_ACTUAL_APK_CERT_PACKAGE_ABIS',code,version,CERT)
class SafeIndex(html.parser.HTMLParser):
 def handle_starttag(self,tag,attrs):
  assert tag in {'html','head','meta','title','link','body','main','h1','h2','p','a','details','summary','strong'},tag
  for k,v in attrs:
   assert not k.lower().startswith('on') and k.lower()!='style'
   if k in {'href','src'}:assert v and ((not ':' in v and not v.startswith('//')) or re.fullmatch(r'https://github\.com/Leonisaurov/webrender-engine/(?:commit/[a-f0-9]{40}|actions/runs/[1-9]\d*)',v)),(tag,k,v)
def main():
 dist=pathlib.Path(sys.argv[1]);rawzip=pathlib.Path(sys.argv[2]);migrationzip=pathlib.Path(sys.argv[3]);tools=pathlib.Path(sys.argv[4]);out=pathlib.Path(sys.argv[5])
 assert git('rev-parse',SOURCE+'^{tree}').decode().strip()==TREE
 # Original broad APK exact release payload. Its failed historical workflow
 # remains failed; the independently successful signed migration verifier
 # explicitly qualified its named native replays and exact source.
 with zipfile.ZipFile(rawzip) as z:original=zipmember(z,'aurora-browser-smoke.apk',32*1024*1024)
 assert len(original)==4811291 and sha(original)==RAW
 with zipfile.ZipFile(migrationzip) as z:
  source_bytes=zipmember(z,'source-v11.json',32768);source=json.loads(source_bytes)
  assert source_bytes==show(MIGRATION,'qualification/android/source-v11.json')
  assert source['sourceSha']==SOURCE and source['sourceTree']==TREE and source['unsignedApkSha256']==RAW and source['signedApkSha256']==SIGNED
  proof=zipmember(z,'source-verification.txt',128*1024).decode()
  assert 'SIGNED_V11_SOURCE_PAYLOAD_AND_REPLAY_EVIDENCE_OK '+SOURCE+' '+TREE+' 28' in proof
  log=zipmember(z,'physical-update.log',1024*1024).decode()
  for marker in ('SIGNED_V10_TO_V11_IN_PLACE_STATE_RETAINED','SIGNED_V11_REJECTS_SAME_SIGNER_DOWNGRADE','SIGNED_V11_COLD_BUBBLE_RESTORATION_OK','SIGNED_V11_ZEN_TABS_OK','SIGNED_V11_DARK_CHROME_OK','SIGNED_V11_NATIVE_HORIZONTES_PHYSICAL_PALETTES_OK'):assert marker in log
  assert zipmember(z,'first-install-v10.txt',8192)==zipmember(z,'first-install-v11.txt',8192)
  prior_migration_feed=zipmember(z,'live-v10-feed.json',32768);new_migration_feed=zipmember(z,'candidate-v11-feed.json',32768);legacy_migration_feed=zipmember(z,'legacy-v3-feed.json',32768)
 # Prove actual historical release contained source/verifier changes and is
 # NOT eligible. Only the controlled three-distribution-file projection
 # below is examined, never asserted to be the historical deploy path.
 actual=git('diff','--name-status','--no-renames',BASE,RELEASE).decode().strip().splitlines()
 assert sorted(actual)==sorted(['A\tpublic/android/aurora-11.apk','M\tpublic/android/index.html','M\tpublic/android/update-v2.json','M\tscripts/android-pages-release.mjs','M\ttests/pages-preview-smoke.mjs'])
 print('HISTORICAL_ANDROID_RELEASE_REQUIRES_FULL_WEB',actual)
 old,new=directory(BASE,'android'),directory(RELEASE,'android')
 assert new.keys()==old.keys()|{'aurora-11.apk'}
 for name,b in old.items():
  if name not in {'update-v2.json','index.html'}:assert new[name]==b,name
 # Both deployed native folders must initially match exact previous source.
 exact_folder(dist/'android',old);exact_folder(dist/'linux',directory(BASE,'linux'))
 before=inventory(dist)
 assert 'data-build="'+BASE[:12]+'"' in (dist/'index.html').read_text()
 old_feed,new_feed=canonical(old['update-v2.json']),canonical(new['update-v2.json'])
 assert old['update.json']==new['update.json']==legacy_migration_feed
 assert old['update-v2.json']==prior_migration_feed and new['update-v2.json']==new_migration_feed==show(MIGRATION,'qualification/android/update-v2-v11.json')
 for m,code,version in [(old_feed,10,'0.1.9'),(new_feed,11,'0.1.10')]:
  assert set(m)=={'schema','package','versionCode','versionName','size','sha256','signerSha256','apk'}
  assert m['schema']==2 and m['package']=='dev.aurora.browser' and m['versionCode']==code and m['versionName']==version and m['signerSha256']==CERT
  assert m['apk']=='https://leonisaurov.github.io/webrender-engine/android/aurora-'+str(code)+'.apk'
  b=(old if code==10 else new)['aurora-'+str(code)+'.apk'];assert len(b)==m['size'] and sha(b)==m['sha256']
 signed=new['aurora-11.apk'];assert len(signed)==4815100 and sha(signed)==SIGNED
 assert signed==show(MIGRATION,'qualification/android/aurora-11.apk')
 assert len(payload(original))==28 and payload(original)==payload(signed)
 print('EXACT_28_NON_SIGNATURE_PAYLOAD_ENTRIES_AND_SIGNED_MIGRATION_BYTES_OK')
 # Official Android SDK validates actual signed candidate + prior same cohort.
 out.mkdir(exist_ok=True);p10=out/'aurora-10.apk';p11=out/'aurora-11.apk'
 p10.write_bytes(old['aurora-10.apk']);p11.write_bytes(signed)
 checked_apk(p10,10,'0.1.9',tools);checked_apk(p11,11,'0.1.10',tools)
 index=new['index.html'];assert git('rev-parse',RELEASE+':public/android/index.html').decode().strip()=='52d010648c9264450f9ad75399b4e30e1904d382'
 SafeIndex().feed(index.decode('utf-8'))
 assert b'href="aurora-11.apk"' in index and b'0.1.10' in index
 # Overlay only the reviewed historical distribution projection, after all
 # checks. Existing legacy feed and APKs are untouched.
 (dist/'android'/'aurora-11.apk').write_bytes(signed)
 for name in ('update-v2.json','index.html'):(dist/'android'/name).write_bytes(new[name])
 exact_folder(dist/'android',new)
 after=inventory(dist);assert len(after)==len(before)+1
 for path,digest in before.items():
  if not path.startswith('android/'):assert after[path]==digest,path
 result={'projectionOnly':True,'historicalReleaseRequiresFull':True,'source':SOURCE,'signedMigration':MIGRATION,'signedSha256':SIGNED,'signerSha256':CERT,'historicalAndroidFilesUnchanged':len(old)-2,'nonAndroidFilesUnchanged':sum(not p.startswith('android/') for p in before),'payloadEntries':28}
 (out/'android-fastpath-evidence.json').write_text(json.dumps(result,indent=2)+'\n')
 print('ANDROID_RELEASE_ONLY_PROJECTION_OK',json.dumps(result))
if __name__=='__main__':main()
