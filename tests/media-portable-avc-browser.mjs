import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import pw from './cdp.mjs';
const dir='public/target/media-test/',out='artifacts/portable-fmp4';
mkdirSync(out,{recursive:true});
const bundle=(await build({entryPoints:['tests/media-portable-avc-browser-entry.ts'],bundle:true,write:false,format:'esm',target:'es2020'})).outputFiles[0].contents;
const routes=new Map([['/',['text/html',Buffer.from('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>')]],['/test.js',['text/javascript',bundle]],['/low.mp4',['video/mp4',readFileSync(dir+'fragmented.mp4')]],['/high.mp4',['video/mp4',readFileSync(dir+'fragmented-high.mp4')]]]);
const server=createServer((req,res)=>{const item=routes.get(req.url);if(!item){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':item[0],'Cache-Control':'no-store'}).end(item[1]);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await pw.chromium.launch({args:['--no-proxy-server']});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>typeof window.runPortableAvc==='function');
 const result=await page.evaluate(()=>window.runPortableAvc());
 assert.equal(result.stats.frames,45);assert.equal(result.stats.packets,45);assert.equal(result.stats.generations,3);assert.ok(result.stats.peakQueue<=8);
 assert.deepEqual(result.frames.map(f=>({generation:f.generation,timestamp:f.timestamp})),result.expected);
 assert.ok(result.closed&&result.aborted&&result.consumerFailure&&result.failedClosed,'borrowed frame lifecycle and cancellation');
 const references=[['fragmented.mp4',160,90],['fragmented-high.mp4',320,180]].map(([file,w,h])=>({
   w,h,bytes:execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+file,'-an','-pix_fmt','rgb24','-f','rawvideo','-'],{maxBuffer:32*1024*1024})
 }));
 let compared=0,maxDelta=0;
 for(const [i,f] of result.frames.entries()){
   const ref=references[f.generation===2?1:0];assert.equal(f.width,ref.w);assert.equal(f.height,ref.h);
   let p=0;for(const y of [.125,.5,.875])for(const x of [.125,.5,.875]){
     const index=(i*ref.w*ref.h+Math.floor(ref.h*y)*ref.w+Math.floor(ref.w*x))*3;assert.ok(index+2<ref.bytes.length);
     const pixel=f.pixels[p++];assert.equal(pixel[3],255);
     for(let c=0;c<3;c++){const delta=Math.abs(pixel[c]-ref.bytes[index+c]);maxDelta=Math.max(maxDelta,delta);assert.ok(delta<=8,'pixel difference '+JSON.stringify({i,p,c,delta,pixel,ref:[...ref.bytes.subarray(index,index+3)]}));}
     compared++;
   }
 }
 writeFileSync(out+'/decoded-avc-mosaic.png',Buffer.from(result.mosaic.split(',')[1],'base64'));delete result.mosaic;
 const report={...result,comparedPixels:compared,maxRgbDelta:maxDelta};
 writeFileSync(out+'/decoded-avc.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({stats:report.stats,comparedPixels:compared,maxRgbDelta:maxDelta,closed:result.closed,aborted:result.aborted,consumerFailure:result.consumerFailure,failedClosed:result.failedClosed}));
}finally{try{if(browser)await browser.close();}finally{server.close();}}
