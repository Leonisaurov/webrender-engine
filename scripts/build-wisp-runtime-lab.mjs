// Independent local-origin build: never publish via Pages or included in dist.
import { build } from 'esbuild';
import { buildOptions } from './build-config.mjs';
import { cp,mkdir,rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const out='dist-wisp-runtime-lab';
await rm(out,{recursive:true,force:true});
await mkdir(out+'/assets',{recursive:true});
await build({...buildOptions,entryPoints:['src/labs/wisp-runtime-lab.ts'],outdir:out+'/assets',entryNames:'lab',minify:true,sourcemap:false});
await cp('labs/wisp-runtime/index.html',out+'/index.html');
await cp('labs/wisp-runtime/lab.css',out+'/assets/lab.css');
await cp('public/lua-wasm',out+'/lua-wasm',{recursive:true});
await cp('public/engine-wasm',out+'/engine-wasm',{recursive:true});
execFileSync('bash',['scripts/build-wisp.sh',out+'/assets'],{stdio:'inherit'});
console.log('Standalone lab built at '+out+' (not Pages).');
