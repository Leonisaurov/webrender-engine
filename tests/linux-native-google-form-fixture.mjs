import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [bin,bundle,outArg]=process.argv.slice(2),out=path.resolve(outArg);fs.mkdirSync(out,{recursive:true});
const base='<style>html,body{margin:0;background:white;color:#202020;font:16px sans-serif}p{margin:2px}.matrix{margin:6px;display:grid;grid-template-columns:repeat(4,145px);gap:4px}.matrix input,.matrix textarea,.matrix button,.matrix select{width:100px;height:20px;padding:5px 8px;border:2px solid #2040c0;appearance:none;background:#76d2b5;display:block;resize:none}.matrix .author{box-sizing:border-box}</style>';
const kinds=[['missing','<input id="missing">'],['invalid','<input id="invalid" type="unsupported">'],['text','<input id="text" type="TeXt">'],['email','<input id="email" type="email">'],['password','<input id="password" type="password">'],['search','<input id="search" type="search">'],['submit','<input id="submit" type="submit" value="">'],['button','<button id="button"></button>'],['radio','<input id="radio" type="radio">'],['checkbox','<input id="checkbox" type="checkbox">'],['textarea','<textarea id="textarea"></textarea>'],['select','<select id="select"><option></option></select>'],['author','<input id="author" class="author" type="text">']];
const matrix=base+'<p>Original form sizing probe</p><form class="matrix">'+kinds.map(([id,html])=>html).join('')+'</form>';
const tableStyles='<style>html,body{margin:0;background:white;color:#202020;font:16px sans-serif}table{border-collapse:separate;border-spacing:0;background:#e8eef4}td{padding:0}#left{background:#d5e3f2}#main{background:#fceebc;text-align:center;white-space:nowrap}#right{background:#e7c9eb;white-space:nowrap}#q{appearance:none;box-sizing:content-box;width:496px;height:25px;padding:5px 8px 0;border:2px solid #2475a0;background:#fff;font:18px sans-serif}#tail{display:inline-block;width:80px;background:#2040c0;color:white;text-align:center;font-size:12px}#submit,#more{font-size:14px}</style>';
const tableContent=(sizes,style,wrapper)=>tableStyles+'<p>Original three-column form probe</p>'+wrapper[0]+'<form><table id="table" style="'+style+'"><tr><td id="left" '+sizes[0]+'></td><td id="main"><input name="q" id="q"><br><button id="submit">Find</button><button id="more">More</button></td><td id="right" '+sizes[1]+'><span id="tail">Options</span></td></tr></table></form>'+wrapper[1];
const tableIds=['table','left','main','q','submit','more','right','tail'];
const fixtures=[
 ['standards','<!doctype html>'+matrix,kinds.map(x=>x[0])],
 ['quirks',matrix,kinds.map(x=>x[0])],
 ['auto-percent','<!doctype html>'+tableContent(['width="25%"','width="25%"'],'',['<center>','</center>']),tableIds],
 ['auto-fixed','<!doctype html>'+tableContent(['width="20"','width="80"'],'margin:auto',['','']),tableIds],
 ['full-percent','<!doctype html>'+tableContent(['width="25%"','width="25%"'],'width:100%',['','']),tableIds]];
const esm=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraFormProbe',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'no-runtime',setup(builder){builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'no-runtime'}));builder.onLoad({filter:/.*/,namespace:'no-runtime'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('no page runtime'); } }",loader:'js'}));}}]});
const browser=await pw.chromium.launch();const report=[];
try{
 for(const [name,html,ids] of fixtures){
  const file=path.join(out,name+'.html'),native=path.join(out,name+'-native.png'),ref=path.join(out,name+'-chromium.png');fs.writeFileSync(file,html);
  execFileSync(path.resolve(bin),[path.resolve(bundle),file,'640','400',native,'--headless'],{stdio:'inherit'});
  const page=await browser.newPage({viewport:{width:640,height:400}});await page.goto('data:text/html,'+encodeURIComponent(html));
  const chromium=await page.evaluate(ids=>({compatMode:document.compatMode,scrollWidth:document.documentElement.scrollWidth,controls:ids.map(id=>{const el=document.getElementById(id),r=el.getBoundingClientRect(),s=getComputedStyle(el);return {id,x:r.x,y:r.y,width:r.width,height:r.height,boxSizing:s.boxSizing,display:s.display,cssWidth:s.width}})}),ids);
  await page.screenshot({path:ref});await page.goto('about:blank');await page.evaluate(esm.outputFiles[0].text);
  const aurora=await page.evaluate(async ({html,ids})=>{const canvas=document.createElement('canvas'),e=new globalThis.AuroraFormProbe.RenderEngine({canvas,viewport:{width:640,height:400},pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});await e.loadDocument(html,'https://fixture.invalid/');e.flushLayout();e.paint();
   const find=el=>{let found;const visit=b=>{if(!b||found)return;if(b.element===el){found=b;return;}for(const c of b.children??[])visit(c)};visit(e.rootBox);return found||el._primaryBox};
   return {compatMode:e.document.compatMode,scrollWidth:e.documentWidth,controls:ids.map(id=>{const el=e.document.getElementById(id),r=find(el),s=el._computedStyle;return {id,x:r?.x,y:r?.y,width:r?.width,height:r?.height,boxSizing:s?.boxSizing,display:s?.display,cssWidth:s?.get('width')}})};
  },{html,ids});
  const a=PNG.sync.read(fs.readFileSync(native)),c=PNG.sync.read(fs.readFileSync(ref)),d=new PNG({width:640,height:400});let exact=0,gt16=0;for(let i=0;i<a.data.length;i+=4){const k=Math.max(...[0,1,2].map(j=>Math.abs(a.data[i+j]-c.data[i+j])));if(k)exact++;if(k>16)gt16++;d.data.set(k>16?[255,0,0,255]:[255,255,255,255],i);}
  fs.writeFileSync(path.join(out,name+'-diff.png'),PNG.sync.write(d));const row={name,chromium,aurora,pixels:{total:256000,exact,gt16}};report.push(row);console.log('FORM_TABLE_PROBE',JSON.stringify(row));await page.close();
 }
}finally{await browser.close();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')}
