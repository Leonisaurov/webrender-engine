import pw from './cdp.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.BASE_URL||'http://127.0.0.1:3000',out=process.env.MEDIA_OUT||'tests/media-results';
await mkdir(out,{recursive:true});const results=[];let page;
const browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--no-proxy-server']});
const check=(name,pass,detail)=>{results.push({name,pass:!!pass,detail});assert.ok(pass,name+': '+JSON.stringify(detail))};
try{
 for(const mode of ['dash','hls']){
  page=await browser.newPage({viewport:{width:1100,height:850}});
  await page.goto(base+'/?doc='+encodeURIComponent('/target/media-test/adaptive-'+mode+'.html')+'&vw=600&vh=480');
  await page.waitForFunction(()=>window.__ENGINE__?.ready,null,{timeout:20000});
  const guest=c=>page.evaluate(c=>window.__ENGINE__.scriptRuntime.evalScript(c),c),read=c=>guest('JSON.stringify('+c+')').then(JSON.parse);
  await page.waitForFunction(()=>window.__ENGINE__.scriptRuntime.evalScript('reps.length===2&&binaryChecks!==null'),null,{timeout:10000});
  const fixtureText=await (await fetch(base+'/target/media-test/mse-fixture.js')).text();
  const fixture=JSON.parse(fixtureText.replace(/^var streamFixture=/,'').replace(/;\s*$/,''));
  const [initBody,segmentBody]=await Promise.all(['low-init.mp4','low-1.m4s'].map(name=>fetch(base+'/target/media-test/'+name).then(r=>r.arrayBuffer())));
  const same=(actual,encoded)=>Buffer.from(actual).equals(Buffer.from(encoded,'base64'));
  const adaptiveCodec=await guest('reps[0].codec');
  check(mode+' generated init, first segment and codec match the passing MSE fixture',same(initBody,fixture.segments[0])&&same(segmentBody,fixture.segments[1])&&adaptiveCodec===fixture.codec,{initBytes:initBody.byteLength,segmentBytes:segmentBody.byteLength,adaptiveCodec,fixtureCodec:fixture.codec});
  const state=()=>read("(()=>{var buffered=[],bufferError='';try{if(sb&&sb.buffered.length)buffered=[[sb.buffered.start(0),sb.buffered.end(0)]]}catch(e){bufferError=e.name+': '+e.message}return {fault:adaptiveFault,ready:adaptiveReady,done:adaptiveDone,width:v.videoWidth,time:v.currentTime,duration:v.duration,paused:v.paused,checks:binaryChecks,bytes:bytesFetched,reps:reps.map(x=>({id:x.id,width:x.width})),events:adaptiveEvents,sourceState:stream&&stream.readyState,sourceBuffers:stream&&[stream.sourceBuffers.length,stream.activeSourceBuffers.length],videoError:v.error&&{code:v.error.code,message:v.error.message},bufferError,buffered}})()");
  const wait=async fn=>{const until=Date.now()+20000;for(;;){const s=await state();if(s.fault)throw Error(s.fault);if(fn(s))return s;if(Date.now()>until)throw Error(mode+' wait '+JSON.stringify(s));await page.waitForTimeout(100)}};
  const sample=async name=>{const r=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('adaptive-video')._primaryBox,c=e.canvas;return {pixel:Array.from(c.getContext('2d').getImageData(Math.round((b.contentX+40)*e.dpr),Math.round((b.contentY+40)*e.dpr),1,1).data),png:c.toDataURL()}});await writeFile(out+'/'+mode+'-'+name+'.png',Buffer.from(r.png.split(',')[1],'base64'));return r.pixel};
  let s=await wait(x=>x.ready&&x.width===160);
  check(mode+' real binary fetch, clone, XHR and manifest',s.checks.magic==='ftyp'&&s.checks.segmentMagic==='moof'&&s.checks.clone&&s.checks.xhr&&s.checks.used&&s.reps.length===2,s);
  await guest('void v.play()');s=await wait(x=>x.time>.2&&!x.paused);
  let px=await sample('low');check(mode+' decodes low representation',s.width===160&&px[0]>180&&px[1]<60&&px[2]<60,{width:s.width,pixel:px,time:s.time});
  await guest("void switchHigh().catch(e=>adaptiveFault=e.name+': '+e.message)");
  s=await wait(x=>x.done&&x.width===320&&x.time>1.2);
  px=await sample('high');check(mode+' switches to high representation during playback',s.width===320&&px[1]>180&&px[0]<60&&px[2]<60,{width:s.width,pixel:px,time:s.time,bytes:s.bytes,events:s.events,buffered:s.buffered});
  await guest('v.pause();v.currentTime=2.25');await page.waitForFunction(()=>{const m=window.__ENGINE__.document.getElementById('adaptive-video')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-2.25)<.03;});await page.waitForTimeout(150);
  px=await sample('seek');s=await state();check(mode+' seeks across appended representations',s.width===320&&px[2]>180&&px[0]<60&&px[1]<60&&s.buffered[0][1]>2.8,{pixel:px,width:s.width,time:s.time,buffered:s.buffered});
  await page.close();page=null;
 }
 console.log(JSON.stringify(results,null,2));
}catch(e){console.error(e);if(page){const d=await page.evaluate(()=>{const e=window.__ENGINE__;return {status:e?.status,logs:e?.consoleEntries?.slice(-20),stats:e?.media?.streams?.stats,guest:e?.scriptRuntime?.evalScript('JSON.stringify({fault:adaptiveFault,events:adaptiveEvents,ready:adaptiveReady,done:adaptiveDone})')}}).catch(x=>String(x));console.error(JSON.stringify(d));await writeFile(out+'/adaptive-diagnostic.json',JSON.stringify(d,null,2))}throw e;}
finally{await writeFile(out+'/adaptive.json',JSON.stringify(results,null,2));await browser.close().catch(e=>console.warn(e.message))}
