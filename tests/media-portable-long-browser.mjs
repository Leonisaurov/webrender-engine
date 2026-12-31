import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import pw from './cdp.mjs';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
import {mediaTimeUs} from '../src/engine/media/fragmented-avc-decode.ts';
import {validatePortableStreamIndex,streamEndTick} from '../src/engine/media/portable-stream-index.ts';
const dir='public/target/media-test/',out='artifacts/portable-fmp4';
mkdirSync(out,{recursive:true});
const bundle=(await build({entryPoints:['tests/media-portable-long-browser-entry.ts'],bundle:true,write:false,format:'esm',target:'es2020'})).outputFiles[0].contents;
function split(bytes){const starts=[];for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')starts.push(p);p+=n;}return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};}
const paths=['portable-long-low.mp4','portable-long-high.mp4'],files=paths.map(p=>split(readFileSync(dir+p))),inits=files.map(f=>parseFragmentedInit(f.init));
assert.ok(files[0].segments.length>=12);assert.equal(files[0].segments.length,files[1].segments.length);
const segments=[],frameIndex=new Map();let frameOrdinal=0;
for(let i=0;i<files[0].segments.length;i++){
 const variant=i%2,bytes=files[variant].segments[i],samples=parseFragmentedMedia(bytes,inits[variant]);
 const v=samples.filter(s=>s.trackId===1),a=samples.filter(s=>s.trackId===2),vscale=inits[variant].tracks.get(1).timescale;
 assert.ok(v.length&&a.length&&v[0].keyframe);
 const low=parseFragmentedMedia(files[0].segments[i],inits[0]).filter(s=>s.trackId===2),lowBytes=files[0].segments[i];
 assert.equal(a.length,low.length);
 for(const [j,s] of a.entries()){const t=low[j];assert.deepEqual([s.pts,s.dts,s.duration,s.size],[t.pts,t.dts,t.duration,t.size]);assert.deepEqual(bytes.subarray(s.offset,s.offset+s.size),lowBytes.subarray(t.offset,t.offset+t.size));}
 const timestamps=v.map(s=>mediaTimeUs(s.pts,vscale)).sort((a,b)=>a-b);
 for(const t of timestamps){assert.ok(!frameIndex.has(t));frameIndex.set(t,{ordinal:frameOrdinal++,variant});}
 segments.push({init:'/init-'+variant,uri:'/segment-'+i,videoStartUs:timestamps[0],videoEndUs:Math.max(...v.map(s=>mediaTimeUs(s.pts+s.duration,vscale))),audioStartTick:a[0].dts,audioEndTick:a.at(-1).dts+a.at(-1).duration});
}
const index=validatePortableStreamIndex({sampleRate:44100,segments}),programEndTick=streamEndTick(index);assert.ok(programEndTick>=44100*11.9);
const pcm=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+paths[0],'-vn','-acodec','pcm_f32le','-f','f32le','-'],{maxBuffer:8*1024*1024});
const routes=new Map([['/',['text/html',Buffer.from('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>')]],['/test.js',['text/javascript',bundle]],['/index.json',['application/json',Buffer.from(JSON.stringify(index))]],['/audio-reference.pcm',['application/octet-stream',pcm]]]);
for(let i=0;i<2;i++)routes.set('/init-'+i,['video/mp4',files[i].init]);
for(let i=0;i<segments.length;i++)routes.set('/segment-'+i,['video/mp4',files[i%2].segments[i]]);
const requestLog=[],counts=new Map();
const server=createServer((req,res)=>{
 const item=routes.get(req.url);if(!item){res.writeHead(404).end();return;}
 const ordinal=(counts.get(req.url)??0)+1;counts.set(req.url,ordinal);
 const event={url:req.url,ordinal,requestMs:Date.now(),sentMs:0,bytes:item[1].length,aborted:false};requestLog.push(event);
 res.on('close',()=>{if(!res.writableEnded)event.aborted=true;});
 const send=()=>{if(res.destroyed){event.aborted=true;return;}event.sentMs=Date.now();res.writeHead(200,{'Content-Type':item[0],'Cache-Control':'no-store'}).end(item[1]);};
 if(ordinal===1&&(req.url==='/segment-2'||req.url==='/segment-7'))setTimeout(send,1450);
 else if(ordinal===2&&req.url==='/segment-5')setTimeout(send,900);
 else send();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await pw.chromium.launch({args:['--no-proxy-server','--autoplay-policy=no-user-gesture-required']});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>typeof window.runLongPortableStream==='function');
 const r=await page.evaluate(()=>window.runLongPortableStream());
 writeFileSync(out+'/portable-long-seek-mosaic.png',Buffer.from(r.mosaic.split(',')[1],'base64'));delete r.mosaic;
 r.requestLog=requestLog;r.index=index;writeFileSync(out+'/portable-long-seek.json',JSON.stringify(r,null,2));
 console.log('PORTABLE_LONG_OBSERVED '+JSON.stringify({ended:r.ended,evicted:r.evicted,retained:r.retained,again:r.again,stats:r.stats,staleRejected:r.staleRejected,staleCallbacks:r.staleCallbacks,requests:requestLog.filter(x=>x.url.startsWith('/segment-'))}));
 assert.equal(r.ended.state,'ended');assert.equal(r.ended.positionTick,programEndTick);assert.equal(r.ended.totalScheduledTicks,programEndTick);
 assert.equal(r.ended.decoderEpochs,1);assert.equal(r.ended.generations,segments.length);assert.equal(r.ended.totalVideoFrames,frameOrdinal);
 assert.equal(r.ended.waits,2);assert.equal(r.ended.resumes,2);assert.equal(r.ended.sources,0);
 assert.ok(r.ended.highFrames<frameOrdinal/3&&r.ended.highFrames<=45);
 assert.ok(r.ended.highPcmTicks<=44100*3&&r.ended.highPcmTicks<r.referenceSamples/3);
 assert.ok(r.ended.evictedFrames>=frameOrdinal-2&&r.ended.evictedPcmTicks>=programEndTick-2048);
 const event=label=>r.events.find(e=>e.label===label);
 for(const label of ['first live','midstream','long ended','evicted seek ready','retained seek ready','seek playing','second evicted seek ready','second seek playing'])assert.ok(event(label).exactDisplay,label+' actual Canvas matches selected decoded frame');
 for(const label of ['first live','seek playing','second seek playing']){const o=event(label);assert.ok(o.rms>.01,label+' live audio');const age=o.positionUs-o.frame.timestampUs;assert.ok(age>=0&&age<=125000,label+' frame age '+age);}
 for(const i of [2,7]){const w=event('waiting '+i),h=event('held '+i);assert.equal(w.positionTick,h.positionTick);assert.equal(h.state,'waiting');assert.ok(h.rms<.001);}
 assert.ok(event('long quiet').rms<.001);
 const s1=r.stats.find(([e])=>e===1)[1],s2=r.stats.find(([e])=>e===2)[1],s3=r.stats.find(([e])=>e===3)[1];
 assert.equal(s1.first,0);assert.equal(s1.count,r.referenceSamples);assert.equal(s1.maxError,0);
 assert.equal(r.evictedResult.kind,'refetched');assert.equal(r.evicted.positionTick,r.seekPos.targetTick);assert.equal(r.evicted.epoch,2);
 assert.equal(s2.first,index.segments[r.seekPos.first].audioStartTick);assert.ok(s2.first<r.seekPos.targetTick);assert.ok(s2.checked>1000);assert.equal(s2.maxError,0,'AAC PCM after preroll seek matches independent FFmpeg');
 assert.equal(r.retainedResult.kind,'retained');assert.equal(r.retained.positionTick,r.retainedPos.targetTick);assert.equal(r.retained.epoch,2);assert.equal(r.retained.generations,r.evicted.generations);
 assert.equal(r.again.kind,'refetched');assert.equal(r.again.epoch,3);assert.equal(r.again.positionTick,r.againPos.targetTick);
 assert.equal(s3.first,index.segments[r.againPos.first].audioStartTick);assert.ok(s3.checked>1000);assert.equal(s3.maxError,0);
 assert.ok(r.staleRejected);assert.equal(r.staleCallbacks,0);assert.equal(r.again.staleLoads,1);assert.equal(r.again.refetches,2);assert.equal(r.again.retainedSeeks,1);
 assert.equal(r.disposed.audioState,'closed');assert.equal(r.disposed.decoderState,'closed');assert.equal(r.disposed.framesHeld,0);assert.equal(r.disposed.pcmTicksHeld,0);assert.equal(r.disposed.sources,0);
 const refs=paths.map((p,i)=>({w:i?320:160,h:i?180:90,bytes:execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+p,'-an','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-'],{maxBuffer:64*1024*1024})}));
 let exactBytes=0;const original=r.frames.filter(f=>f.epoch===1);assert.equal(original.length,frameOrdinal);
 for(const f of r.frames){const idx=frameIndex.get(f.timestamp);assert.ok(idx,'indexed video timestamp');const ref=refs[idx.variant],size=ref.w*ref.h*3/2;assert.equal(f.w,ref.w);assert.equal(f.h,ref.h);assert.equal(f.digest,createHash('sha256').update(ref.bytes.subarray(idx.ordinal*size,(idx.ordinal+1)*size)).digest('hex'));exactBytes+=size;}
 const req=requestLog.filter(x=>x.url.startsWith('/segment-'));assert.deepEqual(req.slice(0,segments.length).map(x=>x.url),segments.map(s=>s.uri));assert.ok(req[1].requestMs-req[0].sentMs>=200);
 assert.ok(req.some(q=>q.url==='/segment-5'&&q.ordinal===2&&q.aborted),'stale delayed request actually aborted');
 assert.ok(req.some(q=>q.url==='/segment-'+r.seekPos.first&&q.ordinal===2),'evicted seek refetched preroll');
 assert.ok(req.some(q=>q.url==='/segment-'+r.againPos.first&&q.ordinal===2),'second evicted seek refetched preroll');
 console.log('PORTABLE_LONG_STREAM_AND_INDEXED_SEEK_OK '+JSON.stringify({seconds:programEndTick/44100,fragments:segments.length,fullFrames:frameOrdinal,exactFrames:r.frames.length,exactBytes,pcmFull:s1.count,pcmMaxError:s1.maxError,seekPCMChecked:[s2.checked,s3.checked],seekPCMMaxError:[s2.maxError,s3.maxError],prerollMaxError:[s2.prerollMaxError,s3.prerollMaxError],peakFrames:r.ended.highFrames,peakPCM:r.ended.highPcmTicks,evictedFrames:r.ended.evictedFrames,waits:r.ended.waits,resumes:r.ended.resumes,refetches:r.again.refetches,retainedSeeks:r.again.retainedSeeks,staleRejected:r.staleRejected,maxFrameAgeUs:r.ended.maxFrameAgeUs}));
}finally{try{if(browser)await browser.close();}finally{server.close();}}
