import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import pw from './cdp.mjs';
const dir='public/target/media-test/',out='artifacts/portable-fmp4';
mkdirSync(out,{recursive:true});
const bundle=(await build({entryPoints:['tests/media-portable-player-browser-entry.ts'],bundle:true,write:false,format:'esm',target:'es2020'})).outputFiles[0].contents;
const pcmReference=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+'fragmented.mp4','-vn','-acodec','pcm_f32le','-f','f32le','-'],{maxBuffer:8*1024*1024});
const routes=new Map([['/',['text/html',Buffer.from('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>')]],['/test.js',['text/javascript',bundle]],['/low.mp4',['video/mp4',readFileSync(dir+'fragmented.mp4')]],['/high.mp4',['video/mp4',readFileSync(dir+'fragmented-high.mp4')]],['/audio-reference.pcm',['application/octet-stream',pcmReference]]]);
const server=createServer((req,res)=>{const item=routes.get(req.url);if(!item){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':item[0],'Cache-Control':'no-store'}).end(item[1]);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await pw.chromium.launch({args:['--no-proxy-server','--autoplay-policy=no-user-gesture-required']});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>typeof window.runPortablePlayer==='function');
 const result=await page.evaluate(()=>window.runPortablePlayer());
 writeFileSync(out+'/portable-player-mosaic.png',Buffer.from(result.mosaic.split(',')[1],'base64'));delete result.mosaic;
 writeFileSync(out+'/portable-player.json',JSON.stringify(result,null,2));
 console.log('PORTABLE_PLAYER_OBSERVED '+JSON.stringify(result));
 const find=label=>result.observations.find(x=>x.label===label);
 const checkColor=(label,channel,generation,width)=>{
   const r=find(label);assert.equal(r.frame.generation,generation,label);assert.equal(r.frame.width,width,label);
   assert.ok(r.rgba[channel]>180&&r.rgba.every((v,c)=>c===channel||c===3||v<65),label+': '+r.rgba);
 };
 assert.equal(result.pcmSamples,result.expectedPresentationSamples,'PCM trimmed to intersection end');
 assert.equal(find('ready').decodedAudioSamples,result.referenceSamples);
 assert.equal(find('ready').validAudioSamples,result.expectedValidSamples);
 assert.ok(result.pcmSamples<=result.expectedValidSamples&&result.expectedValidSamples<result.referenceSamples,'discard AAC padding and clip to common timeline');
 assert.equal(result.pcmMaxError,0,'trimmed PCM identical to independent ffmpeg decode');
 assert.equal(find('ready').state,'paused');assert.equal(find('red playing').state,'playing');
 assert.equal(result.pauseDeltaUs,0);assert.equal(find('paused held').state,'paused');assert.ok(find('paused held').rms<.001,'paused graph silent');
 assert.equal(find('paused seek green').positionUs,1400000);assert.equal(find('paused seek green').state,'paused');
 assert.equal(find('playing seek blue').state,'playing');assert.equal(find('playing seek blue').positionUs,2200000);
 checkColor('red playing',0,1,160);
 checkColor('paused seek green',1,2,320);
 checkColor('green resumed',1,2,320);
 checkColor('playing seek blue',2,3,160);
 checkColor('blue playing',2,3,160);
 checkColor('ended',2,3,160);
 checkColor('replay red',0,1,160);
 for(const label of ['red playing','green resumed','blue playing','replay red']){
   const r=find(label);assert.ok(r.rms>.01,label+' real analyser PCM');
   const age=r.positionUs-r.frame.timestampUs;assert.ok(age>=0&&age<=125000,label+' presentation age '+age);
 }
 const end=find('ended');assert.equal(end.state,'ended');assert.equal(end.positionUs,end.durationUs);assert.equal(end.sourceActive,false);assert.ok(end.rms<.001,'ended graph silent');
 assert.equal(result.disposed.state,'disposed');assert.equal(result.disposed.framesHeld,0);assert.equal(result.disposed.pcmSamples,0);assert.equal(result.disposed.audioState,'closed');
 console.log('PORTABLE_PLAYER_REAL_AV_PLAY_PAUSE_SEEK_END_DISPOSE_OK '+JSON.stringify({pcmSamples:result.pcmSamples,decoded:result.referenceSamples,valid:result.expectedValidSamples,pcmMaxError:result.pcmMaxError,maxPresentationDelayUs:end.maxPresentationDelayUs,pauseDeltaUs:result.pauseDeltaUs}));
}finally{try{if(browser)await browser.close();}finally{server.close();}}
