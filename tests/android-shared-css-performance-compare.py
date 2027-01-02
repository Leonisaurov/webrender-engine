#!/usr/bin/env python3
"""Compare actual matched Android Canvas screen crops and render geometry.
Resource/timing observations are kept, not a claimed speed benchmark."""
import json,re,sys
from pathlib import Path
from PIL import Image,ImageChops
before,after,out=map(Path,sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
pattern=r'SHARED_CSS_NATIVE_STATE state=(\d+) width=(\d+) height=(\d+) geometry=(-?\d+) commands=(\d+) navigationUs=(\d+) pssKiB=(\d+) nativeBytes=(\d+)'
keys=['state','width','height','geometry','commands','navigationUs','pssKiB','nativeBytes']
def rows(root):
 log=(root/'shared-css-performance-instrumentation.log').read_text(errors='replace')
 assert 'SHARED_CSS_NATIVE_MATCHED_FIXTURE_OK' in log and 'INSTRUMENTATION_CODE: -1' in log
 result={}
 for m in re.finditer(pattern,log):
  row=dict(zip(keys,map(int,m.groups())))
  assert 0<=row['state']<4 and all(row[k]>0 for k in ['width','height','commands','navigationUs','pssKiB','nativeBytes']) and row['geometry']!=0,row
  prior=result.get(row['state']);assert prior is None or prior==row
  result[row['state']]=row
 assert sorted(result)==list(range(4)),result
 return result
b,a=rows(before),rows(after);report=[];previous=None
for state in range(4):
 assert all(a[state][k]==b[state][k] for k in ['width','height','geometry','commands']),(state,b[state],a[state])
 with Image.open(before/f'shared-css-performance-state-{state}.png') as f,Image.open(after/f'shared-css-performance-state-{state}.png') as g:
  x,y=f.convert('RGB'),g.convert('RGB')
  assert x.size==y.size==(a[state]['width'],a[state]['height'])
  assert ImageChops.difference(x,y).getbbox() is None,('actual native pixels differ',state)
  if previous is not None:assert ImageChops.difference(previous,x).getbbox() is not None,('state does not render differently',state)
  previous=x.copy()
  report.append({'state':state,'exactPixels':x.width*x.height,'before':b[state],'after':a[state]})
(out/'shared-css-performance-report.json').write_text(json.dumps({'report':report,'actualNativeCanvas':True,'exactPixels':sum(x['exactPixels'] for x in report),'timings':'single navigation observations, not performance ratio'},indent=2)+'\n')
print('ANDROID_SHARED_CSS_PERFORMANCE_MATCHED',json.dumps({'states':len(report),'exactPixels':sum(x['exactPixels'] for x in report),'actualGeometry':True,'observedResources':True}))
