import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const output = 'artifacts/web-parser-token-grid';
fs.mkdirSync(output, { recursive: true });
const width=640, height=400;
const baseline = process.env.PARITY_BASE_URL || 'http://127.0.0.1:3001';
const candidate = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({args:['--no-sandbox']});
const decode = data => PNG.sync.read(Buffer.from(data.split(',')[1], 'base64'));
const pixel = (img,x,y) => Array.from(img.data.subarray((y*img.width+x)*4,(y*img.width+x)*4+4));
const median = vals => [...vals].sort((a,b)=>a-b)[Math.floor(vals.length/2)];
const report = [];
try {
 const engines = {};
 for (const [label,url] of [['baseline',baseline],['candidate',candidate]]) {
  const p = await browser.newPage({viewport:{width:1000,height:700}});
  engines[label]=p;
  await p.goto(url+'/?vw='+width+'&vh='+height,{waitUntil:'domcontentloaded',timeout:60000});
  await p.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 }
 for (const [label, rows, tokenCount] of [['small',40,32],['medium',100,128],['large',180,256]]) {
  const tokens = Array.from({length:tokenCount},(_,i)=>'--unused-'+i+':'+i+'px').join(';');
  const markup = '<!doctype html><title>Fresh document and inherited properties</title><style>html,body{margin:0;padding:0;scrollbar-width:none}:root{'+tokens+';--ink:#1166aa;--height:16px;--width:40px;--nested:var(--ink)}section{display:block;height:20px}section>span{display:block;width:var(--width);height:var(--height);background:var(--nested)}section.override{--nested:#22bb55}section.override>span{background:var(--nested)}</style><main>'+Array.from({length:rows},(_,i)=>'<section class="'+(i===1?'override':'row')+'"><span id="p'+i+'"></span></section>').join('')+'</main>';
  const refPage=await browser.newPage({viewport:{width,height}});
  await refPage.goto('about:blank');
  await refPage.evaluate(html=>{document.open();document.write(html);document.close()},markup);
  const ref=PNG.sync.read(await refPage.screenshot());await refPage.close();
  fs.writeFileSync(output+'/'+label+'-chromium.png',PNG.sync.write(ref));
  const times={baseline:[],candidate:[]},styleTimes={baseline:[],candidate:[]},nodeCounts={baseline:[],candidate:[]};
  for (let trial=-1;trial<5;trial++) {
   const images={};
   for (const key of trial%2?['candidate','baseline']:['baseline','candidate']) {
    const r=await engines[key].evaluate(async ({markup,width,height})=>{
      const e=window.__ENGINE__;
      e.setViewport(width,height);
      const start=performance.now();
      await e.loadDocument(markup,'https://fixture.invalid/parser-custom-property-snapshot');
      e.showScrollbars=false;
      e.invalidate('style');
      e.flushLayout();e.paint();
      const full=performance.now()-start;
      const nodes=[...e.document.descendants()].length;
      e.invalidate('style');const s=performance.now();e.computeAllStyles();const style=performance.now()-s;
      e.layoutDocument();e.paint();
      return {full,style,nodes,img:e.canvas.toDataURL()};
    },{markup,width,height});
    const img=decode(r.img);assert.equal(img.width,width);assert.equal(img.height,height);
    images[key]=img;
    if(trial>=0){times[key].push(r.full);styleTimes[key].push(r.style);nodeCounts[key].push(r.nodes);fs.writeFileSync(output+'/'+label+'-'+key+'-'+trial+'.png',PNG.sync.write(img));}
   }
   assert(images.baseline.data.equals(images.candidate.data),label+' whole-frame parity');
   for(const [x,y,rgba] of [[8,8,[17,102,170,255]],[8,28,[34,187,85,255]],[8,48,[17,102,170,255]]]) {
    assert.deepEqual(pixel(ref,x,y),rgba,label+' Chromium oracle');
    assert.deepEqual(pixel(images.candidate,x,y),rgba,label+' Aurora oracle');
   }
  }
  assert.deepEqual(nodeCounts.baseline,nodeCounts.candidate);
  report.push({label,rows,tokenCount,loadMs:times,styleMs:styleTimes,nodes:nodeCounts,loadMedianMs:Object.fromEntries(Object.entries(times).map(([key,v])=>[key,median(v)])),styleMedianMs:Object.fromEntries(Object.entries(styleTimes).map(([key,v])=>[key,median(v)])),wholeFramePairs:5,chromiumSolidProbes:3});
  fs.writeFileSync(output+'/paired-report.json',JSON.stringify(report,null,2)+'\n');
  console.log('WEB_PARSER_TOKEN_MATCHED',JSON.stringify(report.at(-1)));
 }
}finally{await browser.close();}
