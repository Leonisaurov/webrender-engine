import fs from 'node:fs';import path from 'node:path';import pw from './cdp.mjs';import {PNG} from 'pngjs';
const [out]=process.argv.slice(2);
fs.mkdirSync(out,{recursive:true});
const pages={"root":"<!doctype html><meta charset=\"utf-8\"><title>Scroll paint edge</title><style>\n*{box-sizing:border-box}\nhtml,body{margin:0;background:#fff;color:#222;font:16px \"DejaVu Sans\",sans-serif}\n.card{position:relative;margin:0 28px;width:560px;height:121px;background:#f0f0f0;overflow:hidden;padding:12px 16px}\n.card h2{color:#b00000;margin:0;font-size:20px;line-height:24px}\n.card p{margin:6px 0 0;line-height:20px}\n.card:nth-child(2n) h2{line-height:19.25px;position:relative;top:.5px;overflow:hidden}\n.card:nth-child(3n){border-radius:9px}\n.card:nth-child(4n) h2{position:absolute;top:7.5px;left:16px;line-height:22px}\n.card:nth-child(4n) p{margin-top:30px}\n.nested{position:absolute;left:35px;top:25px;width:540px;height:320px;overflow:auto;border:3px solid #404040;background:white}\n.space{height:650px}.end{height:350px}.nested h2{margin:0;color:#b00000;font-size:20px;line-height:24px}\n.marker{height:12px;width:30px;background:#00aa99}\n</style><main style=\"padding-top:23px\"><article class=\"card\"><h2>Original sample 1</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 2</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 3</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 4</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 5</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 6</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 7</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 8</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 9</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 10</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article><article class=\"card\"><h2>Original sample 11</h2><p>Catalog item information. The title remains visible until the viewport clips it normally.</p><p>Surrounding information should never erase the heading.</p></article></main>","nested":"<!doctype html><meta charset=\"utf-8\"><title>Scroll paint edge</title><style>\n*{box-sizing:border-box}\nhtml,body{margin:0;background:#fff;color:#222;font:16px \"DejaVu Sans\",sans-serif}\n.card{position:relative;margin:0 28px;width:560px;height:121px;background:#f0f0f0;overflow:hidden;padding:12px 16px}\n.card h2{color:#b00000;margin:0;font-size:20px;line-height:24px}\n.card p{margin:6px 0 0;line-height:20px}\n.card:nth-child(2n) h2{line-height:19.25px;position:relative;top:.5px;overflow:hidden}\n.card:nth-child(3n){border-radius:9px}\n.card:nth-child(4n) h2{position:absolute;top:7.5px;left:16px;line-height:22px}\n.card:nth-child(4n) p{margin-top:30px}\n.nested{position:absolute;left:35px;top:25px;width:540px;height:320px;overflow:auto;border:3px solid #404040;background:white}\n.space{height:650px}.end{height:350px}.nested h2{margin:0;color:#b00000;font-size:20px;line-height:24px}\n.marker{height:12px;width:30px;background:#00aa99}\n</style><div class=\"nested\"><div class=\"space\"></div><div class=\"marker\"></div><section><h2>Nested original title</h2><p>This text is in a subscroll region and should paint once it enters the viewport.</p></section><div class=\"end\"></div></div>","nested-control":"<!doctype html><meta charset=\"utf-8\"><title>Scroll paint edge</title><style>\n*{box-sizing:border-box}\nhtml,body{margin:0;background:#fff;color:#222;font:16px \"DejaVu Sans\",sans-serif}\n.card{position:relative;margin:0 28px;width:560px;height:121px;background:#f0f0f0;overflow:hidden;padding:12px 16px}\n.card h2{color:#b00000;margin:0;font-size:20px;line-height:24px}\n.card p{margin:6px 0 0;line-height:20px}\n.card:nth-child(2n) h2{line-height:19.25px;position:relative;top:.5px;overflow:hidden}\n.card:nth-child(3n){border-radius:9px}\n.card:nth-child(4n) h2{position:absolute;top:7.5px;left:16px;line-height:22px}\n.card:nth-child(4n) p{margin-top:30px}\n.nested{position:absolute;left:35px;top:25px;width:540px;height:320px;overflow:auto;border:3px solid #404040;background:white}\n.space{height:650px}.end{height:350px}.nested h2{margin:0;color:transparent;font-size:20px;line-height:24px}\n.marker{height:12px;width:30px;background:#00aa99}\n</style><div class=\"nested\"><div class=\"space\"></div><div class=\"marker\"></div><section><h2>Nested original title</h2><p>This text is in a subscroll region and should paint once it enters the viewport.</p></section><div class=\"end\"></div></div>"};
function bounded(label,fn,ms=15000){
 console.log('WEB_SCROLL_STAGE',label,'start');
 let timer;return Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error('Bounded CDP stage timed out: '+label)),ms))]).then(value=>{console.log('WEB_SCROLL_STAGE',label,'done');return value;}).finally(()=>clearTimeout(timer));
}
const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const red=(img,x,y)=>{const i=(y*img.width+x)*4;const [a,b,c]=img.data.subarray(i,i+3);return a>100&&a>b+45&&a>c+45;};
const metrics=img=>{const rows=[];for(let y=0;y<img.height;y++){let n=0;for(let x=40;x<560;x++)if(red(img,x,y))n++;if(n)rows.push([y,n]);}return {pixels:rows.reduce((a,b)=>a+b[1],0),rows};};
const load=name=>PNG.sync.read(fs.readFileSync(path.join(out,name)));
const report={root:[],nested:[],'nested-control':[],failures:[]};
const webBase=process.env.BASE_URL;
try{
 for(const kind of ['root','nested','nested-control']){
  const p=await bounded(kind+' reference newPage',()=>browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1}));await bounded(kind+' reference goto',()=>p.goto('about:blank'));await bounded(kind+' reference document',()=>p.evaluate(html=>{document.open();document.write(html);document.close();},pages[kind]));
  // Capture the complete independent Chromium reference while its tab is
  // foreground. Repeated captureScreenshot on a background target can stall
  // headless compositing; Aurora is deliberately opened only after closure.
  await bounded(kind+' reference foreground',()=>p.send('Page.bringToFront'));
  const count=kind==='root'?10:9;const refs=[];
  for(let n=0;n<=count;n++){
   const scroll=await bounded(kind+' '+n+' reference scroll',()=>p.evaluate(({kind,y})=>{if(kind==='root'){window.scrollTo(0,y);return window.scrollY;}const s=document.querySelector('.nested');s.scrollTop=y;return s.scrollTop;},{kind,y:n*80}));
   if(scroll!==n*80)throw Error('unexpected reference scroll '+scroll);
   await bounded(kind+' '+n+' reference compositor frame',()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
   const file=kind+'-'+n+'-chromium.png';
   await bounded(kind+' '+n+' reference screenshot',()=>p.screenshot({path:path.join(out,file)}));
   const heading=kind==='root'?undefined:await bounded(kind+' '+n+' reference geometry',()=>p.evaluate(()=>{const r=document.querySelector('.nested h2').getBoundingClientRect();const s=document.querySelector('.nested'),b=s.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,clipTop:b.top+s.clientTop,clipBottom:b.top+s.clientTop+s.clientHeight};}));
   refs.push({scroll,file,heading});
   console.log('WEB_REFERENCE_CAPTURED',kind,n,scroll);
  }
  await bounded(kind+' reference close',()=>p.close());
  let aurora;
  if(webBase){
   aurora=await bounded(kind+' Aurora newPage',()=>browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1}));
   const html=pages[kind];
   const doc='data:text/html;charset=utf-8,'+encodeURIComponent(html);
   await bounded(kind+' Aurora goto',()=>aurora.goto(webBase+'/?doc='+encodeURIComponent(doc)+'&vw=640&vh=400'),20000);
   await bounded(kind+' Aurora ready',()=>aurora.waitForFunction(kind=>{const e=window.__ENGINE__;return e?.ready===true&&!!e.document?.querySelector(kind==='root'?'.card':'.nested')?._primaryBox;},kind,{timeout:60000}),62000);
  }
  let prev={};
  for(let n=0;n<=count;n++){
   const {scroll,file,heading}=refs[n];
   const images={chromium:load(file)};
   let webEvidence=null;
   if(aurora){
    const frame=await bounded(kind+' '+n+' Aurora scroll + paint',()=>aurora.evaluate(({kind,y})=>{
     const e=window.__ENGINE__;
     // A static data document deliberately has no guest JS runtime.
     // Use the same host wheel path as the native browser, not guest eval.
     const pos=()=>kind==='root'?e.rootScroll.y:e.document.querySelector('.nested')._primaryBox.scroll.y;
     if(y!==pos())e.scrollAt(400,180,0,y-pos());
     const actual=pos();
     const ctx=e.canvas.getContext('2d'), fill=ctx.fillText, calls=[];
     if(kind!=='root')ctx.fillText=function(text,x,y,...rest){
      const m=this.getTransform();
      calls.push({text:String(text),layoutY:y,paintY:m.b*x+m.d*y+m.f});
      return fill.call(this,text,x,y,...rest);
     };
     try{e.paint();}finally{if(kind!=='root')ctx.fillText=fill;}
     const heading=kind!=='root'?e.document.querySelector('.nested h2')._primaryBox:null;
     return {actual,data:e.canvas.toDataURL().split(',')[1],calls:kind!=='root'?calls:undefined,
       heading:heading?{x:heading.x,y:heading.y,width:heading.width,height:heading.height,scrollY:actual,
       fragments:heading.fragments.map(f=>({text:f.text,x:f.x,y:f.y}))}:undefined};
    },{kind,y:n*80}));
    if(frame.actual!==scroll)throw Error('web actual scroll mismatch '+frame.actual+' vs '+scroll);
    webEvidence={calls:frame.calls,heading:frame.heading};
    const bytes=Buffer.from(frame.data,'base64');
    fs.writeFileSync(path.join(out,kind+'-'+n+'-web.png'),bytes);images.web=PNG.sync.read(bytes);
   }
   const row={scroll};for(const backend of Object.keys(images)){
    row[backend]=metrics(images[backend]);
    if(kind!=='root'){
     const img=images[backend];const ys=[];
     for(let y=0;y<img.height;y++)for(let x=38;x<100;x++){const i=(y*img.width+x)*4;if(img.data[i]===0&&img.data[i+1]===170&&img.data[i+2]===153)ys.push(y);}
     row[backend].marker=ys.length?[Math.min(...ys),Math.max(...ys)]:null;
    }
   }

   if(kind!=='root'&&webEvidence){row.web.evidence=webEvidence;row.chromium.heading=heading;}
   if(kind==='root'&&n>0){
    for(const backend of Object.keys(images)){
     let before=0,after=0,diff=0;const img=images[backend],old=prev[backend];
     for(let y=0;y<320;y++)for(let x=40;x<560;x++){const a=red(old,x,y+80),b=red(img,x,y);before+=Number(a);after+=Number(b);diff+=Number(a!==b);}
     row[backend].overlap={before,after,diff};
     if(diff>Math.max(8,before*.04))report.failures.push({kind,n,backend,before,after,diff,reason:'red heading pixels inconsistent across scroll'});
    }
   }
   if(kind!=='root')for(const backend of Object.keys(images).filter(b=>b!=='chromium')){
    const a=row[backend].marker,b=row.chromium.marker;
    if(Boolean(a)!==Boolean(b)||(a&&b&&a.some((v,i)=>Math.abs(v-b[i])>2)))report.failures.push({kind,n,backend,a,b,reason:'nested scroll geometry marker differs'});
    const visibility=row.chromium.pixels>100;
    if(kind==='nested'&&n!==9&&((visibility&&row[backend].pixels===0)||(!visibility&&row[backend].pixels>0)))report.failures.push({kind,n,backend,pixels:row[backend].pixels,chromium:row.chromium.pixels,reason:'nested heading visibility differs'});
    if(kind==='nested'&&n>=6&&n<=8&&row[backend].pixels<100)report.failures.push({kind,n,backend,reason:'fully visible nested heading is missing'});
   }
   report[kind].push(row);prev=images;
   fs.writeFileSync(path.join(out,'partial-report.json'),JSON.stringify(report,null,2));
   console.log('WEB_SCROLL_PROGRESS',kind,n,row.scroll,row.web?.pixels,row.chromium.pixels);
  }
  if(aurora)await bounded(kind+' Aurora close',()=>aurora.close());
 }
 // The deepest position places the heading fully above its clip.
 // Color-transparent control preserves layout and scroll and identifies any
 // false red classifications in surrounding text or canvas output.
 const tail=report.nested[9],control=report['nested-control'][9];
 report.tailControl={heading:tail.chromium.heading,controlHeading:control.chromium.heading,backends:{}};
 const h=tail.chromium.heading;
 if(h.y+h.height>=h.clipTop||JSON.stringify(h)!==JSON.stringify(control.chromium.heading))
  report.failures.push({reason:'tail heading not fully above clip or control geometry differs',heading:h,control:control.chromium.heading});
 for(const backend of ['web','chromium']){
  if(!tail[backend])continue;
  const img=load('nested-9-'+backend+'.png'),ctl=load('nested-control-9-'+backend+'.png');
  let redDiff=0;for(let y=0;y<img.height;y++)for(let x=40;x<560;x++)redDiff+=Number(red(img,x,y)!==red(ctl,x,y));
  // The original broad color mask must match the independently rendered
  // transparent heading control exactly; no unexplained pixels are waived.
  report.tailControl.backends[backend]={original:tail[backend].pixels,transparent:control[backend].pixels,redDiff,
   originalRows:tail[backend].rows,transparentRows:control[backend].rows};
  const visible=load('nested-6-'+backend+'.png'),visibleCtl=load('nested-control-6-'+backend+'.png');
  let visibleDiff=0;for(let y=0;y<visible.height;y++)for(let x=40;x<560;x++)visibleDiff+=Number(red(visible,x,y)!==red(visibleCtl,x,y));
  report.tailControl.backends[backend].positiveControlDiff=visibleDiff;
  if(visibleDiff<100)report.failures.push({reason:'transparent heading control did not remove the fully visible title',backend,visibleDiff});
  if(redDiff!==0)report.failures.push({reason:'tail red-mask mismatch with transparent heading control',backend,redDiff});
 }
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log('SCROLL_PAINT_EDGE',JSON.stringify({root:report.root.map(r=>({scroll:r.scroll,web:r.web?.pixels,chromium:r.chromium.pixels,webOverlap:r.web?.overlap,chromiumOverlap:r.chromium.overlap})),nested:report.nested.map(r=>({scroll:r.scroll,web:r.web?.pixels,chromium:r.chromium.pixels,webEvidence:r.web?.evidence,chromiumHeading:r.chromium.heading})),tailControl:report.tailControl,failures:report.failures}));
 if(report.failures.length)process.exitCode=1;
}finally{await bounded('browser close',()=>browser.close(),5000);}
