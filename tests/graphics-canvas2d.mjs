import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const out = process.env.GRAPHICS_OUT || 'artifacts/graphics-e1';
const width=480,height=320;
const html = await readFile(new URL('../public/target/graphics-boot.html',import.meta.url),'utf8');
const code = await readFile(new URL('../public/target/graphics-demo.js',import.meta.url),'utf8');
await mkdir(out,{recursive:true});
const browser=await pw.chromium.launch({args:['--no-sandbox']});
try {
 const page=await browser.newPage({viewport:{width,height}});
 await page.goto(`${base}/?doc=/target/graphics-boot.html&vw=${width}&vh=${height}`,{waitUntil:'domcontentloaded',timeout:15000});
 assert.ok((await page.evaluate(()=>location.href)).startsWith(base),'Chromium navigation blocked or redirected');
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 await page.evaluate(()=>window.__ENGINE__.ensureScriptRuntime());
 const before=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const times=[];for(let i=0;i<60;i++){e.paint();times.push(e.paintEngine.stats.timeMs);} return {ctx:e.scriptRuntime.evalScript("typeof document.getElementById('scene').getContext"), image:e.canvas.toDataURL(),times};});
 await writeFile(`${out}/blank-paint.json`,JSON.stringify({guestGetContext:before.ctx,paintMs:before.times},null,2));
 if(process.env.GRAPHICS_BASELINE){await writeFile(`${out}/baseline.png`,Buffer.from(before.image.split(',')[1],'base64'));console.log(JSON.stringify({guestGetContext:before.ctx}));process.exitCode=before.ctx==='undefined'?0:1;} else {
 const result=await page.evaluate(({code})=>{const e=window.__ENGINE__;const t=performance.now();window.__e1frames=[];window.__e1off=e.on('painted',({time,stats})=>{if(window.__e1frames.length<5)window.__e1frames.push({time,paintMs:stats.timeMs,image:e.canvas.toDataURL()});});e.scriptRuntime.evalScript(code);e.flushLayout();e.paint();return {checks:e.scriptRuntime.evalScript('checks'),initialMs:performance.now()-t,stats:e.scriptRuntime.graphicsStats};},{code});
 console.log('initial',JSON.stringify(result));
 await writeFile(`${out}/initial.json`,JSON.stringify(result,null,2));
 assert.deepEqual(result.checks.read,[233,93,112,255]);assert.deepEqual(result.checks.pixel,[0,255,0,255]);assert.equal(result.checks.identity,true);assert.equal(result.checks.unsupported,true);assert.equal(result.checks.exported,true);assert.equal(result.stats.contexts,2);
 await page.waitForFunction(()=>window.__ENGINE__.scriptRuntime.evalScript('animFrames')===5,null,{timeout:10000});
 const actual=await page.evaluate(()=>{const e=window.__ENGINE__;window.__e1off();e.flushLayout();e.paint();return {image:e.canvas.toDataURL(),frames:e.scriptRuntime.evalScript('animFrames'),captures:window.__e1frames,rect:e.scriptRuntime.evalScript('JSON.stringify(canvas.getBoundingClientRect())')};});
 for(const [i,f] of actual.captures.entries())await writeFile(`${out}/frame-${i}.png`,Buffer.from(f.image.split(',')[1],'base64'));
 const ref=await browser.newPage({viewport:{width,height}});await ref.send('Page.bringToFront');await ref.goto('about:blank');await ref.evaluate(({html,code})=>{document.open();document.write(html);document.close();(0,eval)(code);},{html,code});await ref.waitForFunction(()=>animFrames===5,null,{timeout:10000});
 await ref.send('Page.bringToFront');const reference=await ref.screenshot();const png=Buffer.from(actual.image.split(',')[1],'base64');await writeFile(`${out}/aurora.png`,png);await writeFile(`${out}/chromium.png`,reference);
 const a=PNG.sync.read(png),b=PNG.sync.read(reference);let changed=0,max=0;for(let y=55;y<265;y++)for(let x=50;x<430;x++){const i=(y*width+x)*4;let d=0;for(let c=0;c<4;c++)d=Math.max(d,Math.abs(a.data[i+c]-b.data[i+c]));if(d>2)changed++;max=Math.max(max,d);}const pixels=380*210;const diff=new PNG({width,height});for(let i=0;i<a.data.length;i+=4){const d=Math.max(...[0,1,2].map(c=>Math.abs(a.data[i+c]-b.data[i+c])));diff.data.set([d,0,0,255],i);}await writeFile(`${out}/diff.png`,PNG.sync.write(diff));
 await page.send('Page.bringToFront');
 const performanceResult=await page.evaluate(async()=>{const e=window.__ENGINE__,r=e.scriptRuntime;const paint=[];let off=e.on('painted',({time,stats})=>paint.push({time,ms:stats.timeMs}));r.evalScript(`var perfFrames=0;function perfLoop(){g.clearRect(286,65,100,105);g.fillRect(286+perfFrames%80,90,10,10);perfFrames++;if(perfFrames<120)requestAnimationFrame(perfLoop);}requestAnimationFrame(perfLoop);`);const start=performance.now();while(r.evalScript('perfFrames')<120&&performance.now()-start<12000)await new Promise(resolve=>setTimeout(resolve,50));off();return {guestFrames:r.evalScript('perfFrames'),paint,heapBytes:performance.memory?.usedJSHeapSize??null,bitmapBytes:r.graphicsStats.pixels*4};});
 assert.equal(performanceResult.guestFrames,120);
 const lifecycle=await page.evaluate(async()=>{const e=window.__ENGINE__,r=e.scriptRuntime;const result=r.evalScript(`var invalid=false;try{canvas.width=999999}catch(e){invalid=e.name==='RangeError'};var denied=false;try{g.getImageData(0,0,1000,1000)}catch(e){denied=e.name==='RangeError'};canvas.width=400;var reset=Array.from(g.getImageData(350,30,1,1).data);canvas.remove();var detached=canvas.getContext('2d')===g;JSON.stringify({invalid,denied,reset,detached})`);await e.loadDocument('<body>New document</body>',location.origin+'/new');return {result:JSON.parse(result),after:r.graphicsStats,oldDisposed:r.ctx===null&&r.evalScript("try { g.fillRect(0,0,1,1); false } catch(e) { true }")===undefined};});
 console.log('lifecycle',JSON.stringify(lifecycle));assert.equal(lifecycle.result.invalid,true);assert.equal(lifecycle.result.denied,true);assert.deepEqual(lifecycle.result.reset,[0,0,0,0]);assert.equal(lifecycle.result.detached,true);assert.equal(lifecycle.after.contexts,0);assert.equal(lifecycle.oldDisposed,true);
 const report={result,actual:{frames:actual.frames,rect:actual.rect,paintSamples:actual.captures.map(({time,paintMs})=>({time,paintMs})),blankPaintMs:before.times},comparison:{pixels,changed,max,fraction:changed/pixels},performance:performanceResult,lifecycle,backend:'Chromium software (--disable-gpu)'};await writeFile(`${out}/report.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));assert.ok(changed/pixels<0.025,'guest canvas composition differs from reference');
 }
} finally {await browser.close();}
