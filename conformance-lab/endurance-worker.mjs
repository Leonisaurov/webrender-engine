import pw from '../tests/cdp.mjs';
import {PNG} from 'pngjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const [id,out,base]=process.argv.slice(2);
const side=id.endsWith('-aurora')?'aurora':'chromium';
const layout=id.includes('-grid-')?'grid':'flex';
const fixture=base+'/lab-fixtures/stress-relayout-'+layout+'.html';
const viewport={width:320,height:200};
const target=side==='aurora'?base+'/?vw=320&vh=200&doc='+encodeURIComponent(fixture):fixture;
let browser,page,phase='boot',result={id,status:'blocked',side,layout,batches:[],captures:[],paths:{}};
const started=performance.now();
const save=()=>writeFileSync(join(out,id+'.json'),JSON.stringify({...result,phase,probeDurationMs:Math.round(performance.now()-started)},null,2));
try{
 browser=await pw.chromium.launch({args:['--disable-background-networking','--disable-component-update','--no-first-run','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
 result.chrome=(await browser.connection.send('Browser.getVersion')).product;
 page=await browser.newPage({viewport:side==='aurora'?{width:1000,height:700}:viewport,deviceScaleFactor:1});
 const n=await page.send('Page.navigate',{url:target});if(n.errorText)throw Error(n.errorText);
 await page.waitForFunction(u=>location.href===u&&document.readyState==='complete',target,{timeout:10000});
 if(side==='aurora'){
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
  result.identity=await page.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr,quickjs:!!window.__ENGINE__.scriptRuntime}));
  if(result.identity.url!==fixture||result.identity.viewport.width!==320||result.identity.viewport.height!==200||result.identity.dpr!==1||!result.identity.quickjs)throw Error('engine identity mismatch');
 }
 await page.send('Page.bringToFront');
 const count=600,batchSize=25;
 for(let begin=0;begin<count;begin+=batchSize){
  phase='batch '+begin;
  const batch=await page.evaluate(({begin,batchSize,side})=>{
   const engine=side==='aurora'?window.__ENGINE__:null;
   let correct=0,firstFailure=null;
   const start=performance.now();
   for(let i=begin;i<begin+batchSize;i++){
    const w=120+40*(i%3),c=i%2?'#ff0000':'#0000ff';
    const code='(()=>{const stage=document.getElementById("stage"),x=document.getElementById("target");stage.style.width="'+w+'px";x.style.backgroundColor="'+c+'";const r=x.getBoundingClientRect();return JSON.stringify([r.x,r.y,r.width,r.height])})()';
    const raw=engine?engine.scriptRuntime.evalScript(code,'endurance.js'):(0,eval)(code);
    if(engine){engine.flushLayout();engine.paint()}
    let a;try{a=JSON.parse(raw)}catch{}
    const expected=[w/2,0,w/2,40];
    if(Array.isArray(a)&&a.length===4&&a.every((v,j)=>typeof v==='number'&&Math.abs(v-expected[j])<=0.5))correct++;
    else if(!firstFailure)firstFailure={i,raw,expected};
   }
   return {begin,count:batchSize,correct,firstFailure,ms:performance.now()-start};
  },{begin,batchSize,side});
  result.batches.push(batch);
  if([0,100,225,350,475,575].includes(begin)){
   phase='capture '+begin;
   const i=begin+batchSize-1,w=120+40*(i%3);
   let p;
   if(side==='aurora'){
    const data=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();return e.canvas.toDataURL('image/png')});
    p=PNG.sync.read(Buffer.from(data.split(',')[1],'base64'));
   }else{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    p=PNG.sync.read(await page.screenshot());
   }
   if(p.width!==320||p.height!==200)throw Error('bad capture dimensions');
   // Independent full-pixel oracle: no fonts, borders or antialiasing.
   let changed=0;
   const color=i%2?[255,0,0,255]:[0,0,255,255];
   for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
    const expected=y<40&&x<w?(x<w/2?[0,170,0,255]:color):[255,255,255,255];
    const k=(y*p.width+x)*4;if(expected.some((v,j)=>p.data[k+j]!==v))changed++;
   }
   const name=id+'-step-'+i+'.png';writeFileSync(join(out,name),PNG.sync.write(p));result.paths['step'+i]=name;
   result.captures.push({step:i,width:w,color,changed,pixels:p.width*p.height,path:name});
  }
  save();
  // Spread samples across batches, allowing the scheduler to settle. Not a speed test.
  await new Promise(r=>setTimeout(r,100));
 }
 const geometry=result.batches.reduce((n,b)=>n+b.correct,0);
 result.geometry={correct:geometry,total:count};
 result.status=geometry===count&&result.captures.length===6&&result.captures.every(c=>c.changed===0)?'passed':'failed';
 phase='complete';
}catch(e){Object.assign(result,{status:'blocked',error:String(e)})}
finally{save();if(browser)try{await browser.close()}catch(e){result.cleanupError=String(e);save()}}
