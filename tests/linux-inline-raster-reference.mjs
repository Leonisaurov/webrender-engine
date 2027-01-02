import fs from 'node:fs';import path from 'node:path';import pw from './cdp.mjs';import {PNG} from 'pngjs';import pixelmatch from 'pixelmatch';
const [origin,out]=process.argv.slice(2);const rows=JSON.parse(fs.readFileSync(path.join(out,'native.json'),'utf8'));const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const rgb=(img,x,y)=>[...img.data.subarray((y*img.width+x)*4,(y*img.width+x)*4+3)];
const maxdiff=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
try{
 const p=await browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1});await p.goto(origin+'/',{waitUntil:'load'});
 const expected=await p.evaluate(()=>[...document.images].map(i=>({name:i.id,width:i.naturalWidth,height:i.naturalHeight,rect:[i.x,i.y,i.width,i.height]})));const ref=await p.screenshot();fs.writeFileSync(path.join(out,'chromium.png'),ref);
 const native=PNG.sync.read(fs.readFileSync(path.join(out,'native.png'))),chromium=PNG.sync.read(ref);const failures=[];
 for(const r of rows){
  const a=expected.find(e=>e.name===r.name);r.reference=a;r.chromiumCenter=rgb(chromium,r.x+16,r.y+16);r.chromiumCorner=rgb(chromium,r.x+1,r.y+1);
  const before=new PNG({width:32,height:32}),after=new PNG({width:32,height:32});
  PNG.bitblt(native,before,r.x,r.y,32,32,0,0);PNG.bitblt(chromium,after,r.x,r.y,32,32,0,0);
  r.pixelDiff=pixelmatch(before.data,after.data,null,32,32,{threshold:.1});
  const bg=[224,220,202];
  if(r.mode==='refuse'||r.mode==='transparent'){
   r.passed=maxdiff(r.nativeCenter,bg)===0&&maxdiff(r.nativeCorner,bg)===0&&r.stable;
  }else{
   const tolerance=r.mode==='matched'?12:2;
   r.passed=a.width===32&&a.height===32&&maxdiff(r.nativeCenter,r.chromiumCenter)<=tolerance&&maxdiff(r.nativeCorner,r.chromiumCorner)<=tolerance&&r.pixelDiff<=(r.mode==='matched'?30:4)&&r.stable;
  }
  if(!r.passed)failures.push(r.name);
 }
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({rows,failures},null,2));console.log('RASTER_REFERENCE',JSON.stringify({rows,failures}));if(failures.length)process.exitCode=1;
}finally{await browser.close();}
