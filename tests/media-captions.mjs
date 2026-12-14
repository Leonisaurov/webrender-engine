import pw from './cdp.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.BASE_URL||'http://127.0.0.1:3000',out=process.env.MEDIA_OUT||'tests/media-results';await mkdir(out,{recursive:true});const results=[];
const browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--no-proxy-server']});let page;
const check=(name,pass,detail)=>{results.push({name,pass:!!pass,detail});assert.ok(pass,name+': '+JSON.stringify(detail))};
try{
 page=await browser.newPage({viewport:{width:1100,height:850}});
 await page.goto(base+'/?doc='+encodeURIComponent('/target/media-test/captions.html')+'&vw=600&vh=480');
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document.getElementById('v')?._mediaSession?.media.readyState>=2,null,{timeout:20000});
 const guest=c=>page.evaluate(c=>window.__ENGINE__.scriptRuntime.evalScript(c),c),read=c=>guest('JSON.stringify('+c+')').then(JSON.parse);
 const wait=async fn=>{const until=Date.now()+10000;for(;;){const x=await read('({ready:el.readyState,mode:t.mode,id:t.activeCues?.[0]?.id||"",length:t.cues?.length||0,seen:seen.slice(),time:v.currentTime})');if(fn(x))return x;if(Date.now()>until)throw Error(JSON.stringify(x));await page.waitForTimeout(100)}};
 let s=await wait(x=>x.ready===2&&x.id==='red');check('WebVTT fetch and parsed cues',s.length===3,s);
 check('track list and cue identity',await guest('v.textTracks===list&&list[0]===el.track&&t.cues.getCueById("red")===t.activeCues[0]&&t.language==="en"'),s);
 await guest('v.currentTime=1.25');s=await wait(x=>x.id==='second');await page.waitForTimeout(150);
 const shot=async(name)=>{const r=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('v')._primaryBox,c=e.canvas;return {pixel:Array.from(c.getContext('2d').getImageData(Math.round((b.contentX+160)*e.dpr),Math.round((b.contentY+121)*e.dpr),1,1).data),png:c.toDataURL()}});await writeFile(out+'/captions-'+name+'.png',Buffer.from(r.png.split(',')[1],'base64'));return r.pixel};
 const shown=await shot('showing');check('cuechange after seek',s.seen.includes('second'),s);
 await guest('t.mode="hidden"');await page.waitForTimeout(200);const hidden=await shot('hidden');check('showing draws canvas caption and hidden preserves active cue',shown[1]<hidden[1]&&await guest('t.activeCues[0].id==="second"'),{shown,hidden});
 await guest('t.mode="disabled"');await page.waitForTimeout(100);check('disabled text track exposes null cue lists',await guest('t.cues===null&&t.activeCues===null'),{});
 await guest('var custom=v.addTextTrack("subtitles","Custom","en");var cue=new VTTCue(1,2,"Custom subtitle");cue.id="custom";custom.addCue(cue);custom.mode="showing"');await page.waitForTimeout(200);
 check('programmatic cue participates in clock',await guest('custom.activeCues[0]===cue&&v.textTracks.length===2'),{});
 await guest('custom.removeCue(cue)');await page.waitForTimeout(100);check('programmatic cue removal',await guest('custom.activeCues.length===0'),{});
 const release=await page.evaluate(async()=>{const e=window.__ENGINE__,before=e.media.tracks.size;await e.loadDocument('<p>clean</p>',location.origin+'/clean');return {before,after:e.media.tracks.size}});check('navigation removes tracks',release.before===2&&release.after===0,release);
 console.log(JSON.stringify(results,null,2));
}catch(e){console.error(e);if(page)console.error(await page.evaluate(()=>window.__ENGINE__?.consoleEntries?.slice(-20)).catch(()=>null));throw e}
finally{await writeFile(out+'/captions.json',JSON.stringify(results,null,2));await browser.close().catch(()=>{})}
