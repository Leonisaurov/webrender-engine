#!/usr/bin/env python3
"""Compare exact native frame assets and bounded timer counters from a matched runner."""
import sys,json,re
from pathlib import Path
from PIL import Image,ImageChops
before,after=map(Path,sys.argv[1:3])
reference=json.loads((before/'baseline.json').read_text())['runs']
candidate=json.loads((after/'baseline.json').read_text())['runs']
def equal(a,b):
    with Image.open(a) as x,Image.open(b) as y:
        assert x.size==y.size==(640,400),(a,b,x.size,y.size)
        assert ImageChops.difference(x.convert('RGB'),y.convert('RGB')).getbbox() is None,(a,b,'pixels differ')
def stage(row):
    lines=[v for v in row['stages'] if 'stage=frame-complete' in v]
    assert lines,row
    return int(re.search(r'elapsed_us=(\d+)',lines[-1])[1])
def layout(row):
    lines=[v for v in row['counts'] if 'phase=2' in v]
    assert lines,row
    return int(re.search(r'layout_calls=(\d+)',lines[-1])[1])
evidence=[]
for c in candidate:
    r=next(r for r in reference if r['case']==c['case'] and r['profile']==c['profile'])
    name=c['case']+'-profile-'+str(c['profile'])
    assert c['result']=='painted' and c['classification']=='no-interrupt',c
    equal(before/name/'before.png',after/name/'before.png')
    if r['result']=='painted':
      equal(before/name/'after.png',after/name/'after.png')
    else:
      assert c['case']=='wide' and r['classification']=='deadline',r
      equal(before/'wide-static-final'/'after.png',after/name/'after.png')
    record={'case':c['case'],'profile':c['profile'],'referenceResult':r['result'],'referenceClass':r['classification'],'referenceUs':stage(r),'candidateUs':stage(c),'pixelsEqual':True}
    if c['profile'] and r['result']=='painted':
      record.update(referenceLayoutCalls=layout(r),candidateLayoutCalls=layout(c))
      assert record['candidateLayoutCalls']<record['referenceLayoutCalls'],record
    print('MATCHED_TIMER '+json.dumps(record),flush=True);evidence.append(record)
equal(before/'wide-static-final'/'after.png',after/'wide-static-final'/'after.png')
# Most relevant complete baseline must show reduced layout work and at
# least a meaningful native improvement, not merely a code change.
r=next(r for r in evidence if r['case']=='deep' and not r['profile'])
assert r['candidateUs']<r['referenceUs']*.8,r
(after.parent/'matched-report.json').write_text(json.dumps(evidence,indent=2))
print('MATCHED_TIMER_PIXELS_AND_COUNTERS_OK',flush=True)
