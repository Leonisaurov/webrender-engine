import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import pw from './cdp.mjs';

// Metadata inputs must remain form controls, without generating layout boxes.
// Exercise the exact old/new UA rule with authored important declarations,
// case-insensitive type values, real Aurora form submission, and a native reference.
const out='artifacts/hidden-input-ua';
await mkdir(out,{recursive:true});
const source=await readFile('src/engine/css/uasheet.ts','utf8');
const corrected='input[type=hidden i] { appearance: none; display: none !important; }';
const original='input[type=hidden i] { appearance: none; }';
assert.equal(source.split(corrected).length,2);
const baseline=source.replace(corrected,original);
const html='<!doctype html><style>html,body{margin:0;background:white}form{margin:8px}input{display:block;width:120px;height:36px;border:0;margin:0 0 4px;padding:0;appearance:none;background:#f23b52}.forced{display:block!important}#visible{background:#2d9b6f}button{display:block;background:#315a91;color:white;width:100px;height:30px;border:0}</style><form id="form" action="/search"><input id="plain" name="one" value="alpha" type="hidden"><input id="upper" name="two" value="beta" TYPE="HIDDEN" style="display:block!important"><input id="mixed" class="forced" name="three" value="gamma" type="HiDdEn"><input id="visible" name="q" value="hello" type="text"><button id="send" type="submit" name="submit" value="go">Search</button></form>';
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><body style="margin:0"></body>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const results={};
let browser;
try{
  browser=await pw.chromium.launch();
  for(const variant of ['before','after']){
    const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'HiddenInputTest',target:'es2020',write:false,logLevel:'silent',
      plugins:[{name:'scripts-disabled-and-exact-old-UA',setup(builder){
        builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'hidden-input-test'}));
        builder.onLoad({filter:/.*/,namespace:'hidden-input-test'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('Page scripts disabled');} }",loader:'js'}));
        if(variant==='before')builder.onLoad({filter:/[\\/]css[\\/]uasheet\.ts$/},()=>({contents:baseline,loader:'ts',resolveDir:process.cwd()+'/src/engine/css'}));
      }}]});
    const page=await browser.newPage({viewport:{width:320,height:240}});
    await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
    const guest=await page.evaluate(async({html,base})=>{
      const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:160px;height:240px';document.body.appendChild(canvas);
      const e=new globalThis.HiddenInputTest.RenderEngine({canvas,viewport:{width:160,height:240},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
      const navigations=[];e.navigate=url=>navigations.push(url);
      await e.loadDocument(html,base+'/fixture.html');e.flushLayout();e.paint();
      const ids=['plain','upper','mixed','visible','send'];
      const elements=ids.map(id=>{const el=e.document.getElementById(id),box=el._primaryBox;return {id,type:el.type,display:el._computedStyle.get('display'),box:box?{x:box.x,y:box.y,w:box.width,h:box.height}:null,name:el.getAttribute('name'),value:el.value}});
      const form=e.document.getElementById('form'),button=e.document.getElementById('send');
      e.input.requestSubmit(form,button);const submitted=Object.fromEntries(new URL(navigations.at(-1)).searchParams);
      const reference=document.createElement('iframe');reference.style.cssText='position:absolute;left:160px;top:0;border:0;width:160px;height:240px';reference.setAttribute('sandbox','allow-same-origin');reference.srcdoc=html;document.body.appendChild(reference);
      return {elements,submitted,pageScripting:e.pageScripting};
    },{html,base});
    await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.readyState==='complete',null,{timeout:10000});
    const reference=await page.evaluate(()=>{
      const f=document.querySelector('iframe'),d=f.contentDocument,w=f.contentWindow;
      const elements=['plain','upper','mixed','visible','send'].map(id=>{const el=d.getElementById(id),r=el.getBoundingClientRect();return {id,display:w.getComputedStyle(el).display,box:r.width&&r.height?{x:r.x,y:r.y,w:r.width,h:r.height}:null};});
      const submitted=Object.fromEntries(new w.FormData(d.getElementById('form'),d.getElementById('send')));
      return {elements,submitted};
    });
    assert.deepEqual(guest.pageScripting,{javascript:false,lua:false});
    const expected={one:'alpha',two:'beta',three:'gamma',q:'hello',submit:'go'};
    assert.deepEqual(guest.submitted,expected);assert.deepEqual(reference.submitted,expected);
    const g=guest.elements.slice(0,3),r=reference.elements.slice(0,3);
    assert.ok(r.every(x=>x.display==='none'&&!x.box));
    for(const [i,row] of g.entries()){assert.equal(row.name,['one','two','three'][i]);assert.equal(row.value,['alpha','beta','gamma'][i]);}
    if(variant==='before'){
      assert.ok(g.every(x=>x.display!=='none'&&x.box),JSON.stringify(g));
      assert.ok(guest.elements[3].box.y>reference.elements[3].box.y+50);
    }else{
      assert.ok(g.every(x=>x.display==='none'&&!x.box),JSON.stringify(g));
      assert.equal(guest.elements[3].box.y,reference.elements[3].box.y);
      assert.ok(guest.elements[3].box.w>0&&guest.elements[4].box.h>0);
    }
    results[variant]={guest,reference};
    await page.screenshot({path:out+'/'+variant+'-guest-and-reference.png'});
    await page.close();
  }
  await writeFile(out+'/result.json',JSON.stringify(results,null,2)+'\n');
  console.log('AURORA_HIDDEN_INPUT_UA_OLD_NEW',JSON.stringify(results));
}finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
