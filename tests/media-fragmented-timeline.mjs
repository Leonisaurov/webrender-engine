import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {FragmentedMediaTimeline} from '../src/engine/media/fragmented-media-timeline.ts';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
function split(file){
 const bytes=readFileSync(file),starts=[];for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')starts.push(p);p+=n;}
 assert.ok(starts.length>=3);return{init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};
}
const lo=split('public/target/media-test/fragmented.mp4'),hi=split('public/target/media-test/fragmented-high.mp4');
const defensive=new FragmentedMediaTimeline();const mutable=Buffer.from(lo.init);const defGen=defensive.setInit(mutable);const originalConfig=defensive.configuration(defGen,1).configuration;mutable.fill(0);assert.deepEqual(defensive.configuration(defGen,1).configuration,originalConfig,'initialization bytes cannot modify stored codec config');const exposed=defensive.configuration(defGen,1).configuration;exposed.fill(0);assert.deepEqual(defensive.configuration(defGen,1).configuration,originalConfig,'decoder config read is a copy');
const timeline=new FragmentedMediaTimeline(),chosen=[lo,hi,lo],expected=[],history=[];
for(let i=0;i<3;i++){
 const f=chosen[i],generation=timeline.setInit(f.init);assert.equal(generation,i+1);const init=parseFragmentedInit(f.init),segment=f.segments[i],sample=parseFragmentedMedia(segment,init);
 const r=timeline.append(segment);assert.equal(r.added,sample.length);assert.equal(r.discarded,0);
 for(const s of sample)expected.push({...s,generation,payload:new Uint8Array(segment.subarray(s.offset,s.offset+s.size))});
 for(const [id,t] of init.tracks){assert.deepEqual(timeline.configuration(generation,id)?.configuration,t.configuration?new Uint8Array(t.configuration):undefined);}
 history.push({generation,added:r.added,buffered:r.buffered,bytes:r.bytes});
}
for(const id of [1,2])assert.deepEqual(timeline.samples(id,0,512),expected.filter(s=>s.trackId===id));
assert.equal(timeline.stats.samples,expected.length);assert.equal(timeline.stats.bytes,expected.reduce((sum,x)=>sum+x.size,0));assert.equal(timeline.stats.configurations,3);
assert.equal(timeline.buffered().length,1);assert.equal(timeline.buffered()[0][0],0);assert.ok(timeline.buffered()[0][1]>3);
const sample=timeline.samples(1,0,1)[0];sample.payload[0]^=255;assert.notDeepEqual(sample.payload,timeline.samples(1,0,1)[0].payload,'caller cannot mutate owned bytes');
const before=timeline.stats,ranges=timeline.buffered(),snapshot=timeline.samples(1,0,512);
assert.throws(()=>timeline.append(lo.segments[2]),/decode overlap/);assert.deepEqual(timeline.stats,before);assert.deepEqual(timeline.buffered(),ranges);assert.deepEqual(timeline.samples(1,0,512),snapshot);
const removed=timeline.remove(.6,1.1),after=timeline.stats;assert.ok(after.samples<before.samples&&after.bytes<before.bytes);
const firstAfterGap=timeline.samples(1,0,512).find(s=>s.pts/15360>=1.1);assert.ok(firstAfterGap?.keyframe,'removed video dependency chain does not resume without keyframe');assert.ok(removed.length>=2);
const q=new FragmentedMediaTimeline(100,100);q.setInit(lo.init);const qb=q.stats;assert.throws(()=>q.append(lo.segments[0]),/quota/);assert.deepEqual(q.stats,qb);assert.deepEqual(q.buffered(),[]);
const gated=new FragmentedMediaTimeline();gated.setInit(lo.init);const first=gated.append(lo.segments[0],{appendWindowStart:.5});assert.ok(first.discarded>0);assert.equal(gated.samples(1).length,0);assert.deepEqual(gated.buffered(),[]);gated.append(lo.segments[1],{appendWindowStart:.5});assert.ok(gated.samples(1)[0].keyframe);assert.ok(gated.buffered()[0][0]>=.5);
const shifted=new FragmentedMediaTimeline();shifted.setInit(lo.init);assert.throws(()=>shifted.append(lo.segments[0],{timestampOffset:1/7}),/align/);assert.equal(shifted.stats.samples,0);shifted.append(lo.segments[0],{timestampOffset:5});assert.equal(shifted.buffered()[0][0],5);assert.equal(shifted.samples(1,0,1)[0].pts,5*15360);
timeline.clear();assert.deepEqual(timeline.stats,{samples:0,bytes:0,configurations:0});assert.deepEqual(timeline.buffered(),[]);assert.throws(()=>timeline.append(lo.segments[0]),/initialization/);
const proof={history,samples:expected.length,bytes:before.bytes,exactEncodedBytes:true,ownedCodecConfig:true,reinitializationGenerations:3,bufferedBefore:ranges,bufferedAfterRemove:removed,quotaAtomic:true,duplicateAtomic:true,randomAccessAfterRemove:true,appendWindowGating:true,timestampOffset:5,clear:true};
mkdirSync('artifacts/portable-fmp4',{recursive:true});writeFileSync('artifacts/portable-fmp4/timeline.json',JSON.stringify(proof,null,2));console.log('PORTABLE_SOURCE_TIMELINE_REAL_LOW_HIGH_LOW_ATOMIC_RANGES_PAYLOADS_OK',JSON.stringify(proof));
