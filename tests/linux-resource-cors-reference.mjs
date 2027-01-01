import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';
const [pageUrl,imageUrl,out]=process.argv.slice(2);await mkdir(out,{recursive:true});
const bundled=await build({entryPoints:['src/engine/resources/resources.ts'],bundle:true,platform:'browser',format:'iife',globalName:'NativeRetryReference',target:'es2020',write:false,logLevel:'silent'});
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:160,height:100},deviceScaleFactor:1});
 await page.goto(pageUrl);await page.evaluate(bundled.outputFiles[0].text);
 const result=await page.evaluate(async(url)=>{
   const r=new globalThis.NativeRetryReference.ResourceLoader();
   const img=await r.loadImage(url);
   if(img)document.body.appendChild(img);
   return {loaded:!!img,width:img?.naturalWidth??0,height:img?.naturalHeight??0,crossOrigin:img?.crossOrigin??null};
 },imageUrl);
 assert.deepEqual(result,{loaded:true,width:16,height:16,crossOrigin:null});
 const image=PNG.sync.read(await page.screenshot({path:out+'/actual-browser-cors-fallback.png'}));
 const color=Array.from(image.data.subarray((16*image.width+16)*4,(16*image.width+16)*4+3));assert.deepEqual(color,[50,145,210]);
 await writeFile(out+'/reference.json',JSON.stringify({result,color},null,2)+'\n');
 console.log('REAL_BROWSER_CORS_FALLBACK_RETAINED',JSON.stringify({result,color}));
}finally{await browser.close();}
