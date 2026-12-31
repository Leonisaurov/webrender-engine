import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [outArg,phase='observe']=process.argv.slice(2),out=path.resolve(outArg);fs.mkdirSync(out,{recursive:true});
const base='<style>html,body{margin:0;background:white;color:#202020;font:16px sans-serif}p{margin:2px}.matrix{margin:6px;display:grid;grid-template-columns:repeat(4,145px);gap:4px}.matrix input,.matrix textarea,.matrix button,.matrix select{width:100px;height:20px;padding:5px 8px;border:2px solid #2040c0;appearance:none;background:#76d2b5;display:block;resize:none}.matrix .author{box-sizing:border-box}</style>';
const kinds=[['missing','<input id="missing">'],['invalid','<input id="invalid" type="unsupported">'],['text','<input id="text" type="TeXt">'],['email','<input id="email" type="email">'],['password','<input id="password" type="password">'],['search','<input id="search" type="search">'],['submit','<input id="submit" type="submit" value="">'],['button','<button id="button"></button>'],['radio','<input id="radio" type="radio">'],['checkbox','<input id="checkbox" type="checkbox">'],['textarea','<textarea id="textarea"></textarea>'],['select','<select id="select"><option></option></select>'],['author','<input id="author" class="author" type="text">']];
const matrix=base+'<p>Original form sizing probe</p><form class="matrix">'+kinds.map(([id,html])=>html).join('')+'</form>';
const tableStyles='<style>html,body{margin:0;background:white;color:#202020;font:16px sans-serif}table{border-collapse:separate;border-spacing:0;background:#e8eef4}td{padding:0}#left{background:#d5e3f2}#main{background:#fceebc;text-align:center;white-space:nowrap}#right{background:#e7c9eb;white-space:nowrap}#q{appearance:none;box-sizing:content-box;width:496px;height:25px;padding:5px 8px 0;border:2px solid #2475a0;background:#fff;font:18px sans-serif}#tail{display:inline-block;width:80px;background:#2040c0;color:white;text-align:center;font-size:12px}#submit,#more{font-size:14px}</style>';
const tableContent=(sizes,style,wrapper)=>tableStyles+'<p>Original three-column form probe</p>'+wrapper[0]+'<form><table id="table" style="'+style+'"><tr><td id="left" '+sizes[0]+'></td><td id="main"><input name="q" id="q"><br><button id="submit">Find</button><button id="more">More</button></td><td id="right" '+sizes[1]+'><span id="tail">Options</span></td></tr></table></form>'+wrapper[1];
const tableIds=['table','left','main','q','submit','more','right','tail'];

const atom=w=>'<span style="display:inline-block;width:'+w+'px;height:9px;background:#4588a2"></span>';
const breaks=[
 ['noBR',atom(100)+atom(50),'white-space:nowrap'],
 ['singleBR',atom(100)+'<br>'+atom(50),'white-space:nowrap'],
 ['multipleBR',atom(100)+'<br>'+atom(50)+'<br>'+atom(75),'white-space:nowrap'],
 ['nestedBR',atom(20)+'<span>'+atom(60)+'<br>'+atom(40)+'</span>'+atom(30),'white-space:nowrap'],
 ['decoratedBR',atom(20)+'<span style="padding:0 2px;border:1px solid #303030">'+atom(60)+'<br>'+atom(40)+'</span>'+atom(30),'white-space:nowrap'],
 ['preservedLF',atom(100)+'\n'+atom(50),'white-space:pre'],
 ['wordBreakNoBR',atom(100)+atom(50),'word-break:break-all;white-space:nowrap'],
 ['normalBR',atom(100)+'<br>'+atom(50),'white-space:normal']
];
const breakHTML='<style>html,body{margin:0;background:white;font:12px/14px sans-serif}table{border-spacing:0;margin:0 0 4px;background:#e8eef4}td{padding:0}</style><p>Original intrinsic line probe</p>'+breaks.map(([id,mark,style])=>'<table id="'+id+'"><tr><td style="'+style+'">'+mark+'</td></tr></table>').join('');

const fixtures=[
 ['standards','<!doctype html>'+matrix,kinds.map(x=>x[0])],
 ['quirks',matrix,kinds.map(x=>x[0])],
 ['auto-percent','<!doctype html>'+tableContent(['width="25%"','width="25%"'],'',['<center>','</center>']),tableIds],
 ['auto-fixed','<!doctype html>'+tableContent(['width="20"','width="80"'],'margin:auto',['','']),tableIds],
 ['full-percent','<!doctype html>'+tableContent(['width="25%"','width="25%"'],'width:100%',['','']),tableIds],['intrinsic-lines','<!doctype html>'+breakHTML,breaks.map(x=>x[0])]];
