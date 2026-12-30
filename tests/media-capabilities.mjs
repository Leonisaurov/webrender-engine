import pw from './cdp.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.BASE_URL||'http://127.0.0.1:3000',out=process.env.MEDIA_OUT||'tests/media-results';await mkdir(out,{recursive:true});const results=[];
const browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--no-proxy-server']});
const check=(name,pass,detail)=>{results.push({name,pass:!!pass,detail});assert.ok(pass,name+': '+JSON.stringify(detail))};
try{
 const page=await browser.newPage({viewport:{width:1100,height:850}});
 await page.goto(base+'/?doc='+encodeURIComponent('/target/media-test/index.html')+'&vw=600&vh=480');
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document.getElementById('v')?._mediaSession?.media.readyState>=2);
 const guest=c=>page.evaluate(c=>window.__ENGINE__.scriptRuntime.evalScript(c),c),read=c=>guest('JSON.stringify('+c+')').then(JSON.parse);
 const cfgs=[{type:'file',video:{contentType:'video/webm; codecs="vp8"',width:320,height:180,bitrate:192000,framerate:24}},{type:'media-source',video:{contentType:'video/mp4; codecs="avc1.42E01E"',width:320,height:180,bitrate:192000,framerate:24}},{type:'file',audio:{contentType:'audio/webm; codecs="opus"',channels:'2',bitrate:64000,samplerate:48000}}];
 const native=await page.evaluate(async a=>Promise.all(a.map(x=>navigator.mediaCapabilities.decodingInfo(x))),cfgs);
 await guest("var caps=null,capErr='';Promise.all("+JSON.stringify(cfgs)+".map(x=>navigator.mediaCapabilities.decodingInfo(x))).then(x=>caps=x,e=>capErr=e.name)");
 await page.waitForFunction(()=>!!window.__ENGINE__.scriptRuntime.evalScript('caps||capErr'),null,{timeout:10000});
 const data=await read('({caps,capErr})');check('MediaCapabilities real unencrypted decoding parity',!data.capErr&&data.caps?.every((c,i)=>['supported','smooth','powerEfficient'].every(k=>c[k]===native[i][k])),{guest:data,native});
 await guest("var drm='pending',invalid='pending';navigator.mediaCapabilities.decodingInfo({type:'file',keySystemConfiguration:{keySystem:'com.example'}}).then(()=>drm='resolved',e=>drm=e.name);navigator.mediaCapabilities.decodingInfo({type:'invalid'}).then(()=>invalid='resolved',e=>invalid=e.name)");
 await page.waitForFunction(()=>window.__ENGINE__.scriptRuntime.evalScript("drm!=='pending'&&invalid!=='pending'"));
 const errors=await read('({drm,invalid})');check('capability invalid inputs and encrypted query guard',errors.drm==='NotSupportedError'&&errors.invalid==='TypeError',errors);
 const probe=await page.evaluate(async()=>{
  const configs=[{codec:'vp8',codedWidth:320,codedHeight:180},{codec:'avc1.42001e',codedWidth:320,codedHeight:180},{codec:'av01.0.04M.08',codedWidth:320,codedHeight:180}];
  const video=typeof VideoDecoder==='function'?await Promise.all(configs.map(async c=>{try{return {codec:c.codec,supported:(await VideoDecoder.isConfigSupported(c)).supported}}catch(e){return {codec:c.codec,error:e.name}}})):null;
  const audio=typeof AudioDecoder==='function'?await Promise.all(['opus','mp4a.40.2'].map(async codec=>{try{return {codec,supported:(await AudioDecoder.isConfigSupported({codec,sampleRate:48000,numberOfChannels:2})).supported}}catch(e){return {codec,error:e.name}}})):null;
  return {video,audio,mediaSession:'mediaSession'in navigator,fullscreen:document.fullscreenEnabled};
 });
 const unsupported=await read('({VideoDecoder:typeof VideoDecoder,AudioDecoder:typeof AudioDecoder,mediaSession:typeof navigator.mediaSession})');
 check('advanced host APIs evaluated without advertising unimplemented guest APIs',Object.values(unsupported).every(x=>x==='undefined'),{host:probe,guest:unsupported});
 const perf=await page.evaluate(async()=>{
  const e=window.__ENGINE__;const start=e.media.size;
  const nodes=[0,1,2].map(i=>{const n=e.document.createElement('video');n.setAttribute('src','clip.webm');n.setAttribute('muted','');n.setAttribute('style','display:block;width:160px;height:90px');e.document.body.appendChild(n);return n});
  const sessions=nodes.map(n=>e.media.get(n));await Promise.all(sessions.map(s=>s.play()));const frames=sessions.map(()=>[]);
  const media=sessions.map(s=>s.media),ids=[];
  media.forEach((m,i)=>{if(typeof m.requestVideoFrameCallback!=='function')return;const cb=(_,meta)=>{frames[i].push({mediaTime:meta.mediaTime,currentTime:m.currentTime,processingDuration:meta.processingDuration??null});ids[i]=m.requestVideoFrameCallback(cb)};ids[i]=m.requestVideoFrameCallback(cb)});
  const t=performance.now();await new Promise(r=>setTimeout(r,1600));const elapsed=performance.now()-t;
  media.forEach((m,i)=>{if(ids[i]!=null)m.cancelVideoFrameCallback(ids[i]);m.pause()});
  const players=media.map((m,i)=>({time:m.currentTime,quality:(()=>{const q=m.getVideoPlaybackQuality();return {totalVideoFrames:q.totalVideoFrames,droppedVideoFrames:q.droppedVideoFrames}})(),frames:frames[i].length,meanClockDelta:frames[i].length?frames[i].reduce((a,b)=>a+Math.abs(b.currentTime-b.mediaTime),0)/frames[i].length:null,meanDecodeSeconds:frames[i].filter(x=>x.processingDuration!==null).length?frames[i].reduce((a,b)=>a+(b.processingDuration||0),0)/frames[i].filter(x=>x.processingDuration!==null).length:null}));
  const during=e.media.size;nodes.forEach(n=>n.remove());await new Promise(r=>setTimeout(r,250));return {start,during,after:e.media.size,elapsed,players,heap:performance.memory?.usedJSHeapSize??null};
 });
 check('three concurrent real video players release their sessions',perf.during===perf.start+3&&perf.after===perf.start&&perf.players.every(x=>x.time>1&&x.quality.totalVideoFrames>0),perf);
 console.log(JSON.stringify(results,null,2));
}finally{await writeFile(out+'/capabilities.json',JSON.stringify(results,null,2));await browser.close().catch(()=>{})}
