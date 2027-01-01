import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const mode=process.env.GRADIENT_MODE??'candidate';
const out=process.env.GRADIENT_OUT??'artifacts/repeating-gradient-boundary';
await mkdir(out,{recursive:true});
const size={width:160,height:130};
const original='repeating-linear-gradient(0deg,#fff 0,#fff 29px,#cbd5e1 29px,#cbd5e1 30px)';
const cases=[];
for(const height of [21,23.25,90,31,13.5,100])for(const top of [0,8,17.6])cases.push({name:'original',height,top,gradient:original});
for(const height of [21,23.25,90,31,13.5,100])for(const top of [0,8,17.6])cases.push({name:'explicit-zero-equivalent',height,top,gradient:original.replace('#fff 0,','#fff 0px,')});
for(const [name,gradient] of [
 ['explicit-shifted-boundary','repeating-linear-gradient(0deg,#fff 29px,#cbd5e1 29px,#cbd5e1 30px)'],
 ['negative','repeating-linear-gradient(0deg,#e02020 -10px,#e02020 0px,#2040e0 0px,#2040e0 10px)'],
 ['positive','repeating-linear-gradient(0deg,#e02020 10px,#e02020 20px,#2040e0 20px,#2040e0 30px)'],
 ['more-than-one','repeating-linear-gradient(0deg,#e02020 140%,#e02020 150%,#2040e0 150%,#2040e0 160%)'],
 ['mixed-percent','repeating-linear-gradient(0deg,#e02020 -25%,#e02020 0%,#2040e0 0%,#2040e0 25%)'],
 ['hard-stop-order','repeating-linear-gradient(0deg,#e02020 0px,#e02020 12px,#2040e0 12px,#2040e0 24px)'],
 ['zero-period','repeating-linear-gradient(0deg,#e02020 5px,#2040e0 5px)'],
])for(const height of [21,100])cases.push({name,height,top:8,gradient});
const server=createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><style>html,body{margin:0;padding:0;background:#14213d}</style><body></body>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser;
const results=[];
try {
 const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'GradientTest',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'scripts-disabled',setup(builder){
  builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'gradient-test'}));
  builder.onLoad({filter:/.*/,namespace:'gradient-test'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled'); } }",loader:'js'}));
 }}]});
 const valuesBundle=await build({entryPoints:[process.env.GRADIENT_VALUES_ENTRY??'src/engine/css/values.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
 const {parseGradient,normalizedGradientStops}=await import('data:text/javascript;base64,'+Buffer.from(valuesBundle.outputFiles[0].text).toString('base64'));
 const stopRows=cases.map(c=>{
  const grad=parseGradient(c.gradient);assert.ok(grad&&grad.repeating,JSON.stringify(c));
  const stops=normalizedGradientStops(grad.stops,c.height,undefined,true);
  return {...c,parsedStops:grad.stops.map(s=>({pos:s.pos,length:s.length,color:[s.color.r,s.color.g,s.color.b]})),positions:stops.map(s=>s.pos),inRange:stops.every(s=>Number.isFinite(s.pos)&&s.pos>=0&&s.pos<=1),ordered:stops.every((s,i)=>!i||s.pos>=stops[i-1].pos)};
 });
 // Colors at a cycle seam must retain previous cycle's terminal color first.
 const grammar=['linear','radial'].flatMap(kind=>['0','-0','+0','.0','0.00','00','0px','1','-1'].map(value=>{
  const grad=parseGradient(kind+'-gradient('+(kind==='linear'?'0deg':'circle')+',white '+value+',white 29px,#cbd5e1 29px,#cbd5e1 30px)');
  return {kind,value,stops:grad?.stops.map(s=>({pos:s.pos,length:s.length,color:[s.color.r,s.color.g,s.color.b]}))};
 }));
 const seam=normalizedGradientStops(parseGradient('repeating-linear-gradient(0deg,red 0px,red 10px,blue 10px,blue 20px)').stops,100,undefined,true);
 const seamZero=seam.filter(s=>s.pos===0).map(s=>[s.color.r,s.color.g,s.color.b]);
 const seamOne=seam.filter(s=>s.pos===1).map(s=>[s.color.r,s.color.g,s.color.b]);
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:320,height:130},deviceScaleFactor:1});
 await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
 for(const [index,c] of cases.entries()){
  const html='<html><body style="margin:0;background:#14213d"><div style="position:absolute;left:0;top:'+c.top+'px;width:140px;height:'+c.height+'px;background:'+c.gradient+'"></div></body></html>';
  const failure=await page.evaluate(async({html,base,size})=>{
   globalThis.previousGradientEngine?.destroy();
   globalThis.previousGradientEngine=null;
   document.body.replaceChildren();
   const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:160px;height:130px';document.body.append(canvas);
   const frame=document.createElement('iframe');frame.style.cssText='position:absolute;left:160px;top:0;border:0;width:160px;height:130px';frame.setAttribute('sandbox','allow-same-origin');
   frame.srcdoc=html;document.body.append(frame);
   let e;
   try{e=new globalThis.GradientTest.RenderEngine({canvas,viewport:size,dpr:1,pageScripting:{javascript:false,lua:false},showScrollbars:false});globalThis.previousGradientEngine=e;await e.loadDocument(html,base+'/gradient-minimal.html');e.flushLayout();e.paint();return null;}
   catch(error){return String(error);}
  },{html,base,size});
  await page.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.readyState==='complete',null,{timeout:10000});
  const shot=await page.screenshot();
  const image=PNG.sync.read(shot);
  let pixels=0,exact=0,over2=0,stable=0,stableOver2=0,maxDiff=0;
  const candidateBytes=[],referenceBytes=[],mismatchRows=new Map();
  const at=(x,y)=>image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+4);
  const diff=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i]))); // Buffer.map stays byte-safe
  for(let y=Math.ceil(c.top)+1;y<Math.floor(c.top+c.height)-1;y++)for(let x=1;x<139;x++){
   const reference=at(x+160,y),candidate=at(x,y),delta=diff(candidate,reference);
   candidateBytes.push(...candidate);referenceBytes.push(...reference);
   pixels++;if(!delta)exact++;if(delta>2){over2++;mismatchRows.set(y,(mismatchRows.get(y)??0)+1);}maxDiff=Math.max(maxDiff,delta);
   if(diff(reference,at(x+160,y-1))===0&&diff(reference,at(x+160,y+1))===0){stable++;if(delta>2)stableOver2++;}
  }
  const sha=bytes=>createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  const row={...c,failure,pixels,exact,over2,stable,stableOver2,maxDiff,mismatchRows:[...mismatchRows],guestCropSHA256:sha(candidateBytes),referenceCropSHA256:sha(referenceBytes)};results.push(row);
  if(index===0||index===6||index===18||failure||over2)await writeFile(out+'/'+mode+'-'+index+'.png',shot);
  console.log('REPEATING_GRADIENT_BOUNDARY',JSON.stringify(row));
 }
 await writeFile(out+'/'+mode+'.json',JSON.stringify({mode,stopRows,grammar,seamZero,seamOne,results},null,2)+'\n');
 const originals=results.filter(c=>c.name==='original');
 const originalStops=stopRows.filter(c=>c.name==='original');
 const equivalents=results.filter(c=>c.name==='explicit-zero-equivalent');
 assert.equal(equivalents.length,18);
 assert.ok(equivalents.every(row=>!row.failure),'valid explicit-zero reference must render on all source revisions');
 if(mode==='baseline'){
  assert.equal(originals.filter(c=>c.failure?.includes('IndexSizeError')).length,9,'original reproducer must fail exactly 9/18');
  assert.ok(stopRows.some(row=>!row.inRange),'must independently observe invalid normalized stop');
  assert.ok(originalStops.every(row=>row.parsedStops.length===3),'unitless zero was omitted before')
 }else if(mode==='endpoint-only'){
  assert.ok(stopRows.every(row=>row.inRange&&row.ordered),'endpoint-only boundary range/order');
  assert.ok(results.every(row=>!row.failure),'endpoint-only must remove crash');
  assert.ok(originalStops.every(row=>row.parsedStops.length===3),'endpoint-only does not repair parser');
  assert.ok(originals.some(row=>row.stableOver2>0),'endpoint-only still differs on original visual');
 }else{
  assert.ok(stopRows.every(row=>row.inRange&&row.ordered),JSON.stringify(stopRows.filter(row=>!row.inRange||!row.ordered)));
  assert.ok(originalStops.every(row=>row.parsedStops.length===4&&row.parsedStops[0].pos===0),'unitless zero explicitly preserved');
  for(const row of grammar){const valid=row.value!=='1'&&row.value!=='-1';assert.equal(row.stops.length,valid?4:3,JSON.stringify(row));if(valid&&row.value!=='0px')assert.equal(row.stops[0].pos,0);}
  assert.equal(seamZero.length,2);assert.equal(seamOne.length,2);assert.notDeepEqual(seamZero[0],seamZero[1]);assert.deepEqual(seamZero,seamOne);
  assert.ok(results.every(row=>!row.failure),JSON.stringify(results.filter(row=>row.failure)));
  // Preserve exact old explicit-zero paint as a matched independent control.
  // Fractional positioning has pre-existing edge raster differences: do NOT
  // loosen their threshold or relabel them as fully pixel-identical. Exact
  // hashes must match the old valid 0px source, including every differing pixel.
  const baseline=JSON.parse(await readFile(out+'/baseline.json','utf8'));
  const oldEquivalent=baseline.results.filter(c=>c.name==='explicit-zero-equivalent');
  const matched=originals.concat(equivalents).map(row=>{
   const old=oldEquivalent.find(c=>c.height===row.height&&c.top===row.top);
   assert.ok(old&&!old.failure,JSON.stringify(row));
   assert.equal(row.guestCropSHA256,old.guestCropSHA256,'candidate vs old valid 0px guest '+JSON.stringify(row));
   assert.equal(row.referenceCropSHA256,old.referenceCropSHA256,'native reference zero-unit equivalence '+JSON.stringify(row));
   if(Number.isInteger(row.top))assert.equal(row.exact,row.pixels,JSON.stringify(row));
   return {name:row.name,height:row.height,top:row.top,exact:row.exact,pixels:row.pixels,stableOver2:row.stableOver2,matchedOldValid:true};
  });
  assert.ok(results.filter(row=>!['original','explicit-zero-equivalent'].includes(row.name)).every(row=>row.pixels>0&&row.stable>0&&row.stableOver2===0),JSON.stringify(results.filter(row=>row.stableOver2!==0)));
  await writeFile(out+'/matched-old-explicit-zero.json',JSON.stringify(matched,null,2)+'\n');
  console.log('REPEATING_GRADIENT_MATCHED_VALID_ZERO',JSON.stringify(matched));
 }
}finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
