/** Execute the original Web Audio guest source with the host's decoder
 * deliberately denied for WAV, then verify the explicitly permitted platform
 * fallback for an independently generated Ogg audio stream. */
import pw from './cdp.mjs';
import assert from 'node:assert/strict';
const base=process.env.BASE_URL||'http://127.0.0.1:3000';
const browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--no-proxy-server']});
let page;
try{
 page=await browser.newPage({viewport:{width:1100,height:850}});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:String.raw`(()=>{
   window.__auroraPlatformDecodeCount=0;
   window.__auroraDenyPlatformDecode=true;
   const original=BaseAudioContext.prototype.decodeAudioData;
   Object.defineProperty(BaseAudioContext.prototype,'decodeAudioData',{configurable:true,writable:true,value:function(...args){
     window.__auroraPlatformDecodeCount++;
     if(window.__auroraDenyPlatformDecode)return Promise.reject(new DOMException('Test denied native decoder','EncodingError'));
     return original.apply(this,args);
   }});
 })();`});
 await page.goto(base+'/?doc='+encodeURIComponent('/target/media-test/audio.html')+'&vw=600&vh=480');
 await page.waitForFunction(()=>window.__ENGINE__?.ready,null,{timeout:20000});
 const guest=c=>page.evaluate(c=>window.__ENGINE__.scriptRuntime.evalScript(c),c);
 const read=c=>guest('JSON.stringify('+c+')').then(JSON.parse);
 async function waitForGuest(expr){
   for(let i=0;i<150;i++){
     const result=await read('({fault:audioFault,done:!!('+expr+')})');
     if(result.fault)throw Error(result.fault);if(result.done)return;
     await page.waitForTimeout(100);
   }
   throw Error('Audio guest condition timed out: '+expr);
 }
 await waitForGuest('decodedResult&&liveReady');
 const decoded=await read('decodedResult');
 assert.equal(decoded.length,144000);assert.equal(decoded.rate,48000);assert.equal(decoded.channels,1);
 assert.ok(Math.abs(decoded.rms-.08837)<.001);assert.ok(Math.abs(decoded.frequency-440)<=4);
 const stats=()=>page.evaluate(()=>({decode:window.__ENGINE__.media.audio.decodeStats,platformCalls:window.__auroraPlatformDecodeCount}));
 assert.deepEqual(await stats(),{decode:{portableWav:1,platform:0},platformCalls:0});
 console.log('ACTUAL_AURORA_WEB_AUDIO_WAV_PORTABLE_DECODE_WITH_NATIVE_DENIED_OK',JSON.stringify(decoded));
 // A malformed admitted RIFF length must fail without retrying host decoding.
 await guest("var badWave='';void live.decodeAudioData(new Uint8Array([82,73,70,70,20,0,0,0,87,65,86,69]).buffer).then(()=>badWave='unexpected success',e=>badWave=e.name)");
 await waitForGuest('badWave');assert.equal(await guest('badWave'),'EncodingError');
 assert.deepEqual(await stats(),{decode:{portableWav:1,platform:0},platformCalls:0});
 await page.evaluate(()=>{window.__auroraDenyPlatformDecode=false;});
 await guest("var fallbackResult=null,fallbackFault='';void fetch('/target/media-test/portable-fallback.ogg').then(r=>r.arrayBuffer()).then(b=>live.decodeAudioData(b)).then(b=>fallbackResult={length:b.length,rate:b.sampleRate,channels:b.numberOfChannels},e=>fallbackFault=e.name+': '+e.message)");
 await waitForGuest('fallbackResult||fallbackFault');assert.equal(await guest('fallbackFault'),'');
 const fallback=await read('fallbackResult');assert.equal(fallback.rate,48000);assert.equal(fallback.channels,1);assert.ok(fallback.length>0);
 assert.deepEqual(await stats(),{decode:{portableWav:1,platform:1},platformCalls:1});
 console.log('ACTUAL_AURORA_WEB_AUDIO_UNSUPPORTED_ENCODING_PLATFORM_FALLBACK_OK',JSON.stringify(fallback));
 await page.evaluate(async()=>{await window.__ENGINE__.loadDocument('<p>next</p>',location.origin+'/next')});
 assert.deepEqual((await stats()).decode,{portableWav:0,platform:0});
 console.log('AUDIO_DECODE_DOCUMENT_LIFECYCLE_RESET_OK');
}catch(e){if(page)console.error('PORTABLE_AUDIO_BROWSER_FAILURE',await page.evaluate(()=>({stats:window.__ENGINE__?.media?.audio?.decodeStats,calls:window.__auroraPlatformDecodeCount,logs:window.__ENGINE__?.consoleEntries?.slice(-10),guest:window.__ENGINE__?.scriptRuntime?.evalScript('JSON.stringify({audioFault,decodedResult,liveReady})')})).catch(()=>null));throw e;}finally{await browser.close().catch(()=>{})}
