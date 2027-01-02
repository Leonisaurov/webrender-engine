import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const out = process.env.FLOAT_BFC_OUT;
const image = '/target-sites/assets/wiki-0-250px-Safari_15.png';
const viewports = [{ name:'desktop-1440x900', width:1440, height:900 }, { name:'mobile-390x844', width:390, height:844 }];
const css = `
  html,body { margin:0; padding:0; font:16px Arial,sans-serif; color:#111; background:#fff; }
  #fixture { margin:12px; }
  .scenario { display:flow-root; box-sizing:border-box; width:440px; margin:0 0 22px; border:1px solid #777; padding:8px; }
  .scenario.narrow { width:320px; }
  .scenario.responsive { width:min(440px, calc(100vw - 32px)); }
  .sibling { margin:0; padding:0; line-height:20px; }
  .short { height:120px; }
  .float-block { display:block; float:right; box-sizing:border-box; width:180px; height:160px; margin:0; border:1px solid #255; background:#dceeff; }
  .float-left { float:left; width:90px; height:80px; }
  .float-small { width:140px; height:90px; }
  .table-float { display:table; float:right; width:auto; margin:0; border:1px solid #722; background:#fff; }
  .table-float.explicit { width:190px; }
  .table-float img { display:block; width:160px; height:auto; }
  .caption { display:table-caption; caption-side:bottom; font:14px Arial,sans-serif; line-height:18px; padding:2px; }
  .text { margin:0; padding:0; line-height:20px; }
  .clear-right { clear:right; height:12px; background:#f4e7ba; }
  .clear-both { clear:both; height:12px; background:#eadcf7; }
  .flow-root { display:flow-root; height:120px; }
  .overflow-context { height:120px; overflow:hidden; }
  .mark { display:inline; }
`;
const markupFor = (width) => `
<main id="fixture" style="width:${Math.min(1080,width-24)}px">
  <section class="scenario responsive" id="isolated-scenario"><div class="sibling" id="isolated-block"><figure class="table-float" id="isolated-table"><img id="img-isolated" src="${image}"><figcaption class="caption" id="caption-isolated">Local Wikipedia image caption with a useful intrinsic width</figcaption></figure><p class="text" id="isolated-text">Text beside one isolated right float wraps beside the image and then below it.</p></div></section>
  <section class="scenario" id="same-block-scenario"><div class="sibling" id="same-block"><div class="float-block float-small" id="same-first"></div><div class="float-block" id="same-second"></div><p class="text" id="same-text">Two right floats share a line band in one block. Text wraps beside both established float exclusions until their margin boxes end.</p><div class="clear-right" id="same-clear"></div></div></section>
  <section class="scenario responsive" id="cross-scenario"><div class="sibling short" id="cross-before"><div class="float-block" id="cross-prior"></div><span id="cross-before-text">A short sibling is shorter than this float.</span></div><div class="sibling" id="cross-after"><figure class="table-float" id="cross-auto"><img id="img-cross-auto" src="${image}"><figcaption class="caption" id="caption-cross-auto">Local Wikipedia image caption with a useful intrinsic width</figcaption></figure><p class="text" id="cross-text">This later sibling shares the block formatting context. Its table float must use the previous right-float band, and this text must wrap around both margin boxes.</p><div class="clear-right" id="cross-clear"></div></div></section>
  <section class="scenario" id="mixed-scenario"><div class="sibling" id="mixed-block"><div class="float-block" id="mixed-right"></div><div class="float-block float-left" id="mixed-left"></div><p class="text" id="mixed-text">A left float and a right float constrain the same line bands. Text wraps in the remaining middle space, then expands when either margin box ends.</p><div class="clear-both" id="mixed-clear"></div></div></section>
  <section class="scenario narrow" id="narrow-scenario"><div class="sibling short" id="narrow-before"><div class="float-block" id="narrow-prior"></div></div><div class="sibling" id="narrow-after"><figure class="table-float explicit" id="narrow-explicit"><img id="img-narrow-explicit" src="${image}"><figcaption class="caption" id="caption-narrow">Explicit table width in a narrow containing block</figcaption></figure><p class="text" id="narrow-text">The narrow block may not have enough remaining inline space beside its earlier float.</p></div></section>
  <section class="scenario" id="flow-root-scenario"><div class="sibling flow-root" id="flow-root-before"><div class="float-block" id="flow-root-prior"></div></div><div class="sibling" id="flow-root-after"><figure class="table-float" id="flow-root-next"><img id="img-flow-root" src="${image}"><figcaption class="caption">Flow-root float isolation</figcaption></figure>Text following a flow-root boundary is not excluded by its internal float.</div></section>
  <section class="scenario" id="overflow-scenario"><div class="sibling overflow-context" id="overflow-before"><div class="float-block" id="overflow-prior"></div></div><div class="sibling" id="overflow-after"><figure class="table-float" id="overflow-next"><img id="img-overflow" src="${image}"><figcaption class="caption">Overflow formatting-context isolation</figcaption></figure>Text following an overflow boundary is not excluded by its internal float.</div></section>
</main>`;

