import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
import {mediaTimeUs,avcCodecString} from '../src/engine/media/fragmented-avc-decode.ts';
import {validatePortableStreamIndex,streamEndTick} from '../src/engine/media/portable-stream-index.ts';
const out=resolve(process.argv[2]??'');assert.ok(process.argv[2]);mkdirSync(out,{recursive:true});
const file=join(out,'program.mp4');
const ff=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=160x96:rate=15:duration=6','-f','lavfi','-i','aevalsrc=0.08*sin(2*PI*(220*t+12*t*t)):s=44100:d=6','-c:v','libx264','-profile:v','baseline','-level','3.0','-threads','1','-pix_fmt','yuv420p','-g','15','-keyint_min','15','-sc_threshold','0','-c:a','aac','-movflags','+frag_keyframe+empty_moov+default_base_moof',file],{stdio:'inherit'});
assert.equal(ff.status,0,'original media fixture generation');
const bytes=readFileSync(file),offsets=[];assert.ok(bytes.length<=1024*1024);
for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')offsets.push(p);p+=n;}
assert.equal(offsets.length,6);
const init=parseFragmentedInit(bytes.subarray(0,offsets[0])),video=init.tracks.get(1),audio=init.tracks.get(2);
const uri='/media/program.mp4',initRange={start:0,end:offsets[0]-1};
const segments=offsets.map((p,i)=>{const end=offsets[i+1]??bytes.length,s=parseFragmentedMedia(bytes.subarray(p,end),init),v=s.filter(x=>x.trackId===1),a=s.filter(x=>x.trackId===2);assert.ok(v[0].keyframe);return {init:uri,uri,initRange,range:{start:p,end:end-1},videoStartUs:Math.min(...v.map(x=>mediaTimeUs(x.pts,video.timescale))),videoEndUs:Math.max(...v.map(x=>mediaTimeUs(x.pts+x.duration,video.timescale))),audioStartTick:a[0].dts,audioEndTick:a.at(-1).dts+a.at(-1).duration};});
const index=validatePortableStreamIndex({sampleRate:audio.timescale,segments});
writeFileSync(join(out,'index.json'),JSON.stringify(index,null,2));
copyFileSync('android/browser/media-lab/page.html',join(out,'page.html'));
const page=readFileSync('android/browser/media-lab/page.html','utf8'),codecs=avcCodecString(video.configuration)+', mp4a.40.2',durations=segments.map(s=>s.videoEndUs-s.videoStartUs);
const total=durations.reduce((a,b)=>a+b,0),rangeText=r=>(r.end-r.start+1)+'@'+r.start,rangeDash=r=>r.start+'-'+r.end;
writeFileSync(join(out,'master.m3u8'),['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-STREAM-INF:BANDWIDTH=192000,RESOLUTION=160x96,CODECS="'+codecs+'"','media.m3u8'].join('\n')+'\n');
writeFileSync(join(out,'media.m3u8'),['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-MAP:URI="program.mp4",BYTERANGE="'+rangeText(initRange)+'"',...segments.flatMap((s,i)=>['#EXTINF:'+(durations[i]/1e6).toFixed(6)+',','#EXT-X-BYTERANGE:'+rangeText(s.range),'program.mp4']),'#EXT-X-ENDLIST'].join('\n')+'\n');
writeFileSync(join(out,'manifest.mpd'),'<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT'+(total/1e6).toFixed(6)+'S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-main:2011"><Period start="PT0S"><AdaptationSet mimeType="video/mp4" segmentAlignment="true" codecs="'+codecs+'"><Representation id="bundled" bandwidth="192000" width="160" height="96"><SegmentList timescale="1000000"><SegmentTimeline>'+durations.map(d=>'<S d="'+d+'"/>').join('')+'</SegmentTimeline><Initialization sourceURL="program.mp4" range="'+rangeDash(initRange)+'"/>'+segments.map(s=>'<SegmentURL media="program.mp4" mediaRange="'+rangeDash(s.range)+'"/>').join('')+'</SegmentList></Representation></AdaptationSet></Period></MPD>\n');
writeFileSync(join(out,'page-hls.html'),page.replace('/media-lab/index.json','/media-lab/master.m3u8').replace('Experimental native AVC/AAC playback','Experimental bundled HLS playback'));
writeFileSync(join(out,'page-dash.html'),page.replace('/media-lab/index.json','/media-lab/manifest.mpd').replace('Experimental native AVC/AAC playback','Experimental bundled DASH playback'));
if(process.env.AURORA_NATIVE_MEDIA_HTTP_LAB==='1'){
 writeFileSync(join(out,'http-enabled'),'fixed-loopback-only\n');
 writeFileSync(join(out,'page-http-hls.html'),page.replace('/media-lab/index.json','/media-lab/http-master.m3u8').replace('Experimental native AVC/AAC playback. Bundled original sample. No network','Experimental controlled loopback HLS AVC/AAC. Original local-server sample'));
 writeFileSync(join(out,'page-http-dash.html'),page.replace('/media-lab/index.json','/media-lab/http-manifest.mpd').replace('Experimental native AVC/AAC playback. Bundled original sample. No network','Experimental controlled loopback DASH AVC/AAC. Original local-server sample'));
}
await build({entryPoints:['android/engine/native-media-lab-demux.ts'],bundle:true,format:'iife',platform:'neutral',target:'es2020',outfile:join(out,'demux.js')});
console.log('AURORA_BUNDLED_MEDIA_ASSETS',JSON.stringify({segments:segments.length,endTick:streamEndTick(index),bytes:bytes.length}));
