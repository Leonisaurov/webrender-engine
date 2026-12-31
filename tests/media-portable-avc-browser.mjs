import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import pw from './cdp.mjs';
const dir='public/target/media-test/',out='artifacts/portable-fmp4';
mkdirSync(out,{recursive:true});
const bundle=(await build({entryPoints:['tests/media-portable-avc-browser-entry.ts'],bundle:true,write:false,format:'esm',target:'es2020'})).outputFiles[0].contents;
const routes=new Map([['/',['text/html',Buffer.from('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>')]],['/test.js',['text/javascript',bundle]],['/low.mp4',['video/mp4',readFileSync(dir+'fragmented.mp4')]],['/high.mp4',['video/mp4',readFileSync(dir+'fragmented-high.mp4')]]]);
const pcmReference=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+'fragmented.mp4','-vn','-acodec','pcm_f32le','-f','f32le','-'],{maxBuffer:8*1024*1024});
routes.set('/audio-reference.pcm',['application/octet-stream',pcmReference]);
const server=createServer((req,res)=>{const item=routes.get(req.url);if(!item){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':item[0],'Cache-Control':'no-store'}).end(item[1]);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await pw.chromium.launch({args:['--no-proxy-server']});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>typeof window.runPortableAvc==='function');
 const result=await page.evaluate(()=>window.runPortableAvc());
 writeFileSync(out+'/decoded-avc-raw.json',JSON.stringify({...result,mosaic:undefined},null,2));
 const audio=result.audio;console.log('AAC_OBSERVED',JSON.stringify({...audio,timestamps:undefined,hostTimestamps:undefined,expectedTimestamps:undefined}));
 assert.equal(audio.stats.packets,131);assert.equal(audio.stats.sampleRate,44100);assert.equal(audio.stats.channels,1);assert.ok(audio.stats.peakQueue<=8);
 assert.equal(audio.actualSamples,audio.refSamples,'decoded PCM count vs native ffmpeg');
 assert.ok(audio.maxDelta<=2e-4&&audio.rmsDelta<=1e-5,'PCM error '+JSON.stringify({max:audio.maxDelta,rms:audio.rmsDelta}));
 assert.ok(Math.abs(audio.frequency-440)<2,'440Hz tone');
 assert.deepEqual(audio.timestamps,audio.expectedTimestamps,'AAC canonical source clock timestamps');
 assert.ok(audio.stats.maxTimestampDeltaUs<=1&&audio.hostTimestamps.every((t,i)=>Math.abs(t-audio.timestamps[i])<=1),'host rounding bounded to one microsecond');
 assert.ok(audio.closed&&audio.aborted&&audio.consumerFailure&&audio.failedClosed,'AAC lifecycle');
 assert.equal(result.stats.frames,45);assert.equal(result.stats.packets,45);assert.equal(result.stats.generations,3);assert.ok(result.stats.peakQueue<=8);
 assert.deepEqual(result.frames.map(f=>({generation:f.generation,timestamp:f.timestamp})),result.expected);
 assert.ok(result.closed&&result.aborted&&result.consumerFailure&&result.failedClosed,'borrowed frame lifecycle and cancellation');
 const references=[['fragmented.mp4',160,90],['fragmented-high.mp4',320,180]].map(([file,w,h])=>({
   w,h,bytes:execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+file,'-an','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-'],{maxBuffer:32*1024*1024})
 }));
 writeFileSync(out+'/decoded-avc-raw.json',JSON.stringify({...result,mosaic:undefined},null,2));
 let compared=0,exactFrames=0,exactYuvBytes=0;
 for(const [i,f] of result.frames.entries()){
   const ref=references[f.generation===2?1:0];assert.equal(f.width,ref.w);assert.equal(f.height,ref.h);
   const frameSize=ref.w*ref.h*3/2,raw=ref.bytes.subarray(i*frameSize,(i+1)*frameSize);
   assert.equal(raw.length,frameSize);
   assert.equal(f.yuvDigest,createHash('sha256').update(raw).digest('hex'),'exact decoded YUV planes frame '+i);
   exactFrames++;exactYuvBytes+=frameSize;
   const dominant=f.generation-1;
   for(const pixel of f.pixels){
     assert.equal(pixel[3],255);
     assert.ok(pixel[dominant]>180&&pixel.every((v,c)=>c===3||c===dominant||v<65),'display primary color '+JSON.stringify({i,pixel}));
     compared++;
   }
 }
 writeFileSync(out+'/decoded-avc-mosaic.png',Buffer.from(result.mosaic.split(',')[1],'base64'));delete result.mosaic;
 const report={...result,comparedPixels:compared,exactFrames,exactYuvBytes};
 writeFileSync(out+'/decoded-avc.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({stats:report.stats,comparedPixels:compared,exactFrames,exactYuvBytes,closed:result.closed,aborted:result.aborted,consumerFailure:result.consumerFailure,failedClosed:result.failedClosed,audio:{stats:audio.stats,maxDelta:audio.maxDelta,rmsDelta:audio.rmsDelta,frequency:audio.frequency}}));
}finally{try{if(browser)await browser.close();}finally{server.close();}}
