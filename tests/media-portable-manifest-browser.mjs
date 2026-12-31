import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import pw from './cdp.mjs';
const dir='public/target/media-test/',out='artifacts/portable-fmp4';
mkdirSync(out,{recursive:true});
const bundle=(await build({entryPoints:['tests/media-portable-manifest-browser-entry.ts'],bundle:true,write:false,format:'esm',target:'es2020'})).outputFiles[0].contents;
function split(bytes){const starts=[];for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')starts.push(p);p+=n;}return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};}
const lo=split(readFileSync(dir+'fragmented.mp4')),hi=split(readFileSync(dir+'fragmented-high.mp4'));
const pcm=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+'fragmented.mp4','-vn','-acodec','pcm_f32le','-f','f32le','-'],{maxBuffer:8*1024*1024});
const routes=new Map([['/',['text/html',Buffer.from('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>')]],['/test.js',['text/javascript',bundle]],['/low-init',['video/mp4',lo.init]],['/high-init',['video/mp4',hi.init]],['/segment-0',['video/mp4',lo.segments[0]]],['/segment-1',['video/mp4',hi.segments[1]]],['/segment-2',['video/mp4',lo.segments[2]]],['/audio-reference.pcm',['application/octet-stream',pcm]]]);
for(const name of ['master.m3u8','low.m3u8','high.m3u8','adaptive.mpd','low-init.mp4','high-init.mp4','low-1.m4s','high-2.m4s','low-3.m4s'])routes.set('/'+name,[name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':name.endsWith('.mpd')?'application/dash+xml':'video/mp4',readFileSync(dir+name)]);
const mpd=readFileSync(dir+'adaptive.mpd','utf8');
routes.set('/wrong-codec.mpd',['application/dash+xml',Buffer.from(mpd.replace(/avc1\.[0-9a-f]{6}/g,'avc1.ffffff'))]);
routes.set('/wrong-time.mpd',['application/dash+xml',Buffer.from(mpd.replace('PT3.032S','PT3.432S').replaceAll('d="1000" r="1"','d="1200" r="1"'))]);
const requestLog=[];
const server=createServer((req,res)=>{const item=routes.get(req.url);if(!item){res.writeHead(404).end();return;}const event={url:req.url,requestMs:Date.now(),sentMs:0,bytes:item[1].length};requestLog.push(event);const send=()=>{event.sentMs=Date.now();res.writeHead(200,{'Content-Type':item[0],'Cache-Control':'no-store'}).end(item[1]);};if(req.url==='/high-2.m4s')setTimeout(send,1500);else send();});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await pw.chromium.launch({args:['--no-proxy-server','--autoplay-policy=no-user-gesture-required']});
 for(const kind of ['hls','dash']){requestLog.length=0;
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>typeof window.runManifestPortableStreaming==='function');
 const r=await page.evaluate(kind=>window.runManifestPortableStreaming(kind),kind);
 writeFileSync(out+'/portable-manifest-'+kind+'-mosaic.png',Buffer.from(r.mosaic.split(',')[1],'base64'));delete r.mosaic;
 r.requestLog=requestLog;writeFileSync(out+'/portable-manifest-'+kind+'.json',JSON.stringify(r,null,2));
 const get=label=>r.events.find(e=>e.label===label);
 const color=(label,channel,generation,w)=>{const e=get(label);assert.equal(e.frame.generation,generation,label);assert.equal(e.frame.width,w,label);assert.ok(e.rgba[channel]>180&&e.rgba.every((v,c)=>c===channel||c===3||v<65),label+': '+e.rgba);assert.ok(e.rms>.01,label+' real audio graph');const age=e.positionUs-e.frame.timestampUs;assert.ok(age>=0&&age<=125000,label+' frame age '+age);};
 color('red playing before second request',0,1,160);color('green playing',1,2,320);color('blue playing',2,3,160);
 assert.equal(r.backpressure,true);assert.equal(get('backpressure preserved').generations,1);assert.equal(get('red playing before second request').generations,1);assert.equal(get('red playing before second request').totalVideoFrames,15);
 const waited=get('waiting first');assert.equal(waited.state,'waiting');assert.equal(r.pauseDeltaUs,0);assert.equal(get('waiting stable').state,'waiting');assert.ok(get('waiting stable').rms<.001);
 assert.equal(get('second admitted').resumes,1);assert.equal(get('second admitted').positionUs,waited.positionUs);
 assert.equal(r.ended.state,'ended');assert.equal(r.ended.positionTick,r.ended.availableTick);assert.equal(r.ended.availableTick,133192);assert.equal(r.ended.totalScheduledTicks,133192,'every playable PCM tick scheduled exactly once');
 assert.equal(r.ended.waits,1);assert.equal(r.ended.resumes,1);assert.equal(r.ended.sources,0);assert.ok(get('ended quiet').rms<.001);
 assert.equal(r.ended.generations,3);assert.equal(r.ended.decoderEpochs,1);assert.equal(r.ended.decoderState,'closed');assert.equal(r.pcmCount,134144);assert.equal(r.refSamples,r.pcmCount);assert.equal(r.pcmMaxError,0);assert.equal(r.ended.validAudioTicks,133696);
 assert.equal(r.ended.totalVideoFrames,45);assert.equal(r.ended.totalAudioPackets,131);assert.ok(r.ended.highFrames<45&&r.ended.highPcmTicks<r.pcmCount);assert.ok(r.ended.evictedFrames>=30&&r.ended.evictedPcmTicks>80000);assert.equal(r.ended.peakQueue,8);
 assert.equal(r.disposed.audioState,'closed');assert.equal(r.disposed.framesHeld,0);assert.equal(r.disposed.pcmTicksHeld,0);assert.equal(r.disposed.sources,0);
 const refs=[['fragmented.mp4',160,90],['fragmented-high.mp4',320,180]].map(([path,w,h])=>({w,h,bytes:execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+path,'-an','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-'],{maxBuffer:32*1024*1024})}));
 let exactBytes=0;assert.equal(r.frames.length,45);
 for(const [i,f] of r.frames.entries()){const ref=refs[f.generation===2?1:0],size=ref.w*ref.h*3/2;assert.equal(f.w,ref.w);assert.equal(f.h,ref.h);const raw=ref.bytes.subarray(i*size,(i+1)*size);assert.equal(f.digest,createHash('sha256').update(raw).digest('hex'));exactBytes+=size;}
 const segments=requestLog.filter(x=>x.url.endsWith('.m4s'));assert.deepEqual(segments.map(x=>x.url),['/low-1.m4s','/high-2.m4s','/low-3.m4s']);assert.ok(segments[1].requestMs-segments[0].sentMs>=200);assert.ok(segments[1].sentMs-segments[1].requestMs>=1400);
 assert.equal(r.admitted.length,3);assert.ok(r.admitted.every(s=>Math.abs(s.videoEndUs-s.declaredEndUs)<=100000&&Math.abs(s.audioEndUs-s.declaredEndUs)<=100000));
 assert.ok(requestLog.some(x=>x.url===(kind==='hls'?'/master.m3u8':'/adaptive.mpd')));if(kind==='hls'){assert.ok(requestLog.some(x=>x.url==='/low.m3u8'));assert.ok(requestLog.some(x=>x.url==='/high.m3u8'));}
 console.log('PORTABLE_MANIFEST_'+kind.toUpperCase()+'_OK '+JSON.stringify({exactFrames:r.frames.length,exactBytes,pcmCount:r.pcmCount,pcmMaxError:r.pcmMaxError,playedTicks:r.ended.availableTick,epochs:r.ended.decoderEpochs,waits:r.ended.waits,resumes:r.ended.resumes,peakFrames:r.ended.highFrames,peakPcmTicks:r.ended.highPcmTicks,evictedFrames:r.ended.evictedFrames,evictedPcmTicks:r.ended.evictedPcmTicks,maxFrameAgeUs:r.ended.maxFrameAgeUs,requestLog:segments}));
 if(kind==='dash'){for(const [uri,reason] of [['/wrong-codec.mpd','codec mismatch'],['/wrong-time.mpd','timeline disagrees']]){const x=await page.evaluate(uri=>window.rejectManifestMismatch(uri),uri);assert.ok(x.error.includes(reason),x.error);assert.equal(x.status.generations,0);assert.equal(x.status.state,'disposed');console.log('PORTABLE_MANIFEST_MISMATCH_REJECTED '+JSON.stringify({uri,error:x.error}));}}
 await page.close();}
}finally{try{if(browser)await browser.close();}finally{server.close();}}
