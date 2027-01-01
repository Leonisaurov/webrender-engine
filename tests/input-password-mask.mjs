import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import pw from './cdp.mjs';
const out=path.resolve(process.argv[2]??'artifacts/password-mask');fs.mkdirSync(out,{recursive:true});
const baseline=process.env.MASK_BASELINE_SOURCE,width=640,height=340;
const sample='WiDe🧪e\u0301'; // fabricated test sentinel, never a credential
const html=`<!doctype html><meta charset=utf-8><style>body{margin:0;background:#fff}input{position:absolute;left:20px;width:300px;height:50px;box-sizing:border-box;padding:5px 8px;border:1px solid #999;background:#fff;color:#111;caret-color:#ff0080;font:30px Arial,sans-serif;outline:none}#p{top:20px}#r{top:90px}#t{top:160px}</style><input id=p type=password value="${sample}" placeholder="Placeholder"><input id=r type=PASSWORD value="${sample}" readonly><input id=t type=text value="ordinary">`;
const bundle=async entry=>(await build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',globalName:'MaskProbe',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'no-guest',setup(b){b.onResolve({filter:/^\.\/js\/runtime$/},a=>({path:a.path,namespace:'no-runtime'}));b.onLoad({filter:/.*/,namespace:'no-runtime'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('disabled');} }",loader:'js'}));}}]})).outputFiles[0].text;
const browser=await pw.chromium.launch();const report={baseline:null,states:[],draws:[]};let page;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const click=async(x,y)=>{await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await page.waitForFunction(()=>document.activeElement?.id==='surface',null,{timeout:3000});};
const key=async(key,modifiers=0)=>{const vk=({ArrowLeft:37,ArrowRight:39,Home:36,End:35,Backspace:8,Delete:46})[key]??key.toUpperCase().charCodeAt(0);const code=key.length===1?'Key'+key.toUpperCase():key;await page.send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers,...(key.length===1&&!(modifiers&6)?{text:key}:{})});await page.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});};
const install=async entry=>{await page.goto('about:blank');await page.evaluate(await bundle(entry));await page.evaluate(async({html,width,height})=>{
 document.body.style.margin='0';const c=document.createElement('canvas');c.id='surface';c.style.width=width+'px';c.style.height=height+'px';document.body.append(c);
 const ctx=c.getContext('2d');window.draws=[];const f=ctx.fillText.bind(ctx),s=ctx.strokeText.bind(ctx);
 ctx.fillText=(text,x,y,...args)=>{draws.push({kind:'fillText',text,x,y});return f(text,x,y,...args)};ctx.strokeText=(text,x,y,...args)=>{draws.push({kind:'strokeText',text,x,y});return s(text,x,y,...args)};
 window.e=new MaskProbe.RenderEngine({canvas:c,viewport:{width,height},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
 await e.loadDocument(html,'https://fixture.invalid/');e.flushLayout();e.paint();
 },{html,width,height});};
const state=id=>page.evaluate(id=>{const el=e.document.getElementById(id),b=el._primaryBox,c=document.getElementById('surface'),ctx=c.getContext('2d');const pixels=ctx.getImageData(0,0,c.width,c.height).data;let caret=0,caretX=Infinity,selection=0;for(let y=Math.floor(b.contentY);y<Math.ceil(b.contentY+b.contentH);y++)for(let x=Math.floor(b.contentX);x<Math.ceil(b.contentX+b.contentW);x++){const p=(y*c.width+x)*4,r=pixels[p],g=pixels[p+1],bl=pixels[p+2];if(r>180&&g<170&&bl>85&&bl>g+15){caret++;caretX=Math.min(caretX,x);}if(bl>r+35&&bl>g+12)selection++;}
 const d=document.createElement('canvas').getContext('2d');d.font='30px Arial,sans-serif';
 return {id,value:el.value,index:el._caret,range:[el._selectionStart??null,el._selectionEnd??null],focus:e.focusedElement===el,visible:el._caretVisible===true,caret,caretX:caret?caretX:null,selection,contentX:b.contentX,bullet:d.measureText('•').width,dirty:e.dirtyPaint||e.dirtyLayout||e.dirtyStyle,timer:e.caretBlinkTimer??null,draws:draws.slice(-40)};},id);
const settled=async(id,check=()=>true)=>{for(let i=0;i<45;i++){const s=await state(id);if(!s.dirty&&check(s))return s;await wait(30);}throw Error('State did not settle: '+JSON.stringify(await state(id)));};
const verifyMask=(s,bullets)=>{assert.ok(s.draws.some(v=>v.text==='•'.repeat(bullets)),'expected mask command');assert.ok(!s.draws.some(v=>v.text.includes(sample)||v.text.includes('WiDe')||v.text.includes('🧪')),'synthetic password raw glyph command');};
try{
 if(baseline){page=await browser.newPage({viewport:{width,height}});await install(path.join(baseline,'src/engine/engine.ts'));const s=await settled('p');assert.ok(s.draws.some(v=>v.text===sample),'baseline must demonstrate raw paint command');report.baseline={rawDraws:s.draws.filter(v=>v.text===sample).length};await page.screenshot({path:path.join(out,'baseline-fabricated-raw.png')});await page.close();}
 page=await browser.newPage({viewport:{width,height}});await install('src/engine/engine.ts');let s=await settled('p');verifyMask(s,6);assert.equal(s.value,sample);assert.ok(s.draws.some(v=>v.text==='ordinary'));report.states.push(s);await page.screenshot({path:path.join(out,'candidate-masked.png')});
 await click(50,45);await key('End');s=await settled('p',x=>x.index===8&&x.caret>5);verifyMask(s,6);assert.ok(Math.abs(s.caretX-(s.contentX+6*s.bullet))<=2);report.states.push(s);
 await key('ArrowLeft');s=await settled('p',x=>x.index===6&&x.caret>5);assert.ok(Math.abs(s.caretX-(s.contentX+5*s.bullet))<=2);report.states.push(s);
 await key('ArrowLeft');s=await settled('p',x=>x.index===4&&x.caret>5);assert.ok(Math.abs(s.caretX-(s.contentX+4*s.bullet))<=2);report.states.push(s);
 await click(s.contentX+3*s.bullet,45);s=await settled('p',x=>x.index===3&&x.caret>5);assert.ok(Math.abs(s.caretX-(s.contentX+3*s.bullet))<=2);
 await key('a',2);s=await settled('p',x=>x.range[0]===0&&x.range[1]===8&&x.caret===0);verifyMask(s,6);assert.ok(s.selection>50);assert.equal(s.timer,null);report.states.push(s);await page.screenshot({path:path.join(out,'candidate-mask-selected.png')});
 await key('Backspace');s=await settled('p',x=>x.value===''&&x.index===0&&x.caret>5);assert.ok(s.draws.some(v=>v.text==='Placeholder'));assert.equal(s.selection,0);report.states.push(s);
 await page.evaluate(sample=>{e.input.commitText(sample);e.input.setSelection(4,8);},sample);s=await settled('p',x=>x.range[0]===4&&x.range[1]===8);verifyMask(s,6);assert.ok(s.selection>50);
 await page.evaluate(()=>draws.length=0);await key('Delete');s=await settled('p',x=>x.value==='WiDe'&&x.index===4&&x.caret>5);verifyMask(s,4);
 await key('a',2);await settled('p',x=>x.range[0]===0&&x.range[1]===4);await page.evaluate(()=>draws.length=0);await key('z');s=await settled('p',x=>x.value==='z'&&x.index===1&&x.caret>5);verifyMask(s,1);report.states.push(s);
 await key('Home',8);s=await settled('p',x=>x.range[0]===0&&x.range[1]===1&&x.caret===0);assert.ok(s.selection>5);await key('ArrowRight');s=await settled('p',x=>x.index===1&&x.range[0]===null&&x.caret>5);
 // Read-only selection is visible, but editing remains refused.
 await click(55,115);await page.evaluate(()=>{e.input.setSelection(0,e.focusedElement.value.length);e.input.commitText('x');});const ro=await settled('r',x=>x.range[0]===0&&x.range[1]===8);assert.equal(ro.value,sample);assert.equal(ro.caret,0);assert.ok(ro.selection>50);verifyMask(ro,6);report.states.push(ro);
 // Ordinary text keeps authored glyphs and range-aware replacement.
 await click(60,185);await key('a',2);const ordinary=await settled('t',x=>x.range[0]===0&&x.range[1]===8);assert.ok(ordinary.selection>50);await key('x');const replaced=await settled('t',x=>x.value==='x'&&x.caret>5);assert.ok(replaced.draws.some(v=>v.text==='x'));report.states.push(replaced);
 report.draws=await page.evaluate(()=>draws);assert.ok(!report.draws.some(v=>v.text.includes(sample)||v.text.includes('WiDe')||v.text.includes('🧪')));
 console.log('PASSWORD_MASKED_GLYPHS_SELECTION_CARET_OK');
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
