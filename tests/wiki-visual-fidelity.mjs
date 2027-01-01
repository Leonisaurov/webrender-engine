// Paired local Wikipedia fixture measurements. The snapshot is historical and
// intentionally local; this test does not fetch or refresh page resources.
import pw from './cdp.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = path.resolve(process.env.WIKI_VISUAL_OUT || 'css-fidelity/parallel-visual');
const WIKI_CSS = readFileSync(new URL('../public/target-sites/wiki.css', import.meta.url), 'utf8');
const WIKI_CSS_SHA256 = createHash('sha256').update(WIKI_CSS).digest('hex');
const VIEWPORTS = [{ name: 'desktop-1440x900', width: 1440, height: 900 }, { name: 'mobile-390x844', width: 390, height: 844 }];
const SELECTORS = ['h1', 'p', 'figure', 'figcaption', 'table.wikitable', 'table.wikitable > * > tr > th', 'table.wikitable > * > tr > td', 'table.infobox', 'table.infobox th', 'th[scope="col"]', 'a.new', 'sup.reference', 'ul', 'li'];
mkdirSync(OUT, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const results = [];
try {
  for (const vp of VIEWPORTS) {
    const reference = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    await reference.goto(`${BASE}/target-sites/wiki.html`, { waitUntil: 'load', timeout: 60000 });
    await reference.addStyleTag({ content: WIKI_CSS });
    await reference.evaluate(() => document.fonts?.ready);
    await reference.waitForTimeout(250);
    const refInfo = await reference.evaluate((selectors) => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x:r.x+scrollX, y:r.y+scrollY, width:r.width, height:r.height }; };
      const elements = Object.fromEntries(selectors.map(s => {
        const el = document.querySelector(s); if (!el) return [s, null];
        const cs = getComputedStyle(el);
        return [s, { rect:rect(el), count:document.querySelectorAll(s).length, style:{ display:cs.display, fontFamily:cs.fontFamily, fontSize:cs.fontSize, lineHeight:cs.lineHeight, color:cs.color, backgroundColor:cs.backgroundColor, margin:cs.margin, padding:cs.padding, border:cs.border, listStyleType:cs.listStyleType, float:cs.float, width:cs.width }, text:(el.textContent||'').trim().slice(0,120) }];
      }));
      const docW=Math.max(document.documentElement.scrollWidth,document.body.scrollWidth), docH=Math.max(document.documentElement.scrollHeight,document.body.scrollHeight);
      const section=document.querySelector('h2:nth-of-type(2)')||document.querySelector('h2');
      const figures=document.querySelectorAll('figure'), figure=figures[Math.floor(figures.length/2)];
      const positions=[
        {kind:'article-beginning',y:0},
        {kind:'representative-text',y:section?Math.max(0,rectTop(section)-Math.floor(innerHeight*.2)):Math.floor(docH*.25)},
        {kind:'table-or-infobox',y:document.querySelector('table.wikitable,table.infobox')?Math.max(0,rectTop(document.querySelector('table.wikitable,table.infobox'))-80):Math.floor(docH*.4)},
        {kind:'figure-or-list',y:figure?Math.max(0,rectTop(figure)-80):document.querySelector('ul')?Math.max(0,rectTop(document.querySelector('ul'))-80):Math.floor(docH*.55)},
        {kind:'lower-page-same-offset',y:Math.floor(Math.max(0,docH-innerHeight)*.72)},
        {kind:'bottom-aligned',y:Math.max(0,docH-innerHeight)},
      ];
      function rectTop(el){const r=el.getBoundingClientRect();return r.top+scrollY}
      return { docW, docH, viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}, unexpectedOverflow:docW>innerWidth, elements, checkpoints:positions.map(p=>({...p,y:Math.round(Math.min(p.y,Math.max(0,docH-innerHeight)))})), resourceCount:performance.getEntriesByType('resource').length, images:[...document.images].map(i=>({src:i.currentSrc,complete:i.complete,naturalWidth:i.naturalWidth,naturalHeight:i.naturalHeight})) };
    }, SELECTORS);
    const refShots=[];
    for (let i=0;i<refInfo.checkpoints.length;i++) { const checkpoint=refInfo.checkpoints[i],y=checkpoint.y; await reference.evaluate(y=>scrollTo(0,y),y); await reference.waitForTimeout(250); refShots.push({kind:checkpoint.kind,y:Math.round(await reference.evaluate(()=>scrollY)), png:await reference.screenshot()}); }
    const referenceResources=await reference.evaluate(()=>[...document.images].map(i=>({src:i.currentSrc||i.src,complete:i.complete,available:i.complete&&i.naturalWidth>0,naturalWidth:i.naturalWidth,naturalHeight:i.naturalHeight})))
    refInfo.resourcesAfterScroll=referenceResources;
    await reference.close();

    const enginePage = await browser.newPage({ viewport: { width: vp.width + 420, height: vp.height + 120 }, deviceScaleFactor: 1 });
    await enginePage.goto(`${BASE}/?doc=/target-sites/wiki.html&vw=${vp.width}&vh=${vp.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    await enginePage.evaluate(({width,height})=>window.__auroraSetViewport(width,height),{width:vp.width,height:vp.height});
    await enginePage.evaluate(css=>{const e=window.__ENGINE__,s=window.__auroraParseCSS(css);e.styleSheets.push(s);e.invalidate('style');e.flushLayout();e.paint()},WIKI_CSS);
    const resources = await enginePage.evaluate(async()=>{const e=window.__ENGINE__;await document.fonts?.ready;await new Promise(r=>setTimeout(r,350));return {pendingImages:e.resources?.pendingImages?.size??0,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.join(' ').slice(0,180)),images:[...e.document.querySelectorAll('img')].map(i=>({src:i.getAttribute('src'),width:i.width,height:i.height,complete:i.complete}))}});
    const engineInfo = await enginePage.evaluate((selectors) => {
      const e=window.__ENGINE__, d=e.document;
      const rect=(el)=>{const b=el?._primaryBox;return b?{x:b.x,y:b.y,width:b.width,height:b.height}:null};
      const style=(el)=>{try{const info=e.getComputedStyleInfo(el),wanted=new Set(['display','font-family','font-size','font-weight','line-height','color','background-color','margin-top','margin-right','margin-bottom','margin-left','padding-top','padding-right','padding-bottom','padding-left','border-top-width','border-top-style','border-top-color','list-style-type','float','width','height']);return {computed:Object.fromEntries((info?.computed??[]).filter(([name])=>wanted.has(name))),box:info?.box??rect(el),rules:(info?.rules??[]).slice(0,12).map(rule=>({selectorText:rule.selectorText,specificity:rule.specificity,declarations:rule.declarations}))}}catch{return null}};
      const elements=Object.fromEntries(selectors.map(s=>{let el;try{el=d.querySelector(s)}catch{};return [s,el?{rect:rect(el),count:d.querySelectorAll(s).length,style:style(el),text:(el.textContent||'').trim().slice(0,120)}:null]}));
      const docW=e.documentWidth,docH=e.documentHeight;
      const section=d.querySelector('h2:nth-of-type(2)')||d.querySelector('h2'), table=d.querySelector('table.wikitable'), figure=d.querySelector('figure');
      const top=el=>el?._primaryBox?.y??0;
      return {docW,docH,viewport:{width:e.viewport.width,height:e.viewport.height,dpr:1},unexpectedOverflow:docW>e.viewport.width,elements};
    }, SELECTORS);
    const engShots=[];
    for(let i=0;i<refInfo.checkpoints.length;i++){const checkpoint=refInfo.checkpoints[i];const y=checkpoint.kind==='bottom-aligned'?Math.max(0,engineInfo.docH-vp.height):Math.min(checkpoint.y,Math.max(0,engineInfo.docH-vp.height));await enginePage.evaluate(y=>{const e=window.__ENGINE__;e.setRootScroll(0,y);e.requestPaint()},y);await enginePage.waitForTimeout(250);const data=await enginePage.evaluate(()=>window.__ENGINE__.canvas.toDataURL('image/png'));engShots.push({kind:checkpoint.kind,y:Math.round(await enginePage.evaluate(()=>window.__ENGINE__.rootScroll.y)),png:Buffer.from(data.split(',')[1],'base64')});}
    resources.images=await enginePage.evaluate(()=>{const e=window.__ENGINE__;return e.document.querySelectorAll('img').map(i=>{const src=i.getAttribute('src')||'',url=e.resources.resolveUrl(src,e.currentUrl),cached=e.resources.getCachedImage(url);return {src,url,available:!!cached&&cached.complete&&cached.naturalWidth>0,naturalWidth:cached?.naturalWidth??0,naturalHeight:cached?.naturalHeight??0}})});
    await enginePage.close();

    const comparisons=[];
    for(let i=0;i<Math.min(refShots.length,engShots.length);i++){
      const a=PNG.sync.read(refShots[i].png),b=PNG.sync.read(engShots[i].png);const w=vp.width,h=vp.height,diff=new PNG({width:w,height:h});
      const bad=pixelmatch(a.data,b.data,diff.data,w,h,{threshold:0.12});
      writeFileSync(path.join(OUT,`${vp.name}-reference-${i}-y${refShots[i].y}.png`),refShots[i].png);
      writeFileSync(path.join(OUT,`${vp.name}-aurora-${i}-y${engShots[i].y}.png`),engShots[i].png);
      writeFileSync(path.join(OUT,`${vp.name}-diff-${i}-y${engShots[i].y}.png`),PNG.sync.write(diff));
      comparisons.push({kind:refInfo.checkpoints[i].kind,referenceY:refShots[i].y,engineY:engShots[i].y,diffPixels:bad,diffPercent:+(100*bad/(w*h)).toFixed(2),alignment:refInfo.checkpoints[i].kind==='bottom-aligned'?'bottom of each document':'same requested document offset'});
    }
    results.push({viewport:vp.name,reference:refInfo,aurora:{...engineInfo,resources},comparisons});
    const resourceSummary={referenceAvailable:referenceResources.filter(i=>i.available).length,referenceUnavailable:referenceResources.filter(i=>!i.available).length,auroraAvailable:resources.images.filter(i=>i.available).length,auroraUnavailable:resources.images.filter(i=>!i.available).length,pendingImages:resources.pendingImages,errors:resources.errors};
    console.log(`WIKI_VISUAL_SUMMARY ${JSON.stringify({viewport:vp.name,referenceDoc:{width:refInfo.docW,height:refInfo.docH},auroraDoc:{width:engineInfo.docW,height:engineInfo.docH},horizontalOverflow:{reference:refInfo.unexpectedOverflow,aurora:engineInfo.unexpectedOverflow},resources:resourceSummary,comparisons})}`);
  }
} finally { await browser.close(); }
const report={createdAt:new Date().toISOString(),fixture:'public/target-sites/wiki.html and its checked-in local assets; simplified historical article snapshot, not a full/current Wikipedia site',stylesheet:'public/target-sites/wiki.css (same checked-in bytes explicitly applied to each renderer)',stylesheetSha256:WIKI_CSS_SHA256,reference:'independent Chromium',renderer:'Aurora production renderer',deviceScaleFactor:1,threshold:0.12,results};
writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2));
writeFileSync(path.join(OUT,'environment.json'),JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,baseUrl:BASE,viewportConfigurations:VIEWPORTS,fixture:'local checked-in bytes; no refresh',stylesheetSha256:WIKI_CSS_SHA256,reportPath:'report.json'},null,2));
