import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PNG} from 'pngjs';
import pw from './cdp.mjs';
const out='artifacts/web-rule-index';fs.mkdirSync(out,{recursive:true});
const baseline=process.env.PARITY_BASE_URL||'http://127.0.0.1:3001',candidate=process.env.BASE_URL||'http://127.0.0.1:3000',width=640,height=400;
const browser=await pw.chromium.launch({args:['--no-sandbox']});
const decode=data=>PNG.sync.read(Buffer.from(data.split(',')[1],'base64'));
const pixel=(i,x,y)=>Array.from(i.data.subarray((y*i.width+x)*4,(y*i.width+x)*4+4));
const median=xs=>[...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const report={};
try{
 const engines={};
 for(const [label,url] of [['source',baseline],['candidate',candidate]]){
  const p=await browser.newPage({viewport:{width:1000,height:700}});engines[label]=p;
  await p.goto(url+'/?vw='+width+'&vh='+height,{waitUntil:'domcontentloaded',timeout:60000});
  await p.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 }
 for(const [name,cards,count] of [['small',40,300],['medium',100,600],['large',150,900]]){
  const css=['html,body{margin:0;scrollbar-width:none}main{display:block}section.card{display:block;background:#eeeeee;height:36px}.row{display:inline-block;width:16px;height:16px;background:#ee1111}.row + .row{background:#11ee11}'];
  for(let i=0;i<count;i++){css.push('.utility-'+i+'{color:rgb('+i%255+','+(i*13)%255+','+(i*19)%255+');padding:'+i%4+'px}');if(i%13===0)css.push('[data-state="state-'+i+'"] > span{border-color:transparent}');if(i%31===0)css.push('.utility-'+i+'::after{content:"";display:none}');}
  const body=Array.from({length:cards},(_,i)=>'<section class="card utility-'+i%count+'" data-state="state-'+i%count+'"><span class="row"></span><span class="row"></span><span class="row"></span></section>').join('');
  const markup='<!doctype html><title>Representative CSS candidate profile</title><style>'+css.join('')+'</style><main>'+body+'</main>';
  const native=await browser.newPage({viewport:{width,height}});await native.goto('about:blank');await native.evaluate(html=>{document.open();document.write(html);document.close()},markup);const reference=PNG.sync.read(await native.screenshot());await native.close();fs.writeFileSync(out+'/'+name+'-chromium.png',PNG.sync.write(reference));
  for(const p of Object.values(engines))await p.evaluate(async ({markup,width,height})=>{
   const e=window.__ENGINE__;e.setViewport(width,height);await e.loadDocument(markup,'https://fixture.invalid/rule-index');e.showScrollbars=false;e.invalidate('style');e.flushLayout();e.paint();
  },{markup,width,height});
  const times={source:[],candidate:[]},computed={source:[],candidate:[]};let pairs=0;
  for(let trial=0;trial<5;trial++){
   const images={};for(const label of trial%2?['candidate','source']:['source','candidate']){
    const s=await engines[label].evaluate(()=>{const e=window.__ENGINE__;e.invalidate('style');const start=performance.now();e.computeAllStyles();const elapsed=performance.now()-start;const computed=e.styleElementsComputed;e.layoutDocument();e.paint();return {elapsed,computed,image:e.canvas.toDataURL()};});
    times[label].push(s.elapsed);computed[label].push(s.computed);images[label]=decode(s.image);
    assert.equal(images[label].width,width);assert.equal(images[label].height,height);
    fs.writeFileSync(out+'/'+name+'-'+label+'-'+trial+'.png',PNG.sync.write(images[label]));
   }
   assert(images.source.data.equals(images.candidate.data),name+' matched web paint drift');
   assert.equal(computed.source[trial],computed.candidate[trial],name+' style work drift');
   // Three authored solid-color row regions in the first utility card match
   // Chromium; record exact whole-frame old/candidate parity independently.
   for(const [x,y,color] of [[8,8,[238,17,17,255]],[24,8,[17,238,17,255]],[40,8,[17,238,17,255]]]){assert.deepEqual(pixel(reference,x,y),color);assert.deepEqual(pixel(images.candidate,x,y),color);}
   pairs++;
  }
  report[name]={cards,rules:count,times,computed,medianMs:Object.fromEntries(Object.entries(times).map(([k,v])=>[k,median(v)])),pairs};
  console.log('WEB_RULE_INDEX_PAIRED',name,JSON.stringify(report[name]));fs.writeFileSync(out+'/report.json',JSON.stringify(report,null,2)+'\n');
 }
}finally{await browser.close();}
