import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import pw from './cdp.mjs';
import { makeFixture } from './portable-graphics-fixture.mjs';
const bundle=await build({entryPoints:['tests/portable-graphics-browser-entry.ts'],bundle:true,format:'iife',platform:'browser',write:false});
const browser=await pw.chromium.launch({args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:64,height:48}});
  await page.goto('about:blank');
  const result=await page.evaluate(source=>{(0,eval)(source);return globalThis.__runPortableGraphics();},bundle.outputFiles[0].text);
  const dir='artifacts/portable-graphics'; await mkdir(dir,{recursive:true});
  await writeFile(dir+'/canvas2d.json',JSON.stringify(result,null,2));
  assert.equal(result.hex,Buffer.from(makeFixture().bytes).toString('hex'));
  assert.equal(result.changed,0); assert.equal(result.pixels,3072);
  assert.deepEqual(result.probes,[[248,250,252,255],[255,0,0,255],[0,128,0,255],[0,0,0,0],[248,250,252,255],[0,0,255,255]]);
  assert.equal(result.rejected,3);assert.equal(result.unchanged,true);
  console.log('AGDL_BROWSER_CANVAS_OK pixels='+result.pixels+' bytes='+result.binaryBytes+' legacyBytes='+result.legacyBytes);
}finally{await browser.close();}
