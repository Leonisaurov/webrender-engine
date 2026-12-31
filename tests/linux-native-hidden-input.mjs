import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [phase,bin,bundle,outArg]=process.argv.slice(2),out=path.resolve(outArg);
fs.mkdirSync(out,{recursive:true});
const expectedHidden=phase==='candidate';
const styles='<style>html,body{margin:0;background:white}form{margin:16px;width:320px}input{display:block;box-sizing:border-box;height:32px;width:120px;padding:0;border:0;margin:0;background:#d02030}#visible{background:#20b060}.override{display:block!important; background:#d02030!important}#sentinel{display:block;width:60px;height:20px;background:#2040c0}</style>';
const visible='<input id="visible" type="text" name="q" value=""><div id="sentinel"></div><p>Visible fixture</p>';
const hidden='<input id="h1" type="hidden" name="metadata" value="first"><input id="h2" type="HIDDEN" name="locale" value="second"><input id="h3" type="HiDdEn" name="mode" value="third" class="override">';
const html=extra=>'<!doctype html><meta charset="utf-8">'+styles+'<form id="f">'+extra+visible+'</form>';
const withHidden=html(hidden),control=html('');
const ids=['h1','h2','h3'], names=['metadata','locale','mode'], vals=['first','second','third'];
const nativeFiles=[];
for(const [name,source] of [['fixture',withHidden],['control',control]]){
 const fixture=path.join(out,name+'.html'),png=path.join(out,phase+'-'+name+'.png');fs.writeFileSync(fixture,source);
 execFileSync(path.resolve(bin),[path.resolve(bundle),fixture,'640','400',png,'--headless'],{stdio:'inherit'});nativeFiles.push(png);
}
const compare=(a,b,filename)=>{const x=PNG.sync.read(fs.readFileSync(a)),y=PNG.sync.read(fs.readFileSync(b));assert.equal(x.width,y.width);assert.equal(x.height,y.height);
 const diff=new PNG({width:x.width,height:x.height});let exact=0,gt16=0;
 for(let i=0;i<x.data.length;i+=4){const d=Math.max(...[0,1,2].map(j=>Math.abs(x.data[i+j]-y.data[i+j])));if(d)exact++;if(d>16)gt16++;
  diff.data.set(d>16?[255,0,0,255]:[255,255,255,255],i);}
 fs.writeFileSync(filename,PNG.sync.write(diff));return {pixels:x.width*x.height,exact,gt16};};
const native=compare(...nativeFiles,path.join(out,phase+'-native-diff.png'));
const b=await pw.chromium.launch();let ref;
try{
 const p=await b.newPage({viewport:{width:640,height:400}});
 await p.goto('data:text/html,'+encodeURIComponent(withHidden));
 ref=await p.evaluate(ids=>({hidden:ids.map(id=>{const e=document.getElementById(id);return {id,display:getComputedStyle(e).display,rect:e.getBoundingClientRect().height,form:e.form.id,value:e.value,name:e.name}}),form:[...new FormData(document.getElementById('f')).entries()],visible:document.getElementById('visible').getBoundingClientRect().height}),ids);
 const reference=path.join(out,phase+'-chromium.png');await p.screenshot({path:reference});
 const nativeVsReference=compare(nativeFiles[0],reference,path.join(out,phase+'-reference-diff.png'));
 const bundleJS=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraHiddenInputTest',target:'es2020',write:false,logLevel:'silent',
 plugins:[{name:'test-page-runtime-disabled',setup(builder){builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'hidden-runtime'}));builder.onLoad({filter:/.*/,namespace:'hidden-runtime'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('page scripts disabled in test'); } }",loader:'js'}));}}]});
 await p.goto('about:blank');await p.evaluate(bundleJS.outputFiles[0].text);
 const aurora=await p.evaluate(async ({source,ids})=>{
  const canvas=document.createElement('canvas'),e=new globalThis.AuroraHiddenInputTest.RenderEngine({canvas,viewport:{width:640,height:400},pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
  await e.loadDocument(source,'https://fixture.invalid/');e.flushLayout();e.paint();
  const boxCount=el=>{let count=0;const visit=b=>{if(!b)return;if(b.element===el)count++;for(const c of b.children??[])visit(c)};visit(e.rootBox);return count};
  const info=el=>({id:el.id,display:el._computedStyle?.display,boxes:boxCount(el),form:el.form?.id,value:el.value,name:el.getAttribute('name')});
  return {hidden:ids.map(id=>info(e.document.getElementById(id))),visible:info(e.document.getElementById('visible'))};
 },{source:withHidden,ids});
 const report={phase,native,nativeVsReference,ref,aurora};fs.writeFileSync(path.join(out,phase+'-report.json'),JSON.stringify(report,null,2)+'\n');console.log('HIDDEN_INPUT_EVIDENCE',JSON.stringify(report));
 assert.deepEqual(ref.hidden.map(x=>x.display),ids.map(()=> 'none'));assert.ok(ref.hidden.every(x=>x.rect===0));assert.deepEqual(ref.form.slice(0,3),names.map((n,i)=>[n,vals[i]]));
 assert.ok(ref.visible>0&&aurora.visible.boxes>0);assert.deepEqual(aurora.hidden.map(x=>[x.name,x.value,x.form]),names.map((n,i)=>[n,vals[i],'f']));
 if(expectedHidden){assert.ok(aurora.hidden.every(x=>x.display==='none'&&x.boxes===0));assert.equal(native.exact,0,'all hidden states must produce identical native pixels to absent controls');}
 else {assert.ok(aurora.hidden.some(x=>x.display!=='none'&&x.boxes>0));assert.ok(native.gt16>0,'baseline must visibly paint hidden controls');}
}finally{await b.close();}
