import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const outputRoot = process.env.BFC_FLOAT_AVOID_OUT;
const viewports = [
  { name: 'desktop-1280x900', width: 1280, height: 900 },
  { name: 'mobile-390x844', width: 390, height: 844 },
];
const css = `
  html,body { margin:0; padding:0; font:16px Arial,sans-serif; color:#111; background:#fff; }
  #fixture { box-sizing:border-box; width:calc(100vw - 40px); max-width:720px; margin:20px; }
  .case { box-sizing:border-box; width:100%; min-height:20px; margin:0 0 18px; border-top:1px solid #888; }
  .ext { box-sizing:content-box; height:80px; border:1px solid #333; }
  .ext-right { float:right; width:140px; margin:0 0 5px 8px; }
  .ext-left { float:left; width:140px; margin:0 8px 5px 0; }
  .ext-small { width:90px; }
  .root { box-sizing:content-box; border:1px solid #246; padding:4px; }
  .root-flow { display:flow-root; }
  .root-hidden { overflow:hidden; }
  .root-auto { overflow:auto; }
  .inside { box-sizing:content-box; float:right; width:90px; height:112px; margin:3px 5px 7px 9px; border:1px solid #a42; }
  .inside-small { width:72px; height:48px; }
  .copy { margin:0; line-height:20px; }
  .normal { min-height:70px; }
  .clear-after { clear:both; height:10px; }
`;
const cases = [
  { id:'right-flow', external:['right'], root:'flow', content:'inside' },
  { id:'right-flow-text', external:['right'], root:'flow', content:'inside-text' },
  { id:'right-margin-flow', external:['right'], root:'flow;margin-left:6px;margin-right:6px', content:'inside-small' },
  { id:'left-flow', external:['left'], root:'flow', content:'inside' },
  { id:'both-flow', external:['left-small','right-small'], root:'flow', content:'inside-small' },
  { id:'right-hidden', external:['right'], root:'hidden', content:'inside' },
  { id:'right-auto', external:['right'], root:'auto', content:'inside' },
  { id:'right-normal', external:['right'], root:'normal', content:'text' },
  { id:'explicit-fit', external:['right'], root:'flow;width:120px', content:'inside-small' },
  { id:'border-box-fit', external:['right'], root:'flow;width:120px;box-sizing:border-box', content:'inside-small' },
  { id:'explicit-too-wide', external:['right'], root:'flow;width:280px', content:'inside-small' },
  { id:'minimum-too-wide', external:['right'], root:'flow;min-width:280px', content:'inside-small' },
  { id:'maximum-width', external:['right'], root:'flow;max-width:280px', content:'inside-small' },
  { id:'percentage-width', external:['right'], root:'flow;width:50%', content:'inside-small' },
  { id:'clear-progress', external:['right'], root:'flow;width:280px', content:'inside-small' },
];
const markup = `<main id="fixture">${cases.map(item => {
  const external = item.external.map((side, i) => {
    const baseSide=side.replace(/-small$/,'');
    return `<div class="ext ext-${baseSide} ${side.endsWith('-small')?'ext-small':''}" id="${item.id}-external-${i}"></div>`;
  }).join('');
  const rootClass = item.root.startsWith('flow') ? 'root-flow' : item.root.startsWith('hidden') ? 'root-hidden' : item.root.startsWith('auto') ? 'root-auto' : 'normal';
  const rootStyle = item.root.includes(';') ? item.root.slice(item.root.indexOf(';') + 1) : '';
  const inside = item.content.startsWith('inside') ? `<div class="inside ${item.content === 'inside-small'?'inside-small':''}" id="${item.id}-inner"></div>` : '';
  const copy = item.content.includes('text') ? `<p class="copy" id="${item.id}-copy">Ordinary block content continues to wrap beside the external float in its shared formatting context.</p>` : '';
  const clearAfter = item.id === 'clear-progress' ? `<div class="clear-after" id="${item.id}-clear"></div>` : '';
  return `<section class="case" id="${item.id}-case">${external}<div id="${item.id}-root" class="root ${rootClass}" style="${rootStyle}">${inside}${copy}</div>${clearAfter}<div id="${item.id}-following" class="following">following sibling</div></section>`;
}).join('')}</main>`;

function overlaps(a,b) {
  return a.x < b.x+b.width-.01 && a.x+a.width > b.x+.01 && a.y < b.y+b.height-.01 && a.y+a.height > b.y+.01;
}

