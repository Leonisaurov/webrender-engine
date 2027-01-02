// Build del sitio estático: bundle del motor y la UI con esbuild + copia de
// assets. No hay framework: index.html + assets/app.js + archivos estáticos.
import { build } from 'esbuild';
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { buildOptions } from './build-config.mjs';

const outDir = 'dist';

await rm(outDir, { recursive: true, force: true });
await mkdir(`${outDir}/assets`, { recursive: true });

await build({
  ...buildOptions,
  minify: process.argv.includes('--minify'),
});

// HTML de la aplicación
let html = await readFile('index.html', 'utf8');
await writeFile(`${outDir}/index.html`, html);

// Hoja de estilos de la interfaz
await cp('src/ui/app.css', `${outDir}/assets/app.css`);

// Documento objetivo y recursos (mismos archivos que abre un navegador)
if (existsSync('public/target')) await cp('public/target', `${outDir}/target`, { recursive: true });
if (existsSync('public/target-sites')) await cp('public/target-sites', `${outDir}/target-sites`, { recursive: true });
if (existsSync('public/lua-wasm')) await cp('public/lua-wasm', `${outDir}/lua-wasm`, { recursive: true });

// Runtime JS aislado (QuickJS)
await mkdir(`${outDir}/engine-wasm`, { recursive: true });
await cp('public/engine-wasm/quickjs.wasm', `${outDir}/engine-wasm/quickjs.wasm`);

// El loader de Emscripten resuelve el .wasm junto a su propio módulo; se
// copia también allí para que el fetch relativo funcione.
const emscriptenWasm = 'node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm';
if (existsSync(emscriptenWasm)) await cp(emscriptenWasm, `${outDir}/assets/emscripten-module.wasm`);

// favicon / robots
if (existsSync('public/favicon.svg')) await cp('public/favicon.svg', `${outDir}/favicon.svg`);
else if (existsSync('public/logo.svg')) await cp('public/logo.svg', `${outDir}/favicon.svg`);

console.log('\n✅ Sitio estático generado en dist/');

if (process.env.AURORA_JS1D_QUALIFICATION_BUILD === '1') {
  const route = process.env.AURORA_JS1D_QUALIFICATION_ROUTE ?? 'shared';
  if (route !== 'legacy' && route !== 'shared') throw new Error(`Unsupported JS-1D qualification route: ${route}`);
  const appBytes = await readFile('dist/assets/app.js');
  const sourceSha = process.env.JS1D_SOURCE_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/.test(sourceSha)) throw new Error(`Invalid JS1D_SOURCE_SHA: ${sourceSha}`);
  await writeFile('dist/js1d-qualification-route.json', JSON.stringify({
    schemaVersion: 1,
    sourceSha,
    route,
    appBundleSha256: createHash('sha256').update(appBytes).digest('hex'),
    trustedBuildFlag: true,
  }, null, 2) + '\n');
}
