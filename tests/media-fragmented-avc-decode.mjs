import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {FragmentedMediaTimeline} from '../src/engine/media/fragmented-media-timeline.ts';
import {planAacDecode,aacLcConfiguration} from '../src/engine/media/fragmented-aac-decode.ts';
import {mediaTimeUs,avcCodecString,planAvcDecode} from '../src/engine/media/fragmented-avc-decode.ts';
function split(bytes){
 const starts=[];for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')starts.push(p);p+=n;}
 return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};
}
const root='public/target/media-test/',lo=split(readFileSync(root+'fragmented.mp4')),hi=split(readFileSync(root+'fragmented-high.mp4'));
const timeline=new FragmentedMediaTimeline();
for(const [i,f] of [lo,hi,lo].entries()){timeline.setInit(f.init);timeline.append(f.segments[i]);}
const batches=planAvcDecode(timeline,1);
assert.deepEqual(batches.map(b=>b.generation),[1,2,3]);
assert.deepEqual(batches.map(b=>b.packets.length),[15,15,15]);
assert.ok(batches.every(b=>b.packets[0].type==='key'&&b.codec.startsWith('avc1.')));
const samples=timeline.samples(1,0,512),packets=batches.flatMap(b=>b.packets);
for(const [i,s] of samples.entries()){
 const t=timeline.configuration(s.generation,1);
 assert.equal(packets[i].timestamp,Math.round(s.pts/t.timescale*1e6));
 assert.equal(packets[i].duration,Math.round((s.pts+s.duration)/t.timescale*1e6)-packets[i].timestamp);
 assert.deepEqual(packets[i].data,s.payload);
}
const original=packets[0].data[0];packets[0].data[0]^=255;
assert.equal(planAvcDecode(timeline,1)[0].packets[0].data[0],original);
assert.throws(()=>planAvcDecode(timeline,2),/AVC configuration/);
assert.throws(()=>planAvcDecode(timeline,999),/no encoded/);
assert.throws(()=>avcCodecString(new Uint8Array([1,2])),/invalid AVC/);
assert.equal(mediaTimeUs(1,3),333333);
assert.equal(mediaTimeUs(2,3),666667);
assert.equal(mediaTimeUs(-1,3),-333333);
assert.equal(mediaTimeUs(-1,128),-7812);
assert.throws(()=>mediaTimeUs(Number.MAX_SAFE_INTEGER,1),/overflow/);
assert.throws(()=>mediaTimeUs(1,0),/invalid track time/);
const aac=planAacDecode(timeline,2);
const lowOnly=new FragmentedMediaTimeline();lowOnly.setInit(lo.init);for(const segment of lo.segments.slice(0,3))lowOnly.append(segment);
const reference=planAacDecode(lowOnly,2);
assert.equal(aac.sampleRate,44100);assert.equal(aac.numberOfChannels,1);assert.equal(aac.packets.length,131);
assert.deepEqual(aac,reference,'audio bytes and timestamps unchanged across video rendition changes');
assert.throws(()=>planAacDecode(timeline,1),/AAC configuration/);
assert.throws(()=>aacLcConfiguration(new Uint8Array([0x2a,0x08])),/unsupported AAC/);
assert.throws(()=>aacLcConfiguration(new Uint8Array([0x12])),/truncated/);
const summary={audio:{sampleRate:aac.sampleRate,channels:aac.numberOfChannels,packets:aac.packets.length,first:aac.packets[0].timestamp,last:aac.packets.at(-1).timestamp,identicalAcrossVideoSwitch:true},generations:batches.map(b=>({generation:b.generation,codec:b.codec,packets:b.packets.length})),packets:packets.length,first:packets[0].timestamp,last:packets.at(-1).timestamp};
mkdirSync('artifacts/portable-fmp4',{recursive:true});writeFileSync('artifacts/portable-fmp4/avc-plan.json',JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