const browser = await pw.chromium.launch({ args:['--no-sandbox'] });
try {
  for (const viewport of viewports) {
    const enginePage = await browser.newPage({ viewport:{width:viewport.width+80,height:viewport.height+80} });
    await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`,{waitUntil:'domcontentloaded',timeout:60000});
    await enginePage.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
    await enginePage.evaluate(({w,h})=>window.__auroraSetViewport(w,h),{w:viewport.width,h:viewport.height});
    const aurora = await enginePage.evaluate(async ({markup,css,cases,viewport})=>{
      const engine=window.__ENGINE__,doc=engine.document;
      while(doc.body.firstChild)doc.body.removeChild(doc.body.firstChild);
      doc.documentElement.style.cssText='margin:0;background:white';doc.body.style.cssText='margin:0;background:white';
      const root=doc.createElement('div');root.innerHTML=markup;while(root.firstChild)doc.body.appendChild(root.firstChild);
      engine.styleSheets.push(window.__auroraParseCSS(css));engine.invalidate('style');engine.flushLayout();engine.paint();
      const rect=id=>rectOwner(doc.getElementById(id)?._primaryBox);
      function rectOwner(box){if(!box)return null;return{x:box.x,y:box.y,width:box.width,height:box.height,
        marginBox:{x:box.x-box.marginLeft,y:box.y-box.marginTop,width:box.marginBoxW,height:box.marginBoxH},
        margin:{top:box.marginTop,right:box.marginRight,bottom:box.marginBottom,left:box.marginLeft}}}
      const collect=()=>{const out={};
      for(const item of cases){
        const external=item.external.map((_,i)=>rect(`${item.id}-external-${i}`));
        const rootRect=rect(`${item.id}-root`),innerRect=rect(`${item.id}-inner`),following=rect(`${item.id}-following`),clear=rect(`${item.id}-clear`);
        const copy=doc.getElementById(`${item.id}-copy`);
        const lineRects=[];if(copy)for(const fragment of copy._primaryBox?.fragments??[])if(fragment.text?.trim())lineRects.push({x:fragment.x,y:fragment.y,width:fragment.width,height:fragment.height});
        out[item.id]={external,root:rootRect,inner:innerRect,following,clear,lineRects,style:{width:doc.getElementById(`${item.id}-root`)?._computedStyle?.get('width'),minWidth:doc.getElementById(`${item.id}-root`)?._computedStyle?.get('min-width')}};
      }
      return{cases:out,document:{width:engine.documentWidth,height:engine.documentHeight,scrollWidth:doc.documentElement.scrollWidth}};};
      const first=collect();
      window.__auroraSetViewport(viewport.width-20,viewport.height);
      window.__auroraSetViewport(viewport.width,viewport.height);
      engine.invalidate('style');engine.flushLayout();engine.paint();
      const repeated=collect();
      return{...repeated,repeatedLayoutStable:JSON.stringify(first)===JSON.stringify(repeated)};
    },{markup,css,cases,viewport});
    const referencePage=await browser.newPage({viewport:{width:viewport.width,height:viewport.height}});
    await referencePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`,{waitUntil:'domcontentloaded',timeout:60000});
    const chromium=await referencePage.evaluate(({markup,css,cases})=>{
      const style=document.createElement('style');style.textContent=css;document.head.appendChild(style);
      document.documentElement.style.cssText='margin:0;background:white';document.body.style.cssText='margin:0;background:white';document.body.innerHTML=markup;
      const rect=id=>{const el=document.getElementById(id);if(!el)return null;const r=el.getBoundingClientRect(),s=getComputedStyle(el),number=v=>parseFloat(v)||0;return{x:r.x,y:r.y,width:r.width,height:r.height,
        marginBox:{x:r.x-number(s.marginLeft),y:r.y-number(s.marginTop),width:r.width+number(s.marginLeft)+number(s.marginRight),height:r.height+number(s.marginTop)+number(s.marginBottom)},
        margin:{top:number(s.marginTop),right:number(s.marginRight),bottom:number(s.marginBottom),left:number(s.marginLeft)}};};
      const out={};
      for(const item of cases){const external=item.external.map((_,i)=>rect(`${item.id}-external-${i}`)),rootRect=rect(`${item.id}-root`),innerRect=rect(`${item.id}-inner`),following=rect(`${item.id}-following`),clear=rect(`${item.id}-clear`),copy=document.getElementById(`${item.id}-copy`),lineRects=[];
        if(copy){const range=document.createRange();range.selectNodeContents(copy);for(const r of range.getClientRects())lineRects.push({x:r.x,y:r.y,width:r.width,height:r.height});}
        out[item.id]={external,root:rootRect,inner:innerRect,following,clear,lineRects,style:{width:getComputedStyle(document.getElementById(`${item.id}-root`)).width,minWidth:getComputedStyle(document.getElementById(`${item.id}-root`)).minWidth}};
      }
      return{cases:out,document:{width:document.documentElement.clientWidth,height:document.documentElement.scrollHeight,scrollWidth:document.documentElement.scrollWidth}};
    },{markup,css,cases});
    const result={fixture:'css-bfc-external-float-avoidance-v1',viewport,resource:'text-free fixture; no external assets',aurora,chromium};
    if(process.env.BFC_FLOAT_AVOID_ASSERT==='1'){
      for(const item of cases){
        if(item.root==='normal')continue;
        const observed=aurora.cases[item.id];assert.ok(observed.root,`${item.id} root has a production box`);
        for(let i=0;i<observed.external.length;i++)assert.ok(!overlaps(observed.root.marginBox,observed.external[i].marginBox),`${item.id} BFC margin box avoids external float ${i}: root=${JSON.stringify(observed.root.marginBox)} external=${JSON.stringify(observed.external[i].marginBox)}`);
      }
      const normal=aurora.cases['right-normal'];assert.ok(overlaps(normal.root.marginBox,normal.external[0].marginBox),'ordinary non-BFC block keeps its full containing width across the float');
      for(const line of normal.lineRects){
        const external=normal.external[0].marginBox;
        if(line.y<external.y+external.height-.01&&line.y+line.height>external.y+.01){
          assert.ok(line.x+line.width<=external.x+.01||line.x>=external.x+external.width-.01,`ordinary block text avoids the external float: line=${JSON.stringify(line)} float=${JSON.stringify(external)}`);
        }
      }
      for(const item of cases.filter(x=>x.content.startsWith('inside'))){const observed=aurora.cases[item.id];assert.ok(observed.inner,'internal float has layout geometry');assert.ok(observed.inner.marginBox.x>=observed.root.x-.01&&observed.inner.marginBox.x+observed.inner.marginBox.width<=observed.root.x+observed.root.width+.01,`${item.id} internal float remains inside its BFC`);assert.ok(observed.following.y>=observed.root.y+observed.root.height-.01,`${item.id} BFC contains its internal float before the following sibling`);}
      assert.ok(aurora.repeatedLayoutStable,`${viewport.name} layout and viewport changes do not duplicate or move boxes`);
      assert.ok(Math.abs(aurora.cases['percentage-width'].root.width-(viewport.width<=400?185:370))<1.1,`${viewport.name} percentage width resolves against the original containing block`);
      if(viewport.width<=400){
        for(const id of ['explicit-too-wide','minimum-too-wide'])assert.ok(aurora.cases[id].root.y>=aurora.cases[id].external[0].marginBox.y+aurora.cases[id].external[0].marginBox.height-.01,`${id} must be placed below the external float when it cannot fit`);
      } else {
        for(const id of ['explicit-too-wide','minimum-too-wide'])assert.ok(!overlaps(aurora.cases[id].root.marginBox,aurora.cases[id].external[0].marginBox),`${id} explicit/min width fits beside the external float`);
      }
      const clearCase=aurora.cases['clear-progress'];
      assert.ok(clearCase.clear.y>=clearCase.external[0].marginBox.y+clearCase.external[0].marginBox.height-.01,'clear control accounts for the outer float margin edge');
      assert.ok(clearCase.following.y>=clearCase.clear.y+clearCase.clear.height-.01,'block progression after clearance remains in document order');
      const internalText=aurora.cases['right-flow-text'];
      for(const line of internalText.lineRects)if(line.y<internalText.inner.marginBox.y+internalText.inner.marginBox.height-.01&&line.y+line.height>internalText.inner.marginBox.y+.01){
        assert.ok(line.x+line.width<=internalText.inner.marginBox.x+.01||line.x>=internalText.inner.marginBox.x+internalText.inner.marginBox.width-.01,`BFC text wraps around its own float: line=${JSON.stringify(line)} float=${JSON.stringify(internalText.inner.marginBox)}`);
      }
      assert.ok(Math.abs(aurora.cases['border-box-fit'].root.width-120)<1.1,`${viewport.name} border-box width includes padding and borders`);
      assert.ok(aurora.cases['maximum-width'].root.width<=290.01,`${viewport.name} max-width remains effective beside an external float`);
    }
    if(outputRoot){const dir=path.join(outputRoot,viewport.name);await mkdir(dir,{recursive:true});const a=PNG.sync.read(await enginePage.screenshot({clip:{x:0,y:0,width:viewport.width,height:viewport.height}})),c=PNG.sync.read(await referencePage.screenshot());const diff=new PNG({width:viewport.width,height:viewport.height}),diffPixels=pixelmatch(a.data,c.data,diff.data,viewport.width,viewport.height,{threshold:.1});await writeFile(path.join(dir,'aurora.png'),PNG.sync.write(a));await writeFile(path.join(dir,'chromium.png'),PNG.sync.write(c));await writeFile(path.join(dir,'diff.png'),PNG.sync.write(diff));result.visual={sameOffsetDiffPixels:diffPixels,percent:Number((diffPixels*100/(viewport.width*viewport.height)).toFixed(3)),method:'same viewport and document offset; no crop or vertical alignment'};await writeFile(path.join(dir,'measurements.json'),JSON.stringify(result,null,2));}
    console.log(JSON.stringify(result));
    await enginePage.close();await referencePage.close();
  }
} finally { await browser.close(); }
