import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
import {mediaTimeUs} from '../src/engine/media/fragmented-avc-decode.ts';
import {validatePortableStreamIndex,streamEndTick} from '../src/engine/media/portable-stream-index.ts';
const src='android/runtime/smoke-test-app/assets/native-media/rolling.mp4',bytes=readFileSync(src),offsets=[];
for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')offsets.push(p);p+=n;}
assert.equal(offsets.length,6);
const init=parseFragmentedInit(bytes.subarray(0,offsets[0])),video=init.tracks.get(1),audio=init.tracks.get(2);
const uri='/media/program.mp4',initRange={start:0,end:offsets[0]-1};
const segments=offsets.map((p,i)=>{
 const end=offsets[i+1]??bytes.length,s=parseFragmentedMedia(bytes.subarray(p,end),init),v=s.filter(x=>x.trackId===1),a=s.filter(x=>x.trackId===2);
 assert.ok(v[0].keyframe);
 return {init:uri,uri,initRange,range:{start:p,end:end-1},videoStartUs:Math.min(...v.map(x=>mediaTimeUs(x.pts,video.timescale))),videoEndUs:Math.max(...v.map(x=>mediaTimeUs(x.pts+x.duration,video.timescale))),audioStartTick:a[0].dts,audioEndTick:a.at(-1).dts+a.at(-1).duration};
});
const index=validatePortableStreamIndex({sampleRate:audio.timescale,segments});
mkdirSync('artifacts/android-portable-media',{recursive:true});
writeFileSync('artifacts/android-portable-media/http-index.json',JSON.stringify(index,null,2));
console.log('ANDROID_NATIVE_HTTP_INDEX',JSON.stringify({segments:segments.length,endTick:streamEndTick(index),bytes:bytes.length}));
