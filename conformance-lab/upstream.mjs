import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
export const manifest=JSON.parse(readFileSync(new URL('./upstream/manifest.json',import.meta.url),'utf8'));
function source(suite,path){
 const entry=manifest.files.find(x=>x.suite===suite&&x.path===path);
 if(!entry)throw Error('Not allowlisted: '+suite+'/'+path);
 const b=readFileSync(new URL('./upstream/'+suite+'/'+path,import.meta.url));
 const sha=createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
 if(sha!==entry.blob)throw Error('Upstream Git blob mismatch: '+path);
 return {text:b.toString('utf8'),entry};
}
const harness=['harness/sta.js','harness/assert.js'].map(path=>source('test262',path));
const tc=['test/built-ins/Array/isArray/15.4.3.2-1-1.js','test/built-ins/Map/prototype/get/returns-undefined.js'];
const blank='<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
export const upstreamCases=tc.flatMap((path,i)=>{
 const s=source('test262',path);
 // Explicit reviewed allowlist: positive, synchronous, no flags/includes or host hooks.
 const metadata=s.text.split('/*---')[1]?.split('---*/')[0];
 if(!metadata||/^(flags|includes|negative|features):/m.test(metadata))throw Error('Unsupported Test262 metadata: '+path);
 return [false,true].map(strict=>({id:'test262-'+i+'-'+(strict?'strict':'sloppy'),spec:'Test262',module:'js/QuickJS',suite:'test262',kind:'test262',html:blank,strict,source:s.entry,code:s.text,harness:harness.map(h=>h.text)}));
});
const p='css/css-backgrounds/background-color-body-propagation-001.html';
const ref='css/css-backgrounds/background-color-body-propagation-ref.html';
const a=source('wpt',p),b=source('wpt',ref);
upstreamCases.push({id:'wpt-body-background-propagation',spec:'WPT',module:'paint/painter',suite:'wpt',kind:'reftest',html:a.text,referenceHTML:b.text,fixture:'upstream/wpt/'+p,referenceFixture:'upstream/wpt/'+ref,source:a.entry,referenceSource:b.entry,viewport:{width:800,height:600}});
