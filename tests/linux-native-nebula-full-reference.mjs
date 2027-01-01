import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [out,base]=process.argv.slice(2),native=JSON.parse(fs.readFileSync(path.join(out,'native-report.json'),'utf8'));
const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const report={matches:[],scriptEnabledControls:[],samePolicy:'original markup and assets, only original external app.js blocked in reference to match native guest-script-disabled policy'};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function state(page){
 return await page.evaluate(()=>{
  const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect(),c=getComputedStyle(e);return {x:r.x,y:r.y,w:r.width,h:r.height,display:c.display,visibility:c.visibility,opacity:c.opacity,position:c.position,background:c.backgroundColor};};
  const ids=['siteHeader','features','showcase','tabs-section','pricing','comparison','testimonials','faq','contact','siteFooter','themeToggle','navBurger','openModal','modalOverlay','contactForm'];
  const sections=ids.map(id=>({id,...(rect(document.getElementById(id))||{})}));
  const footer=document.querySelector('footer');if(footer)sections.push({id:'footer',...rect(footer)});
  return {viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,scrollY,scrollX,documentHeight:document.documentElement.scrollHeight,themeClass:document.documentElement.className,
   media:{dark:matchMedia('(prefers-color-scheme:dark)').matches,coarse:matchMedia('(pointer:coarse)').matches,hover:matchMedia('(hover:hover)').matches},
   sections,images:Array.from(document.images).map(e=>({loaded:e.complete&&e.naturalWidth>0,natural:[e.naturalWidth,e.naturalHeight],rect:rect(e)})),
   fonts:document.fonts.status,visibleSections:sections.filter(r=>r.h>0&&r.y<innerHeight&&r.y+r.h>0&&r.display!=='none').map(r=>r.id),
   visibleText:Array.from(document.querySelectorAll('h1,h2,h3,button,a,p')).filter(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&r.y<innerHeight&&r.bottom>0&&c.visibility==='visible'&&c.display!=='none';}).slice(0,60).map(e=>e.textContent.trim().slice(0,180))};
 });
}
function pixelDiff(aPath,bPath,dir,name){
 const a=PNG.sync.read(fs.readFileSync(aPath)),b=PNG.sync.read(fs.readFileSync(bPath));
 assert.equal(a.width,b.width);assert.equal(a.height,b.height);
 const exact=new PNG({width:a.width,height:a.height}),tolerant=new PNG({width:a.width,height:a.height});let diff0=0,diff16=0,sum=0,max=0;
 for(let k=0;k<a.data.length;k+=4){
  let d=0;for(let ch=0;ch<3;ch++){const x=Math.round((a.data[k+ch]*a.data[k+3]+255*(255-a.data[k+3]))/255),y=Math.round((b.data[k+ch]*b.data[k+3]+255*(255-b.data[k+3]))/255);let v=Math.abs(x-y);sum+=v;d=Math.max(d,v);}if(d>0)diff0++;if(d>16)diff16++;max=Math.max(max,d);
  exact.data.set([255,d?0:255,d?0:255,255],k);tolerant.data.set([255,d>16?0:255,d>16?0:255,255],k);
 }
 fs.writeFileSync(path.join(dir,name+'-difference-exact.png'),PNG.sync.write(exact));fs.writeFileSync(path.join(dir,name+'-difference-gt16.png'),PNG.sync.write(tolerant));
 return {pixels:a.width*a.height,mismatched:diff0,over16:diff16,percentExactDifference:100*diff0/(a.width*a.height),percentOver16:100*diff16/(a.width*a.height),meanRGB:sum/(a.width*a.height*3),max};
}
async function physicalClick(page,selector){
 const pt=await page.evaluate(sel=>{const e=document.querySelector(sel);if(!e)return null;e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null;},selector);
 if(!pt)return false;
 await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:pt.x,y:pt.y});
 await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x:pt.x,y:pt.y,button:'left',clickCount:1});
 await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:pt.x,y:pt.y,button:'left',clickCount:1});
 await delay(250);return true;
}
try{
 for(const row of native.native){
  const [w,h]=row.size;
  const dir=path.join(out,row.label);const page=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:1});
  await page.send('Network.enable');await page.send('Network.setBlockedURLs',{urls:[base+'/target/app.js*']});
  // Native host reports coarse pointer and no hover; emulate touch for parity
  // without changing page bytes. Record the actual media values.
  await page.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
  await page.goto(base+'/target/'+(row.mode==='light'?'index.html':'dark-diagnostic.html'),{waitUntil:'load',timeout:30000});
  await page.evaluate(async()=>{await document.fonts.ready;});
  if(!row.states.length){const current=await state(page),file=path.join(dir,'top-reference-only-native-failed.png');await page.screenshot({path:file});report.matches.push({label:row.label,state:'top-reference-only-native-failed',matched:false,reference:current,referencePNG:path.relative(out,file),nativeFailure:row.error});}
  for(const ev of row.states){
   const desired=ev.scroll.y;
   await page.evaluate(y=>window.scrollTo({top:y,left:0,behavior:'instant'}),desired);await delay(100);
   const current=await state(page),name=ev.name,pngPath=path.join(dir,name+'-chromium.png');
   await page.screenshot({path:pngPath});
   const confidence=ev.scroll.confidence;
   const matched=confidence!=='ambiguous'&&confidence!=='unmatched'&&Math.abs(current.scrollY-desired)<1&&current.viewport[0]===w&&current.viewport[1]===h&&current.dpr===1;
   let differences=null;
   if(matched)differences=pixelDiff(path.join(out,ev.nativePNG),pngPath,dir,name);
   report.matches.push({label:row.label,state:name,nativeScroll:ev.scroll,referenceScroll:current.scrollY,matched,reference:current,nativeVisibleText:ev.visibleText,differences,referencePNG:path.relative(out,pngPath)});
  }
  // Reference-only lower content is still useful when the native renderer
  // stops. These are explicitly unmatched, never used to compute a diff.
  const height=(await state(page)).documentHeight;
  const positions=[800,1600,2800,4400,6000,8000,Math.max(0,height-h)];
  const done=new Set();
  for(const target of positions){
   await page.evaluate(y=>window.scrollTo({top:y,left:0,behavior:'instant'}),target);await delay(80);
   const current=await state(page);if(done.has(current.scrollY))continue;done.add(current.scrollY);
   const name='reference-only-scroll-'+Math.round(current.scrollY),file=path.join(dir,name+'.png');
   await page.screenshot({path:file});report.matches.push({label:row.label,state:name,matched:false,reference:current,referencePNG:path.relative(out,file),reason:'native failure prevents corresponding physical state'});
  }
  await page.close();
 }
 // Original page, now actually execute the original app.js in Chromium only;
 // this distinguishes unsupported native JS-dependent controls from CSS.
 for(const [w,h] of [[640,400],[1100,700]]){
  const page=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:1});
  const dir=path.join(out,'reference-js-controls-'+w+'x'+h);fs.mkdirSync(dir,{recursive:true});
  await page.goto(base+'/target/index.html',{waitUntil:'load',timeout:30000});
  await page.evaluate(async()=>await document.fonts.ready);
  const steps=[];
  for(const [label,selector,probe] of [
    ['theme-dark','#themeToggle','theme'],
    ['mobile-menu','#navBurger','menu'],
    ['demo-modal','#openModal','modal'],
    ['demo-close','#modalClose','modal'],
    ['tabs-tools','[data-tab="tab-tools"]','tabs'],
    ['pricing-yearly','[data-cycle="yearly"]','pricing'],
    ['faq-first','.faq-question','faq']]){
   if(label==='mobile-menu'&&w>=900)continue;
   if(label==='demo-modal'&&w<900)await physicalClick(page,'#navBurger'); // close previous menu
   const clicked=await physicalClick(page,selector);
   const values=await page.evaluate(()=>({themeDark:document.documentElement.classList.contains('theme-dark'),themeLabel:document.getElementById('themeLabel')?.textContent,
     menuOpen:document.getElementById('mainNav')?.classList.contains('mobile-open'),modalHidden:document.getElementById('modalOverlay')?.hidden,
     activeTab:document.querySelector('.tab-panel.is-active')?.id,pricing:document.querySelector('.billing-btn.is-active')?.getAttribute('data-cycle'),
     faq:document.querySelector('.faq-item')?.className,scrollY:window.scrollY}));
   const file=path.join(dir,label+'.png');await page.screenshot({path:file});
   steps.push({label,selector,clicked,values,screenshot:path.relative(out,file)});
  }
  report.scriptEnabledControls.push({size:[w,h],steps});
  await page.close();
 }
}finally{fs.writeFileSync(path.join(out,'reference-report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
console.log('NEBULA_REFERENCE_STATES',JSON.stringify({matches:report.matches.map(x=>({label:x.label,state:x.state,nativeY:x.nativeScroll?.y??null,refY:x.referenceScroll,matched:x.matched,diff:x.differences?.percentOver16})),controls:report.scriptEnabledControls.map(x=>({size:x.size,steps:x.steps.map(s=>({label:s.label,clicked:s.clicked,values:s.values}))}))}));
