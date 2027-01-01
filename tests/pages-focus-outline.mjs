import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createServer} from 'node:http';import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [outArg,phase]=process.argv.slice(2),out=path.resolve(outArg);fs.mkdirSync(out,{recursive:true});
const html='<!doctype html><style>html,body{margin:0;background:#f5f5f5;color:#222;font:16px sans-serif}p{position:absolute;left:20px;top:4px;margin:0;white-space:nowrap;width:600px}input{position:absolute;left:40px;width:160px;height:36px;box-sizing:border-box;appearance:none;background:#fff;border:1px solid #999;border-radius:0;padding:2px;font:16px sans-serif}#suppress{top:45px}#default{top:105px}#author{top:165px}#zero{top:225px}#suppress:focus{outline:none}#author:focus{outline:3px dashed #d02040;outline-offset:2px}#zero:focus{outline-width:0}</style><p>Original browser-host focus cascade fixture</p><input id="suppress"><input id="default"><input id="author"><input id="zero">';
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(req.url==='/ref'?html:'<!doctype html><body style="margin:0"></body>')});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const built=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'FocusProbe',target:'es2020',write:false,logLevel:'silent',
plugins:[{name:'scripts-disabled',setup(b){b.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'focus-no-runtime'}));b.onLoad({filter:/.*/,namespace:'focus-no-runtime'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('Page scripts disabled');} }",loader:'js'}));}}]});
const browser=await pw.chromium.launch();const report={phase,aurora:{},reference:{}};
const decode=png=>PNG.sync.read(Buffer.from(png.split(',')[1],'base64'));
const rgba=(p,x,y)=>Array.from(p.data.subarray((y*p.width+x)*4,(y*p.width+x)*4+4));
const ring=(a,b,top)=>{let exact=0,blue=0,red=0,contentChangedPixels=0;const row=[];
 for(let y=top-7;y<top+43;y++)for(let x=33;x<207;x++){
  const before=rgba(a,x,y),after=rgba(b,x,y);
  // The actual content box (border 1px + padding 2px) contains the new caret,
  // not the focus ring. Keep every border, padding and exterior pixel.
  if(x>=43&&x<197&&y>=top+3&&y<top+33){if(before.some((v,i)=>v!==after[i]))contentChangedPixels++;continue;}if(before.some((v,i)=>v!==after[i]))exact++;
  const [r,g,bl]=after;if(bl>r+40&&bl>g+15)blue++;if(r>g+50&&r>bl+50)red++;
 }
 for(let x=35;x<205;x++){const [r,g,bl]=rgba(b,x,top-4);row.push(r>g+50&&r>bl+50)}
 return {changedRingPixels:exact,contentChangedPixels,blue,red,dashedTopTransitions:row.slice(1).filter((v,i)=>v!==row[i]).length};
};
async function click(page,x,y){await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});}
try{
 const aurora=await browser.newPage({viewport:{width:640,height:400}});await aurora.goto(base);await aurora.evaluate(built.outputFiles[0].text);
 await aurora.evaluate(async({html,base})=>{const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:640px;height:400px';canvas.tabIndex=0;document.body.appendChild(canvas);const e=window.focusEngine=new window.FocusProbe.RenderEngine({canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});window.focusCanvas=canvas;await e.loadDocument(html,base+'/fixture.html');e.flushLayout();e.paint();},{html,base});
 const snap=async name=>{await new Promise(r=>setTimeout(r,120));const png=await aurora.evaluate(()=>window.focusCanvas.toDataURL('image/png'));fs.writeFileSync(path.join(out,'aurora-'+name+'.png'),Buffer.from(png.split(',')[1],'base64'));return decode(png)};
 const before=await snap('before');
 for(const [id,top] of [['suppress',45],['default',105],['author',165],['zero',225]]){
  await click(aurora,85,top+15);
  await aurora.waitForFunction(id=>window.focusEngine?.focusedElement?.id===id,id,{timeout:10000});
  let actual=await snap(id);
  if(phase==='candidate'&&(id==='suppress'||id==='zero')){
    await aurora.waitForFunction(()=>window.focusEngine.focusedElement?._caretVisible===true,null,{timeout:3000});
    const visible=await aurora.evaluate(()=>{window.focusEngine.flushLayout();window.focusEngine.paint();return window.focusCanvas.toDataURL('image/png')});
    fs.writeFileSync(path.join(out,'aurora-'+id+'-visible-caret.png'),Buffer.from(visible.split(',')[1],'base64'));actual=decode(visible);
  }
  const style=await aurora.evaluate(id=>{let e=window.focusEngine.document.getElementById(id),s=e._computedStyle;return {id,focused:window.focusEngine.focusedElement===e,outlineStyle:s.get('outline-style'),outlineWidth:s.get('outline-width'),outlineColor:s.get('outline-color'),outlineOffset:s.get('outline-offset'),box:[e._primaryBox.x,e._primaryBox.y,e._primaryBox.width,e._primaryBox.height]}},id);
  report.aurora[id]={...ring(before,actual,top),...style,defaultAfterBlur:ring(before,actual,105).blue};
  if(id==='default'){
    await aurora.send('Input.dispatchKeyEvent',{type:'keyDown',key:'x',code:'KeyX',windowsVirtualKeyCode:88,text:'x'});await aurora.send('Input.dispatchKeyEvent',{type:'keyUp',key:'x',code:'KeyX',windowsVirtualKeyCode:88});
    await aurora.waitForFunction(()=>window.focusEngine.document.getElementById('default').value==='x',null,{timeout:10000});
    const keyboard=await snap('default-keyboard');report.aurora.defaultKeyboard={...ring(before,keyboard,105),value:await aurora.evaluate(()=>window.focusEngine.focusedElement.value)};
  }
 }
 await aurora.close();
 const ref=await browser.newPage({viewport:{width:640,height:400}});await ref.goto(base+'/ref');
 for(const [id,top] of [['suppress',45],['default',105],['author',165],['zero',225]]){
  await click(ref,85,top+15);
  report.reference[id]=await ref.evaluate(id=>{let e=document.getElementById(id),r=e.getBoundingClientRect(),s=getComputedStyle(e);return {focused:document.activeElement===e,outlineStyle:s.outlineStyle,outlineWidth:s.outlineWidth,outlineColor:s.outlineColor,outlineOffset:s.outlineOffset,box:[r.x,r.y,r.width,r.height]}},id);
  await ref.screenshot({path:path.join(out,'chromium-'+id+'.png')});
 }
 console.log('WEB_FOCUS_EVIDENCE',JSON.stringify(report));
 const a=report.aurora,r=report.reference;
 for(const id of ['suppress','default','author','zero']){assert.equal(a[id].focused,true);assert.equal(r[id].focused,true);assert.deepEqual(a[id].box,r[id].box)}
 assert.equal(r.suppress.outlineStyle,'none');assert.equal(r.zero.outlineWidth,'0px');assert.equal(r.author.outlineStyle,'dashed');assert.equal(r.author.outlineWidth,'3px');
 assert.ok(a.default.blue>20&&a.defaultKeyboard.blue>20);assert.equal(a.defaultKeyboard.value,'x');assert.equal(a.author.defaultAfterBlur,0);
 assert.ok(a.author.red>20&&a.author.dashedTopTransitions>=2);
 if(phase==='baseline'){assert.ok(a.suppress.changedRingPixels>20&&a.zero.changedRingPixels>20,'baseline must reproduce unconditional ring');}
 else{assert.equal(a.suppress.changedRingPixels,0);assert.equal(a.zero.changedRingPixels,0);assert.ok(a.suppress.contentChangedPixels>0&&a.zero.contentChangedPixels>0,'visible empty caret belongs to content, not the outline');assert.equal(a.author.blue,0);assert.equal(a.suppress.outlineStyle,'none');assert.equal(Number.parseFloat(a.zero.outlineWidth),0);assert.equal(a.author.outlineStyle,'dashed');assert.equal(a.author.outlineWidth,'3px');}
 console.log('WEB_FOCUS_PHASE_PASS',phase);
}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')}
