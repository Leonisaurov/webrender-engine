import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const base=process.env.BASE_URL||'http://127.0.0.1:3000',out=process.env.GRAPHICS_OUT||'artifacts/graphics-e1',width=480,height=320;
const code=await readFile(new URL('../public/target/graphics-advanced.js',import.meta.url),'utf8');
await mkdir(out,{recursive:true});const browser=await pw.chromium.launch({args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width,height}});
 await page.goto(`${base}/?doc=/target/graphics-advanced.html&vw=${width}&vh=${height}`,{waitUntil:'domcontentloaded',timeout:15000});
 assert.ok((await page.evaluate(()=>location.href)).startsWith(base));
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 await page.evaluate(()=>window.__ENGINE__.ensureScriptRuntime());
 await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('tile')?._loadedImage?.complete===true,null,{timeout:15000});
 await page.evaluate(code=>window.__ENGINE__.scriptRuntime.evalScript(code,'graphics-advanced.js'),code);
 try { await page.waitForFunction(()=>window.__ENGINE__.scriptRuntime.evalScript('typeof advancedChecks!=="undefined"&&(advancedChecks!==null||advancedFailure!==null)'),null,{timeout:15000}); }
 catch (error) { const state=await page.evaluate(()=>{const e=window.__ENGINE__;return {guest:e.scriptRuntime.evalScript('JSON.stringify({checks:typeof advancedChecks==="undefined"?"undefined":advancedChecks,failure:typeof advancedFailure==="undefined"?"undefined":advancedFailure})'),console:e.consoleEntries.slice(-12).map(x=>({level:x.level,source:x.source,parts:x.parts}))};});throw new Error(`Canvas advanced guest did not settle: ${JSON.stringify(state)}; ${error.message}`); }
 const actual=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();return {failure:e.scriptRuntime.evalScript('advancedFailure'),checks:e.scriptRuntime.evalScript('advancedChecks'),image:e.canvas.toDataURL(),stats:e.scriptRuntime.graphicsStats};});
 assert.equal(actual.failure,null,actual.failure);console.log('guest',actual.checks,actual.stats);
 const ref=await browser.newPage({viewport:{width,height}});await ref.send('Page.bringToFront');await ref.goto(`${base}/target/graphics-advanced.html`,{waitUntil:'domcontentloaded',timeout:15000});
 await ref.waitForFunction(()=>document.getElementById('tile')?.complete===true,null,{timeout:10000});
 await ref.evaluate(code=>(0,eval)(code),code);
 await ref.waitForFunction(()=>advancedChecks!==null||advancedFailure!==null,null,{timeout:10000});
 const expected=await ref.evaluate(()=>({checks:advancedChecks,failure:advancedFailure}));assert.equal(expected.failure,null,expected.failure);
 const png=Buffer.from(actual.image.split(',')[1],'base64'),reference=await ref.screenshot();await writeFile(`${out}/advanced-aurora.png`,png);await writeFile(`${out}/advanced-chromium.png`,reference);
 const a=PNG.sync.read(png),b=PNG.sync.read(reference);let changed=0,max=0;const diff=new PNG({width,height});
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;let d=0;for(let c=0;c<4;c++)d=Math.max(d,Math.abs(a.data[i+c]-b.data[i+c]));diff.data.set([d,0,0,255],i);if(y>=55&&y<265&&x>=50&&x<430){if(d>2)changed++;max=Math.max(max,d);}}
 await writeFile(`${out}/advanced-diff.png`,PNG.sync.write(diff));
 // Deliberately change virtual origin without changing actual host; the image source must be rejected.
 const security=await page.evaluate(()=>{const e=window.__ENGINE__,old=e.baseUrl;e.baseUrl='https://example.invalid/';try{return e.scriptRuntime.evalScript(`(function(){const c=document.getElementById('scene').getContext('2d');try{c.drawImage(document.getElementById('tile'),0,0);return false}catch(e){return e.name==='SecurityError'}})()`)}finally{e.baseUrl=old;}});
 const report={checks:actual.checks,reference:expected.checks,stats:actual.stats,comparison:{pixels:79800,changed,max},security,backend:'Chromium software'};await writeFile(`${out}/advanced-report.json`,JSON.stringify(report,null,2));console.log(report);
 assert.deepEqual(actual.checks,expected.checks);assert.deepEqual(actual.checks.pathPixel,[233,93,112,255]);assert.deepEqual(actual.checks.dataPixel,[0,255,0,255]);assert.equal(actual.checks.closed,true);assert.equal(security,true);assert.equal(actual.stats.contexts,2);assert.equal(changed,0);
}finally{await browser.close();}
