import fs from 'node:fs';import path from 'node:path';import pw from './cdp.mjs';import {PNG} from 'pngjs';
const [url,out]=process.argv.slice(2);
const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const red=(img,x,y)=>{const i=(y*img.width+x)*4;const [a,b,c]=img.data.subarray(i,i+3);return a>100&&a>b+45&&a>c+45;};
const metrics=img=>{const rows=[];for(let y=0;y<img.height;y++){let n=0;for(let x=40;x<560;x++)if(red(img,x,y))n++;if(n)rows.push([y,n]);}return {pixels:rows.reduce((a,b)=>a+b[1],0),rows};};
const load=name=>PNG.sync.read(fs.readFileSync(path.join(out,name)));
const report={root:[],nested:[],failures:[]};
try{
 for(const kind of ['root','nested']){
  const p=await browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1});await p.goto(url+kind,{waitUntil:'load'});
  const count=kind==='root'?10:9;let prev={};
  for(let n=0;n<=count;n++){
   const scroll=await p.evaluate(({kind,y})=>{if(kind==='root'){window.scrollTo(0,y);return window.scrollY;}const s=document.querySelector('.nested');s.scrollTop=y;return s.scrollTop;},{kind,y:n*80});
   if(scroll!==n*80)throw Error('unexpected reference scroll '+scroll);
   await new Promise(r=>setTimeout(r,80));const file=kind+'-'+n+'-chromium.png';await p.screenshot({path:path.join(out,file)});
   const images={native:load(kind+'-'+n+'-native.png'),chromium:load(file)};const row={scroll,native:metrics(images.native),chromium:metrics(images.chromium)};
   if(kind==='root'&&n>0){
    for(const backend of Object.keys(images)){
     let before=0,after=0,diff=0;const img=images[backend],old=prev[backend];
     for(let y=0;y<320;y++)for(let x=40;x<560;x++){const a=red(old,x,y+80),b=red(img,x,y);before+=Number(a);after+=Number(b);diff+=Number(a!==b);}
     row[backend].overlap={before,after,diff};
     if(diff>Math.max(8,before*.04))report.failures.push({kind,n,backend,before,after,diff,reason:'red heading pixels inconsistent across scroll'});
    }
   }
   if(kind==='nested'&&n>=5&&n<=8&&row.chromium.pixels>100&&row.native.pixels<100)report.failures.push({kind,n,native:row.native.pixels,chromium:row.chromium.pixels,reason:'visible nested heading is missing'});
   report[kind].push(row);prev=images;
  }
  await p.close();
 }
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log('SCROLL_PAINT_EDGE',JSON.stringify({root:report.root.map(r=>({scroll:r.scroll,native:r.native.pixels,chromium:r.chromium.pixels,nativeOverlap:r.native.overlap,chromiumOverlap:r.chromium.overlap})),nested:report.nested.map(r=>({scroll:r.scroll,native:r.native.pixels,chromium:r.chromium.pixels})),failures:report.failures}));
 if(report.failures.length)process.exitCode=1;
}finally{await browser.close();}
