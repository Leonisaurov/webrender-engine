import fs from 'node:fs';import path from 'node:path';import pw from './cdp.mjs';import {PNG} from 'pngjs';
const [url,out]=process.argv.slice(2);
const rows=JSON.parse(fs.readFileSync(path.join(out,'native.json'),'utf8'));
const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
try{
 const p=await browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1});
 await p.goto(url,{waitUntil:'load'});
 const results=[];
 for(const r of rows.filter(r=>r.scrollY!==null)){
  await p.evaluate(y=>window.scrollTo(0,y),r.scrollY); await new Promise(r=>setTimeout(r,150));
  const ref=await p.evaluate(()=>{let x=document.querySelector('#title').getBoundingClientRect();return {scrollY,box:[x.x,x.y,x.width,x.height],compactBoxes:['compact','tight'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.x,r.y,r.width,r.height]})};});
  const file=path.join(out,r.frame+'-chromium.png');await p.screenshot({path:file});
  const img=PNG.sync.read(fs.readFileSync(file));let coords=[],marker=null;
  for(let y=0;y<img.height;y++)for(let x=75;x<275;x++){let i=(y*img.width+x)*4,[a,b,c]=img.data.slice(i,i+3);if(a===0&&b===208&&c===174&&marker===null)marker=y;if(a>120&&b<70&&c<70)coords.push([x,y]);}
  coords=coords.filter(([x,y])=>marker!==null&&marker+14<=y&&y<marker+38&&x<240);
 const variants=[];
 if(marker!==null)for(const [left,right] of [[260,420],[445,610]]){
  const pts=[];for(let y=Math.max(0,marker+10);y<Math.min(img.height,marker+40);y++)for(let x=left;x<right;x++){const i=(y*img.width+x)*4,[a,b,c]=img.data.slice(i,i+3);if(a>100&&a>b+45&&a>c+45)pts.push([x,y]);}
  variants.push({x:left,pixels:pts.length,relativeTop:pts.length?Math.min(...pts.map(p=>p[1]-marker)):null,relativeBottom:pts.length?Math.max(...pts.map(p=>p[1]-marker)):null});
 }
 results.push({frame:r.frame,...ref,marker,compactVariants:variants,titlePixels:coords.length,titleBounds:coords.length?[Math.min(...coords.map(p=>p[0])),Math.min(...coords.map(p=>p[1])),Math.max(...coords.map(p=>p[0])),Math.max(...coords.map(p=>p[1]))]:null});
 }
 fs.writeFileSync(path.join(out,'chromium.json'),JSON.stringify(results,null,2));console.log('TITLE_CHROMIUM',JSON.stringify(results));
}finally{await browser.close();}
