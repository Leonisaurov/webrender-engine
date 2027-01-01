import { mkdir,writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';
const [url,out]=process.argv.slice(2);await mkdir(out,{recursive:true});
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1});
 await page.goto(url,{waitUntil:'networkidle'});
 await page.waitForFunction(()=>Array.from(document.images).every(i=>i.complete),null,{timeout:10000});
 const state=await page.evaluate(()=>Array.from(document.images).map(i=>({id:i.id,width:i.naturalWidth,height:i.naturalHeight,rect:(()=>{const r=i.getBoundingClientRect();return[r.x,r.y,r.width,r.height]})()})));
 const image=PNG.sync.read(await page.screenshot({path:out+'/chromium-reference.png'}));
 const probes={};
 for(const row of state){const [x,y,w,h]=row.rect;const pixel=(px,py)=>Array.from(image.data.subarray((py*image.width+px)*4,(py*image.width+px)*4+3));probes[row.id]={center:pixel(x+16,y+16),corner:pixel(x+3,y+3),natural:[row.width,row.height]};}
 const report={state,probes};await writeFile(out+'/chromium-reference.json',JSON.stringify(report,null,2)+'\n');console.log('CHROMIUM_NATIVE_ICON_REFERENCE',JSON.stringify(report));
 assertColor(probes.dib1.center,[229,90,42],'one-bit authored indexed palette');
 assertColor(probes.dib1.corner,[20,33,61],'one-bit AND transparency');
 function assertColor(a,b,label){if(a.join()!==b.join())throw new Error(label+': '+a+' vs '+b);}
}finally{await browser.close();}
