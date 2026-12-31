import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, symlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-search-'));
const out='artifacts/ddg-search-comparison';
await mkdir(out,{recursive:true});
await symlink(resolve('dist'),join(root,'webrender-engine'));
const base='http://127.0.0.1:18394/webrender-engine/';
const server=spawn('python3',['-m','http.server','18394','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try {
  for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  browser=await pw.chromium.launch();
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});
  const fixture=base+'target-sites/search-compatibility.html';
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
  const state=await page.evaluate(()=>{
    const e=window.__ENGINE__, form=e.document.getElementById('search-form');
    const query=e.document.getElementById('search-query'),title=e.document.getElementById('search-title');
    const b=query._primaryBox;
    return {
      url:e.currentUrl, policy:e.pageScripting, scripting:e.mediaFeatures.scripting,
      runtimes:[!!e.scriptRuntime,!!e.luaRuntime], picker:document.getElementById('demo-picker').value,
      options:[...document.getElementById('demo-picker').options].map(o=>o.value),
      official:document.getElementById('ddg-live-link').href,
      note:document.getElementById('comparison-note').textContent,
      method:form.getAttribute('method'), action:form.getAttribute('action'), name:query.getAttribute('name'),
      title:title.textContent, inputWidth:b.width, inputHeight:b.height,
      guestScripts:e.document.querySelectorAll('script').length
    };
  });
  assert.equal(state.url,fixture);
  assert.deepEqual(state.policy,{javascript:false,lua:false});assert.equal(state.scripting,'none');
  assert.deepEqual(state.runtimes,[false,false]);assert.equal(state.guestScripts,0);
  assert.equal(state.picker,'/webrender-engine/target-sites/search-compatibility.html');
  assert.ok(state.options.includes('/webrender-engine/target/index.html'));
  assert.equal(state.official,'https://html.duckduckgo.com/html');
  assert.match(state.note,/prueba local original/);assert.match(state.note,/no una copia/);
  assert.equal(state.method,'get');assert.equal(state.action,'search-compatibility.html');
  assert.equal(state.name,'q');assert.equal(state.title,'Búsqueda sin JavaScript');
  assert.ok(state.inputWidth>0&&state.inputHeight>0);
  await page.screenshot({path:out+'/aurora.png'});
  const evidence={default:state,modes:{}};
  for(const mode of ['side','wipe']) {
    await page.evaluate(mode=>document.querySelector('[data-compare-mode="'+mode+'"]').click(),mode);
    await page.waitForFunction(()=>document.querySelector('.canvas-wrap').dataset.referenceLinked==='true' &&
      !!document.getElementById('reference-frame').contentDocument?.getElementById('search-form'),null,{timeout:30000});
    const result=await page.evaluate(()=>{
      const iframe=document.getElementById('reference-frame'),doc=iframe.contentDocument;
      return {mode:document.querySelector('.canvas-wrap').dataset.comparisonMode,
         sandbox:iframe.getAttribute('sandbox'),reference:iframe.src,form:doc.getElementById('search-form').getAttribute('method'),
         title:doc.getElementById('search-title').textContent,
         note:document.getElementById('comparison-note').textContent,
         canvasWidth:document.getElementById('document-canvas').getBoundingClientRect().width,
         referenceWidth:iframe.getBoundingClientRect().width,
         guestScripts:doc.querySelectorAll('script').length};
    });
    assert.equal(result.mode,mode);
    assert.equal(result.sandbox,'allow-same-origin');
    assert.match(result.reference,/reference\/target-sites\/search-compatibility\.html/);
    assert.equal(result.form,'get');assert.equal(result.title,state.title);assert.equal(result.guestScripts,0);
    assert.match(result.note,/no una copia/);assert.ok(result.canvasWidth>0&&result.referenceWidth>0);
    evidence.modes[mode]=result;
    await page.screenshot({path:out+'/'+mode+'.png'});
  }
  // The real private bytes are intentionally absent from the public repository.
  // Exercise the same exact-hash path using the original, allowlisted fixture.
  await page.send('DOM.enable');
  const {root:domRoot}=await page.send('DOM.getDocument');
  const {nodeId}=await page.send('DOM.querySelector',{nodeId:domRoot.nodeId,selector:'#ddg-capture-input'});
  await page.send('DOM.setFileInputFiles',{nodeId,files:[resolve('dist/target-sites/search-compatibility.html')]});
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl==='file:///aurora-private-search-capture.html' &&
    !!document.getElementById('reference-frame').getAttribute('srcdoc') &&
    !!document.getElementById('reference-frame').contentDocument?.getElementById('search-form'),null,{timeout:30000});
  assert.deepEqual(await page.evaluate(()=>window.__ENGINE__.pageScripting),{javascript:false,lua:false});
  assert.equal(await page.evaluate(()=>document.getElementById('reference-frame').getAttribute('sandbox')),'allow-same-origin');
  await page.screenshot({path:out+'/verified-local-import.png'});
  // Invalid file bytes must be rejected before use, preserving existing rendered document.
  await page.send('DOM.setFileInputFiles',{nodeId,files:[resolve('dist/target/index.html')]});
  await page.waitForFunction(()=>document.getElementById('comparison-note').textContent.includes('Archivo no reconocido'),null,{timeout:10000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.currentUrl),'file:///aurora-private-search-capture.html');
  // The previous default and all other demos remain selectable; policy is restored.
  await page.evaluate(()=>{const picker=document.getElementById('demo-picker');picker.value='/webrender-engine/target/index.html';picker.dispatchEvent(new Event('change'));});
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl.endsWith('/target/index.html'),null,{timeout:30000});
  assert.deepEqual(await page.evaluate(()=>window.__ENGINE__.pageScripting),{javascript:true,lua:true});
  await writeFile(out+'/result.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('SEARCH_COMPARISON_DEFAULT_NO_SCRIPTS_SIDE_WIPE_OK');
} finally { await browser?.close();server.kill();await rm(root,{recursive:true,force:true}); }
