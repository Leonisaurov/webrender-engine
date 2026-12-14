import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compare} from './compare.mjs';
import {cases} from './cases.mjs';
import {manifest} from './upstream.mjs';
const meta={node:'v22',network:{loopbackOnly:true}};
const row=(id,status,extra={})=>({id,status,fingerprint:id,chrome:'Chrome/158',probeDurationMs:100,...extra});
test('regressions, improvements, blocks, changed fixtures and performance',()=>{
 const before={meta,results:[row('r','passed'),row('i','failed'),row('b','passed'),row('c','passed'),row('p','passed'),row('e','passed')]};
 const after={meta,results:[row('r','failed'),row('i','passed'),row('b','blocked'),row('c','failed',{fingerprint:'new'}),row('p','passed',{probeDurationMs:800}),row('e','failed',{chrome:'Chrome/159'}),row('new','passed')]};
 const result=compare(before,after);
 assert.deepEqual(result.map(r=>r.category),['regression','improvement','infrastructure-blocked','incomparable','unchanged','environment-changed','incomparable']);
 assert.equal(result[4].performanceCandidate,true);
});
test('unique ids and pinned upstream variants',()=>{
 assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
 assert.equal(cases.filter(c=>c.suite==='test262').length,17);
 assert.equal(cases.filter(c=>c.suite==='wpt').length,5);
 assert.equal(manifest.files.length,25);
 assert.equal(cases.filter(c=>c.negative?.phase==='parse').length,3);
 assert.equal(cases.filter(c=>c.negative?.phase==='runtime').length,2);
 assert.equal(cases.filter(c=>c.kind==='test262'&&c.async).length,4);
});
