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
assert old['versionCode']==11 and old['versionName']=='0.1.10' and old['size']==4815100 and old['sha256']=='86c5ee3a59d665488c9d557f6f2f44e2ee24912e4ba679e09d9978ad1bc1c661'
assert new['versionCode']==12 and new['versionName']=='0.1.11' and new['size']==4827388 and new['sha256']=='10b3a57a7557227c08c22d1b15416b6f9c8c6277c36e4c8fbf4d5d659ebccc17'
assert validate(old,10,signer) and validate(new,11,signer)
for d,path in [(old,sys.argv[4]),(new,sys.argv[5])]:
    assert os.path.getsize(path)==d['size']
    assert hashlib.file_digest(open(path,'rb'),'sha256').hexdigest()==d['sha256']
for d,version,actual in [(new,12,signer),(old,12,signer),(new,11,retired),({**new,'signerSha256':retired},11,signer),({**new,'apk':old['apk']},11,signer),({**new,'schema':1},11,signer),({**new,'versionCode':True},11,signer)]:
    try:validate(d,version,actual)
    except AssertionError:pass
    else:raise AssertionError('unsafe candidate feed accepted')
print('SIGNED_V12_FEED_BYTES_CERT_FIELD_MONOTONIC_OK',new['versionCode'],new['size'],new['sha256'],new['signerSha256'])
print('NOTE: actual in-app offer parser separately qualified on source-matched native instrumentation; candidate feed not published or intercepted here.')
