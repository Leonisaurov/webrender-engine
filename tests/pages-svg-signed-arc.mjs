import assert from 'node:assert/strict';
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

// Original synthetic geometry from the portable native qualification. Compare
// exact original signed-coefficient bug and corrected production Canvas path
// in the same browser against the browser's independent SVG image renderer.
const fixtures=[["arc-opacity","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 240 120\"><defs><clipPath id=\"window\"><path clip-rule=\"evenodd\" d=\"M0 0H240V120H0Z M102 48H138V72H102Z\"/></clipPath></defs><g clip-path=\"url(#window)\"><path fill=\"#f2c14e\" fill-rule=\"evenodd\" d=\"M15 8 C40 4 46 50 74 25 S105 12 110 35 Q95 62 65 52 T15 45 Z M25 20 C38 12 44 30 33 36 Z\"/><path fill=\"#45dcb4\" d=\"M140 12 a22 12 30 0 1 42 20 22 12 30 0 1 -42 -20Z M165 10a12 18 -25 1 0 24 0 12 18 -25 1 0 -24 0Z\"/><g opacity=\".8\"><path fill=\"#3040d0\" d=\"M15 75C45 58 72 70 90 105L15 112Z\"/><path fill=\"#e03040\" d=\"M42 75a28 10 15 1 1 52 12a28 10 15 1 1 -52 -12Z\"/></g><path fill=\"#fff\" d=\"M145 65a18 18 0 1 0 36 0 18 18 0 1 0 -36 0Z\"/><path fill=\"#14213d\" d=\"M149 65a14 14 0 1 0 28 0 14 14 0 1 0 -28 0Z\"/><path fill=\"#a0e020\" d=\"M194.5 76.5c12.3.4 26.5-5.2 30.5.5s-3.5 16.5-15.5 23.5l-16.5 6.5z m5.2-.6a4.5 4.5 0 014.5 4.5 4.5 4.5 0 01-4.5-4.5z\"/></g></svg>"],["arc-flags","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 240 120\"><defs><marker id=\"arrow\" markerWidth=\"8\" markerHeight=\"8\" refX=\"7\" refY=\"4\" orient=\"auto\" markerUnits=\"userSpaceOnUse\"><path d=\"M0 0L8 4 0 8Z\" fill=\"#e03040\"/></marker></defs>\n<g fill=\"#3040d0\"><path d=\"M30 20 A18 18 0 0 0 12 38Z\"/></g><g transform=\"translate(55 0)\" fill=\"#45dcb4\"><path d=\"M30 20 A18 18 0 0 1 12 38Z\"/></g><g transform=\"translate(110 0)\" fill=\"#e03040\"><path d=\"M30 20 A18 18 0 1 0 12 38Z\"/></g><g transform=\"translate(165 0)\" fill=\"#f2c14e\"><path d=\"M30 20 A18 18 0 1 1 12 38Z\"/></g>\n<path d=\"M20 82 A22 12 35 0 0 66 85\" fill=\"none\" stroke=\"#3040d0\" stroke-width=\"4\" marker-end=\"url(#arrow)\"/>\n<path d=\"M86 82 A22 12 -35 0 1 132 85\" fill=\"none\" stroke=\"#45dcb4\" stroke-width=\"4\" marker-end=\"url(#arrow)\"/>\n<path d=\"M108 110 A0 10 0 0 1 152 110\" fill=\"none\" stroke=\"#3040d0\" stroke-width=\"3\"/><path d=\"M150 70 A12 10 0 1 1 150 70\" fill=\"none\" stroke=\"#e03040\" stroke-width=\"3\"/>\n<path d=\"M170 82 A8 5 35 0 1 224 90L224 106 170 106Z\" fill=\"#a0e020\"/>\n</svg>"]];
const out='artifacts/svg-signed-arc';
await mkdir(out,{recursive:true});
const changes=[["  let co = Math.sqrt(Math.max(0, sign * numerator / denom));","  const co = denom > 0 ? sign * Math.sqrt(Math.max(0, numerator / denom)) : 0;"],["  const coefficient = Math.sqrt(Math.max(0, sign * numerator / denominator));","  const coefficient = denominator > 0 ? sign * Math.sqrt(Math.max(0, numerator / denominator)) : 0;"],["  const coefficient = denominator > 0 ? Math.sqrt(Math.max(0, sign * numerator / denominator)) : 0;","  const coefficient = denominator > 0 ? sign * Math.sqrt(Math.max(0, numerator / denominator)) : 0;"]];
const source=await readFile('src/engine/svg/svgrender.ts','utf8');
let old=source;
const functions=['drawArc','svgArcPoints','svgArcEndpointTangents'];
for(const [i,[before,after]] of changes.entries()){
  const start=old.indexOf('function '+functions[i]+'(');
  const end=old.indexOf('\nfunction ',start+1);
  const at=old.indexOf(after,start);
  assert.ok(start>=0&&at>start&&(end<0||at<end),functions[i]);
  assert.ok(end<0||old.indexOf(after,at+after.length)<0||old.indexOf(after,at+after.length)>=end,functions[i]);
  old=old.slice(0,at)+before+old.slice(at+after.length);
}
const size=[240,120];
const results={};
function compare(ours,reference){
  let severe=0,interiorSevere=0,interior=0;
  const delta=new PNG({width:size[0],height:size[1]});
  const pixel=(p,x,y)=>p.data.subarray(4*(y*size[0]+x),4*(y*size[0]+x)+4);
  for(let y=0;y<size[1];y++)for(let x=0;x<size[0];x++){
    const i=4*(y*size[0]+x),v=Math.max(...[0,1,2,3].map(k=>Math.abs(ours.data[i+k]-reference.data[i+k])));
    severe+=v>64;delta.data.set(v>16?[220,0,0,255]:[255,255,255,255],i);
    if(x<2||y<2||x>=size[0]-2||y>=size[1]-2)continue;
    const p=pixel(reference,x,y);let solid=true;
    for(let yy=-2;yy<=2;yy++)for(let xx=-2;xx<=2;xx++)if(pixel(reference,x+xx,y+yy).compare(p)!==0)solid=false;
    if(solid){interior++;if(v>16)interiorSevere++;}
  }
  return {severe,interior,interiorSevere,pixels:size[0]*size[1],delta};
}
let browser;
try{
  browser=await pw.chromium.launch();
  for(const variant of ['before','after']){
    const bundle=await build({stdin:{contents:"import {HTMLParser} from './src/engine/html/parser.ts';import {renderSvgElement,traceSvgPathData} from './src/engine/svg/svgrender.ts';globalThis.arcFixture={HTMLParser,renderSvgElement,traceSvgPathData};",resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',write:false,logLevel:'silent',
      plugins:[{name:'exact-old-arc-coefficients',setup(builder){if(variant==='before')builder.onLoad({filter:/[\\/]svg[\\/]svgrender\.ts$/},()=>({contents:old,loader:'ts',resolveDir:process.cwd()+'/src/engine/svg'}));}}]});
    const page=await browser.newPage({viewport:{width:240,height:120}});await page.goto('about:blank');await page.evaluate(bundle.outputFiles[0].text);
    const centers=await page.evaluate(()=>{
      const trace=d=>{const rows=[];const ctx=new Proxy({}, {get(_obj,key){return (...args)=>rows.push([key,...args]);}});globalThis.arcFixture.traceSvgPathData(ctx,d);return rows;};
      const rows=[];
      for(const large of [0,1])for(const sweep of [0,1]){
        const t=trace('M10 0 A10 10 0 '+large+' '+sweep+' 0 10');
        const center=t.find(x=>x[0]==='translate').slice(1),arc=t.find(x=>x[0]==='arc');
        const expected=large===sweep?[10,10]:[0,0],expectedSweep=Math.PI/2*(large?3:1)*(sweep?1:-1);
        rows.push({large,sweep,center,expected,span:arc[5]-arc[4],expectedSweep,
          correct:center.every((v,i)=>Math.abs(v-expected[i])<1e-8)&&Math.abs(arc[5]-arc[4]-expectedSweep)<1e-8});
      }
      return rows;
    });
    if(variant==='before')assert.ok(centers.some(x=>!x.correct),'old coefficients must fail signed center/sweep control');
    else assert.ok(centers.every(x=>x.correct),JSON.stringify(centers));
    results[variant]={centers,fixtures:{}};
    for(const [name,svg] of fixtures){
      const r=await page.evaluate(async svg=>{
        const canvas=()=>{const c=document.createElement('canvas');c.width=240;c.height=120;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,240,120);return {c,ctx};};
        const native=canvas(),guest=canvas(),img=new Image();
        img.src='data:image/svg+xml,'+encodeURIComponent(svg);await img.decode();native.ctx.drawImage(img,0,0,240,120);
        const root=globalThis.arcFixture.HTMLParser.parseFragment(svg).childNodes.find(x=>x.nodeType===1&&x.tagName==='svg');
        globalThis.arcFixture.renderSvgElement(root,guest.ctx,0,0,240,120);
        return {native:native.c.toDataURL('image/png'),guest:guest.c.toDataURL('image/png')};
      },svg);
      const decode=async(kind,v)=>{const bytes=Buffer.from(v.split(',')[1],'base64');await writeFile(out+'/'+name+'-'+variant+'-'+kind+'.png',bytes);return PNG.sync.read(bytes);};
      const native=await decode('native',r.native),guest=await decode('aurora',r.guest);
      const {delta,...metrics}=compare(guest,native);
      await writeFile(out+'/'+name+'-'+variant+'-diff.png',PNG.sync.write(delta));results[variant].fixtures[name]=metrics;
    }
    await page.close();
  }
  for(const [name] of fixtures){
    const a=results.before.fixtures[name],b=results.after.fixtures[name];
    assert.ok(a.severe>100&&a.interiorSevere>0,JSON.stringify(a));
    assert.equal(b.interiorSevere,0,JSON.stringify(b));
    assert.ok(b.severe<a.severe/5,JSON.stringify({before:a,after:b}));
  }
  await writeFile(out+'/result.json',JSON.stringify(results,null,2)+'\n');
  console.log('AURORA_SVG_SIGNED_ARC_OLD_NEW',JSON.stringify(results));
}finally{if(browser)await browser.close();}
