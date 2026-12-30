import pw from './cdp.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.BASE_URL||'http://127.0.0.1:3000',out=process.env.MEDIA_OUT||'tests/media-results';
await mkdir(out,{recursive:true});const results=[];let page;
const browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--no-proxy-server']});
const check=(name,pass,detail)=>{results.push({name,pass:!!pass,detail});assert.ok(pass,name+': '+JSON.stringify(detail))};
try{
 page=await browser.newPage({viewport:{width:1100,height:850}});
 await page.goto(base+'/?doc='+encodeURIComponent('/target/media-test/mse.html')+'&vw=600&vh=480');
 await page.waitForFunction(()=>window.__ENGINE__?.ready,null,{timeout:20000});
 const guest=c=>page.evaluate(c=>window.__ENGINE__.scriptRuntime.evalScript(c),c);
 const read=c=>guest('JSON.stringify('+c+')').then(JSON.parse);
 const state=()=>read("({fault:streamFault,events:streamEvents.slice(),index:segmentIndex,updates,total:streamFixture.segments.length,codec:streamFixture.codec,state:stream?.readyState,duration:v.duration,ready:v.readyState,paused:v.paused,time:v.currentTime,buffered:sb&&sb.buffered.length?[[sb.buffered.start(0),sb.buffered.end(0)]]:[],updating:sb?.updating,url:v.currentSrc,lists:stream&&[stream.sourceBuffers.length,stream.activeSourceBuffers.length,stream.sourceBuffers[0]===sb],infinite:sb?.appendWindowEnd===Infinity})");
 const waitState=async(test)=>{const deadline=Date.now()+18000;for(;;){const s=await state();if(test(s))return s;if(s.fault||Date.now()>deadline)throw new Error('MSE wait failed '+JSON.stringify(s));await page.waitForTimeout(100)}};
 const sample=async name=>{const x=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('stream-video')._primaryBox,c=e.canvas;return {pixel:Array.from(c.getContext('2d').getImageData(Math.round((b.contentX+40)*e.dpr),Math.round((b.contentY+40)*e.dpr),1,1).data),png:c.toDataURL()}});await writeFile(out+'/mse-'+name+'.png',Buffer.from(x.png.split(',')[1],'base64'));return x.pixel};
 let s=await waitState(s=>s.updates>=2&&s.ready>=2&&s.buffered.length>0);
 check('real MediaSource sourceopen and initialization segment',s.state==='open'&&s.events.includes('sourceopen')&&s.lists[0]===1&&s.lists[2]&&s.url.startsWith('blob:aurora-media/')&&s.infinite,s);
 check('first media segment is independently buffered',s.index===2&&s.buffered[0][1]>.8&&s.buffered[0][1]<1.6,s);
 await guest("var msePlay='pending';void v.play().then(()=>msePlay='resolved',e=>msePlay=e.name)");
 s=await waitState(s=>s.time>.2&&!s.paused);
 let pixel=await sample('red');check('MSE red decoded canvas',pixel[0]>180&&pixel[1]<60&&pixel[2]<60,pixel);
 check('MSE play promise resolves',(await guest('msePlay'))==='resolved',null);
 let appended=0;
 while(s.index<s.total){await guest('appendNext()');s=await waitState(x=>!x.updating&&x.updates>=x.index&&x.index>s.index);appended++;}
 check('dynamic segments appended during playback',appended>=2&&s.buffered[0][1]>2.8&&!s.paused,s);
 await guest('stream.endOfStream()');s=await waitState(s=>s.state==='ended'&&s.events.includes('sourceended'));
 check('endOfStream updates duration and real source event',Math.abs(s.duration-3)<.2,s);
 s=await waitState(s=>s.time>1.2);pixel=await sample('green');check('MSE green frame after dynamic append',pixel[1]>180&&pixel[0]<60&&pixel[2]<60,pixel);
 await guest('v.pause();v.currentTime=2.25;');await page.waitForFunction(()=>{const m=window.__ENGINE__.document.getElementById('stream-video')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-2.25)<.03;});await page.waitForTimeout(150);
 pixel=await sample('blue');check('MSE blue frame after seek',pixel[2]>180&&pixel[0]<60&&pixel[1]<60,pixel);
 let range=await read("(()=>{var r=sb.buffered,invalid='';try{r.start(999)}catch(e){invalid=e.name}return {length:r.length,invalid,start:r.start(0),end:r.end(0)}})()");
 check('SourceBuffer buffered TimeRanges and bounds',range.invalid==='IndexSizeError'&&range.length===1&&range.end>2.8,range);
 await guest('sb.remove(0,.7)');s=await waitState(s=>!s.updating&&s.buffered.length&&s.buffered[0][0]>.4);check('SourceBuffer removes actual buffered media',s.buffered[0][0]>.4,s);
 await guest('URL.revokeObjectURL(streamURL);');const stats=await page.evaluate(()=>window.__ENGINE__.media.streams.stats);check('revocation prevents new URL attachment',stats.urls===0&&stats.sources===1&&stats.buffers===1,stats);
 const teardown=await page.evaluate(async()=>{const e=window.__ENGINE__,old=e.document.getElementById('stream-video')._mediaSession.media;await e.loadDocument('<p>next</p>',location.origin+'/next');return {sessions:e.media.size,stats:e.media.streams.stats,src:old.src,paused:old.paused}});
 check('navigation releases native stream, buffers and URL registry',teardown.sessions===0&&teardown.stats.sources===0&&teardown.stats.buffers===0&&teardown.stats.urls===0&&teardown.src===''&&teardown.paused,teardown);
 console.log(JSON.stringify(results,null,2));
}catch(e){console.error(e);if(page){const d=await page.evaluate(()=>{const e=window.__ENGINE__;return {status:e?.status,logs:e?.consoleEntries?.slice(-20),stats:e?.media?.streams?.stats,node:e?.document?.getElementById('stream-video')?._mediaSession?.currentSrc}}).catch(x=>String(x));console.error(JSON.stringify(d));await writeFile(out+'/mse-diagnostic.json',JSON.stringify(d,null,2))}throw e;}
finally{await writeFile(out+'/mse.json',JSON.stringify(results,null,2));await browser.close().catch(e=>console.warn(e.message))}
