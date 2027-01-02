import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';
const out=process.env.WEB_PARITY_OUT||'artifacts/web-shared-parity';fs.mkdirSync(out,{recursive:true});
const candidate=process.env.BASE_URL||'http://127.0.0.1:3000',baseline=process.env.PARITY_BASE_URL||'http://127.0.0.1:3001',width=640,height=400;
const browser=await pw.chromium.launch({args:['--no-sandbox']});
const decode=data=>PNG.sync.read(Buffer.from(data.split(',')[1],'base64'));
const rgba=(im,x,y)=>Array.from(im.data.subarray((y*im.width+x)*4,(y*im.width+x)*4+4));
const median=xs=>[...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const engines={};
try {
 for(const [label,url] of [['source',baseline],['candidate',candidate]]){
  const p=await browser.newPage({viewport:{width:1000,height:700}});engines[label]=p;
  await p.goto(url+'/?vw='+width+'&vh='+height,{waitUntil:'domcontentloaded',timeout:60000});
  await p.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 }
 const results={};
 for(const mode of ['structural','adjacent','type-nth']){
  const selector=mode==='structural'?'.row:nth-child(even)':mode==='adjacent'?'.a + .b':'.row:nth-of-type(even)';
  const elements=mode==='adjacent'?480:220;
  const rules=Array.from({length:24},(_,i)=>selector+'{--test-'+i+':'+i+'}').join('');
  const markup='<!doctype html><style>html,body{margin:0;background:white;scrollbar-width:none}.row{height:2px;background:#f00000}'+selector+'{background:#00ff00}'+rules+'</style><main>'+Array.from({length:elements},(_,i)=>'<div class="row '+(i%2?'b':'a')+'"></div><!--ignored-->\n').join('')+'</main>';
  const native=await browser.newPage({viewport:{width,height}});
  await native.goto('about:blank');await native.evaluate(html=>{document.open();document.write(html);document.close();},markup);
  const ref=PNG.sync.read(await native.screenshot());await native.close();
  fs.writeFileSync(out+'/'+mode+'-chromium.png',PNG.sync.write(ref));
  for(const p of Object.values(engines))await p.evaluate(async ({markup,width,height})=>{
   const e=window.__ENGINE__;e.setViewport(width,height);await e.loadDocument(markup,'https://fixture.invalid/selector');e.showScrollbars=false;e.invalidate('style');e.computeAllStyles();e.layoutDocument();e.paint();
  },{markup,width,height});
  const times={source:[],candidate:[]};let pairs=0;
  for(let trial=0;trial<5;trial++){
   const images={};
   for(const label of trial%2?['candidate','source']:['source','candidate']){
    const p=engines[label];
    const state=await p.evaluate(()=>{
     const e=window.__ENGINE__,t0=performance.now();e.invalidate('style');e.computeAllStyles();const styleMs=performance.now()-t0;
     e.layoutDocument();e.paint();return {styleMs,image:e.canvas.toDataURL('image/png')};
    });
    times[label].push(state.styleMs);images[label]=decode(state.image);
    assert.equal(images[label].width,width);assert.equal(images[label].height,height);
    fs.writeFileSync(out+'/'+mode+'-'+label+'-'+trial+'.png',PNG.sync.write(images[label]));
   }
   assert(images.source.data.equals(images.candidate.data),mode+' matched Aurora before/after pixel drift');pairs++;
   for(let y=0;y<360;y+=2){const expected=y%4===0?[240,0,0,255]:[0,255,0,255];assert.deepEqual(rgba(ref,30,y),expected,mode+' Chromium probe '+y);assert.deepEqual(rgba(images.candidate,30,y),expected,mode+' Aurora probe '+y);}
  }
  results[mode]={times,medianMs:Object.fromEntries(Object.entries(times).map(([k,v])=>[k,median(v)])),exactPairs:pairs,chromiumProbes:180};
 }
 const backdrop={};
 for(const [label,p] of Object.entries(engines)){
  backdrop[label]=await p.evaluate(()=>{
   const e=window.__ENGINE__,painter=e.paintEngine;
   const box={x:24,y:18,width:100,height:60,borderRadius:[[0,0],[0,0],[0,0],[0,0]],style:{get(name){return name==='backdrop-filter'?'blur(8px)':'none';}},element:{ownerDocument:{}}};
   const states=[];
   for(const kind of ['success','draw-throw','restore-throw']){
    const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#dd3366';ctx.fillRect(0,0,80,120);ctx.fillStyle='#3355dd';ctx.fillRect(80,0,80,120);
    ctx.save();ctx.setTransform(1,0,0,1,7,9);ctx.globalAlpha=.6;ctx.fillStyle='#fedcba';
    const state=()=>{const t=ctx.getTransform();return {transform:[t.a,t.b,t.c,t.d,t.e,t.f],alpha:ctx.globalAlpha,fill:ctx.fillStyle};};
    const before=state(),draw=ctx.drawImage,restore=ctx.restore;let thrown='';
    if(kind==='draw-throw')ctx.drawImage=()=>{throw new Error('fixture final canvas draw refused before append');};
    if(kind==='restore-throw')ctx.restore=()=>{throw new Error('fixture restore refused');};
    try{painter.paintBackdropFilter(box,{ctx,opts:{dpr:1,scrollX:0,scrollY:0,styleVersion:1}});}catch(ex){thrown=String(ex);}
    const after=state();ctx.drawImage=draw;ctx.restore=restore;
    if(kind!=='restore-throw'){ctx.restore();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.fillStyle='#00ff00';ctx.fillRect(0,0,12,12);}
    states.push({kind,before,after,thrown,pixel:Array.from(ctx.getImageData(5,5,1,1).data),stats:{...painter.stats},image:canvas.toDataURL()});
   }
   return states;
  });
  for(const s of backdrop[label]){fs.writeFileSync(out+'/backdrop-'+label+'-'+s.kind+'.png',PNG.sync.write(decode(s.image)));delete s.image;}
 }
 assert.deepEqual(backdrop.candidate[0].before,backdrop.candidate[0].after);
 assert.deepEqual(backdrop.candidate[1].before,backdrop.candidate[1].after);
 assert.notDeepEqual(backdrop.source[1].before,backdrop.source[1].after,'baseline must reproduce leaked paint state');
 assert.match(backdrop.candidate[2].thrown,/fixture restore refused/);
 assert.equal(backdrop.source[2].thrown,'');
 assert.deepEqual(backdrop.candidate[1].pixel,[0,255,0,255]);
 assert.equal(backdrop.candidate[1].stats.backdropFallbackReason,'fixture final canvas draw refused before append');
 const selection={};
 for(const [label,p] of Object.entries(engines)){
  const s=await p.evaluate(async ()=>{
   const e=window.__ENGINE__;await e.loadDocument('<style>html,body{margin:0;background:white;color-scheme:light}textarea{width:220px;height:80px;color:#000;background:#fff;font:18px/22px monospace;padding:4px;border:0;outline:none;resize:none}</style><textarea id="field">First line\nSecond line</textarea>','https://fixture.invalid/textarea');
   const el=e.document.getElementById('field');e.requestFocus(el);e.input.setSelection(0,String(el.value).length);e.invalidate('style');e.flushLayout();e.paint();return {image:e.canvas.toDataURL(),selected:[el._selectionStart,el._selectionEnd],length:String(el.value).length};
  });
  const im=decode(s.image);fs.writeFileSync(out+'/textarea-'+label+'.png',PNG.sync.write(im));let blue=0;
  for(let y=5;y<75;y++)for(let x=5;x<217;x++){const [r,g,b]=rgba(im,x,y);if(b>r+50&&b>g+30)blue++;}
  selection[label]={blue,selected:s.selected,length:s.length};assert.deepEqual(s.selected,[0,s.length]);
 }
 assert(selection.candidate.blue>100&&selection.source.blue===0,'full textarea selection must now paint');
 const report={results,backdrop,selection};fs.writeFileSync(out+'/report.json',JSON.stringify(report,null,2)+'\n');console.log('WEB_SHARED_PARITY_OK',JSON.stringify(report));
} finally{await browser.close();}
