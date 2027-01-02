import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const out = process.env.FLOAT_RESIDUAL_OUT;
const width = 1280, height = 900;
const image = '/target-sites/assets/wiki-0-250px-Safari_15.png';
const repeat = 'Float text wraps beside occupied bands with words continuing through the section. ';
const css = `
  html,body { margin:0; padding:0; font:16px Arial,sans-serif; color:#111; background:#fff; }
  #fixture { width:1100px; margin:12px; }
  .case { box-sizing:border-box; width:720px; margin:0 0 12px; border:1px solid #777; padding:8px; overflow:visible; }
  .case.narrow { width:390px; }
  .label { display:block; height:20px; font:14px Arial,sans-serif; }
  .flow { line-height:20px; }
  .float { box-sizing:content-box; padding:0; border:1px solid #555; }
  .right { float:right; margin:0 0 4px 8px; }
  .left { float:left; margin:0 8px 4px 0; }
  .fixed { height:96px; }
  .auto-table { display:table; float:right; width:auto; margin:0 0 4px 8px; }
  .explicit-table { display:table; float:right; width:280px; margin:0 0 4px 8px; }
  .float img { display:block; width:auto; height:auto; }
  figcaption { display:table-caption; caption-side:bottom; padding:2px; font:14px Arial,sans-serif; line-height:18px; }
  .boundary { display:flow-root; }
  .overflow-boundary { overflow:auto; }
  .marker { display:block; width:70px; height:24px; background:#ddd; }
`;
const word = text => `<span>${text}</span>`;
const imageFloat = (id, cls, caption = '') => `<figure id="${id}" class="float ${cls}"><img id="${id}-image" src="${image}"/>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
const markup = `
<main id="fixture">
  <section class="case" id="single-case"><span class="label">single right float</span><div class="flow" id="single-flow">${imageFloat('single-right','right','single caption')}${word(repeat.repeat(3))}</div></section>
  <section class="case" id="same-side-case"><span class="label">consecutive right floats</span><div class="flow" id="same-side-flow"><div id="same-right-a" class="float right" style="width:150px;height:90px"></div><div id="same-right-b" class="float right" style="width:150px;height:70px"></div>${word(repeat.repeat(3))}</div></section>
  <section class="case" id="table-chain-case"><span class="label">displaced float followed by table floats</span><div class="flow" id="table-chain-flow"><div id="wide-right" class="float right" style="width:260px;height:160px"></div>${imageFloat('auto-table','auto-table','An intrinsic image and caption make this an automatic-width table float')}${imageFloat('explicit-table','explicit-table','Explicit table width with caption')}${word(repeat.repeat(4))}</div></section>
  <section class="case" id="fixed-before-case"><span class="label">fixed-height content before float</span><div class="flow" id="fixed-before-flow"><div id="fixed-content" class="fixed">fixed block</div>${imageFloat('fixed-auto-table','auto-table','fixed preceding height')}${word(repeat.repeat(2))}</div></section>
  <section class="case" id="wrapped-before-case"><span class="label">naturally wrapping content before float</span><div class="flow" id="wrapped-before-flow">${word(repeat.repeat(5))}${imageFloat('wrapped-auto-table','auto-table','wrapped preceding content')}${word(repeat.repeat(2))}</div></section>
  <section class="case" id="boundary-case"><span class="label">formatting-context boundaries</span><div id="outer-flow" class="flow"><div id="outer-right" class="float right" style="width:180px;height:130px"></div><div class="boundary" id="flow-root"><div id="inner-flow-root-right" class="float right" style="width:180px;height:70px"></div>${word(repeat.repeat(2))}</div><div class="overflow-boundary" id="overflow-root"><div id="inner-overflow-right" class="float right" style="width:180px;height:70px"></div>${word(repeat.repeat(2))}</div>${word(repeat.repeat(2))}</div></section>
  <section class="case" id="mixed-case"><span class="label">mixed left and right float bands with margins</span><div class="flow" id="mixed-flow"><div id="mixed-left" class="float left" style="width:180px;height:110px;margin:0 16px 7px 5px"></div><div id="mixed-right" class="float right" style="width:180px;height:80px;margin:0 5px 11px 16px"></div>${word(repeat.repeat(4))}<div id="next-margin-right" class="float right" style="width:120px;height:48px;margin:5px 5px 3px 8px"></div>${word(repeat.repeat(2))}</div></section>
