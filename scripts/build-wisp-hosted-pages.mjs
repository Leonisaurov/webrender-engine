// Same isolated surface qualified by the opaque-frame proof. No second Go,
// QuickJS or Lua binary: reuse the exact runtime assets already in Pages.
import {build} from 'esbuild';
import {buildOptions} from './build-config.mjs';
import {cp,readFile,writeFile} from 'node:fs/promises';
export async function buildHostedWispSurface(root,base,origin){
 if(!/^\/[A-Za-z0-9._-]+\/$/.test(base)||!/^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(origin))throw Error('Invalid hosted surface origin or prefix');
 await build({...buildOptions,entryPoints:['src/labs/wisp-hosted-parent.ts','src/labs/wisp-hosted-frame.ts'],outdir:root+'/assets',entryNames:'[name]',minify:true,sourcemap:false});
 const frame=root+'/assets/wisp-hosted-frame.js';let bundle=await readFile(frame,'utf8');
 for(const p of ['/engine-wasm/quickjs.wasm','/lua-wasm/','/lua-wasm/aurora-lua.js']){
  const literal=JSON.stringify(p);if(!bundle.includes(literal))throw Error('Expected runtime path '+p);
  bundle=bundle.replaceAll(literal,JSON.stringify(base+p.slice(1)));
 }
 await writeFile(frame,bundle);
 await cp('labs/wisp-hosted/index.html',root+'/wisp-hosted.html');
 await writeFile(root+'/wisp-hosted-frame.html',(await readFile('labs/wisp-hosted/frame.html','utf8')).replaceAll('@ORIGIN@',origin).replaceAll('@BASE@',base));
 await cp('labs/wisp-hosted/host.css',root+'/assets/wisp-hosted.css');
}
