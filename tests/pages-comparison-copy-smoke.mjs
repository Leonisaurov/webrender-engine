import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-comparison-copy-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18410','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;const proof='artifacts/comparison-copy';await mkdir(proof,{recursive:true});
const sha=content=>createHash('sha256').update(content).digest('hex');
try {
 const base='http://127.0.0.1:18410/webrender-engine/';
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const manifest=await (await fetch(base+'assets/pages-comparison-projects.json')).json();
 assert.equal(manifest.schema,1);assert.equal(manifest.entries.length,23);
 assert.deepEqual(manifest.entries.filter(x=>x.status==='copy').map(x=>x.path),['target/graphics-damage-combined.html','target/graphics-demo.html','target/graphics-webgl.html','target/graphics-webgpu.html','target/index.html','target/lua-grimorio.html','target/lua-polyglot.html','target/media-test/adaptive-dash.html','target/media-test/adaptive-hls.html','target/media-test/audio.html','target/media-test/captions.html','target/media-test/index.html','target/media-test/mse.html']);
 assert.equal(manifest.entries.filter(x=>x.status==='static').length,9);
 assert.equal(manifest.entries.find(x=>x.path==='target-sites/search-compatibility.html')?.status,'static');
 assert.equal(manifest.entries.filter(x=>x.status==='blocked').length,1);
 for(const row of manifest.entries){
   const source=await (await fetch(base+row.path)).text();assert.equal(sha(source),row.sha256,row.path);
   if(row.status==='copy'){
     const p=row.project;
     let original=p.html;
     if(p.bundle){
       assert.equal(row.scripts.length,p.language==='javascript'?2:3);assert.equal(p.bundle.length,row.scripts.length);
       for(let i=0;i<p.bundle.length;i++){
         const entry=p.bundle[i];assert.equal(sha(entry.source),row.scripts[i].sha256);
         const tag=entry.kind==='js-external'?'<script src="'+entry.path+'"></script>':entry.kind==='js-inline'?'<script>'+entry.source+'</script>':entry.kind==='lua-inline'?'<script type="text/lua">'+entry.source+'</script>':entry.kind==='lua-module'?'<script type="text/lua-module" src="'+entry.path+'"></script>':'<script type="text/lua" src="'+entry.path+'" defer></script>';
         if(entry.path){const file=await (await fetch(new URL(entry.path,base+row.path))).text();assert.equal(file,entry.source);}
         original=original.replace(entry.slot,()=>tag);
       }
     }else{
       assert.equal(row.scripts.length,1);assert.equal(sha(p[p.language]),row.scripts[0].sha256);
       if(p.externalScript){const bytes=await(await fetch(new URL(p.externalScript,base+row.path))).text();assert.equal(bytes,p[p.language]);original=p.html.replace('<!-- AURORA_COMPARISON_SCRIPT_SLOT -->',()=>'<script src="'+p.externalScript+'"></script>');}
       else original=p.html.replace('<!-- AURORA_COMPARISON_SCRIPT_SLOT -->',()=>'<script'+(p.language==='lua'?' type="text/lua"':'')+'>'+p[p.language]+'</script>');
     }
     assert.equal(original,source,'exact source reconstruction '+row.path);
   }else assert.ok(!row.project&&row.note);
 }
 browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});const page=await browser.newPage({viewport:{width:1300,height:920}});
 const wait=(fn,arg=null)=>page.waitForFunction(fn,arg,{timeout:30000});
 const go=path=>page.goto(base+path,{waitUntil:'domcontentloaded',timeout:30000});
 const link=async path=>{
   await go('index.html?doc='+encodeURIComponent('/webrender-engine/'+path));
   await wait(()=>window.__ENGINE__?.ready&&document.getElementById('comparison-copy-link')&&!document.getElementById('comparison-copy-link').hidden);
   return page.evaluate(()=>document.getElementById('comparison-copy-link').href);
 };
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=(id,value)=>page.evaluate(({id,value})=>{const e=document.getElementById(id);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const stat=()=>page.evaluate(()=>{const e=k=>document.getElementById(k),d=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');return {status:e('play-state')?.textContent,language:e('play-script-language')?.value,selection:e('play-example')?.value,html:e('play-html')?.value,lua:e('play-lua')?.value,javascript:e('play-javascript')?.value,note:e('play-comparison-note')?.textContent,drafts:d.drafts,active:d.active,mode:window.__ENGINE__?.pageScripting,base:window.__ENGINE__?.baseUrl,errors:window.__ENGINE__?.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const ready=async()=>{await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);const result=await stat();assert.ok(result.status.startsWith('Listo'),JSON.stringify({status:result.status,errors:result.errors,base:result.base,language:result.language}));};
 const attr=(id,key)=>page.evaluate(({id,key})=>window.__ENGINE__.document.getElementById(id)?.getAttribute(key),{id,key});
 const val=id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id)?.textContent,id);
 const countColumns=()=>page.evaluate(()=>window.__ENGINE__.document.getElementById('columns')?.children.map(n=>n.textContent));
 const guestClick=async id=>{
   const point=await page.evaluate(id=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const n=e.document.getElementById(id),b=n._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr;
    if(b.y+b.height/2-e.rootScroll.y<0||b.y+b.height/2-e.rootScroll.y>=e.viewport.height){e.setRootScroll(0,Math.max(0,b.y-40),{behavior:'instant',userInitiated:true});e.paint();}
    const clientX=b.x+b.width/2-e.rootScroll.x,clientY=b.y+b.height/2-e.rootScroll.y;
    const hit=e.input.hit({docX:b.x+b.width/2,docY:b.y+b.height/2,clientX,clientY});if(hit?.element!==n)throw Error('Expected element not hittable');return {x:r.left+clientX*r.width*d/e.canvas.width,y:r.top+clientY*r.height*d/e.canvas.height};},id);
   await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
   await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 };
 const compareRun=async wanted=>{await choose('play-convert-strategy','readable');await click('play-convert');await staticReady();let s=await stat();assert.equal(s.language,wanted);assert.deepEqual(s.mode,{lua:false,javascript:false});assert.deepEqual(s.errors,[]);return s;};
 const rune='target/lua-grimorio.html';
 const url=await link(rune);assert.equal(new URL(url).searchParams.get('comparison'),rune);
 await wait(()=>window.__ENGINE__?.document.getElementById('rune')?.getAttribute('data-ready')==='yes');
 await page.goto(url,{waitUntil:'domcontentloaded'});await staticReady();let original=await stat();
 const row=manifest.entries.find(x=>x.path===rune);assert.equal(original.html,row.project.html);assert.equal(original.lua,row.project.lua);assert.equal(original.base,base+rune);assert.deepEqual(original.mode,{lua:false,javascript:false});assert.equal(await attr('rune','data-ready'),null);
 const js=await compareRun('javascript');assert.equal(js.html,original.html);assert.equal(js.base,base+rune);assert.notEqual(js.selection,original.selection);
 assert.deepEqual(js.drafts.find(x=>x.id===original.selection).code,{...row.project,bundle:null,externalScript:null});
 await click('play-run');await ready();assert.equal(await attr('rune','data-ready'),'yes');await guestClick('summon');await wait(()=>window.__ENGINE__.document.getElementById('count').textContent==='Invocaciones: 1');
 assert.equal(await val('rune'),'Luz de la luna');assert.deepEqual((await stat()).errors,[]);
 await page.screenshot({path:proof+'/comparison-grimorio-js.png'});
 await compareRun('lua');await click('play-run');await ready();await guestClick('summon');await wait(()=>window.__ENGINE__.document.getElementById('count').textContent==='Invocaciones: 1');assert.equal(await val('rune'),'Luz de la luna');
 console.log('COMPARISON_EXACT_GRIMORIO_NATIVE_BOTH_DIRECTIONS_OK');
 const columns='target/graphics-damage-combined.html',url2=await link(columns);
 const expected=Array.from({length:30},(_,i)=>String(i));await wait(()=>window.__ENGINE__?.document.getElementById('columns')?.children.length===30);assert.deepEqual(await countColumns(),expected);
 await page.goto(url2,{waitUntil:'domcontentloaded'});await staticReady();original=await stat();assert.equal(original.base,base+columns);assert.deepEqual(await countColumns(),[]);
 const lua=await compareRun('lua');assert.equal(lua.base,base+columns);assert.equal(lua.html,original.html);
 await click('play-run');await ready();assert.deepEqual(await countColumns(),expected);assert.deepEqual((await stat()).errors,[]);
 await page.screenshot({path:proof+'/comparison-columns-lua.png'});
 // Converted draft must remain static on refresh even though target is Lua.
 await go('playground.html');await staticReady();assert.deepEqual(await countColumns(),[]);assert.equal((await stat()).selection,lua.selection);
 await compareRun('javascript');await click('play-run');await ready();assert.deepEqual(await countColumns(),expected);
 console.log('COMPARISON_EXACT_COLUMNS_30_NODES_NATIVE_BOTH_DIRECTIONS_OK');
 // Same exact original media program, not rewritten in Lua. Real video/audio
 // sources remain relative to the owned comparison URL and real media events
 // cross the native Lua callback bridge into the generated J source.
 const media='target/media-test/index.html',mediaUrl=await link(media);
 const mediaState=()=>page.evaluate(()=>{const e=window.__ENGINE__,v=e.document.getElementById('v'),a=e.document.getElementById('a'),vm=v?._mediaSession,am=a?._mediaSession;return {v:vm?.currentSrc,a:am?.currentSrc,vr:vm?.media.readyState,ar:am?.media.readyState,vPaused:vm?.media.paused,aPaused:am?.media.paused,time:vm?.media.currentTime,log:e.document.getElementById('log')?.textContent};});
 const mediaReady=()=>wait(()=>{const e=window.__ENGINE__,v=e?.document.getElementById('v')?._mediaSession,a=e?.document.getElementById('a')?._mediaSession;return v?.media.readyState>=2&&a?.media.readyState>=2;});
 await mediaReady();const originalMedia=await mediaState();
 assert.equal(originalMedia.v,base+'target/media-test/clip.webm');assert.equal(originalMedia.a,base+'target/media-test/tone.wav');
 await page.goto(mediaUrl,{waitUntil:'domcontentloaded'});await staticReady();assert.equal((await stat()).base,base+media);assert.equal(await val('log'),'events');
 await choose('play-convert-strategy','fidelity');await click('play-convert');await staticReady();const convertedMedia=await stat();
 assert.equal(convertedMedia.language,'lua');assert.deepEqual(convertedMedia.mode,{lua:false,javascript:false});
 assert.equal(convertedMedia.base,base+media);assert.equal(await val('log'),'events');assert.match(convertedMedia.lua,/J\.met\(item, "addEventListener"\)/);
 await click('play-run');await ready();await mediaReady();
 let m=await mediaState();assert.equal(m.v,originalMedia.v);assert.equal(m.a,originalMedia.a);
 await wait(()=>window.__ENGINE__.document.getElementById('log').textContent.includes('v:loaded')&&window.__ENGINE__.document.getElementById('log').textContent.includes('a:loaded'));
 const clickMedia=async(id,x,y)=>{const point=await page.evaluate(({id,x,y})=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const b=e.document.getElementById(id)._primaryBox,r=e.canvas.getBoundingClientRect();return {x:r.left+(b.contentX+x-e.rootScroll.x)*r.width/e.viewport.width,y:r.top+(b.contentY+y-e.rootScroll.y)*r.height/e.viewport.height};},{id,x,y});await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});};
 await clickMedia('v',12,160);
 await wait(()=>!window.__ENGINE__.document.getElementById('v')._mediaSession.media.paused&&window.__ENGINE__.document.getElementById('v')._mediaSession.media.currentTime>0.15&&window.__ENGINE__.document.getElementById('log').textContent.includes('v:playing'));
 await clickMedia('v',12,160);await wait(()=>window.__ENGINE__.document.getElementById('v')._mediaSession.media.paused&&window.__ENGINE__.document.getElementById('log').textContent.includes('v:pause'));
 assert.deepEqual((await stat()).errors,[]);m=await mediaState();assert.ok(m.time>0.15);await page.screenshot({path:proof+'/comparison-media-lua.png'});
 console.log('COMPARISON_EXACT_MEDIA_FIDELITY_NATIVE_EVENTS_AND_ASSETS_OK',JSON.stringify(m));
 // The event capability is restricted to proven literal event enumerations
 // and does not approve arbitrary user-computed event API access.
 const rejected=await page.evaluate(()=>new Promise(resolve=>{const w=new Worker('assets/pages-converter-worker.js',{type:'module'});w.onmessage=e=>{w.terminate();resolve(e.data);};w.postMessage({from:'javascript',strategy:'fidelity',source:"var v=document.getElementById('v'); for(var name of ['play','unverified']) v.addEventListener(name,function(e){console.log(e.type)})"});}));
 assert.equal(rejected.ok,false);assert.match(rejected.message,/click|evento|perfil/i);

 // Exact original module sources are independently editable and executable
 // in the native Lua copy, with the original HTTP module bytes unchanged.
 const ritual='target/lua-polyglot.html',ritualUrl=await link(ritual);
 await wait(()=>window.__ENGINE__.document.getElementById('app')?.getAttribute('data-ready')==='yes');
 await page.goto(ritualUrl,{waitUntil:'domcontentloaded'});await staticReady();const ritualOriginal=await stat();
 assert.equal(ritualOriginal.base,base+ritual);assert.deepEqual(ritualOriginal.mode,{lua:false,javascript:false});assert.equal(await attr('app','data-ready'),null);
 const ritualRow=manifest.entries.find(x=>x.path===ritual);
 assert.equal(await page.evaluate(()=>document.getElementById('play-bundle-file').options.length),3);
 await page.send('Emulation.setDeviceMetricsOverride',{width:414,height:896,deviceScaleFactor:1,mobile:false});await wait(()=>innerWidth===414);
 const bundleNarrow=await page.evaluate(()=>{const host=document.querySelector('.play-converter'),bounds=host.getBoundingClientRect(),children=[...host.querySelectorAll('select,button')].filter(e=>e.getClientRects().length>0).map(e=>e.getBoundingClientRect());const editor=document.getElementById('play-code-editor').getBoundingClientRect(),section=document.getElementById('play-editor').getBoundingClientRect(),scroller=document.querySelector('#play-code-editor .cm-scroller').getBoundingClientRect();
   return {visible:children.length,bundleVisible:!document.getElementById('play-bundle-wrap').hidden&&document.getElementById('play-bundle-file').getClientRects().length>0,width:host.clientWidth,scrollWidth:host.scrollWidth,fit:children.every(r=>r.width>50&&r.left>=bounds.left-1&&r.right<=bounds.right+1),editorWidth:editor.width,editorHeight:editor.height,scrollerHeight:scroller.height,inside:editor.top>=section.top&&editor.bottom<=section.bottom&&editor.left>=section.left&&editor.right<=section.right};});
 assert.ok(bundleNarrow.visible===4&&bundleNarrow.bundleVisible&&bundleNarrow.fit&&bundleNarrow.scrollWidth<=bundleNarrow.width+1&&bundleNarrow.editorHeight>=220&&bundleNarrow.scrollerHeight>=200&&bundleNarrow.editorWidth>=200&&bundleNarrow.inside,JSON.stringify(bundleNarrow));
 await page.screenshot({path:proof+'/comparison-ritual-narrow.png'});
 await page.send('Emulation.setDeviceMetricsOverride',{width:1300,height:920,deviceScaleFactor:1,mobile:false});await wait(()=>innerWidth===1300);
 console.log('COMPARISON_RITUAL_NARROW_VISIBLE_FOUR_CONTROLS_OK',JSON.stringify(bundleNarrow));


 for(let i=0;i<3;i++){await choose('play-bundle-file',String(i));assert.equal((await stat()).lua,ritualRow.project.bundle[i].source);}
 await choose('play-bundle-file','1');
 const edited=ritualRow.project.bundle[1].source.replace('Buen comienzo. Cierra un paso más para preparar tu bloque.','Edición de prueba del módulo local.');
 assert.notEqual(edited,ritualRow.project.bundle[1].source);
 await page.evaluate(edited=>{const field=document.getElementById('play-lua');field.value=edited;field.dispatchEvent(new Event('input',{bubbles:true}));},edited);
 await choose('play-bundle-file','2');await choose('play-bundle-file','1');assert.equal((await stat()).lua,edited);
 await click('play-run');await ready();assert.equal(await attr('app','data-ready'),'yes');assert.equal(await attr('runtime-mode','data-dcl'),'lua');
 await guestClick('step-intention');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-progress')==='1/3/33');
 assert.equal(await val('coach'),'Edición de prueba del módulo local.');
 const originalFile=await (await fetch(base+'target/lua-polyglot-model.lua')).text();assert.equal(originalFile,ritualRow.project.bundle[1].source);
 let beforeBundle=await stat();await choose('play-convert-strategy','readable');await click('play-convert');assert.match((await stat()).status,/Fidelidad.*Original intacto/);assert.equal((await stat()).drafts.length,beforeBundle.drafts.length);
 await choose('play-convert-strategy','fidelity');await click('play-convert');await staticReady();let convertedRitual=await stat();
 assert.equal(convertedRitual.language,'javascript');assert.deepEqual(convertedRitual.mode,{lua:false,javascript:false});assert.equal(await attr('app','data-ready'),null);assert.match(convertedRitual.javascript,/__AuroraConvertedLuaRunBundle/);
 assert.equal(convertedRitual.drafts.find(x=>x.id===ritualOriginal.selection).code.bundle[1].source,edited);
 await click('play-run');await ready();assert.equal(await attr('app','data-ready'),'yes');assert.equal(await attr('runtime-mode','data-dcl'),'lua');assert.equal(await val('coach'),'Edición de prueba del módulo local.');
 await guestClick('step-focus');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-progress')==='2/3/67');
 await guestClick('start-pause');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-pause')==='complete');
 assert.match(await val('timer-state'),/Pausa completa/);assert.deepEqual((await stat()).errors,[]);
 await page.screenshot({path:proof+'/comparison-ritual-js.png'});
 console.log('COMPARISON_RITUAL_EDITED_MODULE_NATIVE_LUA_JS_DCL_STORAGE_TIMER_OK');
 // The actual extended graphics script is copied from its external file,
 // runs as a classic script with the original URL, then through native Lua.
 const graphics='target/graphics-demo.html',graphicsUrl=await link(graphics);const graphicsRow=manifest.entries.find(x=>x.path===graphics);
 await page.goto(graphicsUrl,{waitUntil:'domcontentloaded'});await staticReady();let graphicOriginal=await stat();assert.equal(graphicOriginal.javascript,graphicsRow.project.javascript);assert.equal(graphicOriginal.base,base+graphics);assert.deepEqual(graphicOriginal.mode,{lua:false,javascript:false});
 await click('play-run');await ready();await wait(()=>window.__ENGINE__.scriptRuntime.evalScript('animFrames')===5);
 const graphicalBaseline=await page.evaluate(()=>{const e=window.__ENGINE__;return {checks:e.scriptRuntime.evalScript('checks'),png:e.scriptRuntime.evalScript('canvas.toDataURL()')}});
 assert.deepEqual(graphicalBaseline.checks.read,[233,93,112,255]);assert.deepEqual(graphicalBaseline.checks.pixel,[0,255,0,255]);assert.equal(graphicalBaseline.checks.identity,true);assert.equal(graphicalBaseline.checks.unsupported,true);assert.equal(graphicalBaseline.checks.exported,true);
 await choose('play-convert-strategy','fidelity');await click('play-convert');await staticReady();const graphicLua=await stat();assert.equal(graphicLua.language,'lua');assert.equal(graphicLua.base,base+graphics);assert.deepEqual(graphicLua.mode,{lua:false,javascript:false});assert.equal(graphicLua.drafts.find(x=>x.id===graphicOriginal.selection).code.javascript,graphicsRow.project.javascript);
 await click('play-run');await ready();
 const luaRead=source=>page.evaluate(async source=>{const e=window.__ENGINE__,count=e.consoleEntries.length;await e.evaluateConsole('lua',source);return e.consoleEntries.slice(count).map(x=>x.parts.map(String).join(' ')).join('\n');},source);
 let frameCount;for(let i=0;i<40;i++){frameCount=await luaRead("print('FRAME',animFrames)");if(/FRAME\s+5/.test(frameCount))break;await new Promise(r=>setTimeout(r,50));}
 assert.match(frameCount,/FRAME\s+5/);
 const values=await luaRead('local r=J.prop(checks,"read");local p=J.prop(checks,"pixel");local t=J.prop(checks,"transform");print("CHECK",J.prop(r,0),J.prop(r,1),J.prop(r,2),J.prop(r,3),J.prop(p,0),J.prop(p,1),J.prop(p,2),J.prop(p,3),J.prop(checks,"identity"),J.prop(checks,"unsupported"),J.prop(checks,"exported"),J.prop(t,"a"),J.prop(t,"b"),J.prop(t,"c"),J.prop(t,"d"),J.prop(t,"e"),J.prop(t,"f"))');
 assert.match(values,/CHECK\s+233\s+93\s+112\s+255\s+0\s+255\s+0\s+255\s+true\s+true\s+true\s+1(?:\.0)?\s+0(?:\.0)?\s+0(?:\.0)?\s+1(?:\.0)?\s+0(?:\.0)?\s+0(?:\.0)?/);
 const outPNG=await luaRead('print(canvas:toDataURL())');const match=outPNG.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/);assert.ok(match,'Native Lua PNG export');
 const first=PNG.sync.read(Buffer.from(graphicalBaseline.png.split(',')[1],'base64')),second=PNG.sync.read(Buffer.from(match[1],'base64'));assert.equal(second.width,first.width);assert.equal(second.height,first.height);assert.deepEqual(second.data,first.data,'native JS/Lua exact Canvas 2D final pixels');
 assert.deepEqual((await stat()).errors,[]);await page.screenshot({path:proof+'/comparison-graphics-lua.png'});
 console.log('COMPARISON_GRAPHICS_EXACT_EXTERNAL_SCRIPT_NATIVE_LUA_5_RAF_PIXEL_PARITY_OK',sha(first.data));
 const deniedGraphics=await page.evaluate(async()=>{const cases=[
  "var c=document.createElement('canvas');c.getContext('webgl');var g=c.getContext('2d');",
  "var c=document.createElement('canvas');var g=c.getContext('2d');var d=document.getElementById('img');g.drawImage(d,0,0);",
  "var a=document.createElement('canvas');var b=document.createElement('canvas');var x=a.getContext('2d');var y=b.getContext('2d');var z=x.createLinearGradient(0,0,1,1);y.fillStyle=z;"
 ];return Promise.all(cases.map(source=>new Promise(resolve=>{const w=new Worker('assets/pages-converter-worker.js',{type:'module'});w.onmessage=e=>{w.terminate();resolve(e.data);};w.postMessage({from:'javascript',strategy:'fidelity',source});})));});
 assert.ok(deniedGraphics.every(x=>!x.ok));assert.match(deniedGraphics[0].message,/WebGL/);assert.match(deniedGraphics[1].message,/drawImage/);assert.match(deniedGraphics[2].message,/Gradiente/);



 // Both original adaptive comparison pages must admit a separate editable
 // source, run as actual classic scripts, then convert through the real UI.
 for(const mode of ['dash','hls']){
    const doc='target/media-test/adaptive-'+mode+'.html',row=manifest.entries.find(x=>x.path===doc);
    await page.goto(await link(doc),{waitUntil:'domcontentloaded'});await staticReady();
    const orig=await stat();assert.equal(orig.javascript,row.project.javascript);
    assert.equal(orig.base,base+doc);assert.deepEqual(orig.mode,{lua:false,javascript:false});
    assert.equal(await val('adaptive-log'),'Starting');
    await click('play-run');await ready();
    await wait(()=>window.__ENGINE__.scriptRuntime.evalScript('adaptiveReady===true'));
    await choose('play-convert-strategy','fidelity');await click('play-convert');await staticReady();
    const converted=await stat();assert.equal(converted.language,'lua');assert.notEqual(converted.selection,orig.selection);
    assert.equal(converted.drafts.find(x=>x.id===orig.selection).code.javascript,row.project.javascript);
    assert.equal(converted.drafts.find(x=>x.id===converted.selection).code.runtime,'jsrt-async-binary');
    assert.equal(converted.base,base+doc);assert.deepEqual(converted.mode,{lua:false,javascript:false});
    assert.equal(await val('adaptive-log'),'Starting');
    await click('play-run');await ready();
    await wait(()=>window.__ENGINE__.document.getElementById('adaptive-log').textContent.includes('low ready'));
    await wait(()=>window.__ENGINE__.document.getElementById('adaptive-video')._mediaSession?.media.videoWidth===160);
    assert.deepEqual((await stat()).errors,[]);
    const denied=await page.evaluate(async ({doc,html})=>{try{await window.__auroraRunPlayground(html,'javascript',doc,null,{'other.js':'void 0'});return '';}catch(e){return e.message;}},{doc,html:orig.html});
    assert.match(denied,/Script adaptativo local no autorizado/);
    await page.screenshot({path:proof+'/comparison-'+mode+'-lua.png'});
    console.log('COMPARISON_ADAPTIVE_'+mode.toUpperCase()+'_EXACT_SOURCE_WORKER_RUN_OK');
 }

 const before=(await stat()).drafts.length;
 const blocked=base+'playground.html?comparison='+encodeURIComponent('target/graphics-compositor-lab.html');await page.goto(blocked,{waitUntil:'domcontentloaded'});await staticReady();const st=await stat();assert.equal(st.drafts.length,before);assert.match(st.note,/Laboratorio del motor anfitrión/);assert.deepEqual(st.mode,{lua:false,javascript:false});
 const unknown=base+'playground.html?comparison='+encodeURIComponent('https://example.invalid/foreign.html');await page.goto(unknown,{waitUntil:'domcontentloaded'});await staticReady();assert.match((await stat()).note,/no pertenece al inventario/);assert.equal((await stat()).drafts.length,before);
 console.log('COMPARISON_23_PAGE_INVENTORY_SOURCE_BYTES_PRESERVED_BLOCKED_NO_AUTORUN_OK');
} finally {await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
