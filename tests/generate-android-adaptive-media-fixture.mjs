import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
import {avcCodecString,mediaTimeUs} from '../src/engine/media/fragmented-avc-decode.ts';
const out='android/runtime/smoke-test-app/assets/native-media/adaptive';mkdirSync(out,{recursive:true});
function run(cmd,args){const r=spawnSync(cmd,args,{stdio:'inherit'});assert.equal(r.status,0,cmd);}
function digest(fragment,samples){const h=createHash('sha256');for(const s of samples){const n=Buffer.alloc(4);n.writeUInt32BE(s.size);h.update(n);h.update(fragment.subarray(s.offset,s.offset+s.size));}return h.digest('hex');}
const reps={};
for(const [id,refs,crf,frequency] of [['low',1,30,220],['high',3,18,220],['bad',3,18,330]]){
 const file=join(out,id+'.mp4');
 run('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=160x96:rate=15:duration=6','-f','lavfi','-i','aevalsrc=0.08*sin(2*PI*('+frequency+'*t+12*t*t)):s=44100:d=6','-c:v','libx264','-profile:v','baseline','-level','3.0','-refs',String(refs),'-crf',String(crf),'-threads','1','-pix_fmt','yuv420p','-g','15','-keyint_min','15','-sc_threshold','0','-c:a','aac','-movflags','+frag_keyframe+empty_moov+default_base_moof',file]);
 const data=readFileSync(file),offsets=[];assert.ok(data.length<=1024*1024);
 for(let p=0;p<data.length;){const n=data.readUInt32BE(p);assert.ok(n>=8&&p+n<=data.length);if(data.toString('ascii',p+4,p+8)==='moof')offsets.push(p);p+=n;}assert.equal(offsets.length,6);
 const info=parseFragmentedInit(data.subarray(0,offsets[0])),v=info.tracks.get(1),a=info.tracks.get(2);
 const fragments=offsets.map((p,i)=>{const end=offsets[i+1]??data.length,fragment=data.subarray(p,end),samples=parseFragmentedMedia(fragment,info),vs=samples.filter(x=>x.trackId===1),as=samples.filter(x=>x.trackId===2);assert.ok(vs[0].keyframe);return {start:p,end:end-1,videoStartUs:Math.min(...vs.map(x=>mediaTimeUs(x.pts,v.timescale))),videoEndUs:Math.max(...vs.map(x=>mediaTimeUs(x.pts+x.duration,v.timescale))),audioStartTick:as[0].dts,audioEndTick:as.at(-1).dts+as.at(-1).duration,audioPackets:as.length,encodedHash:createHash('sha256').update(fragment).digest('hex'),audioHash:digest(fragment,as)};});
 const commonEndUs=Math.min(fragments.at(-1).videoEndUs,mediaTimeUs(fragments.at(-1).audioEndTick,a.timescale));
 reps[id]={initHash:createHash('sha256').update(data.subarray(0,offsets[0])).digest('hex'),initRange:{start:0,end:offsets[0]-1},fragments,codec:avcCodecString(v.configuration),videoConfig:Buffer.from(v.configuration).toString('hex'),audioConfig:Buffer.from(a.configuration).toString('hex'),durationUs:commonEndUs,encodedBytes:data.length,bandwidth:Math.ceil(Math.max(...fragments.map(f=>(f.end-f.start+1)*8e6/(f.videoEndUs-f.videoStartUs))))};
 if(id!=='bad'){
  run('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',file,'-an','-pix_fmt','yuv420p','-fps_mode','passthrough','-f','rawvideo',join(out,id+'.yuv')]);
  const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time','-of','json',file],{encoding:'utf8'});assert.equal(probe.status,0);writeFileSync(join(out,id+'.json'),probe.stdout);
 }
 if(id==='low')run('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',file,'-vn','-acodec','pcm_s16le','-f','s16le',join(out,'audio.pcm')]);
}
assert.equal(reps.low.codec,reps.high.codec);assert.notEqual(reps.low.videoConfig,reps.high.videoConfig,'real distinct SPS/PPS');assert.equal(reps.low.audioConfig,reps.high.audioConfig);assert.equal(reps.low.audioConfig,reps.bad.audioConfig);
assert.equal(reps.low.durationUs,reps.high.durationUs);assert.ok(reps.high.bandwidth>reps.low.bandwidth);
for(let i=0;i<6;i++)for(const k of ['videoStartUs','videoEndUs','audioStartTick','audioEndTick','audioPackets','audioHash'])assert.equal(reps.low.fragments[i][k],reps.high.fragments[i][k],k+' aligned/identical '+i);
assert.notEqual(reps.low.fragments[1].audioHash,reps.bad.fragments[1].audioHash,'actual incompatible audio packet identity');
for(const k of ['videoStartUs','videoEndUs','audioStartTick','audioEndTick','audioPackets'])assert.equal(reps.low.fragments[1][k],reps.bad.fragments[1][k],'bad sample timing still aligned '+k);
const durations=reps.low.fragments.map(f=>f.videoEndUs-f.videoStartUs);durations[5]=reps.low.durationUs-durations.slice(0,5).reduce((a,b)=>a+b,0);
const codecs=reps.low.codec+', mp4a.40.2',rH=f=>(f.end-f.start+1)+'@'+f.start,rD=f=>f.start+'-'+f.end;
for(const id of ['low','high']){
 const r=reps[id],uri='adaptive-'+id+'.mp4';
 writeFileSync(join(out,id+'.m3u8'),['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-MAP:URI="'+uri+'",BYTERANGE="'+rH(r.initRange)+'"',...r.fragments.flatMap((s,i)=>['#EXTINF:'+(durations[i]/1e6).toFixed(6)+',','#EXT-X-BYTERANGE:'+rH(s),uri]),'#EXT-X-ENDLIST'].join('\n')+'\n');
}
writeFileSync(join(out,'master.m3u8'),['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-INDEPENDENT-SEGMENTS',...['low','high'].flatMap(id=>['#EXT-X-STREAM-INF:BANDWIDTH='+reps[id].bandwidth+',RESOLUTION=160x96,CODECS="'+codecs+'"','adaptive-'+id+'.m3u8'])].join('\n')+'\n');
writeFileSync(join(out,'manifest.mpd'),'<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT'+(reps.low.durationUs/1e6).toFixed(6)+'S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-main:2011"><Period start="PT0S"><AdaptationSet mimeType="video/mp4" segmentAlignment="true" codecs="'+codecs+'">'+['low','high'].map(id=>{const r=reps[id],uri='adaptive-'+id+'.mp4';return '<Representation id="'+id+'" bandwidth="'+r.bandwidth+'" width="160" height="96"><SegmentList timescale="1000000"><SegmentTimeline>'+durations.map(d=>'<S d="'+d+'"/>').join('')+'</SegmentTimeline><Initialization sourceURL="'+uri+'" range="'+rD(r.initRange)+'"/>'+r.fragments.map(f=>'<SegmentURL media="'+uri+'" mediaRange="'+rD(f)+'"/>').join('')+'</SegmentList></Representation>';}).join('')+'</AdaptationSet></Period></MPD>\n');
writeFileSync(join(out,'identity.json'),JSON.stringify({reps,durations,commonEndUs:reps.low.durationUs},null,2));
await build({entryPoints:['tests/android-adaptive-media-bridge.ts'],bundle:true,format:'iife',platform:'neutral',target:'es2020',outfile:join(out,'demux.js')});
console.log('AURORA_ADAPTIVE_FIXTURE',JSON.stringify({lowBytes:reps.low.encodedBytes,highBytes:reps.high.encodedBytes,lowBandwidth:reps.low.bandwidth,highBandwidth:reps.high.bandwidth,codec:reps.low.codec,distinctVideoConfig:reps.low.videoConfig!==reps.high.videoConfig,identicalAudioSegments:6,commonEndUs:reps.low.durationUs}));