const esm=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraFormProbe',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'no-runtime',setup(builder){builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'no-runtime'}));builder.onLoad({filter:/.*/,namespace:'no-runtime'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('no page runtime'); } }",loader:'js'}));}}]});
const browser=await pw.chromium.launch();const report=[];
try{
 for(const [name,html,ids] of fixtures){
  const file=path.join(out,name+'.html'),native=path.join(out,name+'-aurora-web.png'),ref=path.join(out,name+'-chromium.png');fs.writeFileSync(file,html);
  const page=await browser.newPage({viewport:{width:640,height:400}});await page.goto('data:text/html,'+encodeURIComponent(html));
  const chromium=await page.evaluate(ids=>({compatMode:document.compatMode,scrollWidth:document.documentElement.scrollWidth,controls:ids.map(id=>{const el=document.getElementById(id),r=el.getBoundingClientRect(),s=getComputedStyle(el);return {id,x:r.x,y:r.y,width:r.width,height:r.height,boxSizing:s.boxSizing,display:s.display,cssWidth:s.width}})}),ids);
  await page.screenshot({path:ref});await page.goto('about:blank');await page.evaluate(esm.outputFiles[0].text);
  const aurora=await page.evaluate(async ({html,ids})=>{const canvas=document.createElement('canvas'),e=new globalThis.AuroraFormProbe.RenderEngine({canvas,viewport:{width:640,height:400},pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});await e.loadDocument(html,'https://fixture.invalid/');e.flushLayout();e.paint();
   const find=el=>{let found;const visit=b=>{if(!b||found)return;if(b.element===el){found=b;return;}for(const c of b.children??[])visit(c)};visit(e.rootBox);return found||el._primaryBox};
   return {png:canvas.toDataURL('image/png'),compatMode:e.document.compatMode,scrollWidth:e.documentWidth,controls:ids.map(id=>{const el=e.document.getElementById(id),r=find(el),s=el._computedStyle;return {id,x:r?.x,y:r?.y,width:r?.width,height:r?.height,boxSizing:s?.boxSizing,display:s?.display,cssWidth:s?.get('width')}})};
  },{html,ids});
  fs.writeFileSync(native,Buffer.from(aurora.png.split(',')[1],'base64'));delete aurora.png;
  const a=PNG.sync.read(fs.readFileSync(native)),c=PNG.sync.read(fs.readFileSync(ref)),d=new PNG({width:640,height:400});let exact=0,gt16=0;if(a.width!==640||a.height!==400||c.width!==640||c.height!==400)throw new Error('pixel viewport mismatch');for(let i=0;i<a.data.length;i+=4){const k=Math.max(...[0,1,2].map(j=>Math.abs(a.data[i+j]-c.data[i+j])));if(k)exact++;if(k>16)gt16++;d.data.set(k>16?[255,0,0,255]:[255,255,255,255],i);}
  fs.writeFileSync(path.join(out,name+'-diff.png'),PNG.sync.write(d));const row={name,chromium,aurora,pixels:{total:256000,exact,gt16}};report.push(row);console.log('FORM_TABLE_PROBE',JSON.stringify(row));await page.close();
 }
}finally{await browser.close();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')}

if(phase==='baseline'||phase==='candidate'){
 const near=(a,b)=>Math.abs(a-b)<=1;
 const get=(name,id)=>{const r=report.find(x=>x.name===name);return [r.aurora.controls.find(x=>x.id===id),r.chromium.controls.find(x=>x.id===id)]};
 const assert=(value,msg)=>{if(!value)throw new Error(msg)};
 const [tbl,refTbl]=get('auto-fixed','table'),[tail,refTail]=get('auto-fixed','tail');
 const [no,noRef]=get('intrinsic-lines','noBR');
 assert(near(no.width,noRef.width),'unbroken line must continue adding both atomic controls');
 if(phase==='baseline'){
  assert(tbl.width>refTbl.width+40&&tail.x>refTail.x+40,'fixed side table baseline must reproduce forced-break overwidth');
  const [single,ref]=get('intrinsic-lines','singleBR');
  assert(single.width>ref.width+40,'direct BR baseline must reproduce concatenated widths');
 }else{
  for(const id of ['singleBR','multipleBR','nestedBR','decoratedBR','preservedLF','wordBreakNoBR']){
   const [a,b]=get('intrinsic-lines',id);assert(near(a.width,b.width),'candidate mandatory break geometry '+id+' Aurora='+a.width+' Chromium='+b.width);
  }
  assert(near(tbl.width,refTbl.width)&&near(tail.x,refTail.x),'fixed side table width and side position must match Chromium');
  for(const name of ['auto-percent','full-percent']){
   const [a,b]=get(name,'table'),[s,sRef]=get(name,'tail');
   assert(a.width<=b.width+1&&s.x+s.width<=640.5,'percentage table must not push side content out of viewport');
  }
 }
 console.log('MANDATORY_BREAK_PHASE_PASS',phase);
}
