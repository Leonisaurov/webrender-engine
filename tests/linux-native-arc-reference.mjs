import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const nativeFile=process.argv[2],out=path.dirname(nativeFile),size=[240,120],n=size[0]*size[1];
const bundle=await build({stdin:{contents:"import {HTMLParser} from './src/engine/html/parser.ts';import {renderSvgElement} from './src/engine/svg/svgrender.ts';globalThis.svgFixture={HTMLParser,renderSvgElement};",resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',write:false,logLevel:'silent'});
const browser=await pw.chromium.launch();const a=PNG.sync.read(fs.readFileSync(nativeFile));
function compare(ours,ref,name){
  const d=new PNG({width:size[0],height:size[1]});let exact=0,gt16=0,gt64=0,interior=0,interiorGt16=0,sum=0;const samples=[];
  const pixel=(p,x,y)=>p.data.subarray(4*(y*size[0]+x),4*(y*size[0]+x)+4);
  for(let y=0;y<size[1];y++)for(let x=0;x<size[0];x++){
    const i=4*(y*size[0]+x),v=Math.max(...[0,1,2,3].map(k=>Math.abs(ours.data[i+k]-ref.data[i+k])));exact+=v>0;gt16+=v>16;gt64+=v>64;sum+=v;
    d.data.set(v>16?[220,0,0,255]:[255,255,255,255],i);
    if(x<2||y<2||x>=size[0]-2||y>=size[1]-2)continue;
    const p=pixel(ref,x,y);let solid=true;for(let yy=-2;yy<=2;yy++)for(let xx=-2;xx<=2;xx++)if(pixel(ref,x+xx,y+yy).compare(p)!==0)solid=false;
    if(solid){interior++;if(v>16){interiorGt16++;if(samples.length<40)samples.push({x,y,ours:[...pixel(ours,x,y)],reference:[...p]});}}
  }
  fs.writeFileSync(path.join(out,name+'-diff.png'),PNG.sync.write(d));return {pixels:n,exact,gt16,gt64,interior,interiorGt16,meanMaxDelta:sum/n,samples};
}

try{
 const page=await browser.newPage({viewport:{width:240,height:120}});await page.goto('about:blank');await page.evaluate(bundle.outputFiles[0].text);
 const report={};
 for(const [name,svgFile,x] of [['arc','linux/native/arc-opacity-contract.svg',16],['arc-flags','linux/native/arc-flags-contract.svg',300]]){
  const svg=fs.readFileSync(svgFile,'utf8'),native=new PNG({width:size[0],height:size[1]});PNG.bitblt(a,native,x,160,size[0],size[1],0,0);fs.writeFileSync(path.join(out,name+'-native.png'),PNG.sync.write(native));
  const result=await page.evaluate(async(svg)=>{
    const c=()=>{const canvas=document.createElement('canvas');canvas.width=240;canvas.height=120;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,240,120);return {canvas,ctx};};
    const normal=c(),web=c();const image=new Image();image.src='data:image/svg+xml,'+encodeURIComponent(svg);await image.decode();normal.ctx.drawImage(image,0,0,240,120);
    const root=globalThis.svgFixture.HTMLParser.parseFragment(svg).childNodes.find(n=>n.nodeType===1&&n.tagName==='svg');
    globalThis.svgFixture.renderSvgElement(root,web.ctx,0,0,240,120);
    return {normal:normal.canvas.toDataURL('image/png'),web:web.canvas.toDataURL('image/png')};
  },svg);
  const png=(v,kind)=>{const bytes=Buffer.from(v.split(',')[1],'base64');fs.writeFileSync(path.join(out,name+'-'+kind+'.png'),bytes);return PNG.sync.read(bytes);};
  const normal=png(result.normal,'chromium-svg'),web=png(result.web,'aurora-web');
  report[name]={nativeVsAuroraWeb:compare(native,web,name+'-native-vs-web'),auroraWebVsChromiumSvg:compare(web,normal,name+'-web-vs-chromium'),nativeVsChromiumSvg:compare(native,normal,name+'-native-vs-chromium')};
 }
 fs.writeFileSync(path.join(out,'arc-comparison.json'),JSON.stringify(report,null,2)+'\n');console.log('AURORA_ORIGINAL_ARC_COMPARISON',JSON.stringify(report));
}finally{await browser.close();}
