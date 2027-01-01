import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const out=path.resolve(process.argv[2]??'artifacts/caret');fs.mkdirSync(out,{recursive:true});
const baseline=process.env.CARET_BASELINE_SOURCE;
const width=640,height=460;
const html=`<!doctype html><meta charset=utf-8><style>body{margin:0;background:#fff}input{position:absolute;box-sizing:border-box;height:50px;padding:5px 8px;border:1px solid #aaa;background:#fff;color:#111;caret-color:#ff0080;font:30px Arial,sans-serif;outline:none}#a{left:30px;top:20px;width:280px}#b{left:30px;top:90px;width:250px;text-align:right;letter-spacing:2px}#b:focus{outline:2px solid #00aa33;outline-offset:2px}#c{left:30px;top:160px;width:250px;text-align:center}#d{left:30px;top:230px;width:110px}#r{left:30px;top:300px;width:250px}</style><input id=a placeholder="Search"><input id=b value="WiOla"><input id=c value="hola"><input id=d value="WWWiiiiWWWWWooooWWW"><input id=r value="readonly" readonly>`;
const bundle=async entry=>(await build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',globalName:'CaretProbe',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'no-page-script',setup(b){b.onResolve({filter:/^\.\/js\/runtime$/},a=>({path:a.path,namespace:'no-runtime'}));b.onLoad({filter:/.*/,namespace:'no-runtime'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('disabled by probe'); } }",loader:'js'}));}}]})).outputFiles[0].text;
const browser=await pw.chromium.launch();const report={baseline:null,steps:[],reference:[],idlePaints:null};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const click=async (page,x,y)=>{await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});};
const key=async(page,key)=>{const windowsVirtualKeyCode=({ArrowLeft:37,ArrowRight:39,Home:36,End:35,Backspace:8,Delete:46,Enter:13})[key]??key.toUpperCase().charCodeAt(0);const code=key.length===1?'Key'+key.toUpperCase():key;await page.send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode,nativeVirtualKeyCode:windowsVirtualKeyCode,...(key.length===1?{text:key}:{})});await page.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode,nativeVirtualKeyCode:windowsVirtualKeyCode});};
const install=async(page,entry,dpr=1)=>{await page.goto('about:blank');await page.evaluate(await bundle(entry));await page.evaluate(async({html,width,height,dpr})=>{document.body.style.margin='0';const canvas=document.createElement('canvas');canvas.id='surface';canvas.style.width=width+'px';canvas.style.height=height+'px';document.body.append(canvas);window.e=new CaretProbe.RenderEngine({canvas,viewport:{width,height},dpr,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});await e.loadDocument(html,'https://fixture.invalid/');e.flushLayout();e.paint();window.paintCount=0;e.on('painted',()=>window.paintCount++);},{html,width,height,dpr});};
const state=async(page,id)=>page.evaluate(id=>{const el=e.document.getElementById(id),b=el._primaryBox,c=document.getElementById('surface'),ctx=c.getContext('2d'),dpr=e.dpr;const data=ctx.getImageData(0,0,c.width,c.height).data;let count=0,minX=Infinity,maxX=-1,minY=Infinity,maxY=-1;for(let y=Math.floor(b.contentY*dpr);y<Math.ceil((b.contentY+b.contentH)*dpr);y++)for(let x=Math.floor(b.contentX*dpr);x<Math.ceil((b.contentX+b.contentW)*dpr);x++){let p=(y*c.width+x)*4;if(data[p]>180&&data[p+1]<170&&data[p+2]>85&&data[p+2]>data[p+1]+15){count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}}return {id,value:el.value,index:el._caret,visible:el._caretVisible===true,focus:e.focusedElement===el,scroll:el._caretScrollX??0,count,x:count?minX/dpr:null,x2:count?maxX/dpr:null,rect:[b.contentX,b.contentY,b.contentW,b.contentH],color:el._computedStyle?.get('caret-color'),textAlign:el._computedStyle?.textAlign,paintCount:window.paintCount,partial:e.paintEngine.stats.partial,dirty:e.dirtyPaint||e.dirtyStyle||e.dirtyLayout,timer:e.caretBlinkTimer??null};},id);
const visible=async (page,id,index)=>{for(let n=0;n<30;n++){const s=await state(page,id);if(!s.dirty&&s.visible&&s.count>5&&(index===undefined||s.index===index))return s;await wait(30);}throw Error('caret visibility/index: '+JSON.stringify(await state(page,id)));};
const invisible=async (page,id)=>{for(let n=0;n<40;n++){const s=await state(page,id);if(!s.dirty&&!s.visible&&s.count===0)return s;await wait(30);}throw Error('caret did not erase: '+JSON.stringify(await state(page,id)));};
const nativeCaretPixels=async(page,file,expectedX,y)=>{
  const dst=path.join(out,file);
  for(let attempt=0;attempt<20;attempt++){
    await page.screenshot({path:dst});const image=PNG.sync.read(fs.readFileSync(dst));let n=0,x0=Infinity,x1=-1;
    for(let row=y;row<y+50;row++)for(let x=30;x<310;x++){
      const p=(row*image.width+x)*4,d=image.data;
      if(d[p]>180&&d[p+1]<170&&d[p+2]>85&&d[p+2]>d[p+1]+15){n++;x0=Math.min(x0,x);x1=Math.max(x1,x);}
    }
    if(n>5){assert.ok(Math.abs(x0-expectedX)<=2,'host caret pixel differs');return{count:n,x:x0,x2:x1};}
    await wait(50);
  }
  throw Error('Native caret did not appear in screenshot '+file);
};
const nativeGeometry=async (page,id)=>page.evaluate(id=>{
 const input=document.getElementById(id),s=getComputedStyle(input),r=input.getBoundingClientRect(),left=r.x+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft),right=r.right-parseFloat(s.borderRightWidth)-parseFloat(s.paddingRight);
 const mirror=document.createElement('span');mirror.style.cssText='position:absolute;visibility:hidden;white-space:pre;left:0;top:0;';mirror.style.font=s.font;mirror.style.letterSpacing=s.letterSpacing;mirror.textContent=input.value;document.body.append(mirror);const rect=mirror.getBoundingClientRect(),range=document.createRange();const index=input.selectionStart??0;
 let advance=0;if(mirror.firstChild&&index){range.setStart(mirror.firstChild,0);range.setEnd(mirror.firstChild,index);advance=range.getBoundingClientRect().width;}
 const w=rect.width;mirror.remove();const gap=Math.max(0,right-left-w);const offset=s.textAlign==='center'?gap/2:s.textAlign==='right'?gap:0;
 return {id,value:input.value,index,active:document.activeElement===input,expectedX:Math.max(left,Math.min(right-1,left+offset+advance-input.scrollLeft)),content:[left,right],scroll:input.scrollLeft,width:w,advance};
},id);
let page,ref;
try{
 if(baseline){page=await browser.newPage({viewport:{width,height}});await install(page,path.join(baseline,'src/engine/engine.ts'));await click(page,42,44);await wait(120);const first=await state(page,'a');await wait(650);const later=await state(page,'a');report.baseline={first,later};assert.equal(first.focus,true);assert.equal(first.count,0);assert.equal(later.count,0);assert.ok(later.paintCount-first.paintCount<=1,'baseline has no idle blink invalidation');await page.screenshot({path:path.join(out,'baseline-empty.png')});await page.close();}
 page=await browser.newPage({viewport:{width,height}});await install(page,'src/engine/engine.ts');
 ref=await browser.newPage({viewport:{width,height}});await ref.goto('data:text/html,'+encodeURIComponent(html));
 await ref.send('Page.bringToFront');await click(ref,42,44);await page.send('Page.bringToFront');await click(page,42,44);
 const empty=await visible(page,'a',0);report.steps.push(empty);await page.screenshot({path:path.join(out,'candidate-empty.png')});
 const off=await invisible(page,'a');const on=await visible(page,'a',0);report.steps.push(off,on);report.idlePaints=on.paintCount-empty.paintCount;assert.ok(report.idlePaints>=2&&report.idlePaints<=4,'only blink invalidates idle picture');
 for(const ch of 'hola')await key(page,ch);
 const end=await visible(page,'a',4);await page.screenshot({path:path.join(out,'candidate-end.png')});
 await ref.send('Page.bringToFront');for(const ch of 'hola')await key(ref,ch);
 const referenceEnd=await nativeGeometry(ref,'a');referenceEnd.pixels=await nativeCaretPixels(ref,'native-end.png',end.x,20);report.reference.push(referenceEnd);
 assert.equal(end.value,'hola');assert.equal(referenceEnd.value,'hola');assert.equal(referenceEnd.index,4);assert.ok(Math.abs(end.x-referenceEnd.expectedX)<=2,'end caret differs: '+JSON.stringify({end,referenceEnd}));report.steps.push(end);
 await page.send('Page.bringToFront');for(const k of ['ArrowLeft','ArrowLeft'])await key(page,k);
 const middle=await visible(page,'a',2);await page.screenshot({path:path.join(out,'candidate-middle.png')});
 await ref.send('Page.bringToFront');for(const k of ['ArrowLeft','ArrowLeft'])await key(ref,k);
 const referenceMiddle=await nativeGeometry(ref,'a');referenceMiddle.pixels=await nativeCaretPixels(ref,'native-middle.png',middle.x,20);report.reference.push(referenceMiddle);
 assert.equal(referenceMiddle.index,2,'reference keyboard movement');assert.ok(Math.abs(middle.x-referenceMiddle.expectedX)<=2,'middle caret differs: '+JSON.stringify({middle,referenceMiddle}));report.steps.push(middle);
 await page.send('Page.bringToFront');await key(page,'Home');const home=await visible(page,'a',0);assert.ok(Math.abs(home.x-home.rect[0])<=1);await key(page,'End');const end2=await visible(page,'a',4);assert.equal(end2.x,end.x);report.steps.push(home,end2);
 // Actual pointer placement on a proportional glyph boundary.
 await click(page,referenceMiddle.expectedX,44);const pointer=await visible(page,'a',2);assert.ok(Math.abs(pointer.x-middle.x)<=1);report.steps.push(pointer);
 // Right aligned letter-spaced text and centered text, compared to reference ranges.
 for(const [id,y] of [['b',115],['c',185]]){
   await click(page,120,y);await key(page,'End');const a=await visible(page,id,id==='b'?5:4);
   if(id==='b'){
     const outline=await page.evaluate(()=>{const c=document.getElementById('surface'),el=e.document.getElementById('b'),b=el._primaryBox,s=el._computedStyle,ctx=c.getContext('2d');const x0=Math.floor(b.x)-6,y0=Math.floor(b.y)-6,w=Math.ceil(b.width)+12,h=Math.ceil(b.height)+12,d=ctx.getImageData(x0,y0,w,h).data;let count=0;for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(x>=6&&x<w-6&&y>=6&&y<h-6)continue;const j=(y*w+x)*4;if(d[j]<80&&d[j+1]>110&&d[j+2]<100)count++;}return {count,style:s.get('outline-style'),width:s.get('outline-width'),color:s.get('outline-color'),offset:s.get('outline-offset')};});
     report.outline=outline;await page.screenshot({path:path.join(out,'candidate-author-outline.png')});
     assert.equal(outline.style,'solid');assert.equal(parseFloat(outline.width),2);assert.ok(outline.count>5,'authored focus outline pixels missing '+JSON.stringify(outline));
   }
   await ref.send('Page.bringToFront');await click(ref,120,y);await key(ref,'End');const r=await nativeGeometry(ref,id);
   assert.ok(Math.abs(a.x-r.expectedX)<=2,'aligned caret differs '+JSON.stringify({a,r}));report.steps.push(a);report.reference.push(r);
   await page.send('Page.bringToFront');
   if(id==='b'){
     await key(page,'ArrowLeft');await key(page,'ArrowLeft');const inner=await visible(page,'b',3);
     await ref.send('Page.bringToFront');await key(ref,'ArrowLeft');await key(ref,'ArrowLeft');const rr=await nativeGeometry(ref,'b');assert.equal(rr.index,3);assert.ok(Math.abs(inner.x-rr.expectedX)<=2,'letter-spaced middle caret differs');rr.pixels=await nativeCaretPixels(ref,'native-spaced-middle.png',inner.x,90);report.steps.push(inner);report.reference.push(rr);
     await page.send('Page.bringToFront');
   }
 }
 await click(page,72,255);await key(page,'End');const overflow=await visible(page,'d',19);assert.ok(overflow.scroll>0);assert.ok(overflow.x>=overflow.rect[0]&&overflow.x2<overflow.rect[0]+overflow.rect[2]);await key(page,'Home');const start=await visible(page,'d',0);assert.equal(start.scroll,0);report.steps.push(overflow,start);
 // Existing IME selection bridge must suppress a noncollapsed caret, restore when collapsed.
 await page.evaluate(()=>e.input.setSelection(0,2));await invisible(page,'d');await page.evaluate(()=>e.input.setSelection(2,2));await visible(page,'d',2);
 await click(page,50,325);await wait(100);const readonly=await state(page,'r');assert.equal(readonly.count,0);assert.equal(readonly.timer,null);
 await click(page,42,44);await visible(page,'a');await page.evaluate(()=>document.getElementById('surface').blur());const blurred=await invisible(page,'a');assert.equal(blurred.timer,null);await wait(600);assert.equal((await state(page,'a')).timer,null);report.steps.push(blurred);
 await click(page,42,44);await visible(page,'a');await page.evaluate(()=>{const el=e.document.getElementById('a');el.value='';e.input.setSelection(0,0);e.input.commitText('e\u0301');});await visible(page,'a',2);await key(page,'Home');await visible(page,'a',0);await key(page,'ArrowRight');await visible(page,'a',2);await key(page,'Backspace');assert.equal((await visible(page,'a',0)).value,'');
 await page.evaluate(async html=>{window.old=e.focusedElement;await e.loadDocument(html,'https://fixture.invalid/');},html);assert.equal(await page.evaluate(()=>e.caretBlinkTimer),null);assert.equal(await page.evaluate(()=>old._caretVisible),false);
 // Device-scale gate uses the actual canvas backing pixels.
 await page.close();page=await browser.newPage({viewport:{width,height}});await install(page,'src/engine/engine.ts',2);await click(page,42,44);const retina=await visible(page,'a',0);assert.ok(Math.abs(retina.x-retina.rect[0])<=1);report.steps.push(retina);await page.screenshot({path:path.join(out,'candidate-dpr2.png')});
 console.log('CARET_FOCUS_BLINK_POSITION_SCROLL_OK',JSON.stringify(report));
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
