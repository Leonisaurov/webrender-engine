import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { LEGACY_ANDROID_FEED, HISTORICAL_ANDROID_V4, HISTORICAL_ANDROID_V5, HISTORICAL_ANDROID_V6, HISTORICAL_ANDROID_V7, HISTORICAL_ANDROID_V8, HISTORICAL_ANDROID_V9, HISTORICAL_ANDROID_V10, HISTORICAL_ANDROID_V11, ANDROID_TEST_SIGNER_SHA256, validateAndroidFeed, validateCurrentAndroidFeed } from '../scripts/android-pages-release.mjs';
import { deflateRawSync } from 'node:zlib';
import { smokeLuaMiniGames } from './pages-mini-games-smoke.mjs';
import { smokeSunnyCluck } from './pages-sunny-cluck-smoke.mjs';
import { smokeMiniGamesPolish } from './pages-minigames-polish-smoke.mjs';
import { smokeClavopolisContracts } from './pages-clavopolis-contracts-smoke.mjs';
import { spawn } from 'node:child_process';
import pw from './cdp.mjs';
import { mkdtemp, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-pages-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18387','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try{
  for(let i=0;i<50;i++){try{if((await fetch('http://127.0.0.1:18387/webrender-engine/')).ok)break;}catch{} await new Promise(r=>setTimeout(r,100));}
  browser=await pw.chromium.launch();
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const base='http://127.0.0.1:18387/webrender-engine/';
  // Test both independent signing cohorts at the exact served project subpath.
  const androidBase=base+'android/';
  const legacyResponse=await fetch(androidBase+'update.json');
  assert.equal(legacyResponse.status,200);
  const legacyFeed=await legacyResponse.json();
  assert.deepEqual(legacyFeed,LEGACY_ANDROID_FEED);
  const newResponse=await fetch(androidBase+'update-v2.json');
  assert.equal(newResponse.status,200);
  const newFeed=await newResponse.json();
  assert.deepEqual(newFeed,{"schema":2,"package":"dev.aurora.browser","versionCode":12,"versionName":"0.1.11","size":4827388,"sha256":"10b3a57a7557227c08c22d1b15416b6f9c8c6277c36e4c8fbf4d5d659ebccc17","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-12.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V11,{"schema":2,"package":"dev.aurora.browser","versionCode":11,"versionName":"0.1.10","size":4815100,"sha256":"86c5ee3a59d665488c9d557f6f2f44e2ee24912e4ba679e09d9978ad1bc1c661","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-11.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V10,{"schema":2,"package":"dev.aurora.browser","versionCode":10,"versionName":"0.1.9","size":4811004,"sha256":"68ea6f292172c73aa6131856c4a2bdc6481266f72bbb69d93e8bae8f3a85845b","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-10.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V9,{"schema":2,"package":"dev.aurora.browser","versionCode":9,"versionName":"0.1.8","size":4806908,"sha256":"496800e48f6d2c0256253320ebfb96996c58d7a23245992909dfe481287568a9","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-9.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V8,{"schema":2,"package":"dev.aurora.browser","versionCode":8,"versionName":"0.1.7","size":4798716,"sha256":"7086c4aac070b25ad384d7e75a18b4ba9bf01b75d1505d5856946f6002eec252","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-8.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V7,{"schema":2,"package":"dev.aurora.browser","versionCode":7,"versionName":"0.1.6","size":4790524,"sha256":"c0355efe828bd27daf4e8c2f12aa9fc97f28aa91604047c68fb6979094a78f4e","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-7.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V6,{"schema":2,"package":"dev.aurora.browser","versionCode":6,"versionName":"0.1.5","size":4790524,"sha256":"c6f9934d608d16079f879ad2d8617996a68f73a3c599b9cd471bcecea532a7d9","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-6.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V5,{"schema":2,"package":"dev.aurora.browser","versionCode":5,"versionName":"0.1.4","size":4786428,"sha256":"6958fd96b03bb45c3a59d2d49511367f4ad1f77234c1e07508eacb3bd60a25b8","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk"});
  assert.deepEqual(HISTORICAL_ANDROID_V4,{"schema":2,"package":"dev.aurora.browser","versionCode":4,"versionName":"0.1.3","size":4757756,"sha256":"b59e693188cdfa5c9b23a6dd094a6ec58eb4d1dcd7224bd0680e23205a2ea930","signerSha256":"58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df","apk":"https://leonisaurov.github.io/webrender-engine/android/aurora-4.apk"});
  assert.equal(newFeed.signerSha256,ANDROID_TEST_SIGNER_SHA256);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V4.signerSha256);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V5.signerSha256);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V6.signerSha256);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V7.signerSha256);
  validateAndroidFeed(legacyFeed,1);
  validateAndroidFeed(HISTORICAL_ANDROID_V4,2,legacyFeed.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V5,2,HISTORICAL_ANDROID_V4.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V6,2,HISTORICAL_ANDROID_V5.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V7,2,HISTORICAL_ANDROID_V6.versionCode);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V8.signerSha256);
  validateAndroidFeed(HISTORICAL_ANDROID_V8,2,HISTORICAL_ANDROID_V7.versionCode);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V9.signerSha256);
  validateAndroidFeed(HISTORICAL_ANDROID_V9,2,HISTORICAL_ANDROID_V8.versionCode);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V10.signerSha256);
  validateAndroidFeed(HISTORICAL_ANDROID_V10,2,HISTORICAL_ANDROID_V9.versionCode);
  assert.equal(newFeed.signerSha256,HISTORICAL_ANDROID_V11.signerSha256);
  validateAndroidFeed(HISTORICAL_ANDROID_V11,2,HISTORICAL_ANDROID_V10.versionCode);
  validateAndroidFeed(newFeed,2,HISTORICAL_ANDROID_V11.versionCode);
  validateCurrentAndroidFeed(newFeed);
  for(const [bad, schema, installed] of [
    [{...legacyFeed,versionCode:8,apk:newFeed.apk},1,0],
    [{...newFeed,signerSha256:'142eb3135d7a0779cafb1724c03b3c55c45c1b991be477c365806b6f3185f4cd'},2,4],
    [{...newFeed,signerSha256:undefined},2,4],
    [{...newFeed,versionCode:3,apk:legacyFeed.apk},2,0],
    [{...newFeed,apk:legacyFeed.apk},2,4],
    [{...newFeed,apk:HISTORICAL_ANDROID_V4.apk},2,5],
    [{...newFeed,apk:HISTORICAL_ANDROID_V5.apk},2,6],
    [{...newFeed,apk:HISTORICAL_ANDROID_V6.apk},2,6],
    [{...newFeed,apk:HISTORICAL_ANDROID_V7.apk},2,7],
    [{...newFeed,apk:HISTORICAL_ANDROID_V8.apk},2,8],
    [{...newFeed,apk:HISTORICAL_ANDROID_V9.apk},2,9],
    [{...newFeed,apk:HISTORICAL_ANDROID_V10.apk},2,10],
    [{...newFeed,apk:HISTORICAL_ANDROID_V11.apk},2,11],
    [{...newFeed,apk:newFeed.apk+'?mutable=1'},2,4],
    [newFeed,2,newFeed.versionCode],
    [newFeed,2,newFeed.versionCode+1],
    [HISTORICAL_ANDROID_V4,2,6],
    [HISTORICAL_ANDROID_V5,2,7],
    [HISTORICAL_ANDROID_V6,2,7],
    [HISTORICAL_ANDROID_V7,2,8],
    [HISTORICAL_ANDROID_V8,2,9],
    [HISTORICAL_ANDROID_V9,2,10],
    [HISTORICAL_ANDROID_V10,2,11],
    [HISTORICAL_ANDROID_V11,2,12],
    [legacyFeed,2,0]
  ]) assert.throws(()=>validateAndroidFeed(bad,schema,installed));
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V4),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V5),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V6),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V7),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V8),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V9),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V10),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed(HISTORICAL_ANDROID_V11),'current channel cannot revert to the old signed version');
  assert.throws(()=>validateCurrentAndroidFeed({...newFeed,sha256:'a'.repeat(64)}),'current channel must pin the approved APK');
  for(const feed of [legacyFeed,HISTORICAL_ANDROID_V4,HISTORICAL_ANDROID_V5,HISTORICAL_ANDROID_V6,HISTORICAL_ANDROID_V7,HISTORICAL_ANDROID_V8,HISTORICAL_ANDROID_V9,HISTORICAL_ANDROID_V10,HISTORICAL_ANDROID_V11,newFeed]) {
    const response=await fetch(androidBase+'aurora-'+feed.versionCode+'.apk');
    assert.equal(response.status,200);
    const bytes=Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.byteLength,feed.size);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),feed.sha256);
  }
  const androidPage=page;
  await androidPage.goto(androidBase,{waitUntil:'domcontentloaded'});
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-migration-apk').href),androidBase+'aurora-12.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v11-apk').href),androidBase+'aurora-11.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v10-apk').href),androidBase+'aurora-10.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v9-apk').href),androidBase+'aurora-9.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v8-apk').href),androidBase+'aurora-8.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v7-apk').href),androidBase+'aurora-7.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v6-apk').href),androidBase+'aurora-6.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v5-apk').href),androidBase+'aurora-5.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v4-apk').href),androidBase+'aurora-4.apk');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v3-apk').href),androidBase+'aurora-3.apk');
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-release-version').textContent),/0\.1\.11 \(12\)/);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-same-signer-update').textContent),/misma firma.*sin desinstalar.*No se instala nada automáticamente/s);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-migration-warning').textContent),/0\.1\.2.*firma anterior incompatible.*desinstalar.*borrar tus datos locales/s);
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v8-source').href),'https://github.com/Leonisaurov/webrender-engine/commit/5902139103b4622c46996988feab89a173dfe72e');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v8-qualification').href),'https://github.com/Leonisaurov/webrender-engine/actions/runs/53210399614');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v9-source').href),'https://github.com/Leonisaurov/webrender-engine/commit/d1d0a2264bb9fedf81c98b17ad44050c89ba2a18');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v9-qualification').href),'https://github.com/Leonisaurov/webrender-engine/actions/runs/53227539991');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v10-source').href),'https://github.com/Leonisaurov/webrender-engine/commit/2362a7605e88aeafef2280b04dc6f931aa3fc829');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v10-qualification').href),'https://github.com/Leonisaurov/webrender-engine/actions/runs/53243388248');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v11-source').href),'https://github.com/Leonisaurov/webrender-engine/commit/d94a5a820694c4a92b7f176314f45f8746aef09a');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v11-qualification').href),'https://github.com/Leonisaurov/webrender-engine/actions/runs/53251448984');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v12-source').href),'https://github.com/Leonisaurov/webrender-engine/commit/80ee0f23be12dfe3b85ffadb4d27afa17e8c82c9');
  assert.equal(await androidPage.evaluate(()=>document.getElementById('android-v12-qualification').href),'https://github.com/Leonisaurov/webrender-engine/actions/runs/53271577716');
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-v12-notes').textContent),/inspector de DOM.*marcado.*atributos.*tema de página.*Canvas.*pruebas controladas.*migración firmada.*No se afirma/s);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-v12-limitation').textContent),/FileReader.*APIs JavaScript.*presupuesto de ejecución.*No se han ampliado.*validación general de APIs sigue pendiente/s);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-v11-notes').textContent),/casillas.*cuadrículas.*desplazamiento.*formularios.*pruebas controladas.*No se afirma/s);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-v10-notes').textContent),/parser.*índice.*menú contextual.*pruebas controladas.*no se afirma/s);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-v9-notes').textContent),/selectores.*fondos.*degradados.*diferencias rojo sobre blanco.*Enter.*pruebas controladas.*no se afirma/s);
  assert.match(await androidPage.evaluate(()=>document.getElementById('android-v8-notes').textContent),/foco.*lupa.*cursor.*POST.*pruebas controladas.*no pudo completarse.*no se afirma/s);
  console.log('ANDROID_SIGNER_COHORTS_SERVED_OK',legacyFeed.versionCode,HISTORICAL_ANDROID_V4.versionCode,HISTORICAL_ANDROID_V5.versionCode,HISTORICAL_ANDROID_V6.versionCode,HISTORICAL_ANDROID_V7.versionCode,HISTORICAL_ANDROID_V8.versionCode,HISTORICAL_ANDROID_V9.versionCode,HISTORICAL_ANDROID_V10.versionCode,HISTORICAL_ANDROID_V11.versionCode,newFeed.versionCode);

  await page.goto(base+'?doc='+encodeURIComponent('/webrender-engine/target/index.html'),{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
  assert.equal(await page.evaluate(()=>document.getElementById('android-download-link').href),base+'android/');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.currentUrl),base+'target/index.html');
  const pickerState=await page.evaluate(()=>{
    const picker=document.getElementById('demo-picker');
    return {value:picker.value, options:Array.from(picker.options, option => option.value)};
  });
  assert.equal(pickerState.value,'/webrender-engine/target/index.html');
  assert.equal(await page.evaluate(()=>document.getElementById('demo-picker').nextElementSibling?.getAttribute('href')),'playground.html');
  assert.ok(pickerState.options.includes('/webrender-engine/target/lua-grimorio.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target/lua-polyglot.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target/graphics-webgl.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target/media-test/index.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target-sites/cern.html'));
  for(const path of pickerState.options.filter(Boolean)){
    assert.equal((await fetch('http://127.0.0.1:18387'+path)).status,200,path);
  }
  // The demo HTML is not sufficient: its generated synthetic manifests and segments
  // must also be present at the repository Pages subpath.
  const mediaBase=base+'target/media-test/';
  const manifestPaths=['adaptive.mpd','master.m3u8','low.m3u8','high.m3u8'];
  for (const path of manifestPaths) {
    const response=await fetch(mediaBase+path);
    assert.equal(response.status,200,path);
    const body=await response.text();
    assert.ok(body.length>0,path);
    assert.match(body,path.endsWith('.mpd')?/<MPD\b/:/^#EXTM3U/);
  }
  const player=await (await fetch(mediaBase+'adaptive-player.js')).text();
  assert.ok(player.includes("/webrender-engine/target/media-test/"),'project-relative media base preserved');
  for (const path of ['clip.webm','clip.mp4','tone.wav','low-init.mp4','high-init.mp4',...['low','high'].flatMap(r=>[1,2,3].map(i=>r+'-'+i+'.m4s'))]) {
    const response=await fetch(mediaBase+path);
    assert.equal(response.status,200,path);
    assert.ok((await response.arrayBuffer()).byteLength>0,path);
  }
  console.log('PLAYGROUND_MEDIA_FIXTURE_ASSETS_OK');
  const beforeViewport=await page.evaluate(()=>JSON.stringify(window.__ENGINE__.viewport));
  const selectDemo=async value=>page.evaluate(value=>{
    const picker=document.getElementById('demo-picker');
    picker.value=value;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
  },value);
  await selectDemo('/webrender-engine/target/lua-grimorio.html');
  await page.waitForFunction(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes',null,{timeout:30000});
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__ENGINE__.viewport)),beforeViewport);
  assert.equal(await page.evaluate(()=>new URL(location.href).searchParams.get('doc')),'/webrender-engine/target/lua-grimorio.html');
  assert.equal(await page.evaluate(()=>document.getElementById('document-url').value),'/webrender-engine/target/lua-grimorio.html');
  const state=await page.evaluate(()=>{
    const e=window.__ENGINE__, button=e.document.getElementById('summon'), box=button._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
    const clientX=rect.left+(box.x+box.width/2)*rect.width*dpr/e.canvas.width,clientY=rect.top+(box.y+box.height/2)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX,clientY,button:0,buttons,bubbles:true}));
    return {text:e.document.getElementById('rune').textContent,count:e.document.getElementById('count').textContent,lua:!!e.luaRuntime,js:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts)};
  });
  console.log(JSON.stringify(state));
  assert.equal(state.text,'Luz de la luna');assert.equal(state.count,'Invocaciones: 1');assert.equal(state.lua,true);assert.equal(state.js,false);assert.deepEqual(state.errors,[]);
  await selectDemo('/webrender-engine/target/index.html');
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__?.currentUrl?.endsWith('/target/index.html') && !!window.__ENGINE__.document?.getElementById('navBurger'),null,{timeout:30000});
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__ENGINE__.viewport)),beforeViewport);
  console.log('DEMO_PICKER_SMOKE_OK', pickerState.options.length-1, 'documents');

  // Reference is opt-in and does not replace the rendering canvas.
  assert.equal(await page.evaluate(()=>document.getElementById('reference-frame').hidden),true);
  const mode=async name=>page.evaluate(name=>document.querySelector('[data-compare-mode="'+name+'"]').click(),name);
  await mode('wipe');
  await page.waitForFunction(()=>document.getElementById('reference-frame').contentDocument?.getElementById('navBurger')!==null && !!document.getElementById('reference-frame').contentDocument?.getElementById('navBurger'),null,{timeout:30000});
  const dims=await page.evaluate(()=>{
    const canvas=document.getElementById('document-canvas'),frame=document.getElementById('reference-frame');
    return {canvas:[canvas.clientWidth,canvas.clientHeight],frame:[frame.clientWidth,frame.clientHeight],inner:[frame.contentWindow.innerWidth,frame.contentWindow.innerHeight],clip:getComputedStyle(frame).clipPath};
  });
  assert.deepEqual(dims.canvas,dims.frame);
  assert.deepEqual(dims.canvas,dims.inner);
  assert.match(dims.clip,/50%/);
  const drag=await page.evaluate(()=>{
    const wrap=document.querySelector('.canvas-wrap').getBoundingClientRect(),handle=document.getElementById('comparison-divider').getBoundingClientRect();
    return {start:handle.left+handle.width/2,end:wrap.left+wrap.width*.25,y:handle.top+handle.height/2};
  });
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.start,y:drag.y});
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x:drag.start,y:drag.y,button:'left',buttons:1,clickCount:1});
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.end,y:drag.y,button:'left',buttons:1});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:drag.end,y:drag.y,button:'left',clickCount:1});
  assert.ok(Math.abs(Number(await page.evaluate(()=>document.getElementById('comparison-divider').getAttribute('aria-valuenow')))-25)<=2);
  await page.evaluate(()=>window.__ENGINE__.setRootScroll(0,120,{behavior:'instant'}));
  await page.waitForFunction(()=>Math.abs(document.getElementById('reference-frame').contentWindow.scrollY-window.__ENGINE__.rootScroll.y)<2,null,{timeout:10000});
  // Real wheel gestures on each visible half, rather than just setRootScroll.
  const wheelHalf=async (half,delta,staticSnapshot=false)=>{
    const state=await page.evaluate(half=>{
      const rect=document.getElementById('document-canvas').getBoundingClientRect();
      const x=rect.left+rect.width*(half==='aurora'?.12:.76),y=rect.top+Math.min(160,rect.height/3);
      return {x,y,before:window.__ENGINE__.rootScroll.y,hit:document.elementFromPoint(x,y)?.id};
    },half);
    assert.equal(state.hit,half==='aurora'||staticSnapshot?'document-canvas':'reference-frame');
    await page.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:state.x,y:state.y,deltaX:0,deltaY:delta});
    await page.waitForFunction(({before,delta})=>{
      const e=window.__ENGINE__,f=document.getElementById('reference-frame'),y=e.rootScroll.y;
      const ref=f.contentWindow.scrollY;
      const status=document.getElementById('comparison-scroll-status');
      return (delta<0?y<before-5:y>before+5) && Math.abs(y-ref)<2 && status.textContent.includes('Sincronizado') && status.textContent.includes('Aurora Y: '+Math.round(y)+' px') && status.textContent.includes('Referencia Y: '+Math.round(ref)+' px');
    },{before:state.before,delta},{timeout:15000});
  };
  await wheelHalf('aurora',110);
  await wheelHalf('reference',110);
  await wheelHalf('reference',-70);
  assert.match(await page.evaluate(()=>document.getElementById('comparison-scroll-status').textContent), /Entrada: Referencia/);
  console.log('BIDIRECTIONAL_NATIVE_WHEEL_OK');
  await mode('side');
  assert.ok(await page.evaluate(()=>document.getElementById('reference-frame').getBoundingClientRect().left>document.getElementById('document-canvas').getBoundingClientRect().right));
  await mode('reference');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.getElementById('document-canvas')).visibility),'hidden');
  await mode('aurora');
  assert.equal(await page.evaluate(()=>document.getElementById('reference-frame').hidden && !document.getElementById('reference-frame').hasAttribute('src')),true);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.getElementById('document-canvas')).visibility),'visible');
  console.log('VISUAL_COMPARISON_SMOKE_OK');
  // Both static Wikipedia variants have no executable child scripts, even
  // when the browser blocks sandboxed communication. Wheel over either visible
  // half is dispatched to the parent; exact document Y is compared directly.
  for(const file of ['wiki.html','wiki-raw.html']){
    await selectDemo('/webrender-engine/target-sites/'+file);
    await page.waitForFunction(file=>window.__ENGINE__?.ready && window.__ENGINE__?.currentUrl?.endsWith('/target-sites/'+file),file,{timeout:60000});
    await mode('wipe');
    await page.waitForFunction(()=>document.querySelector('.canvas-wrap').dataset.referenceLinked==='true' && document.getElementById('reference-frame').contentDocument?.body?.textContent?.length>100,null,{timeout:30000});
    const sandbox=await page.evaluate(()=>{
      const frame=document.getElementById('reference-frame');
      return {sandbox:frame.getAttribute('sandbox'),url:frame.src,accessible:!!frame.contentDocument};
    });
    assert.equal(sandbox.sandbox,'allow-same-origin');
    assert.equal(sandbox.accessible,true);
    assert.match(new URL(sandbox.url).pathname,/reference\/target-sites\/wiki(?:-raw)?\.html$/);
    assert.ok(new URL(sandbox.url).searchParams.get('aurora-preview'));
    await page.evaluate(()=>window.__ENGINE__.setRootScroll(0,0,{behavior:'instant'}));
    await page.waitForFunction(()=>Math.abs(document.getElementById('reference-frame').contentWindow.scrollY-window.__ENGINE__.rootScroll.y)<2,null,{timeout:12000});
    await wheelHalf('aurora',110,true);
    await wheelHalf('reference',110,true);
    await wheelHalf('reference',-70,true);
    assert.match(await page.evaluate(()=>document.getElementById('comparison-scroll-status').textContent), /Entrada: Referencia/);
    console.log('BIDIRECTIONAL_STATIC_WHEEL_OK',file);
    await mode('aurora');
  }


  // Actual canvas events: CSS cursor is projected onto the host cursor,
  // including recomputation after :hover, inheritance and reset on leave.
  await page.evaluate(async () => {
    await window.__ENGINE__.loadDocument('<body style="margin:0"><a id="link" href="#fixture" style="display:block;width:150px;height:36px">Link</a><button id="button" style="display:block;width:150px;height:36px">Button</button><div id="custom" style="width:150px;height:40px;cursor:grab"><span id="nested">Inherited</span></div><div id="hover" style="width:150px;height:40px">Hover</div><style>#hover:hover {cursor:crosshair}</style><div id="plain" style="width:150px;height:40px">Plain</div><input id="text" type="text"></body>', window.__ENGINE__.currentUrl);
  });
  const move = async id => page.evaluate(id => {
    const e=window.__ENGINE__, el=e.document.getElementById(id), b=el._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=e.dpr||1;
    const x=b.x+b.width/2-e.rootScroll.x,y=b.y+b.height/2-e.rootScroll.y;
    e.canvas.dispatchEvent(new MouseEvent('mousemove',{clientX:rect.left+x*rect.width*dpr/e.canvas.width,clientY:rect.top+y*rect.height*dpr/e.canvas.height,bubbles:true}));
    return getComputedStyle(e.canvas).cursor;
  },id);
  assert.equal(await move('link'),'pointer');
  assert.equal(await move('button'),'pointer');
  assert.equal(await move('custom'),'grab');
  await move('hover');
  await page.waitForFunction(()=>getComputedStyle(window.__ENGINE__.canvas).cursor==='crosshair',null,{timeout:10000});
  assert.equal(await move('text'),'text');
  assert.equal(await move('plain'),'auto');
  await page.evaluate(()=>window.__ENGINE__.canvas.dispatchEvent(new MouseEvent('mouseleave')));
  assert.equal(await page.evaluate(()=>getComputedStyle(window.__ENGINE__.canvas).cursor),'auto');
  console.log('CURSOR_SMOKE_OK');

  // Reproduce Martín's exact mobile viewport failure through real canvas events.
  await page.goto(base+'?doc=/webrender-engine/target/index.html%3Fstatic%3D1&vw=390&vh=844',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
  const click = async selector => page.evaluate(selector=>{
    const e=window.__ENGINE__, el=e.document.querySelector(selector), b=el._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=e.dpr||1;
    if(!b)throw Error('Missing layout box: '+selector);
    const x=b.x+b.width/2-e.rootScroll.x,y=b.y+Math.min(b.height/2,20)-e.rootScroll.y;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:rect.left+x*rect.width*dpr/e.canvas.width,clientY:rect.top+y*rect.height*dpr/e.canvas.height,button:0,buttons,bubbles:true}));
  },selector);
  await click('#navBurger');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('mainNav')._computedStyle?.get('display')==='block' && !!window.__ENGINE__.document.getElementById('dropdownTrigger')._primaryBox,null,{timeout:10000});
  await click('#dropdownTrigger');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('dropdownPanel')._computedStyle?.get('display')==='block',null,{timeout:10000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mainNav').classList.contains('mobile-open')),true);
  await click('.dropdown-item');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mainNav').classList.contains('mobile-open')),false);
  console.log('MOBILE_SOLUTIONS_SMOKE_OK');
  // The playground is the same Aurora bundle and existing DevTools.
  await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('rune')?.getAttribute('data-ready')==='yes',null,{timeout:40000});
  const lab=await page.evaluate(()=>({lua:!!window.__ENGINE__.luaRuntime,js:!!window.__ENGINE__.scriptRuntime,jsAllowed:window.__ENGINE__.pageScripting.javascript,console:document.getElementById('console-output').textContent,tabs:[...document.querySelectorAll('.tabs [data-tab]')].map(x=>x.dataset.tab)}));
  assert.equal(lab.lua,true);assert.equal(lab.js,false);assert.equal(lab.jsAllowed,false);assert.match(lab.console,/Grimorio listo/);assert.deepEqual(lab.tabs,['console','elements','styles']);
  async function verifyMultilineDiv(){
    const original=await page.evaluate(()=>window.__ENGINE__.document.getElementById('rune').textContent);
    await page.evaluate(()=>{
      const e=window.__ENGINE__,n=e.document.getElementById('rune'),b=n._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
      if(!e.inspectMode)document.getElementById('inspect-button').click();
      const x=r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y=r.top+(b.y+b.height/2-e.rootScroll.y)*r.height*d/e.canvas.height;
      e.canvas.dispatchEvent(new MouseEvent('click',{clientX:x,clientY:y,button:0,bubbles:true}));
      document.querySelector('[data-tab="elements"]').click();
    });
    await page.waitForFunction(()=>!!document.querySelector('#dom-tree [data-uid="'+window.__ENGINE__.document.getElementById('rune').uid+'"] .tree-text'),null,{timeout:5000});
    await page.evaluate(()=>{
      const row=document.querySelector('#dom-tree [data-uid="'+window.__ENGINE__.document.getElementById('rune').uid+'"]');
      row.querySelector('.tree-text').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
      const f=row.querySelector('.tree-inline-editor');f.setSelectionRange(0,0);
    });
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',modifiers:8,text:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
    await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',modifiers:8,windowsVirtualKeyCode:13});
    await page.waitForFunction(()=>document.querySelector('.tree-inline-editor')?.value.startsWith('\n'),null,{timeout:5000});
    const during=await page.evaluate(()=>{
      const f=document.querySelector('.tree-inline-editor'),r=f.closest('.tree-row'),end=r.querySelector('.tree-end-tag').getBoundingClientRect(),editor=f.getBoundingClientRect(),opening=r.querySelector('.tree-tag').getBoundingClientRect();
      return {expanded:r.classList.contains('multiline-edit'),ordered:opening.bottom<=editor.top+1&&editor.bottom<=end.top+2,bounded:editor.right<=r.getBoundingClientRect().right+1,height:editor.height>30};
    });
    assert.deepEqual(during,{expanded:true,ordered:true,bounded:true,height:true});
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('rune').textContent),'\n'+original);
    assert.equal(await page.evaluate(()=>{
      const row=document.querySelector('#dom-tree [data-uid="'+window.__ENGINE__.document.getElementById('rune').uid+'"]');
      return row.classList.contains('tree-multiline')&&row.querySelector('.tree-block-text').getBoundingClientRect().bottom<=row.querySelector('.tree-end-tag').getBoundingClientRect().top+2;
    }),true);
    await page.evaluate(value=>{
      const row=document.querySelector('#dom-tree [data-uid="'+window.__ENGINE__.document.getElementById('rune').uid+'"]');
      row.querySelector('.tree-text').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
      const f=row.querySelector('.tree-inline-editor');f.value=value;f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      if(window.__ENGINE__.inspectMode)document.getElementById('inspect-button').click();
      document.querySelector('[data-tab="console"]').click();
    },original);
  }
  // Narrow host viewport (not merely the guest preset): the overlay must
  // remain in the visual viewport and leave the prompt in the transcript.
  const desktopViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight,guestWidth:window.__ENGINE__.viewport.width,guestHeight:window.__ENGINE__.viewport.height}));
  try{
    await page.send('Emulation.setDeviceMetricsOverride',{width:414,height:896,deviceScaleFactor:1,mobile:false});
    await page.waitForFunction(()=>innerWidth===414&&window.__ENGINE__?.ready,null,{timeout:5000});
    await page.evaluate(()=>{
      document.querySelector('.panel').scrollIntoView({block:'center'});
      const field=document.getElementById('console-command');field.scrollIntoView({block:'nearest'});
      field.focus();field.value='math.';field.setSelectionRange(field.value.length,field.value.length);
      field.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.waitForFunction(()=>document.querySelectorAll('#console-completions [role=option]').length>3,null,{timeout:5000});
    const layout=await page.evaluate(()=>{
      const list=document.getElementById('console-completions').getBoundingClientRect(),field=document.getElementById('console-command').getBoundingClientRect(),actions=document.querySelector('.console-actions').getBoundingClientRect(),panel=document.querySelector('.panel').getBoundingClientRect();
      return {bounded:list.left>=0&&list.top>=0&&list.right<=innerWidth+1&&list.bottom<=innerHeight+1,
        near:Math.min(Math.abs(list.bottom-field.top),Math.abs(list.top-field.bottom))<34,
        controls:actions.right<=panel.right&&field.width>90};
    });
    assert.deepEqual(layout,{bounded:true,near:true,controls:true});
    const narrowExact=await page.evaluate(()=>{
      const f=document.getElementById('console-command'),l=document.getElementById('console-completions');
      const original=[...l.querySelectorAll('[role="option"]')].find(e=>e.textContent==='abs');
      for(const text of ['math.a','math.ab','math.abs']){
        f.value=text;f.setSelectionRange(text.length,text.length);f.dispatchEvent(new Event('input',{bubbles:true}));
        if(l.hidden||![...l.querySelectorAll('[role="option"]')].includes(original))return false;
      }
      return original.textContent==='abs'&&original.isConnected;
    });
    assert.equal(narrowExact,true);
    console.log('PLAYGROUND_NARROW_DEVTOOLS_POPUP_OK');
    await page.evaluate(()=>{const f=document.getElementById('console-command');f.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});
    await verifyMultilineDiv();
    console.log('PLAYGROUND_NARROW_MULTILINE_TREE_OK');
  }finally{
    await page.evaluate(()=>{const field=document.getElementById('console-command');field.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));field.value='';field.blur();});
    await page.send('Emulation.setDeviceMetricsOverride',{width:desktopViewport.width,height:desktopViewport.height,deviceScaleFactor:1,mobile:false});
    await page.waitForFunction(width=>innerWidth===width,desktopViewport.width,{timeout:5000});
    await page.evaluate(({guestWidth,guestHeight})=>{document.querySelector('.body').scrollTop=0;window.__auroraSetViewport(guestWidth,guestHeight);},desktopViewport);
  }
  await verifyMultilineDiv();
  console.log('PLAYGROUND_MULTILINE_TREE_OK');
  // The actual Grimorio example: text-only H1 is one authentic markup row;
  // author and UA declarations are directly editable in the live document.
  await page.evaluate(()=>{
    document.getElementById('inspect-button').click();
    const e=window.__ENGINE__,h=e.document.querySelector('h1'),b=h._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
    const x=r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y=r.top+(b.y+b.height/2-e.rootScroll.y)*r.height*d/e.canvas.height;
    e.canvas.dispatchEvent(new MouseEvent('click',{clientX:x,clientY:y,button:0,bubbles:true}));
  });
  await page.waitForFunction(()=>!document.getElementById('tab-styles').hidden,null,{timeout:5000});
  const grimorio=await page.evaluate(()=>{
    const engine=window.__ENGINE__,h=engine.document.querySelector('h1'),info=engine.getComputedStyleInfo(h);
    return {ua:info.rules.find(rule=>rule.origin==='ua'&&rule.selectorText.includes('h2'))?.editable,
      author:info.rules.find(rule=>rule.origin==='author'&&rule.declarations.some(d=>d.prop==='box-sizing'))?.editable,
      uaWeight:info.rules.find(rule=>rule.origin==='ua'&&rule.selectorText.includes('h2'))?.declarations.find(d=>d.prop==='font-weight')?.status};
  });
  assert.deepEqual(grimorio,{ua:true,author:true,uaWeight:'winning'});
  await page.evaluate(()=>{
    const field=Array.from(document.querySelectorAll('.rule[data-origin="ua"] input[aria-label="Editar font-weight"]'))[0];
    field.value='normal';field.dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.querySelector('h1')._computedStyle.get('font-weight')),'normal');
  await page.evaluate(()=>{
    const field=document.querySelector('.rule[data-origin="author"] input[aria-label="Editar box-sizing"]');
    field.value='content-box';field.dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.querySelector('h1')._computedStyle.get('box-sizing')),'content-box');
  await page.evaluate(()=>document.querySelector('[data-tab="elements"]').click());
  assert.match(await page.evaluate(()=>document.querySelector('#dom-tree .tree-row.selected').textContent),/<h1>Grimorio de runas<\/h1>/);
  assert.equal(await page.evaluate(()=>document.querySelector('#dom-tree .tree-row.selected + .tree-text-row')!==null),false);
  await page.evaluate(()=>{document.getElementById('inspect-button').click();document.querySelector('[data-tab="console"]').click();});
  await page.evaluate(()=>{
    document.getElementById('console-command').value='print("hola\\nhola")';
    document.getElementById('console-command-form').requestSubmit();
  });
  await page.waitForFunction(()=>[...document.querySelectorAll('#console-output .console-line')].some(line=>line.textContent.includes('hola\nhola')),null,{timeout:10000});
  const luaOutput=await page.evaluate(()=>[...document.querySelectorAll('#console-output .console-line')].slice(-2).map(line=>line.textContent));
  assert.match(luaOutput[0],/Lua > print/);
  assert.match(luaOutput[1],/hola\nhola$/);
  assert.equal(await page.evaluate(()=>document.getElementById('console-output').textContent.includes('Lua: ejecución completada')),false);
  console.log('PLAYGROUND_GRIMORIO_DEVTOOLS_POLISH_OK');
  await page.evaluate(()=>{
    const e=window.__ENGINE__,button=e.document.getElementById('summon'),b=button._primaryBox,rect=e.canvas.getBoundingClientRect(),dpr=e.dpr||1;
    const x=rect.left+(b.x+b.width/2-e.rootScroll.x)*rect.width*dpr/e.canvas.width,y=rect.top+(b.y+Math.min(b.height/2,18)-e.rootScroll.y)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));
  });
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('count').textContent==='Invocaciones: 1',null,{timeout:10000});
  await page.evaluate(()=>{
    const edits={html:'<main id="lab-outer"><section id="lab-middle"><div id="lab-inner"><h1 id="lab-result">Inicial</h1><p id="lab-para">Párrafo visible <em>anidado</em>.</p></div></section></main><script>document.getElementById("lab-result").textContent="JS ejecutado"</script>',css:'@property --measure { syntax: "<length>"; inherits: false; initial-value: 0px; } #lab-result { color: rgb(255, 0, 0); width: 200px; margin: 0 10px; --accent: red; --measure: red; } #lab-result { color: rgb(0, 128, 0) !important; margin-left: 12px; --accent: blue; } #lab-para { font-size: inherit; }',lua:'console_fixture = 41\ndocument:getElementById("lab-result").textContent = "Lua propio"\nprint("prueba de consola")'};
    for(const [key,value] of Object.entries(edits)){
      const input=document.getElementById('play-'+key);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document?.getElementById('lab-result')?.textContent==='Lua propio'&&document.getElementById('console-output').textContent.includes('prueba de consola'),null,{timeout:30000});
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.scriptRuntime),false);
  console.log('PLAYGROUND_EDIT_EXECUTE_LUA_OK');
  // Select a deeply nested rendered element from the canvas, then open the
  // Elements tab; all ancestor rows and the selected row must be revealed.
  await page.evaluate(()=>{
    document.getElementById('inspect-button').click();
    const e=window.__ENGINE__,b=e.document.getElementById('lab-result')._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
    const x=r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y=r.top+(b.y+b.height/2-e.rootScroll.y)*r.height*d/e.canvas.height;
    e.canvas.dispatchEvent(new MouseEvent('click',{clientX:x,clientY:y,button:0,bubbles:true}));
  });
  await page.waitForFunction(()=>!document.getElementById('tab-styles').hidden&&document.getElementById('styles-output').textContent.includes('lab-result'),null,{timeout:5000});
  await page.evaluate(()=>document.querySelector('[data-tab="elements"]').click());
  await page.waitForFunction(()=>document.querySelector('#dom-tree .tree-row.selected')?.textContent.includes('lab-result'),null,{timeout:5000});
  const inspected=await page.evaluate(()=>['lab-outer','lab-middle','lab-inner','lab-result'].map(id=>{
    const uid=window.__ENGINE__.document.getElementById(id).uid;
    return !!document.querySelector('#dom-tree [data-uid="'+uid+'"]');
  }));
  assert.deepEqual(inspected,[true,true,true,true]);
  await page.evaluate(()=>{document.getElementById('inspect-button').click();document.querySelector('[data-tab="console"]').click();});
  console.log('PLAYGROUND_INSPECT_REVEAL_OK');
  // Contents are actual Aurora DOM text, not the host page's text.
  await page.evaluate(()=>document.querySelector('[data-tab="elements"]').click());
  await page.waitForFunction(()=>document.querySelector('#dom-tree .tree-row.selected')?.textContent.includes('<h1 id="lab-result">Lua propio</h1>'),null,{timeout:5000});
  await page.evaluate(()=>{
    const uid=window.__ENGINE__.document.getElementById('lab-para').uid;
    document.querySelector('#dom-tree [data-uid="'+uid+'"]').click();
    document.querySelector('[data-tab="elements"]').click();
  });
  assert.match(await page.evaluate(()=>document.getElementById('dom-tree').textContent),/Párrafo visible/);
  assert.equal(await page.evaluate(()=>{
    const uid=window.__ENGINE__.document.getElementById('lab-para').uid;
    return document.querySelector('#dom-tree [data-closing-uid="'+uid+'"]')?.textContent==='</p>';
  }),true);
  await page.evaluate(()=>{
    const uid=window.__ENGINE__.document.getElementById('lab-result').uid;
    document.querySelector('#dom-tree [data-uid="'+uid+'"]').click();
  });
  await page.evaluate(()=>document.querySelector('[data-tab="styles"]').click());
  // Exact object identity, not selector spelling, is the dedup key.
  const ruleIdentity = await page.evaluate(()=>{
    const engine=window.__ENGINE__,el=engine.document.getElementById('lab-result');
    engine.getComputedStyleInfo(el);
    const used=el._usedRules.filter(entry=>entry.rule.selectorText==='#lab-result');
    const identities=new Set(used.map(entry=>entry.rule));
    const originalCount=el._usedRules.length;
    // Exercise repeated registrations deterministically even on runs where the
    // cascade happens to record only one entry per rule.
    el._usedRules.push(used[0],used[0]);
    try {
      const info=engine.getComputedStyleInfo(el).rules.filter(rule=>rule.selectorText==='#lab-result');
      return {raw:used.length,unique:identities.size,inspector:info.length,
        originalIndexes:info.every(rule=>el._usedRules[rule.ruleIndex].rule.selectorText==='#lab-result')};
    } finally {el._usedRules.length=originalCount;}
  });
  assert.equal(ruleIdentity.unique,2);
  assert.equal(ruleIdentity.inspector,2);
  assert.equal(ruleIdentity.originalIndexes,true);
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.rule-selector')].filter(node=>node.textContent==='#lab-result').length),2);
  console.log('PLAYGROUND_RULE_IDENTITY_DEDUP_OK', JSON.stringify(ruleIdentity));
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result')._computedStyle.get('font-weight')),'bold');
  const statuses=await page.evaluate(()=>{
    const e=window.__ENGINE__,el=e.document.getElementById('lab-result'),rules=e.getComputedStyleInfo(el).rules.filter(rule=>rule.selectorText==='#lab-result');
    return rules.map(rule=>Object.fromEntries(rule.declarations.map(d=>[d.prop,d.status])));
  });
  assert.deepEqual(statuses,[{color:'overridden',width:'winning',margin:'partial','--accent':'overridden','--measure':'invalid'},{color:'winning','margin-left':'winning','--accent':'winning'}]);
  assert.equal(await page.evaluate(()=>document.querySelector('.rule[data-origin="author"] .decl[data-cascade-status="overridden"] input[aria-label="Editar color"]')!==null),true);
  const inherited=await page.evaluate(()=>window.__ENGINE__.getComputedStyleInfo(window.__ENGINE__.document.getElementById('lab-para')).rules.find(r=>r.selectorText==='#lab-para').declarations[0].status);
  assert.equal(inherited,'inherited');
  console.log('PLAYGROUND_CASCADE_PROVENANCE_OK');
  const beforeEdit = await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result')._primaryBox.width);
  await page.evaluate(()=>{
    const input=[...document.querySelectorAll('.rule input')].find(node=>node.getAttribute('aria-label')==='Editar width');
    if(!input) throw Error('Missing live author rule editor');
    input.value='160px'; input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('lab-result')._primaryBox.width===160,null,{timeout:5000});
  assert.equal(beforeEdit,200);
  await page.evaluate(()=>{
    document.querySelector('[data-tab="elements"]').click();
    const uid=window.__ENGINE__.document.getElementById('lab-result').uid;
    document.querySelector('#dom-tree [data-uid="'+uid+'"]').click();
    document.querySelector('[data-tab="styles"]').click();
  });
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.rule input')].find(node=>node.getAttribute('aria-label')==='Editar width').value),'160px');
  await page.evaluate(()=>{
    if(document.querySelectorAll('form.decl-add:not([hidden])').length)throw Error('Obtrusive add forms were not hidden');
    document.querySelector('[aria-label="Añadir propiedad a element.style"]').click();
    const form=document.querySelector('.inline-rule .decl-add');
    if(form.hidden||document.activeElement!==form.querySelector('input'))throw Error('Rule add disclosure failed');
    document.querySelector('[aria-label="Nueva propiedad CSS"]').value='padding-left';
    document.querySelector('[aria-label="Nuevo valor CSS"]').value='12px';
    document.querySelector('[aria-label="Añadir declaración"]').click();
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result').style.getPropertyValue('padding-left')),'12px');
  await page.evaluate(()=>document.querySelector('[data-tab="console"]').click());
  const command = async (language,source)=>{
    await page.waitForFunction(()=>!document.getElementById('console-execute').disabled,null,{timeout:10000});
    await page.evaluate(({language,source})=>{
      const select=document.getElementById('console-language');
      if(select.value!==language){select.value=language;select.dispatchEvent(new Event('change'));}
      document.getElementById('console-command').value=source;
      document.getElementById('console-command-form').requestSubmit();
    },{language,source});
    await page.waitForFunction(()=>!document.getElementById('console-execute').disabled,null,{timeout:10000});
  };
  await command('lua','console_fixture + 1');
  await page.waitForFunction(()=>[...document.querySelectorAll('#console-output .console-line')].some(line=>/42$/.test(line.textContent)),null,{timeout:10000});
  await command('lua','error("devtools-lua-error")');
  await page.waitForFunction(()=>[...document.querySelectorAll('#console-output .console-line.error')].some(line=>line.textContent.includes('devtools-lua-error')),null,{timeout:10000});
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.scriptRuntime),false);
  const firstJs='document.getElementById("lab-result").textContent = "JS manual"; document.getElementById("console-output") === null';
  await page.evaluate(()=>{
    const lang=document.getElementById('console-language');lang.value='javascript';lang.dispatchEvent(new Event('change'));
    const field=document.getElementById('console-command');field.focus();field.value='console.lo';field.setSelectionRange(field.value.length,field.value.length);field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await new Promise(r=>setTimeout(r,250));
  assert.deepEqual(await page.evaluate(()=>({runtime:!!window.__ENGINE__.scriptRuntime,hidden:document.getElementById('console-completions').hidden,languageByRun:document.getElementById('console-language').parentElement.contains(document.getElementById('console-execute'))})),{runtime:false,hidden:true,languageByRun:true});
  const submitFirstJs=()=>page.evaluate(source=>{
    document.getElementById('console-command').value=source;
    document.getElementById('console-command-form').requestSubmit();
  },firstJs);
  await submitFirstJs();
  await page.waitForFunction(()=>document.getElementById('console-js-confirm').open,null,{timeout:5000});
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.scriptRuntime),false);
  await page.evaluate(()=>document.querySelector('#console-js-confirm button[value="cancel"]').click());
  await page.waitForFunction(()=>!document.getElementById('console-execute').disabled,null,{timeout:5000});
  assert.equal(await page.evaluate(()=>document.getElementById('console-command').value),firstJs);
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.scriptRuntime),false);
  await submitFirstJs();
  await page.waitForFunction(()=>document.getElementById('console-js-confirm').open,null,{timeout:5000});
  await page.evaluate(()=>document.querySelector('#console-js-confirm button[value="allow"]').click());
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('lab-result').textContent==='JS manual'&&document.getElementById('console-output').textContent.includes('true'),null,{timeout:10000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.pageScripting.javascript),false);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result').style.getPropertyValue('padding-left')),'12px');
  console.log('PLAYGROUND_MANUAL_JS_CONSENT_OK');
  console.log('PLAYGROUND_INTERACTIVE_DEVTOOLS_OK');
  // User-facing REPL prompt is a real sibling of outputs in the common scroller.
  assert.equal(await page.evaluate(()=>{
    const output=document.getElementById('console-output'), form=document.getElementById('console-command-form');
    return form.parentElement===output && form.previousElementSibling.id==='console-lines' &&
      getComputedStyle(form).position!=='fixed' && getComputedStyle(form).backgroundColor===getComputedStyle(output).backgroundColor;
  }),true);
  async function suggest(language,source,expected){
    await page.evaluate(({language,source})=>{
      const lang=document.getElementById('console-language');lang.value=language;lang.dispatchEvent(new Event('change'));
      const field=document.getElementById('console-command');field.focus();field.value=source;
      field.setSelectionRange(source.length,source.length);field.dispatchEvent(new Event('input',{bubbles:true}));
    },{language,source});
    await page.waitForFunction(expected=>[...document.querySelectorAll('#console-completions [role=option]')].some(e=>e.textContent===expected),expected,{timeout:6000});
    await page.evaluate(expected=>{
      const field=document.getElementById('console-command');
      const option=[...document.querySelectorAll('#console-completions [role=option]')].find(e=>e.textContent===expected);
      option.click();
      if(field.getAttribute('aria-expanded')!=='false')throw Error('Completion list did not close');
    },expected);
    assert.ok((await page.evaluate(()=>document.getElementById('console-command').value)).endsWith(expected));
  }
  // Popup must be viewport-bounded, non-flowing, anchored near the prompt.
  await page.evaluate(()=>{
    const lang=document.getElementById('console-language');lang.value='lua';lang.dispatchEvent(new Event('change'));
    const field=document.getElementById('console-command');field.focus();field.value='math.';field.setSelectionRange(field.value.length,field.value.length);field.dispatchEvent(new Event('input',{bubbles:true}));
    window.__popupBefore=document.getElementById('console-command-form').getBoundingClientRect().height;
  });
  await page.waitForFunction(()=>document.querySelectorAll('#console-completions [role=option]').length>2,null,{timeout:6000});
  const popup=await page.evaluate(()=>{
    const list=document.getElementById('console-completions'),field=document.getElementById('console-command'),r=list.getBoundingClientRect(),f=field.getBoundingClientRect();
    const selected=list.querySelector('[aria-selected="true"]');
    field.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    const second=list.querySelector('[aria-selected="true"]');
    const changed=selected!==second && field.getAttribute('aria-activedescendant')===second.id;
    const fixed=getComputedStyle(list).position==='fixed';
    const unchanged=Math.abs(document.getElementById('console-command-form').getBoundingClientRect().height-window.__popupBefore)<1;
    const bounded=r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;
    const anchored=Math.min(Math.abs(r.bottom-f.top),Math.abs(r.top-f.bottom))<34;
    field.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true}));
    return {fixed,unchanged,bounded,anchored,changed,accepted:list.hidden&&field.value==='math.'+second.textContent};
  });
  assert.deepEqual(popup,{fixed:true,unchanged:true,bounded:true,anchored:true,changed:true,accepted:true});
  console.log('PLAYGROUND_REPL_POPUP_LAYOUT_OK');
  await page.evaluate(()=>{
    const f=document.getElementById('console-command');f.focus();f.value='math.';f.setSelectionRange(f.value.length,f.value.length);f.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await page.waitForFunction(()=>document.querySelectorAll('#console-completions [data-completion]').length>2,null,{timeout:5000});
  const preservedHighlight=await page.evaluate(()=>{
    const f=document.getElementById('console-command'),l=document.getElementById('console-completions');
    f.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    const selected=l.querySelector('[aria-selected="true"]');
    f.value='math.a';f.setSelectionRange(f.value.length,f.value.length);f.dispatchEvent(new Event('input',{bubbles:true}));
    const preserved=l.querySelector('[aria-selected="true"]')===selected&&f.getAttribute('aria-activedescendant')===selected.id;
    selected.click();return preserved&&f.value==='math.'+selected.textContent&&l.hidden;
  });
  assert.equal(preservedHighlight,true);
  // Genuine character-by-character CDP input, including the fully typed name.
  // Mutation observation rejects hide/reopen even between sampled frames.
  await page.evaluate(()=>{
    const field=document.getElementById('console-command');field.focus();field.value='pr';field.setSelectionRange(2,2);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await page.waitForFunction(()=>[...document.querySelectorAll('#console-completions [role="option"]')].some(e=>e.textContent==='print'),null,{timeout:5000});
  await page.evaluate(()=>{
    const list=document.getElementById('console-completions'),field=document.getElementById('console-command');
    window.__completionProbe={node:[...list.querySelectorAll('[role="option"]')].find(e=>e.textContent==='print'),hidden:0,collapsed:0,logs:document.getElementById('console-lines').childElementCount};
    const probe=window.__completionProbe;
    probe.observer=new MutationObserver(records=>{for(const r of records){
      if(r.target===list&&r.attributeName==='hidden')probe.hidden++;
      if(r.target===field&&r.attributeName==='aria-expanded'&&r.oldValue==='true'&&field.getAttribute('aria-expanded')==='false')probe.collapsed++;
    }});
    probe.observer.observe(list,{attributes:true,attributeFilter:['hidden'],attributeOldValue:true});
    probe.observer.observe(field,{attributes:true,attributeFilter:['aria-expanded'],attributeOldValue:true});
  });
  for(const letter of ['i','n','t']){
    await page.send('Input.insertText',{text:letter});
    assert.equal(await page.evaluate(()=>{
      const l=document.getElementById('console-completions'),p=window.__completionProbe;
      return !l.hidden&&p.node.isConnected&&p.node===Array.from(l.querySelectorAll('[role="option"]')).find(e=>e.textContent==='print');
    }),true);
  }
  await new Promise(r=>setTimeout(r,150));
  const exact=await page.evaluate(()=>{
    const p=window.__completionProbe,l=document.getElementById('console-completions'),f=document.getElementById('console-command');
    p.observer.disconnect();
    return {value:f.value,hidden:p.hidden,collapsed:p.collapsed,stable:p.node.isConnected&&l.contains(p.node),
      selected:f.getAttribute('aria-activedescendant')===p.node.id,visible:!l.hidden};
  });
  assert.deepEqual(exact,{value:'print',hidden:0,collapsed:0,stable:true,selected:true,visible:true});
  await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter'});
  await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter'});
  assert.equal(await page.evaluate(()=>{
    const p=window.__completionProbe,f=document.getElementById('console-command');
    return f.value==='print'&&document.getElementById('console-completions').hidden&&document.getElementById('console-lines').childElementCount===p.logs;
  }),true);
  // Hold actual guest queries at an asynchronous gate to force stale ordering.
  // The original native completer still supplies every result.
  await page.evaluate(()=>{
    const e=window.__ENGINE__,original=e.completeConsole;
    window.__completionGate={original,calls:[],releases:[]};
    e.completeConsole=async function(...args){
      const g=window.__completionGate;g.calls.push([args[1].join('.'),args[2]]);
      await new Promise(resolve=>g.releases.push(resolve));
      return original.apply(this,args);
    };
  });
  const setCompletion=source=>page.evaluate(source=>{
    const field=document.getElementById('console-command');field.focus();field.value=source;field.setSelectionRange(source.length,source.length);field.dispatchEvent(new Event('input',{bubbles:true}));
  },source);
  await setCompletion('math.');
  await page.waitForFunction(()=>window.__completionGate.calls.length===1,null,{timeout:5000});
  await setCompletion('math.a');await setCompletion('math.ab');
  await new Promise(r=>setTimeout(r,130));
  assert.equal(await page.evaluate(()=>window.__completionGate.calls.length),1);
  await page.evaluate(()=>window.__completionGate.releases.shift()());
  await page.waitForFunction(()=>window.__completionGate.calls.length===2,null,{timeout:5000});
  assert.deepEqual(await page.evaluate(()=>window.__completionGate.calls),[['math',''],['math','ab']]);
  assert.equal(await page.evaluate(()=>document.getElementById('console-completions').hidden),true);
  await page.evaluate(()=>window.__completionGate.releases.shift()());
  await page.waitForFunction(()=>document.querySelector('[data-completion="abs"]')!==null,null,{timeout:5000});
  await setCompletion('math.abs');
  assert.equal(await page.evaluate(()=>!document.getElementById('console-completions').hidden&&document.querySelector('[data-completion="abs"]').getAttribute('aria-selected')==='true'),true);
  await page.waitForFunction(()=>window.__completionGate.calls.length===3,null,{timeout:5000});
  await page.evaluate(()=>{const f=document.getElementById('console-command');f.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.__completionGate.releases.shift()();});
  await new Promise(r=>setTimeout(r,130));
  assert.equal(await page.evaluate(()=>document.getElementById('console-completions').hidden),true);
  await page.evaluate(()=>{window.__ENGINE__.completeConsole=window.__completionGate.original;delete window.__completionGate;delete window.__completionProbe;});
  console.log('PLAYGROUND_REPL_STABLE_EXACT_COMPLETION_OK');
  for(const language of ['lua','javascript']){
    await page.evaluate(language=>{
      const l=document.getElementById('console-language');l.value=language;l.dispatchEvent(new Event('change'));
      const f=document.getElementById('console-command');f.focus();f.value='';f.setSelectionRange(0,0);f.dispatchEvent(new Event('input',{bubbles:true}));
    },language);
    for(const char of ['(','[','{'])await page.send('Input.insertText',{text:char});
    assert.deepEqual(await page.evaluate(()=>{
      const f=document.getElementById('console-command');return [f.value,f.selectionStart];
    }),['([{}])',3]);
    for(const char of ['}',']',')'])await page.send('Input.insertText',{text:char});
    assert.deepEqual(await page.evaluate(()=>{
      const f=document.getElementById('console-command');return [f.value,f.selectionStart];
    }),['([{}])',6]);
  }
  await page.evaluate(()=>{
    const l=document.getElementById('console-language');l.value='lua';l.dispatchEvent(new Event('change'));
    const f=document.getElementById('console-command');f.focus();f.value='print';f.setSelectionRange(5,5);f.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await page.send('Input.insertText',{text:'('});
  await page.send('Input.insertText',{text:'pr'});
  await page.waitForFunction(()=>!!document.querySelector('[data-completion="print"]'),null,{timeout:5000});
  await page.evaluate(()=>document.querySelector('[data-completion="print"]').click());
  assert.deepEqual(await page.evaluate(()=>{
    const f=document.getElementById('console-command');return [f.value,f.selectionStart];
  }),['print(print)',11]);
  console.log('PLAYGROUND_REPL_PAIR_NESTED_OK');
  for(const [language,source,keyword] of [['lua','local colored = 12; print("color") -- note','local'],['javascript','var colored = 12; console.log("color") // note','var']]){
    await page.evaluate(({language,source})=>{
      const l=document.getElementById('console-language');l.value=language;l.dispatchEvent(new Event('change'));
      const f=document.getElementById('console-command');f.focus();f.value=source;f.setSelectionRange(source.length,source.length);f.dispatchEvent(new Event('input',{bubbles:true}));
    },{language,source});
    const tokens=await page.evaluate(()=>{
      const h=document.querySelector('.console-draft-highlight');return {text:h.textContent,keyword:h.querySelector('.console-syntax-keyword')?.textContent,number:h.querySelector('.console-syntax-number')?.textContent,string:h.querySelector('.console-syntax-string')?.textContent,comment:!!h.querySelector('.console-syntax-comment')};
    });
    assert.deepEqual(tokens,{text:source,keyword,number:'12',string:'"color"',comment:true});
    await command(language,source);
    assert.equal(await page.evaluate(({source,keyword})=>{
      const log=[...document.querySelectorAll('.console-command-code')].find(e=>e.textContent===source);
      return log?.querySelector('.console-syntax-keyword')?.textContent===keyword&&!!log.querySelector('.console-syntax-comment');
    },{source,keyword}),true);
  }
  console.log('PLAYGROUND_REPL_SYNTAX_HIGHLIGHT_OK');
  await suggest('lua','console_fi','console_fixture');
  await suggest('lua','math.ab','abs');
  await suggest('lua','document:getElementBy','getElementById');
  await suggest('javascript','console.lo','log');
  await suggest('javascript','document.getElementBy','getElementById');
  // User-defined globals are discovered on the active realm. Arbitrary JS
  // proxies and getters are never reflected/walked. Lua table metatables are
  // not invoked by raw-key discovery.
  await command('javascript','var liveCompletionMarker = 123; var completionTraps = 0; var completionProbe = new Proxy({}, {ownKeys(){completionTraps++;return ["danger"]}}); Object.defineProperty(globalThis,"getterCompletionProbe",{get(){completionTraps++;return {}},configurable:true}); 0');
  await suggest('javascript','liveCompletionM','liveCompletionMarker');
  const safeJs=await page.evaluate(async()=>{
    const e=window.__ENGINE__;
    const keys=await e.completeConsole('javascript',[],'getterCompletion',true);
    const members=await e.completeConsole('javascript',['completionProbe'],'d',true);
    // A known built-in replaced by an accessor must be ignored, even if the
    // guest polluted Object.prototype.value.
    e.scriptRuntime.evalScript('var prevMath=Math; Object.defineProperty(globalThis,"Math",{get(){completionTraps++;return prevMath},configurable:true}); Object.defineProperty(Object.prototype,"value",{get(){completionTraps++;return prevMath},configurable:true}); 0');
    const replaced=await e.completeConsole('javascript',['Math'],'a',true);
    e.scriptRuntime.evalScript('delete Object.prototype.value; Object.defineProperty(globalThis,"Math",{value:prevMath,writable:true,configurable:true}); 0');
    return {keys,members,replaced,traps:e.scriptRuntime.evalScript('completionTraps')};
  });
  assert.deepEqual(safeJs,{keys:['getterCompletionProbe'],members:[],replaced:[],traps:0});
  await command('lua','completion_hits = 0; completion_table = setmetatable({alpha=1},{__index=function() completion_hits=completion_hits+1 end,__pairs=function() completion_hits=completion_hits+1 end})');
  const safeLua=await page.evaluate(async()=>window.__ENGINE__.completeConsole('lua',['completion_table'],'a'));
  assert.deepEqual(safeLua,['alpha']);
  await command('lua','print("Completion traps:",completion_hits)');
  await page.waitForFunction(()=>document.getElementById('console-lines').textContent.includes('Completion traps:')&&[...document.querySelectorAll('#console-lines .console-line')].some(x=>/Completion traps:.*0$/.test(x.textContent)&&!x.textContent.includes("Lua >")),null,{timeout:5000});
  await page.evaluate(()=>{
    const field=document.getElementById('console-command');field.value='';field.focus();
    field.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>document.getElementById('console-command').value),'print("Completion traps:",completion_hits)');
  console.log('PLAYGROUND_REPL_COMPLETION_OK');

  // Direct live markup and CSS interactions in the same custom document.
  await page.evaluate(()=>{document.querySelector('[data-tab="elements"]').click();});
  const h1row=()=>page.evaluate(()=>document.querySelector('#dom-tree [data-uid="'+window.__ENGINE__.document.getElementById('lab-result').uid+'"]')?.textContent);
  assert.match(await h1row(),/JS manual/);
  await page.evaluate(()=>{
    const uid=window.__ENGINE__.document.getElementById('lab-result').uid,row=document.querySelector('#dom-tree [data-uid="'+uid+'"]');
    row.querySelector('.tree-text').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const field=row.querySelector('.tree-inline-editor');
    field.value='a';field.dispatchEvent(new Event('input',{bubbles:true}));
    const small=field.getBoundingClientRect().width;
    field.value='Un texto de prueba que crece y se ajusta a la fila. '.repeat(12);field.dispatchEvent(new Event('input',{bubbles:true}));
    const large=field.getBoundingClientRect(),closing=[...row.querySelectorAll('.tree-tag')].at(-1).getBoundingClientRect();
    if(large.width<=small||large.height<=20||closing.right>row.getBoundingClientRect().right+1)throw Error('Text editor failed to grow within markup row '+JSON.stringify({small,large:large.toJSON(),closing:closing.toJSON()}));
    field.value='Edición viva';field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result').textContent),'Edición viva');
  assert.match(await h1row(),/Edición viva/);
  await page.evaluate(()=>{
    const uid=window.__ENGINE__.document.getElementById('lab-result').uid,row=document.querySelector('#dom-tree [data-uid="'+uid+'"]');
    row.querySelector('[data-attribute="id"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const field=row.querySelector('.tree-inline-editor');
    if(field.getBoundingClientRect().width>180||field.value!=='id="lab-result"')throw Error('Attribute edit is not token-sized or complete');
    field.value='id="renamed-title"';field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('renamed-title').textContent),'Edición viva');
  const fullAttr=await page.evaluate(()=>{
    const engine=window.__ENGINE__,el=engine.document.getElementById('renamed-title'),uid=el.uid;
    const edit=(name,value)=>{
      const row=document.querySelector('#dom-tree [data-uid="'+uid+'"]');
      row.querySelector('[data-attribute="'+name+'"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
      const f=row.querySelector('.tree-inline-editor');f.value=value;f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    };
    edit('id','data-probe="a &amp; b"');
    const renamed=!el.hasAttribute('id')&&el.getAttribute('data-probe')==='a & b';
    edit('data-probe','onclick="window.__badAttribute=true"');
    const rejected=el.getAttribute('data-probe')==='a & b'&&!el.hasAttribute('onclick');
    edit('data-probe','data-ready');
    const boolean=el.getAttribute('data-ready')===''&&!el.hasAttribute('data-probe');
    edit('data-ready','id="renamed-title"');
    return {renamed,rejected,boolean,restored:el.getAttribute('id')==='renamed-title'&&!el.hasAttribute('data-ready')};
  });
  assert.deepEqual(fullAttr,{renamed:true,rejected:true,boolean:true,restored:true});
  console.log('PLAYGROUND_WHOLE_ATTRIBUTE_EDIT_OK');
  await page.evaluate(()=>{
    const uid=window.__ENGINE__.document.getElementById('renamed-title').uid,row=document.querySelector('#dom-tree [data-uid="'+uid+'"]');
    row.querySelector('[data-attribute="id"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const field=row.querySelector('.tree-inline-editor');field.value='id="lab-result"';field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    document.querySelector('[data-tab="styles"]').click();
  });
  assert.equal(await page.evaluate(()=>document.getElementById('computed-styles').open),false);
  await page.evaluate(()=>{
    const el=window.__ENGINE__.document.getElementById('lab-result');el.setAttribute('data-removable','true');
    document.querySelector('[data-tab="elements"]').click();
  });
  await page.waitForFunction(()=>document.querySelector('#dom-tree [data-attribute="data-removable"]')!==null,null,{timeout:5000});
  await page.evaluate(()=>{
    const t=document.querySelector('#dom-tree [data-attribute="data-removable"]'),row=t.closest('.tree-row');t.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const f=row.querySelector('.tree-inline-editor');f.value='';f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    document.querySelector('[data-tab="styles"]').click();
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result').hasAttribute('data-removable')),false);
  await page.evaluate(()=>{
    document.querySelector('#computed-styles summary').click();
    const form=[...document.querySelectorAll('form.decl-add')].find(e=>e.getAttribute('aria-label')==='Añadir CSS a #lab-result');
    if(!form.hidden||!form.closest('.rule').querySelector('.rule-head .rule-sheet[title]'))throw Error('Rule source or compact add missing');
    form.closest('.rule').querySelector('.rule-add-toggle').click();
    if(form.hidden)throw Error('Rule add did not expand');
    form.querySelector('input[aria-label^="Nueva propiedad"]').value='padding-right';form.querySelector('input[aria-label^="Nuevo valor"]').value='8px';
    form.requestSubmit();
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.getComputedStyleInfo(window.__ENGINE__.document.getElementById('lab-result')).rules.find(r=>r.selectorText==='#lab-result').declarations.some(d=>d.prop==='padding-right'&&d.value==='8px')),true);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result')._computedStyle.get('padding-right')),'8px');
  assert.equal(await page.evaluate(()=>document.getElementById('computed-styles').open),true);
  await page.evaluate(()=>{
    const form=document.querySelector('.rule[data-origin="ua"] form.decl-add');
    form.closest('.rule').querySelector('.rule-add-toggle').click();
    form.querySelector('input[aria-label^="Nueva propiedad"]').value='font-style';form.querySelector('input[aria-label^="Nuevo valor"]').value='italic';form.requestSubmit();
  });
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result')._computedStyle.get('font-style')),'italic');
  console.log('PLAYGROUND_CSS_ADD_RULE_OK');

  const menuAction=async(id,label)=>page.evaluate(({id,label})=>{
    const uid=window.__ENGINE__.document.getElementById(id).uid,row=document.querySelector('#dom-tree [data-uid="'+uid+'"]');
    row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:420,clientY:300}));
    const button=[...document.querySelectorAll('.tree-context-menu button')].find(e=>e.textContent===label);
    if(!button||button.disabled)throw Error('Action unavailable '+label);button.click();
  },{id,label});
  const applyMarkup=async(markup)=>page.evaluate(markup=>{
    const dialogs=[...document.querySelectorAll('.tree-editor-dialog')],dialog=dialogs.find(d=>d.open);
    if(dialogs.length!==1||!dialog)throw Error('Stale or missing active inspector dialog');
    dialog.querySelector('textarea').value=markup;const form=dialog.querySelector('form');form.requestSubmit();
    if(!dialog.open){
      if(dialog.isConnected)throw Error('Closed dialog retained in live DOM');
      const children=window.__ENGINE__.document.getElementById('lab-result')?.children.length;
      form.requestSubmit(); // A stale form cannot mutate an already-closed target.
      if(window.__ENGINE__.document.getElementById('lab-result')?.children.length!==children)throw Error('Detached inspector form reapplied');
    }
  },markup);
  await page.evaluate(()=>document.querySelector('[data-tab="elements"]').click());
  await menuAction('lab-result','Editar HTML interior');
  await applyMarkup('<em id="menu-child">HTML editado</em>');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('menu-child').textContent),'HTML editado');
  await menuAction('lab-result','Añadir nodo hijo…');
  await applyMarkup('<span id="menu-added">Nuevo</span>');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('menu-added').textContent),'Nuevo');
  await menuAction('menu-added','Duplicar nodo');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result').children.filter(e=>e.id==='menu-added').length),2);
  await menuAction('menu-added','Eliminar nodo');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('lab-result').children.filter(e=>e.id==='menu-added').length),1);
  await menuAction('lab-result','Editar HTML interior');
  await applyMarkup('<script>window.__badInspectorExecution = true</script>');
  assert.equal(await page.evaluate(()=>document.querySelector('.tree-editor-dialog').open),true);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('menu-child').textContent),'HTML editado');
  await page.evaluate(()=>document.querySelector('.tree-editor-dialog button[type="button"]').click());
  await page.evaluate(()=>{const lang=document.getElementById('console-language');lang.value='javascript';lang.dispatchEvent(new Event('change'));});
  await menuAction('lab-result','Usar en consola');
  await page.waitForFunction(()=>document.getElementById('console-command').value==='$0',null,{timeout:5000});
  await command('javascript','$0.id');
  await page.waitForFunction(()=>[...document.querySelectorAll('#console-lines .console-line')].some(e=>/lab-result$/.test(e.textContent)),null,{timeout:5000});
  await page.evaluate(()=>{document.querySelector('[data-tab="elements"]').click();const lang=document.getElementById('console-language');lang.value='lua';lang.dispatchEvent(new Event('change'));});
  await menuAction('lab-result','Usar en consola');
  await page.waitForFunction(()=>document.getElementById('console-command').value==='selectedElement',null,{timeout:5000});
  await command('lua','selectedElement.id');
  await page.waitForFunction(()=>[...document.querySelectorAll('#console-lines .console-line')].some(e=>/lab-result$/.test(e.textContent)),null,{timeout:5000});
  console.log('PLAYGROUND_LIVE_DOM_MENU_OK');

  // A real editor with independent language states, syntax styles and line numbers.
  await page.waitForFunction(()=>!!document.querySelector('#play-code-editor .cm-lineNumbers') && !!document.querySelector('#play-code-editor .cm-content'),null,{timeout:10000});
  assert.equal(await page.evaluate(()=>document.getElementById('play-run').closest('#play-editor')!==null),true);
  await page.evaluate(()=>window.__auroraSetViewport(1440,900));
  await page.waitForFunction(()=>{const s=document.getElementById('stage'),c=document.getElementById('document-canvas').getBoundingClientRect();return window.__ENGINE__.viewport.width===1440 && c.width<=s.clientWidth && c.height<=s.clientHeight && s.scrollWidth<=s.clientWidth+1 && s.scrollHeight<=s.clientHeight+1;},null,{timeout:10000});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollHeight<=document.documentElement.clientHeight+1),true);
  await page.evaluate(()=>document.getElementById('play-fit').click());
  assert.equal(await page.evaluate(()=>document.querySelector('#play-code-editor .cm-lineWrapping')!==null),true);
  await page.evaluate(()=>{
    document.getElementById('play-tab-lua').click();
    const field=document.getElementById('play-lua');field.value='docu';field.dispatchEvent(new Event('input',{bubbles:true}));
    const ed=document.querySelector('#play-code-editor .cm-content');ed.focus();
  });
  await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End'});
  await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End'});
  await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',modifiers:2});
  await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',modifiers:2});
  await page.waitForFunction(()=>document.querySelector('.cm-tooltip-autocomplete')?.textContent.includes('document'),null,{timeout:10000});
  await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
  await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'});
  console.log('PLAYGROUND_EDITOR_FIT_COMPLETION_OK');
  // Example loader populates real multiline code in every language.
  await page.evaluate(()=>{
    window.confirm=()=>true;document.getElementById('play-example').value='counter';document.getElementById('play-load-example').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('value')?.textContent==='0' && !document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.ok(await page.evaluate(()=>['html','css','lua'].every(lang=>document.getElementById('play-'+lang).value.split('\n').length>5)));
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.scriptRuntime),false);
  await page.evaluate(()=>{
    const l=document.getElementById('console-language');l.value='javascript';l.dispatchEvent(new Event('change'));
    document.getElementById('console-command').value='1+1';document.getElementById('console-command-form').requestSubmit();
  });
  await page.waitForFunction(()=>document.getElementById('console-js-confirm').open,null,{timeout:5000});
  await page.evaluate(()=>document.querySelector('#console-js-confirm button[value="cancel"]').click());
  await page.waitForFunction(()=>!document.getElementById('console-execute').disabled,null,{timeout:5000});
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.scriptRuntime),false);
  console.log('PLAYGROUND_JS_CONSENT_RESET_OK');
  console.log('PLAYGROUND_MULTILINE_EXAMPLES_OK');
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');field.value='error("prueba-error-lua")';field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>document.getElementById('console-output').textContent.includes('prueba-error-lua'),null,{timeout:30000});
  assert.equal(await page.evaluate(()=>document.querySelector('.play-console-error-details')?.open),false);
  assert.match(await page.evaluate(()=>document.querySelector('.play-console-line-link')?.textContent),/lua:1/);
  assert.match(await page.evaluate(()=>document.querySelector('.play-console-error-message')?.textContent),/prueba-error-lua/);
  // Real nested anonymous callback error on line five of the Lua editor.
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');
    field.value=['local label = "Total"','local value = 1','document:getElementById("plus"):addEventListener("click", function()','  (function()','    print(label + value)','  end)()','end)'].join('\n');
    field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.evaluate(()=>{
    const e=window.__ENGINE__,button=e.document.getElementById('plus'),box=button._primaryBox,rect=e.canvas.getBoundingClientRect(),dpr=e.dpr||1;
    const x=rect.left+(box.x+box.width/2-e.rootScroll.x)*rect.width*dpr/e.canvas.width,y=rect.top+(box.y+Math.min(box.height/2,18)-e.rootScroll.y)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));
  });
  await page.waitForFunction(()=>document.querySelector('.play-console-error-message')?.textContent.includes("attempt to add a 'string' with a 'number'"),null,{timeout:10000});
  assert.equal(await page.evaluate(()=>document.querySelector('.play-console-line-link')?.textContent),'lua:5');
  assert.equal(await page.evaluate(()=>document.querySelector('.play-console-error-message')?.textContent),"lua:5: attempt to add a 'string' with a 'number'");
  assert.equal(await page.evaluate(()=>document.querySelector('.play-console-error-head strong')?.textContent),'[lua:event:click]');
  const frames=await page.evaluate(()=>Array.from(document.querySelectorAll('.play-console-trace-frame'),node=>node.textContent));
  assert.ok(frames.some(frame=>frame.startsWith('lua:5:')),JSON.stringify(frames));
  assert.ok(frames.some(frame=>frame.startsWith('lua:6:')),JSON.stringify(frames));
  assert.ok(frames.every(frame=>!frame.includes('playground.html')&&!frame.includes('withVmCall')),JSON.stringify(frames));
  assert.equal(await page.evaluate(()=>document.querySelector('.play-console-error-details')?.open),false);
  assert.match(await page.evaluate(()=>document.querySelector('.play-console-error-details pre')?.textContent),/stack traceback:/);
  await page.evaluate(()=>document.querySelector('.play-console-line-link').click());
  assert.equal(await page.evaluate(()=>document.getElementById('play-tab-lua').getAttribute('aria-selected')),'true');
  console.log('PLAYGROUND_READABLE_LUA_ERRORS_OK');
  console.log('PLAYGROUND_ERROR_CONSOLE_OK');
  // The actual Lua game: manual production, combo, upgrade, passive income and save.
  await page.evaluate(()=>{
    window.confirm=()=>true;document.getElementById('play-example').value='clavopolis';document.getElementById('play-load-example').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('stock')?.textContent==='0' && !document.getElementById('play-run').disabled,null,{timeout:30000});
  const gameClick=async id=>page.evaluate(id=>{
    const e=window.__ENGINE__,button=e.document.getElementById(id),box=button._primaryBox,rect=e.canvas.getBoundingClientRect(),dpr=e.dpr||1;
    const x=rect.left+(box.x+box.width/2-e.rootScroll.x)*rect.width*dpr/e.canvas.width,y=rect.top+(box.y+Math.min(box.height/2,18)-e.rootScroll.y)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));
  },id);
  // Each swing has a genuine delay and a possible miss. Seed the guest RNG
  // in the test document, not the shipped example, for reproducible exercise.
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');
    field.value='math.randomseed(42)\n'+field.value;
    field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:5000});
  const stat=async id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id).textContent,id);
  const swing=async()=>{
    await page.waitForFunction(()=>Number(window.__ENGINE__.document.getElementById('stamina-label').textContent.split(' / ')[0])>=9,null,{timeout:10000});
    await gameClick('strike');
    await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:4000});
    // Completion is a DOM event, while geometry is committed by Aurora on a
    // later frame. Observe the settled renderer, not the penultimate feed pose.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100)))));
    // Actual rendered rectangles agree: even the final slot must lie on wood.
    const onWood=await page.evaluate(()=>{
      const d=window.__ENGINE__.document,b=d.getElementById('board')._primaryBox,n=d.getElementById('nail')._primaryBox,x=n.x+n.width/2;
      return {left:b.x,right:b.x+b.width,x};
    });
    assert.ok(onWood.x>onWood.left+5&&onWood.x<onWood.right-5,JSON.stringify(onWood));
  };
  // Observe actual Lua-driven poses, not merely the resulting score.
  const beforePose=await page.evaluate(()=>window.__ENGINE__.document.getElementById('hammer').getAttribute('style'));
  await gameClick('strike');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='down',null,{timeout:4000});
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='impact',null,{timeout:4000});
  const impactPose=await page.evaluate(()=>window.__ENGINE__.document.getElementById('hammer').getAttribute('style'));
  assert.notEqual(beforePose,impactPose);
  assert.match(impactPose,/rotate\(-90deg\)/);
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:4000});
  let successes=(await stat('feedback')).includes('Fallaste')?0:1, misses=1-successes;
  for(let i=0;i<30&&Number(await stat('stock'))===0;i++){
    await swing();
    if((await stat('feedback')).includes('Fallaste'))misses++;
    else successes++;
  }
  assert.equal(Number(await stat('stock')),1,'A fully driven nail earns one nail');
  assert.match(await stat('board-label'),/CLAVO 2 \/ 3/);
  assert.match(await page.evaluate(()=>window.__ENGINE__.document.getElementById('board-mark-1').getAttribute('style')),/display:block/);
  assert.equal(successes>=5,true,'A first nail takes five or more successful strokes when fatigued');
  assert.ok(misses>=1,'Seeded game exercised a miss');
  for(let i=0;i<160&&Number(await stat('stock'))<4;i++)await swing();
  assert.ok(Number(await stat('stock'))>=4);
  // The first project is assembled from six finished nails, not just taps.
  for(let i=0;i<160&&Number((await stat('lifetime')).split(' ')[0])<6;i++)await swing();
  assert.ok(Number((await stat('lifetime')).split(' ')[0])>=6);
  assert.match(await stat('project-completed'),/1 de 20/);
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('project-title').textContent==='Casita de pájaros',null,{timeout:5000});
  assert.match(await stat('project-part'),/Suelo/);
  console.log('PLAYGROUND_CLAVOPOLIS_CONSTRUCTION_OK');
  // All new designs exist, and campaign cannot finish at the former 338 nail mark.
  assert.equal(await page.evaluate(()=>document.getElementById('play-lua').value.includes('Palacio de Clavópolis')),true);
  assert.ok((await stat('project-completed')).includes('20'));

  await gameClick('buy-hammer');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('power').textContent==='22',null,{timeout:10000});
  // Restore and verify the changed game save; full game continues to use Lua.
  await page.evaluate(()=>document.getElementById('play-run').click());
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('power')?.textContent==='22' && !document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.consoleEntries.filter(e=>e.level==='error').length),0);
  console.log('PLAYGROUND_CLAVOPOLIS_OK');
  // Exercise hiring and whole-crew training prices against the actual Lua shop.
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');
    field.value='window.localStorage:setItem("aurora-clavopolis-v3","5000,100,0,1,5,0,0,0,0,100,0,0,0,3,0,0")\n'+field.value;
    field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('helper-info')?.textContent.startsWith('5 contratados') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.equal(await stat('helper-price'),Math.round(18*1.86**5)+' clavos');
  assert.equal(await stat('training-price'),'112 clavos');
  await gameClick('buy-helper');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('helper-info').textContent.startsWith('6 contratados'),null,{timeout:5000});
  assert.equal(await stat('helper-price'),Math.round(18*1.86**6)+' clavos');
  assert.equal(await stat('training-price'),'130 clavos');
  await gameClick('buy-training');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('training-info').textContent.startsWith('Nivel 1'),null,{timeout:5000});
  assert.equal(await stat('training-price'),'234 clavos');
  console.log('PLAYGROUND_CLAVOPOLIS_CREW_COST_OK');
  // The previous uncontrolled wall-clock ratio was not reproducible: the
  // exact same game source on two independently staged branches measured
  // 577.79/584.23ms and 615.49/562.25ms with a trained crew running. Separate
  // gameplay cadence from worker render/save and host timer-delivery delay.
  // Use a fresh deterministic non-completing stroke fixture, with precision
  // maxed and no workers, while retaining the real speed purchase sequence.
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');
    const body=field.value.replace(/^window\.localStorage:setItem[^\n]*\n/,'');
    field.value='window.localStorage:setItem("aurora-clavopolis-v3","5000,100,0,0,0,0,20,0,0,100,0,0,0,3,0,0,0,0,0")\n'+body;
    field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document?.getElementById('accuracy')?.textContent==='100%'&&window.__ENGINE__.document?.getElementById('worker-count')?.textContent==='Sin contratar'&&!document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.equal(await stat('depth-progress'),'0 / 100');assert.equal(await stat('power'),'20');
  const timedSwing=async()=>{
    await page.waitForFunction(()=>Number(window.__ENGINE__.document.getElementById('stamina-label').textContent.split(' / ')[0])>=9,null,{timeout:10000});
    const start=performance.now();
    await gameClick('strike');
    await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:4000});
    return performance.now()-start;
  };
  // Observe the real engine scheduler, not an edited game or simulated timer.
  // Each native Lua timeout is still delivered through its original callback.
  const tracedSwing=async(expectedDelays)=>{
    await page.evaluate(()=>{
      const e=window.__ENGINE__;
      const original=e.scheduleTimeout,trace=[];
      e.__cadenceTrace={original,trace,hadOwn:Object.prototype.hasOwnProperty.call(e,'scheduleTimeout')};
      e.scheduleTimeout=function(fn,delay){
        const node=e.document.getElementById('strike'),phase=node?.getAttribute('data-swing');
        if(!['windup','down','impact','return'].includes(phase))return original.call(this,fn,delay);
        const row={phase,delay,scheduled:performance.now(),fired:null,finished:null,endPhase:null};
        trace.push(row);
        return original.call(this,()=>{
          row.fired=performance.now();
          try{return fn();}
          finally{row.finished=performance.now();row.endPhase=node.getAttribute('data-swing');}
        },delay);
      };
    });
    try{
      const wallMs=await timedSwing();
      const trace=await page.evaluate(()=>window.__ENGINE__.__cadenceTrace.trace);
      assert.deepEqual(trace.map(x=>x.delay),expectedDelays,'Actual native timeout delays for one stroke');
      assert.deepEqual(trace.map(x=>x.phase),['windup','windup','down','down','down','down','impact','return','return','return']);
      assert.deepEqual(trace.map(x=>x.endPhase),['windup','down','down','down','down','impact','return','return','return','idle']);
      assert.ok(trace.every(x=>Number.isFinite(x.fired)&&Number.isFinite(x.finished)&&x.fired>=x.scheduled&&x.finished>=x.fired),'All real native callbacks were delivered once and completed');
      const programmedMs=trace.reduce((sum,x)=>sum+x.delay,0);
      const deliveryLatenessMs=trace.reduce((sum,x)=>sum+Math.max(0,x.fired-x.scheduled-x.delay),0);
      const observedSpanMs=trace.at(-1).finished-trace[0].scheduled;
      const lagAdjustedDiagnosticMs=observedSpanMs-deliveryLatenessMs;
      // Raw wall-clock and observed span are reported as measurements. The
      // diagnostic subtracts only observed timer-delivery lag, and is not
      // claimed to be end-to-end performance or used as a manufactured pass.
      return {wallMs,programmedMs,observedSpanMs,deliveryLatenessMs,lagAdjustedDiagnosticMs,delays:trace.map(x=>x.delay),callbackCount:trace.length};
    }finally{
      await page.evaluate(()=>{const e=window.__ENGINE__,t=e.__cadenceTrace;if(t){if(t.hadOwn)e.scheduleTimeout=t.original;else delete e.scheduleTimeout;delete e.__cadenceTrace;}});
    }
  };
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:5000});
  const baseSwing=await tracedSwing([45,45,42,42,42,42,100,45,45,45]);
  assert.equal(await stat('depth-progress'),'20 / 100');
  for(let i=1;i<=6;i++){
    assert.equal(await stat('speed-price'),Math.round(8*2.1**(i-1))+' clavos');
    await gameClick('buy-speed');
    await page.waitForFunction(i=>window.__ENGINE__.document.getElementById('speed-info').textContent.startsWith('Nivel '+i+' ·'),i,{timeout:5000});
  }
  const fastSwing=await tracedSwing([26,26,24,24,24,24,58,26,26,26]);
  assert.equal(await stat('depth-progress'),'40 / 100','Both comparison strokes were non-completing hits');
  assert.equal(baseSwing.programmedMs,493);assert.equal(fastSwing.programmedMs,284);
  assert.ok(fastSwing.programmedMs<baseSwing.programmedMs*0.9);
  console.log('PLAYGROUND_CLAVOPOLIS_CADENCE_OK',JSON.stringify({baseSwing,fastSwing,rawWallRatio:fastSwing.wallMs/baseSwing.wallMs}));

  // An uninterrupted burst spends stamina even at high cadence, but a rest
  // refills it. Observe the actual guest state rather than a formula alone.
  const energyNow=async()=>Number((await stat('stamina-label')).split(' / ')[0]);
  const beforeBurst=await energyNow();
  await timedSwing();
  await timedSwing();
  const afterBurst=await energyNow();
  assert.ok(afterBurst<=beforeBurst-18,JSON.stringify({beforeBurst,afterBurst}));
  await page.waitForFunction(after=>Number(window.__ENGINE__.document.getElementById('stamina-label').textContent.split(' / ')[0])>after,afterBurst,{timeout:5000});
  console.log('PLAYGROUND_CLAVOPOLIS_STAMINA_OK');
  // Capacity and recovery are independently purchasable.
  await gameClick('buy-stamina');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('stamina-label').textContent.endsWith(' / 115'),null,{timeout:5000});
  assert.equal(await stat('recovery-info'),'Nivel 0 · 8/s descansando');
  await gameClick('buy-recovery');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('recovery-info').textContent==='Nivel 1 · 10/s descansando',null,{timeout:5000});
  assert.ok((await stat('stamina-label')).endsWith(' / 115'));
  console.log('PLAYGROUND_CLAVOPOLIS_RECOVERY_UPGRADE_OK');
  // Force a real miss against a higher maximum reserve (115), not 100.
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');
    const body=field.value.replace(/^window\.localStorage:setItem[^\n]*\n/,'');
    field.value='window.localStorage:setItem("aurora-clavopolis-v3","100,100,0,0,0,0,0,1,0,115,0,0,0,3,0,0,0,0")\nlocal originalRandom=math.random\nmath.random=function(a,b) if a==1 and b==100 then return 100 end return originalRandom(a,b) end\n'+body;
    field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('stamina-label')?.textContent==='115 / 115' && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:5000});
  await timedSwing();
  assert.equal(await stat('stamina-label'),'92 / 115');
  assert.match(await stat('feedback'),/Dedo golpeado · -23 resistencia/);
  console.log('PLAYGROUND_CLAVOPOLIS_MISS_PENALTY_OK');
  for(let i=0;i<4;i++)await timedSwing();
  assert.equal(await stat('stamina-label'),'0 / 115');
  await gameClick('strike');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')),'idle');
  assert.match(await stat('feedback'),/Agotado/);
  await page.waitForFunction(()=>Number(window.__ENGINE__.document.getElementById('stamina-label').textContent.split(' / ')[0])>=9,null,{timeout:10000});
  await timedSwing();
  console.log('PLAYGROUND_CLAVOPOLIS_EXHAUSTION_OK');
  // Fresh built-in code and a deterministic guest RNG: buy critical chance,
  // then verify two consecutive real critical hits double nail penetration.
  await page.evaluate(()=>{document.getElementById('play-example').value='clavopolis';document.getElementById('play-load-example').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('critical-info') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.evaluate(()=>{
    const field=document.getElementById('play-lua');
    field.value='window.localStorage:setItem("aurora-clavopolis-v3","300,100,0,0,0,0,0,0,0,100,0,0,0,3,0,0,0,0,0")\nlocal originalRandom=math.random\nmath.random=function(a,b) if a==1 and b==100 then return 1 end return originalRandom(a,b) end\n'+field.value;
    field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('stock')?.textContent==='300' && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:5000});
  assert.equal(await stat('critical-price'),'20 clavos');
  await gameClick('buy-critical');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('critical-info').textContent.includes('3%'),null,{timeout:5000});
  await timedSwing();
  assert.equal(await stat('depth-progress'),'40 / 100');
  assert.match(await stat('critical-status'),/Racha 1/);
  await timedSwing();
  assert.equal(await stat('depth-progress'),'80 / 100');
  assert.match(await stat('critical-status'),/Racha 2/);
  console.log('PLAYGROUND_CLAVOPOLIS_CRITICAL_OK');
  // Migrate a pre-upgrade user draft, preserve it while playing an example,
  // and fork subsequent edited examples to a different custom slot.
  const legacy={html:'<main id="private-draft">Mi borrador</main>',css:'main { color: gold; }',lua:'print("BORRADOR_LEGACY")'};
  await page.evaluate(legacy=>{
    localStorage.removeItem('aurora-playground-workspace-v2');
    localStorage.setItem('aurora-playground-draft-v1',JSON.stringify(legacy));
  },legacy);
  await page.goto(base+'playground.html?draft-test=migration',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && !document.getElementById('play-run').disabled && document.getElementById('console-output').textContent.includes('BORRADOR_LEGACY'),null,{timeout:30000});
  assert.equal(await page.evaluate(()=>document.getElementById('play-example').value),'custom-1');
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(['html','css','lua'].map(key=>[key,document.getElementById('play-'+key).value]))),legacy);
  await page.evaluate(()=>{document.getElementById('play-example').value='clavopolis';document.getElementById('play-load-example').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('stock') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.equal(await page.evaluate(()=>document.getElementById('play-example').value),'clavopolis');
  await page.evaluate(()=>{document.getElementById('play-example').value='custom-1';document.getElementById('play-load-example').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('private-draft') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(['html','css','lua'].map(key=>[key,document.getElementById('play-'+key).value]))),legacy);
  await page.evaluate(()=>{document.getElementById('play-example').value='counter';document.getElementById('play-load-example').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('value') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.evaluate(()=>{const field=document.getElementById('play-lua');field.value='print("SEGUNDO_BORRADOR")';field.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await page.evaluate(()=>document.getElementById('play-example').value),'custom-2');
  await page.goto(base+'playground.html?draft-test=persistence',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && !document.getElementById('play-run').disabled && document.getElementById('console-output').textContent.includes('SEGUNDO_BORRADOR'),null,{timeout:30000});
  assert.equal(await page.evaluate(()=>document.getElementById('play-example').value),'custom-2');
  await page.evaluate(()=>{document.getElementById('play-example').value='custom-1';document.getElementById('play-load-example').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById('private-draft') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(['html','css','lua'].map(key=>[key,document.getElementById('play-'+key).value]))),legacy);
  console.log('PLAYGROUND_CUSTOM_DRAFTS_OK');
  await smokeLuaMiniGames(page);
  await smokeSunnyCluck(page);
  // Drop and import files into a distinct saved slot. Full index.html retains
  // body classes, external local stylesheet, and real Lua callback.
  const importSources=[
    ['index.html','<!doctype html><html><head><title>Imported</title><link rel="stylesheet" href="style.css"></head><body class="import-body"><button id="import-demo">Ready</button><script type="text/lua" src="main.lua"></script></body></html>'],
    ['style.css','.import-body { background: #123456; } #import-demo { color: red; }'],
    ['main.lua','document:getElementById("import-demo"):addEventListener("click",function() print("ZIP_GAME_WORKS") end)']
  ];
  const crc=bytes=>{let value=0xffffffff;for(const b of bytes){value^=b;for(let j=0;j<8;j++)value=(value&1)?(0xedb88320^(value>>>1)):value>>>1;}return (value^0xffffffff)>>>0;};
  const locals=[],centrals=[];let zipOffset=0;
  for(const [name,source] of importSources){
    const n=Buffer.from('demo/'+name),raw=Buffer.from(source),z=deflateRawSync(raw),sum=crc(raw),lh=Buffer.alloc(30),ch=Buffer.alloc(46);
    lh.writeUInt32LE(0x04034b50);lh.writeUInt16LE(20,4);lh.writeUInt16LE(8,8);lh.writeUInt32LE(sum,14);lh.writeUInt32LE(z.length,18);lh.writeUInt32LE(raw.length,22);lh.writeUInt16LE(n.length,26);
    ch.writeUInt32LE(0x02014b50);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(8,10);ch.writeUInt32LE(sum,16);ch.writeUInt32LE(z.length,20);ch.writeUInt32LE(raw.length,24);ch.writeUInt16LE(n.length,28);ch.writeUInt32LE(zipOffset,42);
    locals.push(lh,n,z);centrals.push(ch,n);zipOffset+=lh.length+n.length+z.length;
  }
  const central=Buffer.concat(centrals),endZip=Buffer.alloc(22);endZip.writeUInt32LE(0x06054b50);endZip.writeUInt16LE(importSources.length,8);endZip.writeUInt16LE(importSources.length,10);endZip.writeUInt32LE(central.length,12);endZip.writeUInt32LE(zipOffset,16);
  const zip=[...Buffer.concat([...locals,central,endZip])];
  await page.evaluate(zip=>{
    const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(zip)],'juego.zip',{type:'application/zip'}));
    document.getElementById('play-editor').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
  },zip);
  await page.waitForFunction(()=>document.getElementById('play-example').selectedOptions[0]?.textContent==='Importado · juego',null,{timeout:10000});
  assert.match(await page.evaluate(()=>document.getElementById('play-html').value),/body class="import-body"/);
  assert.match(await page.evaluate(()=>document.getElementById('play-css').value),/123456/);
  assert.match(await page.evaluate(()=>document.getElementById('play-lua').value),/ZIP_GAME_WORKS/);
  const zipDraft=await page.evaluate(()=>document.getElementById('play-example').value);
  await page.evaluate(()=>document.getElementById('play-run').click());
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document?.getElementById('import-demo')&&!document.getElementById('play-run').disabled,null,{timeout:30000});
  await gameClick('import-demo');
  await page.waitForFunction(()=>document.getElementById('console-output').textContent.includes('ZIP_GAME_WORKS'),null,{timeout:5000});
  await page.evaluate(sources=>{
    const dt=new DataTransfer();
    for(const [name,source] of sources)dt.items.add(new File([source],name));
    const input=document.getElementById('play-import-files');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  },importSources);
  await page.waitForFunction(()=>document.getElementById('play-example').selectedOptions[0]?.textContent==='Importado · index',null,{timeout:10000});
  assert.notEqual(await page.evaluate(()=>document.getElementById('play-example').value),zipDraft);
  await page.goto(base+'playground.html?import-test=persist',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>document.getElementById('play-example').selectedOptions[0]?.textContent==='Importado · index'&&!document.getElementById('play-run').disabled,null,{timeout:30000});
  assert.ok(await page.evaluate(()=>Array.from(document.getElementById('play-example').options).some(o=>o.textContent==='Importado · juego')));
  console.log('PLAYGROUND_PROJECT_IMPORT_OK');
  await smokeMiniGamesPolish(page);
  await smokeClavopolisContracts(page, base);
  console.log('PAGES_PREVIEW_SMOKE_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
