import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {PNG} from 'pngjs';
import pixelmatch from 'pixelmatch';
import pw from './cdp.mjs';

const base=process.env.BASE_URL||'http://127.0.0.1:18476';
const filename='/target/css-compatibility/visual.html';
const size={width:640,height:480};
const out='artifacts/css-compatibility-lab';
mkdirSync(out,{recursive:true});
const browser=await pw.chromium.launch();
const report={schemaVersion:1,sourceBaseline:'8fb47ebde9c33ac3122a8b1b524a37365892ebaa',executedCheckout:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),viewport:size,dpr:1,source:filename,visual:[]};
try{
 const page=await browser.newPage({viewport:size,deviceScaleFactor:1});await page.goto(base+'/',{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 await page.evaluate(async({base,filename,size})=>{
  const canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;canvas.style.cssText='position:fixed;top:0;left:0;z-index:2147483647;width:640px;height:480px';
  document.body.append(canvas);const engine=new window.__ENGINE__.constructor({canvas,viewport:size,dpr:1,pageScripting:{javascript:true,lua:false},showScrollbars:false});window.cssLabEngine=engine;
  const html=await(await fetch(base+filename)).text();await engine.loadDocument(html,base+filename);
 },{base,filename,size});
 await page.waitForFunction(()=>window.cssLabEngine?.ready===true&&!!window.cssLabEngine.scriptRuntime,null,{timeout:60000});
 const reference=await browser.newPage({viewport:size,deviceScaleFactor:1});await reference.goto(base+filename,{waitUntil:'load',timeout:30000});
 await reference.waitForFunction(()=>typeof window.cssLabMeasure==='function');
 await reference.evaluate(async()=>{await document.fonts.ready;});
 await page.send('Page.bringToFront');
 // Wait for local font decoding/registration without requiring a false
 // success. Actual control geometry is recorded and distinguishes font
 // availability from stretch selection.
 await page.evaluate(async()=>{if(document.fonts)await document.fonts.ready;window.cssLabEngine.flushLayout();window.cssLabEngine.paint();});
 report.aurora=await page.evaluate(()=>JSON.parse(window.cssLabEngine.scriptRuntime.evalScript('JSON.stringify(window.cssLabMeasure())')));
 report.reference=await reference.evaluate(()=>window.cssLabMeasure());
 report.nativeFontStatus=await reference.evaluate(()=>({narrow:document.fonts.check('20px LabNarrow'),wide:document.fonts.check('20px LabWide'),faces:Array.from(document.fonts).map(f=>({family:f.family,stretch:f.stretch,status:f.status}))}));
 const w=(o,id)=>o.values[id].rect.width;
 report.fontControls={aurora:{narrow:w(report.aurora,'narrow-control'),wide:w(report.aurora,'wide-control'),condensed:w(report.aurora,'stretch-condensed'),expanded:w(report.aurora,'stretch-expanded')},reference:{narrow:w(report.reference,'narrow-control'),wide:w(report.reference,'wide-control'),condensed:w(report.reference,'stretch-condensed'),expanded:w(report.reference,'stretch-expanded')}};
 assert.ok(report.nativeFontStatus.narrow&&report.nativeFontStatus.wide&&report.fontControls.reference.wide-report.fontControls.reference.narrow>20,'reference original font control must render distinct widths');
 report.fontControls.auroraControlsMatch=Math.abs(report.fontControls.aurora.narrow-report.fontControls.reference.narrow)<1&&Math.abs(report.fontControls.aurora.wide-report.fontControls.reference.wide)<1;
 // Actual samples at the top of each section on both same-viewport surfaces.
 // Pixel mismatches are observations, not broad conformance assertions.
 for(const id of ['font','line-height','position','sizing','box','control']){
  console.log('CSS_LAB_VISUAL_SECTION',id);
  await page.send('Page.bringToFront');
  const image=await page.evaluate(id=>{const e=window.cssLabEngine;e.flushLayout();const box=e.document.getElementById(id)._primaryBox;e.setRootScroll(0,Math.max(0,box.y-8),{behavior:'instant'});e.paint();return e.canvas.toDataURL('image/png').split(',')[1]},id);
  const aurora=PNG.sync.read(Buffer.from(image,'base64'));
  await reference.send('Page.bringToFront');
  await reference.evaluate(id=>window.scrollTo(0,Math.max(0,document.getElementById(id).getBoundingClientRect().top+window.scrollY-8)),id);
  const native=PNG.sync.read(await reference.screenshot({path:out+'/'+id+'-reference.png'}));
  writeFileSync(out+'/'+id+'-aurora.png',PNG.sync.write(aurora));
  assert.equal(aurora.width,native.width);assert.equal(aurora.height,native.height);
  const diff=new PNG({width:native.width,height:native.height});const count=pixelmatch(aurora.data,native.data,diff.data,native.width,native.height,{threshold:.1});
  writeFileSync(out+'/'+id+'-difference.png',PNG.sync.write(diff));report.visual.push({id,pixels:native.width*native.height,mismatched:count,percent:+(100*count/(native.width*native.height)).toFixed(3)});
 }
 // The local fixture's positive controls are expected to match, and existing
 // position discrepancy remains separately asserted by its original workflow.
 for(const id of ['bg-positive','bg-invalid'])for(const field of ['width','height','background-color'])assert.equal(report.aurora.values[id].style[field],report.reference.values[id].style[field],id+' '+field);
 const selected={};
 for(const [id,properties] of Object.entries({
 'font-order':['font-size','font-style','font-weight','font-family'],'font-slash':['font-size','line-height','font-family'],'font-reset':['font-variant-numeric'],'font-negative':['font-size','line-height'],'stretch-condensed':['font-stretch'],'stretch-expanded':['font-stretch'],'stretch-calc':['font-stretch'],'stretch-49':['font-stretch'],'stretch-200':['font-stretch'],'stretch-infinity':['font-stretch'],'lh-percent':['line-height'],'lh-number':['line-height'],'lh-calc':['line-height'],'lh-child':['line-height'],'calc-width':['width'],'variable-width':['width'],'invalid-width':['width'],'var-case':['width','--Size','--size'],'var-cycle':['width','--a','--b'],'var-color':['color'],'registered-parent':['--lab-length'],'registered-child':['--lab-length','width'],'registered-frac':['--lab-length','width'],'input-box':['width','height','box-sizing'],'input-default':['width','height','box-sizing'],'input-invalid-type':['width','height','box-sizing'],'input-text':['width','height','box-sizing'],'input-email':['width','height','box-sizing'],'input-password':['width','height','box-sizing'],'input-textarea':['width','height','box-sizing'],'input-search':['width','height','box-sizing'],'margin-recovery':['margin-top'],'padding-negative':['padding-top'],'border-recovery':['border-top-width','border-top-style'],'border-image-reset':['border-image-source'],'bg-positive':['background-size'],'bg-invalid':['background-color'],...Object.fromEntries(Array.from({length:8},(_,i)=>['pos-'+i,['background-position']]))
 })){
  const a=report.aurora.values[id],r=report.reference.values[id];selected[id]={aurora:Object.fromEntries(properties.map(p=>[p,a.style[p]])),reference:Object.fromEntries(properties.map(p=>[p,r.style[p]])),geometry:{aurora:[a.rect.width,a.rect.height],reference:[r.rect.width,r.rect.height]}};
 }
 report.selected=selected;
 // Isolate the original repeating-gradient paint exception rather than
 // allowing the diagnostic decoration to prevent unrelated cases rendering.
 report.gradientProbe=await page.evaluate(async({base,filename,size})=>{
  const c=document.createElement('canvas'),e=new window.__ENGINE__.constructor({canvas:c,viewport:size,dpr:1,pageScripting:{javascript:false,lua:false},showScrollbars:false});
  const source=(await(await fetch(base+filename)).text()).replace('</head>','<style>.lines{background:repeating-linear-gradient(0deg,#fff 0,#fff 29px,#cbd5e1 29px,#cbd5e1 30px)}</style></head>');
  let section='load';try{await e.loadDocument(source,base+filename);e.flushLayout();for(section of ['font','line-height','position']){e.rootScroll.y=Math.max(0,e.document.getElementById(section)._primaryBox.y-8);e.paint();}return {observed:false};}catch(error){return {observed:true,section,error:String(error)};}finally{e.destroy();}
 },{base,filename,size});
 report.gradientMinimal=await page.evaluate(async({base,size})=>{
  const cases=[];for(const height of [21,23.25,90,31,13.5,100])for(const top of [0,8,17.6]){
   const c=document.createElement('canvas'),e=new window.__ENGINE__.constructor({canvas:c,viewport:size,dpr:1,pageScripting:{javascript:false,lua:false},showScrollbars:false});
   const html='<html><body style="margin:0"><div style="position:absolute;left:0;top:'+top+'px;width:140px;height:'+height+'px;background:repeating-linear-gradient(0deg,#fff 0,#fff 29px,#cbd5e1 29px,#cbd5e1 30px)"></div></body></html>';
   try{await e.loadDocument(html,base+'/gradient-minimal.html');e.flushLayout();e.paint();cases.push({height,top,observed:false});}catch(error){cases.push({height,top,observed:true,error:String(error)});}finally{e.destroy();}
  }
  return cases;
 },{base,size});
 report.supportDifferences=Object.keys(report.aurora.support).filter(k=>report.aurora.support[k]!==report.reference.support[k]).map(k=>({case:k,aurora:report.aurora.support[k],reference:report.reference.support[k]}));
 console.log('CSS_LAB_MEASURE',JSON.stringify({executedCheckout:report.executedCheckout,fontControls:report.fontControls,gradientProbe:report.gradientProbe,gradientMinimal:report.gradientMinimal,visual:report.visual,selected:report.selected,supportDifferences:report.supportDifferences,support:{aurora:report.aurora.support,reference:report.reference.support}}));
}finally{writeFileSync(out+'/measurements.json',JSON.stringify(report,null,2)+'\n');await browser.close();}
