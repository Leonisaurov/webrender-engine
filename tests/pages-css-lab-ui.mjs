import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile,readFile,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-css-lab-pages-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const base='http://127.0.0.1:18477/webrender-engine/',prefix='/webrender-engine/target/css-compatibility/';
const server=spawn('python3',['-m','http.server','18477','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const out='artifacts/css-compatibility-pages';await mkdir(out,{recursive:true});
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100));}
 const assetRoot=resolve('dist/target/css-compatibility'),names=await readdir(assetRoot);
 const manifest=JSON.parse(await readFile(join(assetRoot,'manifest.json'),'utf8')),search=JSON.parse(await readFile(join(assetRoot,'search-index.json'),'utf8'));
 assert.equal(manifest.items.length,538);assert.equal(manifest.counts.rows,4842);assert.equal(manifest.counts.statuses.PARTIAL,38);assert.equal(manifest.counts.statuses.UNTESTED,4804);
 assert.equal(manifest.evidence.length,30);assert.equal(search.length,538);
 assert.equal(new Set(search.map(x=>x.href)).size,538);assert.ok(names.filter(n=>n.endsWith('.html')).length<50);
 let bytes=0;for(const name of names){const size=(await stat(join(assetRoot,name))).size;bytes+=size;if(name.endsWith('.html'))assert.ok(size<90000,name);}
 assert.ok(bytes<1200000,'bounded total local lab payload');
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1360,height:850},deviceScaleFactor:1});
 await page.goto(base+'?vw=640&vh=480&doc='+encodeURIComponent(prefix+'index.html'),{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&window.__ENGINE__.currentUrl.endsWith('/css-compatibility/index.html'),null,{timeout:30000});
 const first=await page.evaluate(()=>{const e=window.__ENGINE__,picker=document.getElementById('demo-picker');return{title:e.document.querySelector('h1')?.textContent,documentTitle:e.document.title,viewport:[e.viewport.width,e.viewport.height],categoryLinks:e.document.querySelectorAll('a').filter(a=>a.getAttribute('href')?.startsWith('inventory-')).length,optgroup:[...picker.querySelectorAll('optgroup')].find(g=>g.label==='Laboratorio CSS')?.children.length,copyHidden:document.getElementById('comparison-copy-link').hidden};});
 assert.equal(first.title,'CSS · Laboratorio de compatibilidad'); // visible heading, independent of existing Document.head/title pointer gapassert.deepEqual(first.viewport,[640,480]);assert.ok(first.categoryLinks>=17);assert.ok(first.optgroup>=17);assert.equal(first.copyHidden,true);
 const choose=async name=>page.evaluate(value=>{const picker=document.getElementById('demo-picker');picker.value=value;picker.dispatchEvent(new Event('change',{bubbles:true}));},prefix+name);
 const mode=async name=>page.evaluate(name=>document.querySelector('[data-compare-mode="'+name+'"]').click(),name);
 await mode('side');await page.waitForFunction(()=>document.getElementById('reference-frame').contentDocument?.title==='CSS · Laboratorio de compatibilidad',null,{timeout:30000});
 const dims=await page.evaluate(()=>{const c=document.getElementById('document-canvas'),f=document.getElementById('reference-frame');return{canvas:[c.clientWidth,c.clientHeight],reference:[f.contentWindow.innerWidth,f.contentWindow.innerHeight],available:!f.hidden}});
 assert.deepEqual(dims.canvas,dims.reference);assert.equal(dims.available,true);
 await page.screenshot({path:out+'/index-side.png'});
 // Native reference search is a progressive enhancement; in a script-disabled
 // guest all static inventory category links remain present.
 await page.waitForFunction(()=>!document.getElementById('reference-frame').contentDocument?.getElementById('lab-search')?.hidden,null,{timeout:10000});
 await page.evaluate(()=>{const d=document.getElementById('reference-frame').contentDocument;d.getElementById('lab-query').value='font-stretch';d.getElementById('lab-search').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
 await page.waitForFunction(()=>document.getElementById('reference-frame').contentDocument?.getElementById('lab-search-results')?.textContent.includes('font-stretch'),null,{timeout:15000});
 await choose('visual.html');await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&window.__ENGINE__.document.getElementById('stretch-condensed')&&document.getElementById('reference-frame').contentDocument?.getElementById('stretch-condensed'),null,{timeout:30000});
 await page.screenshot({path:out+'/visual-side.png'});
 await mode('wipe');await page.waitForFunction(()=>!document.getElementById('comparison-divider').hidden);
 await page.screenshot({path:out+'/visual-wipe.png'});
 await choose('observations.html');await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&window.__ENGINE__.currentUrl.endsWith('/observations.html')&&document.getElementById('reference-frame').contentDocument?.title==='CSS · Valores medidos',null,{timeout:30000});
 await mode('side');await page.screenshot({path:out+'/observations-side.png'});
 const target=search.find(i=>i.name==='font-stretch');assert.ok(target);
 await choose(target.href.split('#')[0]);await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&window.__ENGINE__.document.querySelectorAll('tr').some(r=>r.textContent.includes('font-stretch')),null,{timeout:30000});
 const result={first,dims,pages:names.filter(n=>n.endsWith('.html')).length,bytes,inventory:manifest.items.length,assertions:manifest.counts.assertionGroups,searchResults:search.length,conversionExcluded:true};
 await writeFile(out+'/ui.json',JSON.stringify(result,null,2)+'\n');console.log('CSS_LAB_PAGES_UI',JSON.stringify(result));
}finally{if(browser)await browser.close();server.kill();await rm(root,{recursive:true,force:true});}
