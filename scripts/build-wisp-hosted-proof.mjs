import {build} from 'esbuild';
import {buildOptions} from './build-config.mjs';
import {cp,mkdir,rm,readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const root='dist-wisp-hosted-proof',base='/webrender-engine/',origin=process.env.HOSTED_PROOF_ORIGIN||'https://leonisaurov.github.io';
if(!/^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(origin))throw Error('Invalid proof origin');
await rm(root,{recursive:true,force:true});await mkdir(root+'/assets',{recursive:true});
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
await cp('public/lua-wasm',root+'/lua-wasm',{recursive:true});await cp('public/engine-wasm',root+'/engine-wasm',{recursive:true});
execFileSync('bash',['scripts/build-wisp.sh',root+'/assets'],{stdio:'inherit'});
