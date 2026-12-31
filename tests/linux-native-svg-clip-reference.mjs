import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {PNG} from 'pngjs';import pw from './cdp.mjs';
const nativeFile=process.argv[2],out=path.dirname(nativeFile),svg=fs.readFileSync('linux/native/clip-contract.svg','utf8');
const browser=await pw.chromium.launch();
try{
  const page=await browser.newPage({viewport:{width:275,height:62}});
  await page.goto('about:blank');
  const ref=await page.evaluate(async(svg)=>{
    const image=new Image();image.src='data:image/svg+xml,'+encodeURIComponent(svg);await image.decode();
    const c=document.createElement('canvas');c.width=275;c.height=62;const ctx=c.getContext('2d');ctx.fillStyle='#14213d';ctx.fillRect(0,0,275,62);ctx.drawImage(image,0,0,275,62);
    return {natural:[image.naturalWidth,image.naturalHeight],png:c.toDataURL('image/png')};
  },svg);
  const refBytes=Buffer.from(ref.png.split(',')[1],'base64');fs.writeFileSync(path.join(out,'svg-clip-reference.png'),refBytes);
  const expected=PNG.sync.read(refBytes),actual=PNG.sync.read(fs.readFileSync(nativeFile));
  const nativeCrop=new PNG({width:275,height:62});PNG.bitblt(actual,nativeCrop,16,180,275,62,0,0);fs.writeFileSync(path.join(out,'svg-clip-native.png'),PNG.sync.write(nativeCrop));
  const at=(p,x,y)=>Array.from(p.data.subarray((p.width*y+x)*4,(p.width*y+x)*4+4));
  const probes=[[10,5],[40,30],[130,30],[92,10],[190,20],[220,25]].map(([x,y])=>({x,y,reference:at(expected,x,y),aurora:at(nativeCrop,x,y)}));
  const report={natural:ref.natural,probes,differentPixels:0};
  for(let i=0;i<expected.data.length;i+=4){if(expected.data.subarray(i,i+4).compare(nativeCrop.data.subarray(i,i+4)))report.differentPixels++;}
  fs.writeFileSync(path.join(out,'svg-clip-comparison.json'),JSON.stringify(report,null,2)+'\n');console.log('AURORA_SYNTHETIC_SVG_CLIP',JSON.stringify(report));
  for(const p of probes.slice(0,4))assert.deepEqual(p.aurora,p.reference,'exact structural viewBox/clip/evenodd probe at '+p.x+','+p.y);
  // Composited opaque output differs by one channel LSB between Cairo and
  // Chromium (confirmed in matched probe evidence). Keep structural colors
  // exact, allow only this quantization at the two group-opacity probes.
  for(const p of probes.slice(4)){assert.equal(p.aurora[3],p.reference[3]);assert.ok(p.aurora.slice(0,3).every((v,i)=>Math.abs(v-p.reference[i])<=1),'group opacity >1 LSB at '+p.x+','+p.y);}
  console.log('AURORA_SYNTHETIC_SVG_CLIP_STRUCTURAL_EXACT_OPACITY_WITHIN_ONE_LSB');
}finally{await browser.close();}
