import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const out = process.env.FLOAT_TABLE_OUT;
const width = 1280, height = 1200;
const image = '/target-sites/assets/wiki-0-250px-Safari_15.png';
const css = `
  html,body { margin:0; padding:0; font:16px Arial,sans-serif; color:#111; background:#fff; }
  #fixture { width:1100px; margin:12px; }
  .case { box-sizing:border-box; width:720px; margin:0 0 14px; border:1px solid #777; padding:8px; overflow:visible; }
  .case.narrow { width:320px; }
  .label { display:block; height:20px; font:14px Arial,sans-serif; }
  .flow { margin:0; padding:0; line-height:20px; }
  .box { margin:0; padding:0; border:1px solid #555; }
  .normal-block { display:block; width:auto; }
  .normal-table { display:table; width:auto; }
  .float-block { display:block; float:right; width:auto; margin:0 0 4px 8px; }
  .float-table { display:table; float:right; width:auto; margin:0 0 4px 8px; }
  .float-table.explicit { width:250px; }
  .box img { width:auto; height:auto; max-width:none; }
  .box p { margin:0; padding:3px; }
  .caption { display:table-caption; caption-side:bottom; font:14px Arial,sans-serif; line-height:18px; padding:2px; }
  table.control { border-collapse:collapse; margin:0; }
  table.control td, table.control th { border:1px solid #444; padding:3px; }
  .marker { background:#eee; }
`;
const markup = `
<main id="fixture">
  <section class="case" id="wide-block"><span class="label">720px ordinary block image</span><div class="box normal-block" id="ordinary-block"><img id="img-block" src="${image}"></div></section>
  <section class="case" id="wide-table"><span class="label">720px nonfloating table image and text</span><div class="box normal-table" id="ordinary-table"><img id="img-table" src="${image}"><span> second anonymous table child</span></div></section>
  <section class="case" id="wide-float-block"><span class="label">720px floating block and wrapping text</span><div class="flow"><div class="box float-block" id="block-float"><img id="img-block-float" src="${image}"></div>Float-adjacent text repeats around the image to expose line wrapping and the float exclusion area. Float-adjacent text repeats around the image to expose line wrapping and the float exclusion area. Float-adjacent text continues after the image.</div></section>
  <section class="case" id="wide-float-table"><span class="label">720px auto floating table with image and caption</span><div class="flow"><figure class="box float-table" id="auto-float"><img id="img-auto" src="${image}"><figcaption class="caption" id="caption-auto">A caption with enough words to contribute intrinsic width</figcaption></figure>Float-adjacent text repeats around this table figure to expose line wrapping and the float exclusion area. Float-adjacent text repeats around the table figure and continues below it.</div></section>
  <section class="case" id="wide-explicit"><span class="label">720px explicit-width floating table</span><div class="flow"><figure class="box float-table explicit" id="explicit-float"><img id="img-explicit" src="${image}"><figcaption class="caption" id="caption-explicit">Explicit width figure caption</figcaption></figure>Text beside an explicit-width floating table checks that fixed width remains stable and surrounding text wraps correctly. More words continue below the float.</div></section>
  <section class="case narrow" id="narrow-float"><span class="label">320px narrow auto floating table</span><div class="flow"><figure class="box float-table" id="narrow-auto"><img id="img-narrow" src="${image}"><figcaption class="caption" id="caption-narrow">Narrow parent caption width</figcaption></figure>Text wraps beside a table float in this narrow containing block. Additional words test whether the float overflows the parent or affects document width.</div></section>
  <section class="case" id="table-control"><span class="label">Ordinary HTML table control</span><table class="control" id="ordinary-control"><tbody><tr><th>Heading</th><td>Table cell content</td><td>Second cell</td></tr><tr><td>Next row</td><td>More content</td><td>Last cell</td></tr></tbody></table></section>
</main>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width:width+420, height:height+120 } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await enginePage.evaluate(({w,h})=>window.__auroraSetViewport(w,h),{w:width,h:height});
  const engine = await enginePage.evaluate(async ({ markup, css }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const root = doc.createElement('div'); root.innerHTML = markup;
    while (root.firstChild) doc.body.appendChild(root.firstChild);
    engine.styleSheets.push(window.__auroraParseCSS(css));
    await engine.resources.loadDocumentImages(doc, engine.currentUrl);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const rect = id => {
      const el = doc.getElementById(id), b = el?._primaryBox;
      if (!b) return null;
      return { x:b.x, y:b.y, width:b.width, height:b.height, contentWidth:b.contentWidth, contentHeight:b.contentHeight };
    };
    const ids = ['ordinary-block','ordinary-table','block-float','auto-float','caption-auto','explicit-float','caption-explicit','narrow-auto','caption-narrow','ordinary-control','img-block','img-table','img-block-float','img-auto','img-explicit','img-narrow'];
    const imageState = id => {
      const el = doc.getElementById(id), b = el?._primaryBox;
      return { present:!!el, box:rect(id), src:el?.getAttribute('src') ?? null, imageResource:!!el?._loadedImage, naturalWidth:el?._loadedImage?.naturalWidth ?? 0, naturalHeight:el?._loadedImage?.naturalHeight ?? 0, boxChildren:b?.children?.length ?? null };
    };
    const tree = id => {
      const root = doc.getElementById(id)?._primaryBox;
      const result = [];
      const visit = box => {
        result.push({tag:box.element?.tagName ?? null,id:box.element?.id ?? null,x:box.x,y:box.y,width:box.width,height:box.height,display:box.display});
        for (const child of box.children ?? []) visit(child);
      };
      if(root) visit(root);
      return result;
    };
    const text = ['wide-float-block','wide-float-table','wide-explicit','narrow-float'].map(id => {
      const box = doc.getElementById(id)?._primaryBox;
      const fragments=[];
      const visit=b=>{ for(const f of b.fragments ?? []) if(f.text) fragments.push({x:f.x,y:f.y,width:f.width,height:f.height,text:f.text}); for(const child of b.children ?? []) visit(child); };
      if(box) visit(box);
      return { id, box:rect(id), lineCount:box?.lineInfos?.length ?? 0, lines:(box?.lineInfos ?? []).map(line=>({x:line.x,y:line.y,width:line.width,text:line.text})), fragments };
    });
    const computed = ['ordinary-table','block-float','auto-float','explicit-float','narrow-auto'].map(id => {
      const el=doc.getElementById(id); return { id, display:el?._computedStyle?.display, width:el?._computedStyle?.get('width'), intrinsicWidth:el?engine.layoutEngine.measureIntrinsicWidth(el):null, float:el?._computedStyle?.get('float') };
    });
    const resources = [...(engine.resources?.imageCache?.keys?.() ?? [])];
    return { rects:Object.fromEntries(ids.map(id=>[id,rect(id)])), images:ids.filter(id=>id.startsWith('img-')).map(imageState), tableTrees:['ordinary-table','auto-float','explicit-float','narrow-auto'].map(id=>({id,boxes:tree(id)})), text, computed, document:{width:engine.documentWidth,height:engine.documentHeight,viewportWidth:engine.viewport.width,viewportHeight:engine.viewport.height}, imageCacheKeys:resources };
  }, { markup, css });

  const referencePage = await browser.newPage({ viewport: { width, height } });
  await referencePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil:'domcontentloaded', timeout:60000 });
  await referencePage.evaluate(({ markup, css }) => {
    const style=document.createElement('style'); style.textContent=css; document.head.appendChild(style);
    document.documentElement.style.cssText='margin:0;background:white'; document.body.style.cssText='margin:0;background:white';
    document.body.innerHTML=markup;
  }, { markup, css });
  await referencePage.waitForFunction(() => [...document.images].every(image => image.complete));
  const chromium = await referencePage.evaluate(() => {
    const rect = id => { const el=document.getElementById(id); if(!el) return null; const r=el.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height,contentWidth:el.clientWidth,contentHeight:el.clientHeight }; };
    const ids = ['ordinary-block','ordinary-table','block-float','auto-float','caption-auto','explicit-float','caption-explicit','narrow-auto','caption-narrow','ordinary-control','img-block','img-table','img-block-float','img-auto','img-explicit','img-narrow'];
    const images=ids.filter(id=>id.startsWith('img-')).map(id=>{const el=document.getElementById(id); return {present:!!el,box:rect(id),naturalWidth:el?.naturalWidth ?? null,naturalHeight:el?.naturalHeight ?? null,complete:el?.complete ?? null};});
    const text=['wide-float-block','wide-float-table','wide-explicit','narrow-float'].map(id=>{const el=document.getElementById(id); const range=document.createRange(); range.selectNodeContents(el); return {id,box:rect(id),lineRects:[...range.getClientRects()].map(r=>({x:r.x,y:r.y,width:r.width,height:r.height}))};});
    const computed=['ordinary-table','block-float','auto-float','explicit-float','narrow-auto'].map(id=>{const el=document.getElementById(id),clone=el.cloneNode(true);clone.style.setProperty('position','absolute');clone.style.setProperty('float','none');clone.style.setProperty('width','max-content','important');clone.style.setProperty('left','-10000px');document.body.appendChild(clone);const intrinsicWidth=clone.getBoundingClientRect().width;clone.remove();const s=getComputedStyle(el);return{id,display:s.display,width:s.width,intrinsicWidth,float:s.float};});
    return {rects:Object.fromEntries(ids.map(id=>[id,rect(id)])),images,text,computed,document:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,bodyWidth:document.body.scrollWidth}};
  });
  const resourceResponse = await referencePage.evaluate(async url => { const r=await fetch(url, {cache:'no-store'}); const bytes=new Uint8Array(await r.arrayBuffer()); let h=2166136261; for(const b of bytes) h=Math.imul(h^b,16777619); return {status:r.status,bytes:bytes.length,fnv1a32:(h>>>0).toString(16)}; }, image);
  assert.equal(resourceResponse.status, 200, 'shared local image resource must be available');
  assert.equal(resourceResponse.bytes > 0, true, 'shared local image must not be empty');
  let visual=null;
  if (out) {
    await mkdir(out,{recursive:true});
    const canvasRect=await enginePage.evaluate(()=>{const r=document.getElementById('document-canvas').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}});
    assert.equal(canvasRect.width,width,'Aurora guest canvas width must equal fixture viewport');
    assert.equal(canvasRect.height,height,'Aurora guest canvas height must equal fixture viewport');
    await writeFile(path.join(out,'aurora-viewport.png'), await enginePage.screenshot({ clip:{x:canvasRect.x,y:canvasRect.y,width,height} }));
    await writeFile(path.join(out,'chromium-full-page.png'), await referencePage.screenshot({ fullPage:true }));
    const auroraViewport=PNG.sync.read(await enginePage.screenshot({clip:{x:canvasRect.x,y:canvasRect.y,width,height}}));
    const chromiumViewport=PNG.sync.read(await referencePage.screenshot());
    await writeFile(path.join(out,'chromium-viewport.png'), PNG.sync.write(chromiumViewport));
    assert.equal(auroraViewport.width,chromiumViewport.width,'viewport screenshot widths must match');
    assert.equal(auroraViewport.height,chromiumViewport.height,'viewport screenshot heights must match');
    const diff=new PNG({width,height});
    const differingPixels=pixelmatch(auroraViewport.data,chromiumViewport.data,diff.data,width,height,{threshold:0.1});
    await writeFile(path.join(out,'viewport-diff.png'),PNG.sync.write(diff));
    const regions=[['ordinary-block',36,215],['ordinary-table',256,438],['block-float',477,660],['auto-float',630,855],['explicit-float',844,1050],['narrow-auto',974,1190]];
    const regionDifferences=regions.map(([name,top,bottom])=>{
      const regionHeight=Math.min(height,bottom)-top;
      const a=new PNG({width,height:regionHeight}),c=new PNG({width,height:regionHeight}),d=new PNG({width,height:regionHeight});
      for(let y=0;y<regionHeight;y++){
        auroraViewport.data.copy(a.data,y*width*4,(top+y)*width*4,(top+y+1)*width*4);
        chromiumViewport.data.copy(c.data,y*width*4,(top+y)*width*4,(top+y+1)*width*4);
      }
      return {name,x:0,y:top,width,height:regionHeight,differingPixels:pixelmatch(a.data,c.data,d.data,width,regionHeight,{threshold:0.1})};
    });
    visual={method:'same-size viewport pixel comparison at the same document offset; full-page images retained separately without cropping',differingPixels,regionDifferences};
    await writeFile(path.join(out,'measurements.json'), JSON.stringify({viewport:{width,height,deviceScaleFactor:1},image,resource:resourceResponse,aurora:engine,chromium,visual},null,2));
  }
  console.log(JSON.stringify({fixture:'float-table-intrinsic-v1',viewport:{width,height,deviceScaleFactor:1},resource:resourceResponse,aurora:engine,chromium,visual},null,2));
} finally { await browser.close(); }
