// Paired local Wikipedia fixture measurements. The snapshot is historical and
// intentionally local; this test does not fetch or refresh page resources.
import pw from './cdp.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = path.resolve(process.env.WIKI_VISUAL_OUT || 'css-fidelity/parallel-visual');
const VIEWPORTS = [{ name: 'desktop-1440x900', width: 1440, height: 900 }, { name: 'mobile-390x844', width: 390, height: 844 }];
const SELECTORS = ['h1', 'p', 'figure', 'figcaption', 'table.wikitable', 'table.infobox', 'th[scope="col"]', 'a.new', 'sup.reference', 'ul', 'li'];
mkdirSync(OUT, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const results = [];
try {
  for (const vp of VIEWPORTS) {
    const reference = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    await reference.goto(`${BASE}/target-sites/wiki.html`, { waitUntil: 'load', timeout: 60000 });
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
      const positions=[0, section?Math.max(0,rectTop(section)-Math.floor(innerHeight*.2)):Math.floor(docH*.25), document.querySelector('table.wikitable')?Math.max(0,rectTop(document.querySelector('table.wikitable'))-80):Math.floor(docH*.4), document.querySelector('figure')?Math.max(0,rectTop(document.querySelector('figure'))-80):Math.floor(docH*.55), Math.floor(Math.max(0,docH-innerHeight)*.72)];
      function rectTop(el){const r=el.getBoundingClientRect();return r.top+scrollY}
      return { docW, docH, viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}, unexpectedOverflow:docW>innerWidth, elements, checkpoints:[...new Set(positions.map(y=>Math.round(Math.min(y,Math.max(0,docH-innerHeight)))))], resourceCount:performance.getEntriesByType('resource').length };
    }, SELECTORS);
    const refShots=[];
    for (let i=0;i<refInfo.checkpoints.length;i++) { const y=refInfo.checkpoints[i]; await reference.evaluate(y=>scrollTo(0,y),y); await reference.waitForTimeout(50); refShots.push({y:Math.round(await reference.evaluate(()=>scrollY)), png:await reference.screenshot()}); }
    await reference.close();

    const enginePage = await browser.newPage({ viewport: { width: vp.width + 420, height: vp.height + 120 }, deviceScaleFactor: 1 });
    await enginePage.goto(`${BASE}/?doc=/target-sites/wiki.html&vw=${vp.width}&vh=${vp.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    await enginePage.evaluate(({width,height})=>window.__auroraSetViewport(width,height),{width:vp.width,height:vp.height});
    const resources = await enginePage.evaluate(async()=>{const e=window.__ENGINE__;await document.fonts?.ready;await new Promise(r=>setTimeout(r,350));return {pendingImages:e.resources?.pendingImages?.size??0,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.join(' ').slice(0,180))}});
    const engineInfo = await enginePage.evaluate((selectors) => {
      const e=window.__ENGINE__, d=e.document;
      const rect=(el)=>{const b=el?._primaryBox;return b?{x:b.x,y:b.y,width:b.width,height:b.height}:null};
      const style=(el)=>{try{return e.getComputedStyleInfo(el)}catch{return null}};
      const elements=Object.fromEntries(selectors.map(s=>{let el;try{el=d.querySelector(s)}catch{};return [s,el?{rect:rect(el),count:d.querySelectorAll(s).length,style:style(el),text:(el.textContent||'').trim().slice(0,120)}:null]}));
      const docW=e.documentWidth,docH=e.documentHeight;
      const section=d.querySelector('h2:nth-of-type(2)')||d.querySelector('h2'), table=d.querySelector('table.wikitable'), figure=d.querySelector('figure');
      const top=el=>el?._primaryBox?.y??0;
      const checkpoints=[0,section?Math.max(0,top(section)-Math.floor(e.viewport.height*.2)):Math.floor(docH*.25),table?Math.max(0,top(table)-80):Math.floor(docH*.4),figure?Math.max(0,top(figure)-80):Math.floor(docH*.55),Math.floor(Math.max(0,docH-e.viewport.height)*.72)];
      return {docW,docH,viewport:{width:e.viewport.width,height:e.viewport.height,dpr:1},unexpectedOverflow:docW>e.viewport.width,elements,checkpoints:[...new Set(checkpoints.map(y=>Math.round(Math.min(y,Math.max(0,docH-e.viewport.height)))))]};
    }, SELECTORS);
    const engShots=[];
    for(let i=0;i<engineInfo.checkpoints.length;i++){const y=engineInfo.checkpoints[i];await enginePage.evaluate(y=>{const e=window.__ENGINE__;e.setRootScroll(0,y);e.requestPaint()},y);await enginePage.waitForTimeout(60);const data=await enginePage.evaluate(()=>window.__ENGINE__.canvas.toDataURL('image/png'));engShots.push({y:Math.round(await enginePage.evaluate(()=>window.__ENGINE__.rootScroll.y)),png:Buffer.from(data.split(',')[1],'base64')});}
    await enginePage.close();

    const comparisons=[];
    for(let i=0;i<Math.min(refShots.length,engShots.length);i++){
      const a=PNG.sync.read(refShots[i].png),b=PNG.sync.read(engShots[i].png);const w=vp.width,h=vp.height,diff=new PNG({width:w,height:h});
      const bad=pixelmatch(a.data,b.data,diff.data,w,h,{threshold:0.12});
      writeFileSync(path.join(OUT,`${vp.name}-reference-${i}-y${refShots[i].y}.png`),refShots[i].png);
      writeFileSync(path.join(OUT,`${vp.name}-aurora-${i}-y${engShots[i].y}.png`),engShots[i].png);
      writeFileSync(path.join(OUT,`${vp.name}-diff-${i}-y${engShots[i].y}.png`),PNG.sync.write(diff));
      comparisons.push({referenceY:refShots[i].y,engineY:engShots[i].y,diffPixels:bad,diffPercent:+(100*bad/(w*h)).toFixed(2),alignment:'same requested document offset; final checkpoint is 72% of each document scroll range'});
    }
    results.push({viewport:vp.name,reference:refInfo,aurora:{...engineInfo,resources},comparisons});
    console.log(`WIKI_VISUAL ${JSON.stringify(results.at(-1))}`);
  }
} finally { await browser.close(); }
const report={createdAt:new Date().toISOString(),fixture:'public/target-sites/wiki.html and its checked-in local assets; simplified historical article snapshot, not a full/current Wikipedia site',reference:'independent Chromium',renderer:'Aurora production renderer',deviceScaleFactor:1,threshold:0.12,results};
writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2));
writeFileSync(path.join(OUT,'environment.json'),JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,baseUrl:BASE,viewportConfigurations:VIEWPORTS,fixture:'local checked-in bytes; no refresh',reportPath:'report.json'},null,2));
