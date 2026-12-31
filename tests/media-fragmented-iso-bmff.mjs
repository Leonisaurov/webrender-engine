import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
const fixtures=['public/target/media-test/fragmented.mp4','public/target/media-test/fragmented-high.mp4'];
// Independent fixture splitter: ffmpeg generated these ordinary 32-bit boxes.
const boxes=(bytes,start=0,end=bytes.length)=>{const out=[];let p=start;while(p<end){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=end);out.push({type:bytes.toString('ascii',p+4,p+8),start:p,body:p+8,end:p+n});p+=n;}return out;};
const report=[];
for(const file of fixtures){
 const bytes=readFileSync(file),top=boxes(bytes),first=top.findIndex(x=>x.type==='moof');assert.ok(first>0);
 const init=parseFragmentedInit(bytes.subarray(0,top[first].start)),trackIds=[...init.tracks.keys()];
 assert.equal(trackIds.length,2);assert.ok([...init.tracks.values()].some(t=>t.codec==='avc1'&&t.configuration?.length>0));assert.ok([...init.tracks.values()].some(t=>t.codec==='mp4a'));
 const all=parseFragmentedMedia(bytes,init).sort((a,b)=>a.offset-b.offset);
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_packets','-show_data','-show_entries','stream=index,id,time_base,codec_name,start_pts,duration_ts,extradata:packet=stream_index,pts,dts,duration,size,pos,flags','-of','json',file],{encoding:'utf8',maxBuffer:4*1024*1024}));
 const extradata=(dump)=>Buffer.from(dump.trim().split('\n').map(line=>line.split(':')[1].trim().split(/\s{2,}/)[0].replace(/\s/g,'')).join(''),'hex');
 for(const stream of probe.streams){const track=init.tracks.get(Number(stream.id));assert.ok(track.configuration?.length);assert.deepEqual(Buffer.from(track.configuration),extradata(stream.extradata),file+' exact codec configuration '+stream.id);}
 const streamMap=new Map(probe.streams.map(s=>[s.index,{id:Number(s.id),timeBase:s.time_base,codec:s.codec_name}]));
 assert.equal(probe.packets.length,all.length);const expected=probe.packets.map(p=>{const t=streamMap.get(p.stream_index);assert.ok(t);assert.equal(t.timeBase,'1/'+init.tracks.get(t.id).timescale);return{trackId:t.id,pts:Number(p.pts),dts:Number(p.dts),size:Number(p.size),offset:Number(p.pos),keyframe:p.flags.includes('K'),duration:p.duration===undefined?null:Number(p.duration)};}).sort((a,b)=>a.offset-b.offset);
 let comparedDuration=0;const durationDifferences=[];
 // FFprobe's per-packet decoder duration may differ from the container's
 // sample span (AAC tail padding and the initial shifted video frame). The
 // independent oracle for every container duration is successive demuxed DTS
 // or exact stream end for the last packet, not a guessed codec frame length.
 const durationsByOffset=new Map();for(const stream of probe.streams){const id=Number(stream.id),rows=expected.filter(p=>p.trackId===id).sort((a,b)=>a.dts-b.dts);const end=Number(stream.start_pts)+Number(stream.duration_ts);assert.ok(Number.isSafeInteger(end));rows.forEach((p,i)=>durationsByOffset.set(p.offset,(rows[i+1]?.dts??end)-p.dts));}
 for(let i=0;i<all.length;i++){const {duration,...rest}=all[i],{duration:desired,...expectedRest}=expected[i];assert.deepEqual(rest,expectedRest,file+' packet '+i);const span=durationsByOffset.get(rest.offset);assert.equal(duration,span,file+' exact container DTS span '+i);comparedDuration++;if(desired!==null&&desired!==duration)durationDifferences.push({index:i,trackId:rest.trackId,container:duration,packetDuration:desired,verifiedByDtsSpan:span});}
 const split=[];let fragments=0;
 for(let i=first;i<top.length;i++){if(top[i].type!=='moof')continue;const next=top.slice(i+1).find(x=>x.type==='moof'),start=top[i].start,end=next?.start??bytes.length,segment=bytes.subarray(start,end);
  const actual=parseFragmentedMedia(segment,init,start);const local=parseFragmentedMedia(segment,init);assert.deepEqual(local.map(x=>({...x,offset:x.offset+start})),actual);split.push(...actual);fragments++;}
 assert.deepEqual(split.sort((a,b)=>a.offset-b.offset),all);
 assert.ok(fragments>=3);assert.ok(comparedDuration>0);
 // Negative tests mutate actual ffmpeg fragments rather than mock sample tables.
 const moof=top[first],mdat=top.slice(first+1).find(x=>x.type==='mdat');assert.ok(mdat);assert.throws(()=>parseFragmentedMedia(bytes.subarray(moof.start,mdat.end-1),init),/truncated|size/);
 const header=Buffer.from(bytes.subarray(moof.start,mdat.end));header.writeUInt32BE(4,0);assert.throws(()=>parseFragmentedMedia(header,init),/box size/);
 const corrupted=Buffer.from(bytes);const traf=boxes(corrupted,moof.body,moof.end).find(x=>x.type==='traf');assert.ok(traf);const trun=boxes(corrupted,traf.body,traf.end).find(x=>x.type==='trun');assert.ok(trun);assert.ok(corrupted.readUInt32BE(trun.body)&1,'fixture has explicit data offset');corrupted.writeInt32BE(-2147483648,trun.body+8);assert.throws(()=>parseFragmentedMedia(corrupted,init),/outside mdat/);
 const badInit=Buffer.from(bytes.subarray(0,moof.start));const avc=badInit.indexOf('avc1');assert.ok(avc>=0); // find actual sample entry, not major brand
 const moov=top.find(x=>x.type==='moov');const entry=badInit.indexOf('avc1',moov.body);assert.ok(entry>moov.body);badInit.write('encv',entry,'ascii');assert.throws(()=>parseFragmentedInit(badInit),/encrypted|unsupported/);
 report.push({file,fragments,tracks:[...init.tracks.values()].map(t=>({id:t.id,timescale:t.timescale,handler:t.handler,codec:t.codec,configBytes:t.configuration?.length??0})),samples:all.length,comparedDuration,exactCodecConfig:true,exactOffsets:true,exactPtsDts:true,exactKeyframes:true,exactContainerDurationSpans:true,packetDurationDifferences:durationDifferences,independentAppendParity:true,negativeTests:4});
}
mkdirSync('artifacts/portable-fmp4',{recursive:true});writeFileSync('artifacts/portable-fmp4/report.json',JSON.stringify(report,null,2));
console.log('PORTABLE_FMP4_REAL_FIXTURES_FFPROBE_EXACT_SAMPLE_TABLE_OK',JSON.stringify(report));
