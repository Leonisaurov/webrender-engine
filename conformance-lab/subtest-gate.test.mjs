import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freezeSubtests,compareSubtests} from './subtest-gate.mjs';
const meta={commit:'abc',ci:'1',dirty:'',node:'node',network:{loopbackOnly:true},externalRevisions:{wpt:'rev'}};
const row={id:'wpt-one',suite:'wpt',executed:true,chrome:'chrome',fingerprint:'fixture',status:'failed',process:{profileRootRemoved:true},reference:{value:{status:0,tests:[{name:'a',status:0},{name:'b',status:0}]}},actual:{value:{status:0,tests:[{name:'a',status:0},{name:'b',status:1}]}},subtestComparisons:[{},{}]};
const report={meta,results:[row],wptSubtests:{files:1,oracleComparison:{compared:2,agreedPass:1}}};
const baseline=freezeSubtests(report,{...meta,chrome:'chrome'});
test('subtest gate detects an additional failure within an already failing WPT file',()=>{
 assert.equal(compareSubtests(baseline,report).passed,true);
 const changed=structuredClone(report);changed.results[0].actual.value.tests[0].status=1;
 const a=compareSubtests(baseline,changed);assert.equal(a.passed,false);assert.equal(a.issues[0].category,'subtest-regression');assert.equal(a.issues[0].detail.name,'a');
});
test('subtest gate permits improvements and ignores assertion order, but rejects oracle changes and missing execution',()=>{
 const changed=structuredClone(report);changed.results[0].actual.value.tests[1].status=0;changed.results[0].actual.value.tests.reverse();
 let a=compareSubtests(baseline,changed);assert.equal(a.passed,true);assert.equal(a.newPassing,1);
 changed.results[0].reference.value.tests[0].status=1;a=compareSubtests(baseline,changed);assert.equal(a.issues[0].category,'oracle-review');
 changed.results[0].executed=false;assert.equal(compareSubtests(baseline,changed).issues[0].category,'incomplete');
});
