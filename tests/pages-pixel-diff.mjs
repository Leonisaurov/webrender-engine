import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir,mkdtemp,symlink,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-pixel-diff-')),out='artifacts/pages-pixel-diff';
await mkdir(out,{recursive:true});await symlink(resolve('dist'),join(root,'webrender-engine'));
const base='http://127.0.0.1:18424/webrender-engine/';
const host=spawn('python3',['-m','http.server','18424','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const html='<!doctype html><style>html,body{margin:0;background:white;height:1200px}#target{position:absolute;left:20px;top:30px;width:64px;height:48px;background:#2040d0}#other{position:absolute;left:150px;top:90px;width:32px;height:40px;background:#35b080}</style><div id="target"></div><div id="other"></div>';
const onePixel=new PNG({width:1,height:1});onePixel.data.set([255,0,0,255]);
let requests=0;const external=createServer((req,res)=>{
 if(req.url==='/foreign.png'){res.writeHead(200,{'content-type':'image/png'});res.end(PNG.sync.write(onePixel));return;}
 requests++;res.writeHead(200,{'Content-Type':'text/html','Access-Control-Allow-Origin':'*','X-Frame-Options':'DENY','Content-Security-Policy':"frame-ancestors 'none'"});res.end(html);
});await new Promise(r=>external.listen(18425,'127.0.0.1',r));
const url='http://127.0.0.1:18425/fixture';
let browser;
const report={};
try{
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
 // DPR 2 is intentional: exact raster matching cannot be inferred merely from
 // the CSS viewport. The reference screenshot is a real browser frame.
 const page=await browser.newPage({viewport:{width:1280,height:900},deviceScaleFactor:2});
 await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&document.querySelector('[data-compare-mode="wipe"]').disabled===false,null,{timeout:30000});
 const state=()=>page.evaluate(()=>{const q=x=>document.querySelector(x),e=window.__ENGINE__,c=q('#document-canvas'),d=q('#comparison-diff-canvas'),button=q('[data-compare-mode="diff"]');
  return {mode:q('.canvas-wrap').dataset.comparisonMode,disabled:button.disabled,pressed:button.getAttribute('aria-pressed'),hint:q('#comparison-diff-hint').textContent,note:q('#comparison-note').textContent,imageStatus:q('#reference-image-status').textContent,
    diffHidden:d.hidden,diffSize:[d.width,d.height],different:d.dataset.different??null,over16:d.dataset.over16??null,canvasSize:[c.width,c.height],viewport:e.viewport,dpr:e.dpr,scroll:[e.rootScroll.x,e.rootScroll.y],frame:q('#reference-frame').getAttribute('src'),frameHidden:q('#reference-frame').hidden,
    stageWidth:q('#stage').clientWidth,mapWidth:d.getBoundingClientRect().width};
 });
 const clickMode=m=>page.evaluate(m=>document.querySelector('[data-compare-mode="'+m+'"]').click(),m);
 const applyViewport=async(w,h)=>{
   await page.evaluate(({w,h})=>{
     const x=document.getElementById('viewport-width'),y=document.getElementById('viewport-height');
     x.value=String(w);x.dispatchEvent(new Event('change'));
     y.value=String(h);y.dispatchEvent(new Event('change'));
     const e=window.__ENGINE__;e.flushLayout();e.paint();
   },{w,h});
   await page.waitForFunction(({w,h})=>{const e=window.__ENGINE__,c=document.getElementById('document-canvas');return e.viewport.width===w&&e.viewport.height===h&&c.width===w*e.dpr&&c.height===h*e.dpr;},{w,h},{timeout:10000});
 };
 // A supported live local iframe is not a raster source, so the button cannot
 // fabricate an image by serializing the same DOM or drawing the iframe.
 const noCapture=await state();assert.equal(noCapture.disabled,true);assert.match(noCapture.hint,/No se pueden leer los píxeles/);
 await clickMode('wipe');await page.waitForFunction(()=>document.querySelector('.canvas-wrap').dataset.referenceLinked==='true',null,{timeout:20000});
 assert.equal((await state()).disabled,true);
 await page.evaluate(async url=>{const e=window.__ENGINE__;await e.loadDocument(await(await fetch(url)).text(),url);e.flushLayout();e.paint();},url);
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl=== 'http://127.0.0.1:18425/fixture'&&document.querySelector('.canvas-wrap').dataset.comparisonMode==='aurora',null,{timeout:20000});
 await applyViewport(320,240);
 const before=await state();assert.equal(before.dpr,2);assert.deepEqual(before.canvasSize,[640,480]);assert.equal(before.frame,null);assert.equal(before.disabled,true);
 const native=await browser.newPage({viewport:{width:320,height:240},deviceScaleFactor:2});await native.goto(url,{waitUntil:'domcontentloaded'});
 const nativeShot=await native.screenshot({path:out+'/native-viewport-dpr2.png'});
 const ref=PNG.sync.read(nativeShot);assert.equal(ref.width,640);assert.equal(ref.height,480);
 const file=join(root,'actual-native.png');await writeFile(file,nativeShot);
 // Real native screenshot at the wrong physical pixel density must not be
 // silently stretched or admitted to the exact-diff view.
 const wrong=await browser.newPage({viewport:{width:320,height:240},deviceScaleFactor:1});await wrong.goto(url,{waitUntil:'domcontentloaded'});
 const wrongShot=await wrong.screenshot({path:out+'/wrong-dpr.png'});const wrongPng=PNG.sync.read(wrongShot);assert.equal(wrongPng.width,320);assert.equal(wrongPng.height,240);const wrongFile=join(root,'wrong-dpr.png');await writeFile(wrongFile,wrongShot);
 await page.send('Page.bringToFront');await page.send('DOM.enable');
 const {root:dom}=await page.send('DOM.getDocument');
 const {nodeId}=await page.send('DOM.querySelector',{nodeId:dom.nodeId,selector:'#reference-image-input'});
 const upload=async path=>{await page.send('DOM.setFileInputFiles',{nodeId,files:[path]});await page.waitForFunction(()=>document.querySelector('.canvas-wrap').dataset.comparisonMode==='side'&&document.getElementById('reference-image-status').textContent.includes('Captura cargada'),null,{timeout:10000});};
 await upload(wrongFile);await page.waitForFunction(()=>document.getElementById('reference-image').naturalWidth===320,null,{timeout:10000});
 const mismatch=await state();assert.equal(mismatch.disabled,true);assert.match(mismatch.hint,/640 × 480/);
 await upload(file);await page.waitForFunction(()=>!document.querySelector('[data-compare-mode="diff"]').disabled,null,{timeout:10000});
 const rasterReady=await state();assert.equal(rasterReady.disabled,false);assert.equal(rasterReady.frame,null);
 // Independently compute a reference red-white map from the actual Aurora
 // canvas raster and real native screenshot; verify every resulting pixel.
 const data=async id=>Buffer.from(await page.evaluate(id=>document.getElementById(id).toDataURL('image/png').split(',')[1],id),'base64');
 const compare=async label=>{
   const guest=PNG.sync.read(await data('document-canvas'));assert.equal(guest.width,ref.width);assert.equal(guest.height,ref.height);
   const expected=new PNG({width:ref.width,height:ref.height});const white=(ch,a)=>Math.round((ch*a+255*(255-a))/255);
   let count=0,over16=0,minX=guest.width,minY=guest.height,maxX=-1,maxY=-1;
   for(let i=0;i<guest.data.length;i+=4){
    const delta=Math.max(...[0,1,2].map(j=>Math.abs(white(guest.data[i+j],guest.data[i+3])-white(ref.data[i+j],ref.data[i+3]))));
    if(delta){count++;const px=(i/4)%guest.width,py=Math.floor(i/4/guest.width);minX=Math.min(minX,px);minY=Math.min(minY,py);maxX=Math.max(maxX,px);maxY=Math.max(maxY,py);}if(delta>16)over16++;
    expected.data.set([255,delta?0:255,delta?0:255,255],i);
   }
   await clickMode('diff');
   await page.waitForFunction(()=>document.querySelector('.canvas-wrap').dataset.comparisonMode==='diff'&&!document.getElementById('comparison-diff-canvas').hidden,null,{timeout:10000});
   const actualPng=await data('comparison-diff-canvas');const actual=PNG.sync.read(actualPng);
   assert.deepEqual(actual.data,expected.data,'pixel-by-pixel red/white '+label);
   const shown=await state();assert.equal(shown.pressed,'true');assert.equal(shown.different,String(count));assert.equal(shown.over16,String(over16));assert.deepEqual(shown.diffSize,[640,480]);assert.match(shown.note,/Blanco = igual; rojo = distinto/);assert.equal(shown.frame,null);
   await writeFile(out+'/'+label+'-aurora.png',PNG.sync.write(guest));await writeFile(out+'/'+label+'-diff.png',actualPng);await page.screenshot({path:out+'/'+label+'-compare-ui.png'});
   return {count,over16,shown,bounds:count?{minX,minY,maxX,maxY}:null};
 };
 const equal=await compare('original-scrollbar-difference');
 // CDP deliberately hides native browser scrollbars; Aurora paints its own.
 // Characterize the genuine small scrollbar difference, never mask it.
 assert.ok(equal.count>0&&equal.bounds.minX>=ref.width-16&&equal.bounds.maxX<ref.width&&equal.bounds.minY>=0,JSON.stringify(equal));
 // Change one actual guest style, not the map or native screenshot. The
 // original map stays a labeled still until a user explicitly recalculates.
 await page.evaluate(()=>{const e=window.__ENGINE__,el=e.document.getElementById('target');el.setAttribute('style','background:#e03040');e.invalidate('style');e.flushLayout();e.paint();});
 assert.equal((await state()).different,String(equal.count),'still measurement must not become a mixed-frame calculation');
 const changed=await compare('changed-rectangle');assert.equal(changed.count-equal.count,64*48*4);assert.equal(changed.over16-equal.over16,64*48*4);
 const scrollResult=await page.evaluate(()=>{const e=window.__ENGINE__;e.setRootScroll(0,60,{behavior:'instant',userInitiated:true});return {position:e.rootScroll.y,documentHeight:e.documentHeight};});
 assert.equal(scrollResult.position,60,JSON.stringify(scrollResult));
 await page.waitForFunction(()=>document.querySelector('[data-compare-mode="diff"]').disabled&&document.querySelector('.canvas-wrap').dataset.comparisonMode!=='diff',null,{timeout:10000});
 const scrolled=await state();assert.match(scrolled.hint,/posición de la captura/);assert.equal(scrolled.diffHidden,true);
 const returned=await page.evaluate(()=>{const e=window.__ENGINE__;e.setRootScroll(0,0,{behavior:'instant',userInitiated:true});return e.rootScroll.y;});assert.equal(returned,0);
 await page.waitForFunction(()=>!document.querySelector('[data-compare-mode="diff"]').disabled,null,{timeout:10000});
 await compare('returned-scroll');
 await applyViewport(360,240);
 await page.waitForFunction(()=>document.querySelector('[data-compare-mode="diff"]').disabled&&document.getElementById('comparison-diff-canvas').hidden,null,{timeout:10000});
 const resized=await state();assert.match(resized.hint,/720 × 480|viewport/);
 await applyViewport(320,240);
 await page.waitForFunction(()=>!document.querySelector('[data-compare-mode="diff"]').disabled,null,{timeout:10000});
 await compare('returned-size');
 // Prove a genuinely tainted canvas fails closed; this is exclusively a local
 // test image from a distinct origin with no ACAO.
 await clickMode('side');
 await page.evaluate(async()=>{const im=new Image();im.src='http://127.0.0.1:18425/foreign.png';await im.decode();const ctx=document.getElementById('document-canvas').getContext('2d');ctx.drawImage(im,0,0);});
 await clickMode('diff');await page.waitForFunction(()=>document.getElementById('reference-image-status').textContent.includes('otro origen'),null,{timeout:10000});
 const tainted=await state();assert.notEqual(tainted.mode,'diff');assert.equal(tainted.diffHidden,true);assert.equal(tainted.different,null);
 // New document, even with the same URL, releases the local image and map.
 await page.evaluate(async()=>{const e=window.__ENGINE__;await e.loadDocument(await(await fetch('http://127.0.0.1:18425/fixture')).text(),'http://127.0.0.1:18425/fixture');});
 await page.waitForFunction(()=>document.querySelector('[data-compare-mode="diff"]').disabled&&document.getElementById('reference-image').getAttribute('src')===null,null,{timeout:10000});
 const newDoc=await state();assert.equal(newDoc.diffHidden,true);assert.equal(newDoc.different,null);assert.equal(newDoc.frame,null);
 report.noCapture=noCapture;report.mismatch=mismatch;report.rasterReady=rasterReady;report.equal=equal;report.changed=changed;report.scrolled=scrolled;report.resized=resized;report.tainted=tainted;report.newDoc=newDoc;report.referenceRequests=requests;
 await writeFile(out+'/result.json',JSON.stringify(report,null,2)+'\n');
 console.log('PAGES_PIXEL_DIFF_EXACT_DPR_SCROLL_TAINT_PRIVACY_OK',JSON.stringify({equal:equal.count,changed:changed.count,over16:changed.over16,referenceRaster:[ref.width,ref.height],requests}));
}finally{await browser?.close();host.kill();external.close();await rm(root,{recursive:true,force:true});}
