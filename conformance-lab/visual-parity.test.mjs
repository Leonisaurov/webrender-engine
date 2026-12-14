import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {pairedPaths,pixelParity} from './visual-parity.mjs';
test('pair discovery matches actual document identity and excludes intra-engine diffs',()=>{
 assert.deepEqual(pairedPaths({auroraTest:'a.png',chromiumTest:'b.png',auroraRef0:'c.png',chromiumRef0:'d.png',auroraDiff0:'e.png',chromiumDiff0:'f.png'}),[{label:'Test',actual:'a.png',reference:'b.png'},{label:'Ref0',actual:'c.png',reference:'d.png'}]);
 assert.throws(()=>pairedPaths({auroraTest:'a.png'}),/Missing Chromium/);
 assert.throws(()=>pairedPaths({chromiumTest:'a.png'}),/Missing Aurora/);
 assert.throws(()=>pairedPaths({actual:'a.png'}),/Incomplete/);
});
test('pixel parity counts exact differences and independent magnitude thresholds',()=>{
 const a=new PNG({width:2,height:2}),b=new PNG({width:2,height:2});
 a.data.fill(255);b.data.fill(255);b.data[0]=254;b.data[7]=230;b.data[12]=0;
 const r=pixelParity(a,b);
 assert.equal(r.changed,3);assert.equal(r.changedOver16,2);assert.equal(r.changedOver64,1);
 assert.equal(r.maxChannelDifference,255);assert.equal(r.inkDisagreement,2);assert.deepEqual(r.bounds,[0,0,1,1]);
 assert.equal(pixelParity(a,a).changed,0);
 assert.throws(()=>pixelParity(a,new PNG({width:3,height:2})),/dimensions/);
});

import {compareVisualBaseline} from './visual-gate.mjs';
test('visual gate separates real regressions from changed native reference and missing evidence',()=>{
 const b={schema:1,pairs:[{id:'a',pair:'main',width:2,height:2,referencePixelSha256:'same'}]};
 const p={...b.pairs[0],changed:0,actualPixelSha256:'same',status:'passed'};
 const run=rows=>compareVisualBaseline(b,{schema:1,pairs:rows,issues:[]});
 assert.equal(run([p]).passed,true);
 assert.equal(run([{...p,changed:1,actualPixelSha256:'different'}]).issues[0].category,'visual-regression');
 assert.equal(run([{...p,referencePixelSha256:'different'}]).issues[0].category,'reference-review');
 assert.equal(run([]).issues[0].category,'missing-evidence');
 assert.throws(()=>run([p,p]),/Duplicate/);
});
