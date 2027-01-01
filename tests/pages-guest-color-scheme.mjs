import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {PNG} from 'pngjs';
import pw from './cdp.mjs';

const baseline=process.env.AURORA_SCHEME_BASELINE==='1';
const base=process.env.BASE_URL||'http://127.0.0.1:3000';
const out='artifacts/guest-color-scheme';
mkdirSync(out,{recursive:true});
const html=(decl='color-scheme:light dark',meta='')=>`<!doctype html><html><head>${meta}<style>
html {margin:0;${decl}} body {margin:0}
.chip {position:absolute;top:4px;width:16px;height:16px}
#media{left:4px;background:rgb(18,80,120)}
@media(prefers-color-scheme:dark){#media{background:rgb(123,42,201)}}
#used{left:24px;background:light-dark(rgb(35,110,50),rgb(210,105,24))}
#fixed{left:44px;background:rgb(96,134,172)}
#gradient{left:64px;background:linear-gradient(light-dark(rgb(4,160,160),rgb(180,44,100)),light-dark(rgb(4,160,160),rgb(180,44,100)))}
input{position:absolute;left:4px;top:34px;width:48px;height:24px}
</style></head><body><i class="chip" id="media"></i><i class="chip" id="used"></i><i class="chip" id="fixed"></i><i class="chip" id="gradient"></i><input aria-label="Field"><script>
globalThis.themeEvents=[];globalThis.themeQuery=matchMedia('(prefers-color-scheme:dark)');
themeQuery.addEventListener('change',e=>themeEvents.push(e.matches));
</script></body></html>`;
const samples={media:[10,10],used:[30,10],fixed:[50,10],gradient:[70,10],field:[12,42],canvas:[110,70]};
const rgba=(png,x,y)=>Array.from(png.data.subarray((y*png.width+x)*4,(y*png.width+x)*4+4));
const browser=await pw.chromium.launch();
const evidence={baseline,checks:[]};
try{
 const page=await browser.newPage({viewport:{width:800,height:600},deviceScaleFactor:1});
 const ref=await browser.newPage({viewport:{width:120,height:80},deviceScaleFactor:1});
 const media=async(p,value)=>{await p.send('Page.bringToFront');await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-color-scheme',value}]});};
 await media(page,'light');
 await page.goto(base+'/',{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 const ui=await page.evaluate(()=>({selector:!!document.querySelector('#guest-color-scheme'),initial:window.__ENGINE__.mediaFeatures.colorScheme}));
 assert.equal(ui.initial,'light');
 assert.equal(ui.selector,!baseline);
 // Exercise the actual UI, including storage, system reset, and persisted explicit preference.
 if(!baseline){
  const choose=async(choice)=>{await page.evaluate(choice=>{const s=document.querySelector('#guest-color-scheme');s.value=choice;s.dispatchEvent(new Event('change',{bubbles:true}));},choice);};
  await choose('dark');
  assert.deepEqual(await page.evaluate(()=>[window.__ENGINE__.mediaFeatures.colorScheme,localStorage.getItem('aurora-guest-color-scheme')]),['dark','dark']);
  await media(page,'dark');await page.waitForFunction(()=>matchMedia('(prefers-color-scheme:dark)').matches);await page.waitForFunction(()=>document.querySelector('#guest-color-scheme option').text.includes('oscuro'));
  await media(page,'light');await page.waitForFunction(()=>!matchMedia('(prefers-color-scheme:dark)').matches);await page.waitForFunction(()=>document.querySelector('#guest-color-scheme option').text.includes('claro'));
  assert.equal(await page.evaluate(()=>window.__ENGINE__.mediaFeatures.colorScheme),'dark','explicit choice survives host change');
  await choose('auto');assert.deepEqual(await page.evaluate(()=>[window.__ENGINE__.mediaFeatures.colorScheme,localStorage.getItem('aurora-guest-color-scheme')]),['light',null]);
  await media(page,'dark');await page.waitForFunction(()=>window.__ENGINE__.mediaFeatures.colorScheme==='dark');
  await media(page,'light');await page.waitForFunction(()=>window.__ENGINE__.mediaFeatures.colorScheme==='light');
 }
 // Independent engine and genuine guest JS matchMedia. No reference-browser
 // execution is used by the Aurora side.
 await page.evaluate(async({html,url})=>{
  const c=document.createElement('canvas');c.width=120;c.height=80;c.style.cssText='position:fixed;left:0;top:0;width:120px;height:80px;z-index:2147483647';
  document.body.append(c);window.schemeCanvas=c;
  const e=new window.__ENGINE__.constructor({canvas:c,viewport:{width:120,height:80},dpr:1,pageScripting:{javascript:true,lua:false}});
  window.schemeEngine=e;await e.loadDocument(html,url);
 },{html:html(),url:base+'/scheme-fixture.html'});
 const render=async(label,preferred,source)=>{
  await media(ref,preferred);await ref.goto('data:text/html,'+encodeURIComponent(source),{waitUntil:'load',timeout:15000});
  const reference=PNG.sync.read(await ref.screenshot({path:out+'/'+label+'-reference.png'}));
  const refDark=await ref.evaluate(()=>matchMedia('(prefers-color-scheme:dark)').matches);assert.equal(refDark,preferred==='dark');
  const nativeColor=await ref.evaluate(()=>getComputedStyle(document.documentElement).color);
  await page.send('Page.bringToFront');
  const actual=await page.evaluate(({samples})=>{
    const e=window.schemeEngine;e.flushLayout();e.paint();
    const c=window.schemeCanvas.getContext('2d');
    return {colors:Object.fromEntries(Object.entries(samples).map(([key,[x,y]])=>[key,Array.from(c.getImageData(x,y,1,1).data)])),metaHeadPointer:!!e.document.head,metaHeadInTree:!!e.document.documentElement.querySelector('head'),metaInTree:e.document.documentElement.querySelector('head')?.querySelectorAll('meta').map(m=>m.getAttribute('content'))??[],rootColor:e.document.documentElement._computedStyle.get('color'),scheme:e.document.documentElement._computedStyle.get('color-scheme'),media:e.evaluateMediaQuery('(prefers-color-scheme:dark)'),events:e.scriptRuntime?.evalScript('JSON.stringify(globalThis.themeEvents||[])')??null,guest:e.scriptRuntime?.evalScript('globalThis.themeQuery.matches')??null};
  },{samples});
  await page.screenshot({path:out+'/'+label+'-aurora.png'});
  const expected=Object.fromEntries(Object.entries(samples).map(([key,[x,y]])=>[key,rgba(reference,x,y)]));
  const mismatched=Object.keys(samples).filter(k=>actual.colors[k].join(',')!==expected[k].join(','));
  const row={label,preferred,actual,expected,nativeColor,mismatched};evidence.checks.push(row);
  assert.equal(actual.media,preferred==='dark');assert.equal(actual.guest,preferred==='dark');
  assert.deepEqual(actual.colors.media,expected.media);assert.deepEqual(actual.colors.fixed,expected.fixed);
  const channel=s=>String(s).match(/[-\d.]+/g)?.slice(0,3).map(Number);
  if(!baseline){assert.deepEqual(mismatched,[],label+': paint mismatch');assert.deepEqual(channel(actual.rootColor),channel(nativeColor),label+': root text');}
  return row;
 };
 await render('auto-light','light',html());
 await page.evaluate(baseline=>{const e=window.schemeEngine;if(baseline)e.setMediaFeatures({colorScheme:'dark'});else e.setColorSchemePreference('dark');},baseline);
 const forced=await render('forced-dark-host-light','dark',html());
 if(baseline){
  assert.ok(forced.mismatched.includes('canvas')&&forced.mismatched.includes('used')&&forced.mismatched.includes('field'),'baseline must expose hardcoded/host-dependent colors');
 }else{
  assert.deepEqual(JSON.parse(forced.actual.events),[true]);
  await media(page,'dark');await page.waitForFunction(()=>matchMedia('(prefers-color-scheme:dark)').matches);
  await page.evaluate(()=>window.schemeEngine.setColorSchemePreference('light'));
  const pinned=await render('forced-light-host-dark','light',html());assert.deepEqual(JSON.parse(pinned.actual.events),[true,false]);
  await page.evaluate(()=>window.schemeEngine.setColorSchemePreference('auto'));
  const automatic=await render('auto-dark','dark',html());assert.deepEqual(JSON.parse(automatic.actual.events),[true,false,true]);
  await media(page,'light');await page.waitForFunction(()=>window.schemeEngine.mediaFeatures.colorScheme==='light');
  const reset=await render('auto-host-change-light','light',html());assert.deepEqual(JSON.parse(reset.actual.events),[true,false,true,false]);
  // An explicit preference is not an author CSS override; normal and
  // light-only pages remain light, while still observing dark media queries.
  await page.evaluate(()=>window.schemeEngine.setColorSchemePreference('dark'));
  for(const [label,source] of [['light-only',html('color-scheme:only light')],['normal',html('color-scheme:normal')],['meta-opt-in',html('','<meta name="color-scheme" content="light dark">')],['author-over-meta',html('color-scheme:light','<meta name="color-scheme" content="dark">')],['fixed-root',html('color-scheme:light dark;background:rgb(20,32,88)')]]){
    await page.evaluate(async({source,url})=>window.schemeEngine.loadDocument(source,url),{source,url:base+'/'+label+'.html'});
    await render(label,'dark',source);
  }
 }
 await page.evaluate(()=>window.schemeEngine.destroy());
}finally{
 writeFileSync(out+'/evidence.json',JSON.stringify(evidence,null,2)+'\n');console.log('GUEST_COLOR_SCHEME',JSON.stringify(evidence));
 await browser.close();
}
