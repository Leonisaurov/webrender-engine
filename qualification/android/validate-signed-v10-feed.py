#!/usr/bin/env python3
"""Offline archive/manifest verification; official SDK verifies signing above."""
import hashlib,json,re,sys,os
base='https://leonisaurov.github.io/webrender-engine/android/'
signer='58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df'
retired='142eb3135d7a0779cafb1724c03b3c55c45c1b991be477c365806b6f3185f4cd'
keys={'schema','package','versionCode','versionName','signerSha256','size','sha256','apk'}
def validate(d,installed,actual_signer):
    assert set(d)==keys and d['schema']==2 and d['package']=='dev.aurora.browser'
    assert type(d['versionCode']) is int and installed<d['versionCode']<=2**31-1
    assert type(d['versionName']) is str and d['versionName']
    assert d['signerSha256']==actual_signer==signer and d['signerSha256']!=retired
    assert type(d['size']) is int and 0<d['size']<=32*1024*1024
    assert re.fullmatch('[a-f0-9]{64}',d['sha256'])
    assert d['apk']==base+'aurora-'+str(d['versionCode'])+'.apk'
    return True
old,new,legacy=[json.load(open(p)) for p in sys.argv[1:4]]
assert legacy=={'schema':1,'package':'dev.aurora.browser','versionCode':3,'versionName':'0.1.2','size':4741285,'sha256':'3cba1b83bcf5cc6963315b7f414b330a3054c76494bb15dbe76b22e26436a676','apk':base+'aurora-3.apk'}
assert old['versionCode']==9 and old['versionName']=='0.1.8' and old['size']==4806908 and old['sha256']=='496800e48f6d2c0256253320ebfb96996c58d7a23245992909dfe481287568a9'
assert new['versionCode']==10 and new['versionName']=='0.1.9' and new['size']==4811004 and new['sha256']=='68ea6f292172c73aa6131856c4a2bdc6481266f72bbb69d93e8bae8f3a85845b'
assert validate(old,8,signer) and validate(new,9,signer)
for d,path in [(old,sys.argv[4]),(new,sys.argv[5])]:
    assert os.path.getsize(path)==d['size']
    assert hashlib.file_digest(open(path,'rb'),'sha256').hexdigest()==d['sha256']
for d,version,actual in [(new,10,signer),(old,10,signer),(new,9,retired),({**new,'signerSha256':retired},9,signer),({**new,'apk':old['apk']},9,signer),({**new,'schema':1},9,signer),({**new,'versionCode':True},9,signer)]:
    try:validate(d,version,actual)
    except AssertionError:pass
    else:raise AssertionError('unsafe candidate feed accepted')
print('SIGNED_V10_FEED_BYTES_CERT_FIELD_MONOTONIC_OK',new['versionCode'],new['size'],new['sha256'],new['signerSha256'])
print('NOTE: actual in-app offer parser separately qualified on source-matched native instrumentation; candidate feed not published or intercepted here.')