</main>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width: width + 420, height: height + 80 } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil:'domcontentloaded', timeout:60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout:60000 });
  await enginePage.evaluate(({w,h}) => window.__auroraSetViewport(w,h), {w:width,h:height});
  const aurora = await enginePage.evaluate(async ({markup,css}) => {
    const engine=window.__ENGINE__, doc=engine.document;
    while(doc.body.firstChild)doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText='margin:0;background:white'; doc.body.style.cssText='margin:0;background:white';
    const root=doc.createElement('div'); root.innerHTML=markup; while(root.firstChild)doc.body.appendChild(root.firstChild);
    engine.styleSheets.push(window.__auroraParseCSS(css)); await engine.resources.loadDocumentImages(doc,engine.currentUrl);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const rect=id=>{const el=doc.getElementById(id),b=el?._primaryBox;if(!b)return null;return{x:b.x,y:b.y,width:b.width,height:b.height,marginBox:{x:b.x-b.marginLeft,y:b.y-b.marginTop,width:b.marginBoxW,height:b.marginBoxH},margin:{top:b.marginTop,right:b.marginRight,bottom:b.marginBottom,left:b.marginLeft},display:b.display}};
    const ids=['single-case','single-flow','single-right','same-side-case','same-side-flow','same-right-a','same-right-b','table-chain-case','table-chain-flow','wide-right','auto-table','explicit-table','fixed-before-case','fixed-before-flow','fixed-content','fixed-auto-table','wrapped-before-case','wrapped-before-flow','wrapped-auto-table','boundary-case','outer-flow','outer-right','flow-root','inner-flow-root-right','overflow-root','inner-overflow-right','mixed-case','mixed-flow','mixed-left','mixed-right','next-margin-right'];
    const floatIds=['single-right','same-right-a','same-right-b','wide-right','auto-table','explicit-table','fixed-auto-table','wrapped-auto-table','outer-right','inner-flow-root-right','inner-overflow-right','mixed-left','mixed-right','next-margin-right'];
    const floats=floatIds.map(id=>({id,rect:rect(id)})).filter(x=>x.rect);
    const bandsAt=(y,skip)=>floats.filter(f=>f.id!==skip&&y>=f.rect.marginBox.y&&y<f.rect.marginBox.y+f.rect.marginBox.height).map(f=>({id:f.id,side:doc.getElementById(f.id)?._computedStyle?.get('float'),...f.rect.marginBox}));
    const lines=[];
    const visit=(box,owner)=>{for(const f of box.fragments??[])if(f.text?.trim())lines.push({owner,x:f.x,y:f.y,width:f.width,height:f.height,text:f.text});for(const c of box.children??[])visit(c,c.element?.id||owner)};
    for(const id of ['single-flow','same-side-flow','table-chain-flow','fixed-before-flow','wrapped-before-flow','outer-flow','flow-root','overflow-root','mixed-flow']){const el=doc.getElementById(id);if(el?._primaryBox)visit(el._primaryBox,id)}
    const sections=ids.filter(id=>id.endsWith('-case')).map(id=>({id,rect:rect(id)}));
    const imageState=['single-right','auto-table','explicit-table','fixed-auto-table','wrapped-auto-table'].map(id=>{const im=doc.getElementById(`${id}-image`);return{id,naturalWidth:im?._loadedImage?.naturalWidth??0,naturalHeight:im?._loadedImage?.naturalHeight??0,rect:im?rect(im.id):null}});
    const observed={rects:Object.fromEntries(ids.map(id=>[id,rect(id)])),floats,sections,lines,imageState,document:{engineWidth:engine.documentWidth,engineHeight:engine.documentHeight,scrollWidth:JSON.parse(engine.scriptRuntime.evalScript('JSON.stringify({html:document.documentElement.scrollWidth,body:document.body.scrollWidth})'))}};
    const contexts=['single-flow','same-side-flow','table-chain-flow','fixed-before-flow','wrapped-before-flow','outer-flow','flow-root','overflow-root','mixed-flow'];
    observed.activeBands=Object.fromEntries(floatIds.map(id=>{const own=rect(id);return[id,own?bandsAt(own.y,id):[]]}));
    return observed;
  },{markup,css});
  const referencePage=await browser.newPage({viewport:{width,height}});
  await referencePage.goto(`${base}/?vw=${width}&vh=${height}`,{waitUntil:'domcontentloaded',timeout:60000});
  const chromium=await referencePage.evaluate(async({markup,css})=>{
    const style=document.createElement('style');style.textContent=css;document.head.appendChild(style);document.documentElement.style.cssText='margin:0;background:white';document.body.style.cssText='margin:0;background:white';document.body.innerHTML=markup;
    await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));
    const rect=id=>{const e=document.getElementById(id);if(!e)return null;const r=e.getBoundingClientRect(),s=getComputedStyle(e);return{x:r.x,y:r.y,width:r.width,height:r.height,marginBox:{x:r.x-parseFloat(s.marginLeft),y:r.y-parseFloat(s.marginTop),width:r.width+parseFloat(s.marginLeft)+parseFloat(s.marginRight),height:r.height+parseFloat(s.marginTop)+parseFloat(s.marginBottom)},margin:{top:parseFloat(s.marginTop),right:parseFloat(s.marginRight),bottom:parseFloat(s.marginBottom),left:parseFloat(s.marginLeft)},display:s.display}};
    const ids=['single-case','single-flow','single-right','same-side-case','same-side-flow','same-right-a','same-right-b','table-chain-case','table-chain-flow','wide-right','auto-table','explicit-table','fixed-before-case','fixed-before-flow','fixed-content','fixed-auto-table','wrapped-before-case','wrapped-before-flow','wrapped-auto-table','boundary-case','outer-flow','outer-right','flow-root','inner-flow-root-right','overflow-root','inner-overflow-right','mixed-case','mixed-flow','mixed-left','mixed-right','next-margin-right'];
    const floatIds=['single-right','same-right-a','same-right-b','wide-right','auto-table','explicit-table','fixed-auto-table','wrapped-auto-table','outer-right','inner-flow-root-right','inner-overflow-right','mixed-left','mixed-right','next-margin-right'];
    const floats=floatIds.map(id=>({id,rect:rect(id)})).filter(x=>x.rect);
    const lines=[];for(const id of ['single-flow','same-side-flow','table-chain-flow','fixed-before-flow','wrapped-before-flow','outer-flow','flow-root','overflow-root','mixed-flow']){const root=document.getElementById(id);if(!root)continue;for(const span of root.querySelectorAll('span')){const range=document.createRange();range.selectNodeContents(span);for(const r of range.getClientRects())lines.push({owner:id,x:r.x,y:r.y,width:r.width,height:r.height,text:span.textContent})}}
    const sections=ids.filter(id=>id.endsWith('-case')).map(id=>({id,rect:rect(id)}));
    const imageState=['single-right','auto-table','explicit-table','fixed-auto-table','wrapped-auto-table'].map(id=>{const im=document.getElementById(`${id}-image`);return{id,naturalWidth:im?.naturalWidth??0,naturalHeight:im?.naturalHeight??0,rect:im?rect(im.id):null}});
    return{rects:Object.fromEntries(ids.map(id=>[id,rect(id)])),floats,sections,lines,imageState,document:{scrollWidth:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight}};
  },{markup,css});
  const resource=await referencePage.evaluate(async url=>{const r=await fetch(url,{cache:'no-store'}),b=new Uint8Array(await r.arrayBuffer());let h=2166136261;for(const v of b)h=Math.imul(h^v,16777619);return{status:r.status,bytes:b.length,fnv1a32:(h>>>0).toString(16)}},image);
  assert.equal(resource.status,200,'fixture image resource must be available in both renderers');
  for(const result of [aurora,chromium])for(const im of result.imageState)assert.ok(im.naturalWidth===250&&im.naturalHeight===163,`${im.id} uses the shared 250x163 image`);
  if(process.env.FLOAT_RESIDUAL_ASSERT==='1'){
    const assertRightSequence=(earlierId,laterId)=>{const earlier=aurora.rects[earlierId]?.marginBox,later=aurora.rects[laterId]?.marginBox;assert.ok(earlier&&later,`${earlierId} and ${laterId} have margin boxes`);assert.ok(later.x+later.width<=earlier.x+.01||later.y>=earlier.y+earlier.height-.01,`${laterId} must be left of ${earlierId} or below its bottom margin edge; earlier=${JSON.stringify(earlier)}, later=${JSON.stringify(later)}`)};
    for(const pair of [['same-right-a','same-right-b'],['single-right','same-right-a'],['wide-right','auto-table'],['auto-table','explicit-table']])assertRightSequence(...pair);
    const mixedLeft=aurora.rects['mixed-left'].marginBox,mixedRight=aurora.rects['mixed-right'].marginBox;
    const mixedOverlap=mixedLeft.x<mixedRight.x+mixedRight.width-.01&&mixedLeft.x+mixedLeft.width>mixedRight.x+.01&&mixedLeft.y<mixedRight.y+mixedRight.height-.01&&mixedLeft.y+mixedLeft.height>mixedRight.y+.01;
    assert.ok(!mixedOverlap,'opposite-side float margin boxes must stay on disjoint horizontal bands while vertically active');
    assert.ok(aurora.rects['inner-flow-root-right']&&aurora.rects['inner-overflow-right'],'formatting-context boundary floats retain layout boxes');
  }
  let visual=null;
  if(out){await mkdir(out,{recursive:true});const cr=await enginePage.evaluate(()=>{const r=document.getElementById('document-canvas').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}});const aa=PNG.sync.read(await enginePage.screenshot({clip:{x:cr.x,y:cr.y,width,height}})),cc=PNG.sync.read(await referencePage.screenshot());await writeFile(path.join(out,'aurora.png'),PNG.sync.write(aa));await writeFile(path.join(out,'chromium.png'),PNG.sync.write(cc));const diff=new PNG({width,height}),pixels=pixelmatch(aa.data,cc.data,diff.data,width,height,{threshold:.1});await writeFile(path.join(out,'diff.png'),PNG.sync.write(diff));const region={top:340,bottom:690,width,height:350},ar=new PNG({width,height:region.height}),crr=new PNG({width,height:region.height}),dr=new PNG({width,height:region.height});for(let y=0;y<region.height;y++){aa.data.copy(ar.data,y*width*4,(region.top+y)*width*4,(region.top+y+1)*width*4);cc.data.copy(crr.data,y*width*4,(region.top+y)*width*4,(region.top+y+1)*width*4)}const regionPixels=pixelmatch(ar.data,crr.data,dr.data,width,region.height,{threshold:.1});await writeFile(path.join(out,'diff-table-chain-region.png'),PNG.sync.write(dr));visual={sameOffsetDifferingPixels:pixels,percent:Number((pixels*100/(width*height)).toFixed(3)),tableChainRegion:{...region,differingPixels:regionPixels,percent:Number((regionPixels*100/(width*region.height)).toFixed(3))},method:'same-offset 1280x900 viewport and fixed y=340..690 diagnostic region; no crop or scroll alignment'};await writeFile(path.join(out,'measurements.json'),JSON.stringify({viewport:{width,height,dpr:1},resource,aurora,chromium,visual},null,2));}
  console.log(JSON.stringify({fixture:'float-placement-residual-v1',viewport:{width,height,dpr:1},resource,aurora,chromium,visual},null,2));
}finally{await browser.close()}