const browser = await pw.chromium.launch({ args:['--no-sandbox'] });
try {
  const reports=[];
  for (const viewport of viewports) {
    const markup=markupFor(viewport.width);
    const enginePage=await browser.newPage({viewport:{width:viewport.width,height:viewport.height}});
    await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`,{waitUntil:'domcontentloaded',timeout:60000});
    await enginePage.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
    await enginePage.evaluate(({w,h})=>window.__auroraSetViewport(w,h),{w:viewport.width,h:viewport.height});
    const aurora=await enginePage.evaluate(async ({markup,css})=>{
      const engine=window.__ENGINE__,doc=engine.document;
      while(doc.body.firstChild)doc.body.removeChild(doc.body.firstChild);
      doc.documentElement.style.cssText='margin:0;background:white';doc.body.style.cssText='margin:0;background:white';
      const root=doc.createElement('div');root.innerHTML=markup;while(root.firstChild)doc.body.appendChild(root.firstChild);
      engine.styleSheets.push(window.__auroraParseCSS(css));
      await engine.resources.loadDocumentImages(doc,engine.currentUrl);
      const floatLineProbes=[];const originalFloatLineRegion=engine.layoutEngine.floatLineRegion.bind(engine.layoutEngine);
      engine.layoutEngine.floatLineRegion=(floats,x,y,width,lineHeight=16)=>{const getRegion=originalFloatLineRegion(floats,x,y,width,lineHeight);if(y>400&&y<700&&floatLineProbes.length<30)floatLineProbes.push({x,y,width,lineHeight,floats:floats.map(f=>({x:f.x,y:f.y,width:f.width,height:f.height,side:f.side})),regions:[0,20,40,60,80].map(offset=>({offset,...(getRegion?.(offset)??{offsetX:0,maxWidth:width})}))});return getRegion};
      engine.invalidate('style');engine.flushLayout();engine.paint();
      const rect=id=>{const e=doc.getElementById(id),b=e?._primaryBox;if(!b)return null;return{x:b.x,y:b.y,width:b.width,height:b.height,marginTop:b.marginTop,marginRight:b.marginRight,marginBottom:b.marginBottom,marginLeft:b.marginLeft,marginBox:{x:b.x-b.marginLeft,y:b.y-b.marginTop,width:b.marginBoxW,height:b.marginBoxH}}};
      const ids=['fixture','isolated-scenario','isolated-block','isolated-table','caption-isolated','isolated-text','same-block-scenario','same-block','same-first','same-second','same-text','same-clear','cross-scenario','cross-before','cross-prior','cross-before-text','cross-after','cross-auto','caption-cross-auto','cross-text','cross-clear','mixed-right','mixed-left','mixed-clear','narrow-before','narrow-prior','narrow-after','narrow-explicit','caption-narrow','flow-root-before','flow-root-prior','flow-root-after','flow-root-next','overflow-before','overflow-prior','overflow-after','overflow-next','img-isolated','img-cross-auto','img-narrow-explicit','img-flow-root','img-overflow'];
      const tree=(id)=>{const root=doc.getElementById(id)?._primaryBox,out=[];const visit=b=>{out.push({id:b.element?.id??'',tag:b.element?.tagName??'',x:b.x,y:b.y,width:b.width,height:b.height,display:b.display,anonymous:!!b.isAnonymous});for(const c of b.children??[])visit(c)};if(root)visit(root);return out};
      const textRects=id=>{const value=JSON.parse(engine.scriptRuntime.evalScript(`(()=>{const e=document.getElementById(${JSON.stringify(id)}),r=document.createRange();r.selectNodeContents(e);return JSON.stringify([...r.getClientRects()].map(q=>({x:q.x,y:q.y,width:q.width,height:q.height})))})()`));return value};
      const textFragments=id=>{const root=doc.getElementById(id)?._primaryBox,out=[];const visit=b=>{for(const f of b.fragments??[])if(f.text?.trim())out.push({text:f.text,x:f.x,y:f.y,width:f.width,height:f.height??b.style?.lineHeight??16});for(const c of b.children??[])visit(c)};if(root)visit(root);return out};
      const snapshots=()=>ids.map(id=>({id,rect:rect(id)}));
      const before={children:doc.getElementById('cross-scenario').childNodes.length,boxes:['cross-scenario','same-block-scenario'].map(tree),rects:snapshots()};
      engine.invalidate('style');engine.computeAllStyles();engine.flushLayout();engine.paint();
      engine.invalidate('style');engine.computeAllStyles();engine.flushLayout();engine.paint();
      const after={children:doc.getElementById('cross-scenario').childNodes.length,boxes:['cross-scenario','same-block-scenario'].map(tree),rects:snapshots()};
      const guest=JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify({counts:{all:document.querySelectorAll('*').length,anonymous:document.querySelectorAll('[data-anonymous-layout]').length},scrollable:{documentElement:document.documentElement.scrollWidth,body:document.body.scrollWidth},parents:['cross-before-text','cross-text'].map(id=>({id,parent:document.getElementById(id).parentElement?.id??''}))})`));
      const rightmostLayoutBound=()=>{let right=0,bottom=0,count=0;const root=doc.documentElement?._primaryBox;const visit=b=>{if(!b)return;right=Math.max(right,b.x+b.width);bottom=Math.max(bottom,b.y+b.height);count++;for(const child of b.children??[])visit(child)};visit(root);return{right,bottom,boxCount:count}};
      const layoutBounds=rightmostLayoutBound();
      const textLines=id=>{const root=doc.getElementById(id)?._primaryBox,out=[];const visit=b=>{for(const l of b.lineInfos??[])out.push({x:l.x,y:l.y,width:l.width,text:l.text});for(const c of b.children??[])visit(c)};if(root)visit(root);return out};
      return{rects:Object.fromEntries(ids.map(id=>[id,rect(id)])),layoutBounds,trees:['same-block-scenario','cross-scenario','flow-root-scenario','overflow-scenario'].map(id=>({id,boxes:tree(id)})),text:Object.fromEntries(['isolated-text','same-text','cross-text','mixed-text','narrow-text'].map(id=>[id,textRects(id)])),textFragments:Object.fromEntries(['isolated-text','same-text','cross-text','mixed-text','narrow-text'].map(id=>[id,textFragments(id)])),textLines:Object.fromEntries(['isolated-text','same-text','cross-text','mixed-text','narrow-text'].map(id=>[id,textLines(id)])),floatLineProbes,images:['img-isolated','img-cross-auto','img-narrow-explicit','img-flow-root','img-overflow'].map(id=>{const e=doc.getElementById(id);return{id,box:rect(id),naturalWidth:e?._loadedImage?.naturalWidth??0,naturalHeight:e?._loadedImage?.naturalHeight??0}}),repeated:{before,after},guest,document:{engineWidth:engine.documentWidth,engineHeight:engine.documentHeight,cssomDocumentElementScrollWidth:guest.scrollable.documentElement,cssomBodyScrollWidth:guest.scrollable.body,scrollableWidth:Math.max(guest.scrollable.documentElement,guest.scrollable.body),viewportWidth:engine.viewport.width,viewportHeight:engine.viewport.height}};
    },{markup,css});
    const referencePage=await browser.newPage({viewport:{width:viewport.width,height:viewport.height},deviceScaleFactor:1});
    await referencePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`,{waitUntil:'domcontentloaded',timeout:60000});
    await referencePage.evaluate(({markup,css})=>{const s=document.createElement('style');s.textContent=css;document.head.append(s);document.documentElement.style.cssText='margin:0;background:white';document.body.style.cssText='margin:0;background:white';document.body.innerHTML=markup},{markup,css});
    await referencePage.waitForFunction(()=>[...document.images].every(i=>i.complete),null,{timeout:60000});
    const chromium=await referencePage.evaluate(()=>{
      const rect=id=>{
        const e=document.getElementById(id); if(!e)return null;
        const r=e.getBoundingClientRect(),s=getComputedStyle(e),mt=parseFloat(s.marginTop)||0,mr=parseFloat(s.marginRight)||0,mb=parseFloat(s.marginBottom)||0,ml=parseFloat(s.marginLeft)||0;
        return {x:r.x,y:r.y,width:r.width,height:r.height,marginTop:mt,marginRight:mr,marginBottom:mb,marginLeft:ml,marginBox:{x:r.x-ml,y:r.y-mt,width:r.width+ml+mr,height:r.height+mt+mb}};
      };
      const ids=['fixture','isolated-scenario','isolated-block','isolated-table','caption-isolated','isolated-text','same-block-scenario','same-block','same-first','same-second','same-text','same-clear','cross-scenario','cross-before','cross-prior','cross-before-text','cross-after','cross-auto','caption-cross-auto','cross-text','cross-clear','mixed-right','mixed-left','mixed-clear','narrow-before','narrow-prior','narrow-after','narrow-explicit','caption-narrow','flow-root-before','flow-root-prior','flow-root-after','flow-root-next','overflow-before','overflow-prior','overflow-after','overflow-next','img-isolated','img-cross-auto','img-narrow-explicit','img-flow-root','img-overflow'];
      const textRects=id=>{const e=document.getElementById(id),r=document.createRange();r.selectNodeContents(e);return[...r.getClientRects()].map(q=>({x:q.x,y:q.y,width:q.width,height:q.height}))};
      const rightmostLayoutBound=Math.max(0,...[...document.querySelectorAll('*')].map(e=>e.getBoundingClientRect().right+scrollX));return{rects:Object.fromEntries(ids.map(id=>[id,rect(id)])),layoutBounds:{right:rightmostLayoutBound,bottom:document.documentElement.scrollHeight},text:Object.fromEntries(['isolated-text','same-text','cross-text','mixed-text','narrow-text'].map(id=>[id,textRects(id)])),images:['img-isolated','img-cross-auto','img-narrow-explicit','img-flow-root','img-overflow'].map(id=>{const e=document.getElementById(id);return{id,box:rect(id),naturalWidth:e?.naturalWidth??0,naturalHeight:e?.naturalHeight??0}}),document:{engineWidth:null,engineHeight:null,cssomDocumentElementScrollWidth:document.documentElement.scrollWidth,cssomBodyScrollWidth:document.body.scrollWidth,scrollableWidth:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),viewportWidth:innerWidth,viewportHeight:innerHeight}};
    });
    const overlap=(a,b)=>{if(!a||!b)return false;const box=r=>r.marginBox??{x:r.x,y:r.y,width:r.width,height:r.height};const x=box(a),y=box(b);return Math.min(x.x+x.width,y.x+y.width)>Math.max(x.x,y.x)+.01&&Math.min(x.y+x.height,y.y+y.height)>Math.max(x.y,y.y)+.01};
    const crossFits=viewport.width>500;
    const crossTextFragments=aurora.textFragments['cross-text']??[];
    const crossTextAvoidsBands=crossTextFragments.every(t=>![aurora.rects['cross-prior'],aurora.rects['cross-auto']].some(f=>overlap(t,f)));
    const checks={sameBlockFloatOverlap:overlap(aurora.rects['same-first'],aurora.rects['same-second']),crossSiblingFloatOverlap:overlap(aurora.rects['cross-prior'],aurora.rects['cross-auto']),crossSiblingShouldShareBand:crossFits?!!aurora.rects['cross-auto']&&!!aurora.rects['cross-prior']&&aurora.rects['cross-auto'].x<aurora.rects['cross-prior'].x:!!aurora.rects['cross-auto']&&!!aurora.rects['cross-prior']&&aurora.rects['cross-auto'].y>=aurora.rects['cross-prior'].marginBox.y+aurora.rects['cross-prior'].marginBox.height-.1,crossFloatExtendsParent:!!aurora.rects['cross-before']&&!!aurora.rects['cross-prior']&&aurora.rects['cross-prior'].marginBox.y+aurora.rects['cross-prior'].marginBox.height>aurora.rects['cross-before'].y+aurora.rects['cross-before'].height,crossTextHasFragments:crossTextFragments.length>0,crossTextAvoidsBands,clearBelowPriorFloat:!!aurora.rects['cross-clear']&&!!aurora.rects['cross-prior']&&aurora.rects['cross-clear'].y>=aurora.rects['cross-prior'].marginBox.y+aurora.rects['cross-prior'].marginBox.height-.1,flowRootIsolated:!!aurora.rects['flow-root-next']&&!!aurora.rects['flow-root-after']&&Math.abs(aurora.rects['flow-root-next'].x+aurora.rects['flow-root-next'].width-(aurora.rects['flow-root-after'].x+aurora.rects['flow-root-after'].width))<.1,overflowIsolated:!!aurora.rects['overflow-next']&&!!aurora.rects['overflow-after']&&Math.abs(aurora.rects['overflow-next'].x+aurora.rects['overflow-next'].width-(aurora.rects['overflow-after'].x+aurora.rects['overflow-after'].width))<.1};
    if(process.env.FLOAT_BFC_ASSERT==='1'){
      assert.ok(aurora.rects['isolated-table'],'isolated table float gets a box');
      assert.ok(aurora.images.every(i=>i.box&&i.naturalWidth===250&&i.naturalHeight===163),'all controlled Wikipedia images keep intrinsic dimensions and layout boxes');
      assert.ok(chromium.images.every(i=>i.box&&i.naturalWidth===250&&i.naturalHeight===163),'all matching Chromium images load the same local resource bytes');
      assert.equal(checks.sameBlockFloatOverlap,false,'two floats in one block do not overlap');
      assert.equal(checks.crossSiblingFloatOverlap,false,'a float in a later sibling avoids the earlier occupied band');
      assert.equal(checks.crossSiblingShouldShareBand,true,crossFits?'later sibling float occupies the available left side of the prior right float':'narrow block moves the later float below an occupied band that cannot fit both floats');
      assert.equal(checks.crossFloatExtendsParent,true,'preceding float extends beyond its immediate parent content height');
      assert.equal(checks.crossTextHasFragments,true,'surrounding text has production line fragments');
      assert.equal(checks.crossTextAvoidsBands,true,'line fragments do not cross active float margin boxes');
      assert.equal(checks.clearBelowPriorFloat,true,'clear:right moves below the prior right float margin edge');
      assert.equal(checks.flowRootIsolated,true,'flow-root boundary isolates its internal float');
      assert.equal(checks.overflowIsolated,true,'overflow boundary isolates its internal float');
      assert.equal(aurora.repeated.before.children,aurora.repeated.after.children,'repeated layout preserves author child count');
      assert.deepEqual(aurora.repeated.before.boxes,aurora.repeated.after.boxes,'repeated layout does not duplicate or lose anonymous boxes');
    }
    let visual=null;
    if(out){
      await mkdir(out,{recursive:true});
      const a=PNG.sync.read(Buffer.from(await enginePage.evaluate(()=>window.__ENGINE__.canvas.toDataURL().split(',')[1]),'base64'));
      const c=PNG.sync.read(await referencePage.screenshot());
      await writeFile(path.join(out,`${viewport.name}-aurora.png`),PNG.sync.write(a));
      await writeFile(path.join(out,`${viewport.name}-chromium.png`),PNG.sync.write(c));
      const d=new PNG({width:viewport.width,height:viewport.height});const differingPixels=pixelmatch(a.data,c.data,d.data,viewport.width,viewport.height,{threshold:.1});
      await writeFile(path.join(out,`${viewport.name}-diff.png`),PNG.sync.write(d));
      const fullAurora=a;
      const fullChromium=c;
      const figureA=aurora.rects['cross-auto'],figureC=chromium.rects['cross-auto'];
      const regionWidth=Math.floor(Math.min(300,viewport.width-Math.max(0,figureA.x-40),viewport.width-Math.max(0,figureC.x-40)));
      const regionHeight=Math.floor(Math.min(250,Math.max(1,fullAurora.height-(figureA.y-12)),Math.max(1,fullChromium.height-(figureC.y-12))));
      const crop=(source,x,y,width,height)=>{const result=new PNG({width,height});for(let row=0;row<height;row++){const sy=y+row;if(sy<0||sy>=source.height)continue;for(let col=0;col<width;col++){const sx=x+col;if(sx<0||sx>=source.width)continue;const from=(sy*source.width+sx)*4,to=(row*width+col)*4;source.data.copy(result.data,to,from,from+4)}}return result};
      const alignedA=crop(fullAurora,Math.floor(Math.max(0,figureA.x-40)),Math.floor(Math.max(0,figureA.y-12)),regionWidth,regionHeight);
      const alignedC=crop(fullChromium,Math.floor(Math.max(0,figureC.x-40)),Math.floor(Math.max(0,figureC.y-12)),regionWidth,regionHeight);
      const alignedDiff=new PNG({width:regionWidth,height:regionHeight});
      const alignedPixels=pixelmatch(alignedA.data,alignedC.data,alignedDiff.data,regionWidth,regionHeight,{threshold:.1});
      await writeFile(path.join(out,`${viewport.name}-cross-figure-aligned-aurora.png`),PNG.sync.write(alignedA));
      await writeFile(path.join(out,`${viewport.name}-cross-figure-aligned-chromium.png`),PNG.sync.write(alignedC));
      await writeFile(path.join(out,`${viewport.name}-cross-figure-aligned-diff.png`),PNG.sync.write(alignedDiff));
      visual={method:'Aurora production canvas data URL and independent Chromium viewport screenshot at equal logical viewport; no crop in primary pair; separate element-aligned region starts 40px left and 12px above cross-auto',differingPixels,pixelPercent:+(100*differingPixels/(viewport.width*viewport.height)).toFixed(2),elementAligned:{element:'cross-auto and adjacent text',differingPixels:alignedPixels,pixelPercent:+(100*alignedPixels/(regionWidth*regionHeight)).toFixed(2),width:regionWidth,height:regionHeight,auroraDocumentY:figureA.y,chromiumDocumentY:figureC.y}};
      await writeFile(path.join(out,`${viewport.name}-measurements.json`),JSON.stringify({viewport,image,aurora,chromium,checks,visual},null,2));
    }
    reports.push({viewport,image,aurora,chromium,checks,visual});
    console.log(`FLOAT_BFC_SUMMARY ${JSON.stringify({viewport:viewport.name,checks,rects:{prior:aurora.rects['cross-prior'],next:aurora.rects['cross-auto'],clear:aurora.rects['cross-clear'],referencePrior:chromium.rects['cross-prior'],referenceNext:chromium.rects['cross-auto'],referenceClear:chromium.rects['cross-clear']},document:{aurora:aurora.document,chromium:chromium.document},visual})}`);
    await referencePage.close();await enginePage.close();
  }
  if(out)await writeFile(path.join(out,'report.json'),JSON.stringify({fixture:'controlled local Wikipedia-style float variant; not a full Wikipedia article',resources:'same checked-in Safari PNG in both renderers',reference:'independent Chromium',renderer:'Aurora production QuickJS renderer',deviceScaleFactor:1,reports},null,2));
}finally{await browser.close()}
