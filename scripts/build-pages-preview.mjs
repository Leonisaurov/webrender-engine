import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile, rm, cp, mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { buildComparisonInventory } from './comparison-projects.mjs';
import { buildCssCompatibilityLab } from './build-css-compatibility-lab.mjs';
import { copyLinuxReleaseAssets } from './linux-pages-release.mjs';
import { buildHostedWispSurface } from './build-wisp-hosted-pages.mjs';
const commit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version = commit.slice(0,12);

const base = process.env.AURORA_PAGES_BASE || '/webrender-engine/';
if (!/^\/[A-Za-z0-9._-]+\/$/.test(base)) throw new Error('Expected a project Pages base path');
execFileSync(process.execPath, ['scripts/build.mjs', '--minify'], { stdio: 'inherit' });
const hostedWisp=existsSync('dist/assets/wisp.wasm');
if(hostedWisp)await buildHostedWispSurface('dist',base,process.env.AURORA_HOSTED_ORIGIN||'https://leonisaurov.github.io');
// Standalone opt-in media lab; not a comparison document and never uses the production MSE path.
const temporaryPortableFixtures=!process.env.PORTABLE_LONG_FIXTURE_DIR;
const portableFixtureDir=process.env.PORTABLE_LONG_FIXTURE_DIR||await mkdtemp(join(tmpdir(),'aurora-portable-fixtures-'));
const portableEnv={...process.env,PORTABLE_LONG_FIXTURE_DIR:portableFixtureDir};
try {
  if(temporaryPortableFixtures)execFileSync('bash',['tests/generate-portable-long-stream-fixtures.sh'],{stdio:'inherit',env:portableEnv});
  execFileSync(process.execPath,['scripts/build-portable-media-demo.mjs','dist/portable-media-demo'],{stdio:'inherit',env:portableEnv});
} finally {if(temporaryPortableFixtures)await rm(portableFixtureDir,{recursive:true,force:true});}
const portableHtml='dist/portable-media-demo/index.html';
await writeFile(portableHtml,(await readFile(portableHtml,'utf8')).replace('src="./portable-media-demo.js"','src="./portable-media-demo.js?v='+version+'"'));
const appFile = 'dist/assets/app.js';
let app = await readFile(appFile, 'utf8');
for (const path of ['/target/index.html', '/engine-wasm/quickjs.wasm', '/lua-wasm/', '/lua-wasm/aurora-lua.js']) {
  const literal = JSON.stringify(path);
  if (!app.includes(literal)) throw new Error('Expected runtime resource path missing: ' + path);
  app = app.replaceAll(literal, JSON.stringify(base + path.slice(1)));
}
app = app.replace(/\n\/\/# sourceMappingURL=app\.js\.map\s*$/, '\n');
await writeFile(appFile, app);
await rm('dist/assets/app.js.map', { force: true });
let html = await readFile('dist/index.html', 'utf8');
html = html.replaceAll('"/target/index.html"', '"' + base + 'target/index.html"');
const playgroundBase = html;
const searchFixture = 'target-sites/search-compatibility.html';
html = html.replaceAll('"' + base + 'target/index.html"', '"' + base + searchFixture + '"');
const localFixtureDigest = createHash('sha256').update(await readFile('dist/' + searchFixture)).digest('hex');
// The authentic capture is a separately delivered private file, never an asset in Pages.
// Only byte-exact reviewed offline documents (including the original local fixture) can enter this import path.
const privateCaptureDigest = '1ac8e417890ab9c01e7bdd9a1f4d3a92311569e3df13378d529283ac747d9288';
html = html.replace('<body>', '<body'+(hostedWisp?' data-aurora-hosted-wisp="wisp-hosted.html"':'')+' data-aurora-comparison-default="' + base + searchFixture + '" data-aurora-local-fixture-sha256="' + localFixtureDigest + '" data-aurora-private-capture-sha256="' + privateCaptureDigest + '">');
const anchor = 'Referencia ↗\n        </a>';
if (!html.includes(anchor)) throw new Error('Preview links anchor missing');
const cssLab = await buildCssCompatibilityLab('dist');
const labels = {
  ...cssLab.labels,
  'target/index.html': 'Nebula Labs',
  'target/lua-grimorio.html': 'Grimorio Lua',
  'target/lua-polyglot.html': 'Ritual de enfoque (Lua)',
  'target/graphics-advanced.html': 'Canvas 2D avanzado',
  'target/graphics-boot.html': 'Inicio de gráficos',
  'target/graphics-compositor-lab.html': 'Laboratorio de compositor',
  'target/graphics-damage-combined.html': 'Compositor: cambios combinados',
  'target/graphics-damage.html': 'Compositor: regiones de cambio',
  'target/graphics-demo.html': 'Canvas 2D',
  'target/graphics-webgl.html': 'WebGL',
  'target/graphics-webgpu.html': 'WebGPU',
  'target/media-test/index.html': 'Reproducción multimedia',
  'target/media-test/audio.html': 'Web Audio',
  'target/media-test/captions.html': 'Subtítulos',
  'target/media-test/mse.html': 'Media Source Extensions',
  'target/media-test/adaptive-hls.html': 'HLS adaptativo',
  'target/media-test/adaptive-dash.html': 'DASH adaptativo',
  'target-sites/search-compatibility.html': 'Búsqueda HTML (prueba local; objetivo DuckDuckGo)',
  'target-sites/cern.html': 'CERN',
  'target-sites/example.html': 'Example',
  'target-sites/hn.html': 'Hacker News',
  'target-sites/wiki.html': 'Wikipedia',
  'target-sites/wiki-raw.html': 'Wikipedia (sin adaptar)',
};
async function htmlDocuments(dir) {
  const paths = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) paths.push(...await htmlDocuments(path));
    else if (/\.html?$/i.test(item.name)) paths.push(path.replace(/^dist\//, ''));
  }
  return paths.sort();
}
const available = [...await htmlDocuments('dist/target'), ...await htmlDocuments('dist/target-sites')].filter(path => !path.startsWith('target/lua-observatory/'));
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const groupFor = path => path === searchFixture ? 'Compatibilidad por defecto' : path.startsWith('target/css-compatibility/') ? 'Laboratorio CSS' : path.startsWith('target-sites/') ? 'Sitios de referencia'
  : path.startsWith('target/media-test/') ? 'Multimedia'
  : path.startsWith('target/graphics-') ? 'Gráficos'
  : path.startsWith('target/lua-') ? 'Lua'
  : 'Demostraciones';
const groups = ['Compatibilidad por defecto','Laboratorio CSS','Demostraciones','Lua','Gráficos','Multimedia','Sitios de referencia'];
const options = groups.map(group => {
  const items = available.filter(p => groupFor(p) === group);
  if (!items.length) return '';
  return '<optgroup label="' + escapeHtml(group) + '">' + items.map(p =>
    '<option value="' + escapeHtml(base + p) + '"' + (p === searchFixture ? ' selected' : '') + '>'
    + escapeHtml(labels[p] || p) + '</option>').join('') + '</optgroup>';
}).join('');
html = html.replace(anchor, anchor + '\n        <select id="demo-picker" class="ghost" aria-label="Elegir demostración" title="Elegir demostración" style="max-width:220px;min-width:135px;cursor:pointer"><option value="">Elegir demo…</option>' + options + '</select>\n        <a class="ghost" href="playground.html" title="Laboratorio de HTML, CSS y Lua">Laboratorio Lua ↗</a><a id="comparison-copy-link" class="ghost" href="playground.html" hidden>Convertir página ↗</a><a id="ddg-live-link" class="ghost" href="https://html.duckduckgo.com/html" target="_blank" rel="noopener noreferrer" title="Página oficial sin JavaScript: el sitio no permite incrustación externa">DuckDuckGo HTML oficial ↗</a><label class="ghost" for="ddg-capture-input" title="Comparar el archivo de captura privada verificada sin subirlo a un servidor">Comparar captura privada</label><input type="file" id="ddg-capture-input" accept=".html,text/html" aria-label="Comparar captura privada HTML verificada" style="max-width:160px"/>');
const portableAnchor='Laboratorio Lua ↗</a>';
if(!html.includes(portableAnchor))throw new Error('Portable media navigation anchor missing');
html=html.replace(portableAnchor,portableAnchor+'<a id="portable-media-link" class="ghost" href="portable-media-demo/" title="Reproductor experimental de Aurora sin MediaSource">Multimedia portátil ↗</a>');
const bootScript = '<script type="module" src="assets/app.js"></script>';
if (!html.includes(bootScript)) throw new Error('Preview app boot script missing');
html = html.replace(bootScript, bootScript + '\n    <script type="module" src="assets/demo-picker.js"></script>');
await writeFile('dist/assets/demo-picker.js', `
const picker = document.getElementById('demo-picker');
const input = document.getElementById('document-url');
const form = document.getElementById('load-form');
const reference = document.getElementById('reference-link');
const choices = new Set(Array.from(picker.options, option => option.value));
const copyLink = document.getElementById('comparison-copy-link');
function syncPicker(value) {
  try {
    const url = new URL(value, location.href);
    picker.value = url.origin === location.origin && choices.has(url.pathname) ? url.pathname : '';
    if(copyLink){const root=new URL('.',location.href),path=picker.value.startsWith(root.pathname)?picker.value.slice(root.pathname.length):'';copyLink.hidden=!path||path.startsWith('target/css-compatibility/');const next=new URL('playground.html',root);if(path)next.searchParams.set('comparison',path);copyLink.href=next.href;}
  } catch { picker.value = '';if(copyLink)copyLink.hidden=true; }
}
syncPicker(new URL(location.href).searchParams.get('doc') || input.value);
picker.addEventListener('change', () => {
  const selected = picker.value;
  if (!selected || !choices.has(selected)) return;
  const next = new URL(location.href);
  next.searchParams.set('doc', selected);
  if (!window.__ENGINE__) { location.assign(next.href); return; }
  history.replaceState(null, '', next.href);
  input.value = selected;
  reference.href = selected;
  form.requestSubmit();
});
form.addEventListener('submit', () => syncPicker(input.value));
`);
console.log('Pages preview: ' + available.length + ' selectable HTML documents');
const wrapMarkup = '<div class="canvas-wrap">\n            <canvas id="document-canvas"></canvas>\n          </div>';
if (!html.includes(wrapMarkup)) throw new Error('Reference comparison mount missing');
html = html.replace(wrapMarkup, `<div id="comparison-toolbar" aria-label="Modo de visualización">
            <button type="button" class="ghost" data-compare-mode="aurora" aria-pressed="true">Aurora</button>
            <button type="button" class="ghost" data-compare-mode="reference" aria-pressed="false">Referencia</button>
            <button type="button" class="ghost" data-compare-mode="side" aria-pressed="false">Lado a lado</button>
            <button type="button" class="ghost" data-compare-mode="wipe" aria-pressed="false">Deslizador</button>
            <button type="button" class="ghost" data-compare-mode="diff" aria-pressed="false" aria-describedby="comparison-diff-hint" disabled>Diferencias</button>
            <a id="comparison-open-reference" class="ghost" target="_blank" rel="noopener noreferrer" hidden>Abrir referencia ↗</a>
            <label for="reference-image-input" class="ghost">Captura de referencia (PNG, JPEG, WebP · ≤ 8 MB)</label>
            <input type="file" id="reference-image-input" accept="image/png,image/jpeg,image/webp" aria-describedby="reference-image-status">
            <button id="reference-image-clear" type="button" class="ghost" hidden>Quitar captura</button>
            <span id="reference-image-status" role="status"></span>
            <span id="comparison-diff-hint" class="muted"></span>
            <span id="comparison-note" role="status"></span>
            <output id="comparison-scroll-status" data-build="${version}" hidden></output>
          </div>
          <div class="canvas-wrap" data-comparison-mode="aurora">
            <canvas id="document-canvas"></canvas>
            <iframe id="reference-frame" title="Referencia del navegador anfitrión" referrerpolicy="no-referrer" sandbox="allow-scripts" hidden></iframe>
            <img id="reference-image" alt="Captura estática local de referencia" hidden>
            <canvas id="comparison-diff-canvas" role="img" aria-label="Mapa estático de diferencias: blanco coincide, rojo distinto" aria-describedby="comparison-note" hidden></canvas>
            <span class="compare-badge aurora">Aurora</span>
            <span class="compare-badge reference">Referencia</span>
            <div id="comparison-divider" tabindex="0" role="slider" aria-label="Separación Aurora y referencia" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50" aria-orientation="horizontal" hidden><span>↔</span></div>
          </div>`);
html = html.replace('</head>', '<link rel="stylesheet" href="assets/pages-comparison.css" />\n  </head>');
html = html.replace('</body>', '<script type="module" src="assets/pages-comparison.js"></script>\n  </body>');
await writeFile('dist/assets/pages-comparison.css', await readFile('scripts/pages-comparison.css'));
await writeFile('dist/assets/pages-comparison.js', await readFile('scripts/pages-comparison.js'));
// Version all preview host assets together so the HTML, controller, styles and bridge cannot mix revisions.
html = html.replace(/((?:src|href)="assets\/(?:app\.js|demo-picker\.js|pages-comparison\.(?:js|css)))"/g, '$1?v=' + version + '"');
await writeFile('dist/index.html', html);
const playgroundControls = await readFile('scripts/pages-playground-controls.html','utf8');
let playground = playgroundBase
  .replace('<body>', '<body data-aurora-playground="true">')
  .replace('<title>Aurora — motor de renderizado propio</title>', '<title>Aurora · Laboratorio políglota</title>')
  .replace('<span>motor de renderizado propio</span>', '<span>laboratorio HTML · CSS · Lua / JS</span>')
  .replace('</header>', '<a class="ghost" href="index.html">← Comparador</a><button type="button" class="ghost" id="play-fit">Ajustar vista</button><button type="button" class="ghost" id="play-export">Exportar HTML</button><span id="play-state" role="status">Preparando…</span></header>')
  .replace('<section id="stage"', playgroundControls + '<section id="stage"')
  .replace('</head>', '<link rel="stylesheet" href="assets/pages-playground.css?v=' + version + '" /></head>')
  .replace('src="assets/app.js"', 'src="assets/app.js?v=' + version + '"')
  .replace('</body>', '<script type="module" src="assets/pages-playground.js?v=' + version + '"></script></body>');
await writeFile('dist/playground.html',playground);
await writeFile('dist/pages-assets-sw.js',await readFile('scripts/pages-assets-sw.js'));
await writeFile('dist/assets/pages-playground.css',await readFile('scripts/pages-playground.css'));
await build({entryPoints:['scripts/pages-playground.js'],outfile:'dist/assets/pages-playground.js',bundle:true,format:'esm',platform:'browser',target:'es2020',minify:true,legalComments:'linked'});
await build({entryPoints:['scripts/converter/worker.ts'],outfile:'dist/assets/pages-converter-worker.js',bundle:true,format:'esm',platform:'browser',target:'es2020',minify:true,legalComments:'none'});
await build({entryPoints:['scripts/converter/guest-js-runtime.ts'],outfile:'dist/assets/pages-converter-guest.js',bundle:true,format:'iife',platform:'browser',target:'es2020',minify:true,legalComments:'none'});
const converterLicense=await readFile('scripts/converter/vendor/LICENSE','utf8');
for(const file of ['pages-converter-worker.js','pages-converter-guest.js'])await writeFile('dist/assets/'+file,'/*\n'+converterLicense+'\n*/\n'+await readFile('dist/assets/'+file,'utf8'));
const canvasProfileJs=(await build({entryPoints:['src/engine/graphics/lua-canvas2d-profile.ts'],bundle:true,write:false,format:'esm',platform:'node',target:'node22'})).outputFiles[0].text;
const canvasProfile=await import('data:text/javascript;base64,'+Buffer.from(canvasProfileJs).toString('base64'));
const luaMethods='{'+Object.entries(canvasProfile.CANVAS_METHODS).map(([name,spec])=>'['+JSON.stringify(name)+']={min='+spec.min+',max='+spec.max+'}').join(',')+'}';
const luaProps='{'+Object.entries(canvasProfile.CANVAS_PROPS).map(([name,type])=>'['+JSON.stringify(name)+']='+JSON.stringify(type)).join(',')+'}';
const luaAdapter=(await readFile('scripts/converter/guest-lua-adapter.lua','utf8')).replace('__AURORA_CANVAS_METHODS',luaMethods).replace('__AURORA_CANVAS_PROPS',luaProps);
await writeFile('dist/assets/pages-converter-guest.lua','--[[\n'+converterLicense+'\n]]\n'+(await readFile('scripts/converter/vendor/jsrt.lua','utf8'))+'\n'+luaAdapter);
await writeFile('dist/assets/pages-converter-guest.async.lua','--[[\n'+converterLicense+'\n]]\n'+(await readFile('scripts/converter/vendor/jsrt.lua','utf8'))+'\n'+(await readFile('scripts/converter/vendor/jsrt-async.lua','utf8'))+'\n'+(await readFile('scripts/converter/vendor/jsrt-aurora-host.lua','utf8'))+'\n'+luaAdapter);
const binaryRuntime=await readFile('scripts/converter/vendor/jsrt-binary.lua','utf8');
const glAdapter=await readFile('scripts/converter/guest-lua-webgl.lua','utf8');
await writeFile('dist/assets/pages-converter-guest.binary.lua','--[[\n'+converterLicense+'\n]]\n'+(await readFile('scripts/converter/vendor/jsrt.lua','utf8'))+'\n'+binaryRuntime+'\n'+luaAdapter+'\n'+glAdapter);
await writeFile('dist/assets/pages-converter-guest.async-binary.lua','--[[\n'+converterLicense+'\n]]\n'+(await readFile('scripts/converter/vendor/jsrt.lua','utf8'))+'\n'+binaryRuntime+'\n'+(await readFile('scripts/converter/vendor/jsrt-async.lua','utf8'))+'\n'+(await readFile('scripts/converter/vendor/jsrt-aurora-host.lua','utf8'))+'\n'+luaAdapter+'\n'+await readFile('scripts/converter/guest-lua-audio.lua','utf8')+'\n'+glAdapter+'\n'+await readFile('scripts/converter/guest-lua-webgpu.lua','utf8'));
await cp('scripts/converter/vendor/LICENSE','dist/assets/seis-tonos-converter-LICENSE.txt');
async function rewrite(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await rewrite(path);
    else if (/\.(html|css|js|lua)$/.test(entry.name)) {
      const content = await readFile(path, 'utf8');
      const adjusted = content.replace(/(["'\x60(=])\/(target(?:-sites)?\/)/g, '$1' + base + '$2');
      if (adjusted !== content) await writeFile(path, adjusted);
    }
  }
}
await rewrite('dist/target');
await rewrite('dist/target-sites');
// Diagnostic pages are render comparisons, not editable conversion projects.
const comparisonInventory=await buildComparisonInventory(available.filter(path=>!path.startsWith('target/css-compatibility/')),labels,base);
await writeFile('dist/assets/pages-comparison-projects.json',JSON.stringify(comparisonInventory));
console.log('COMPARISON_SOURCE_INVENTORY',JSON.stringify(comparisonInventory.entries.map(({project,...entry})=>entry)));
// The original fixtures remain untouched. Static reference copies are script-disabled by the iframe sandbox.
await mkdir('dist/reference', { recursive: true });
await cp('dist/target-sites', 'dist/reference/target-sites', { recursive: true });
// Android update feed and immutable owner-qualified APKs are copied as binary
// assets, without text rewriting or adding a generated release when absent.
if (existsSync('public/android')) {
  await cp('public/android', 'dist/android', { recursive: true });
  const feed = JSON.parse(await readFile('dist/android/update.json','utf8'));
  const apkUrl = new URL(feed.apk);
  const expectedPath = '/webrender-engine/android/aurora-' + feed.versionCode + '.apk';
  if (feed.schema !== 1 || feed.package !== 'dev.aurora.browser' ||
      !Number.isSafeInteger(feed.versionCode) || feed.versionCode < 1 ||
      typeof feed.versionName !== 'string' || !feed.versionName ||
      !Number.isSafeInteger(feed.size) || feed.size < 1 || feed.size > 32 * 1024 * 1024 ||
      !/^[0-9a-f]{64}$/.test(feed.sha256) || apkUrl.protocol !== 'https:' ||
      apkUrl.host !== 'leonisaurov.github.io' || apkUrl.pathname !== expectedPath ||
      apkUrl.search || apkUrl.hash || apkUrl.username || apkUrl.password) {
    throw new Error('Android update feed failed schema, size or immutable URL validation');
  }
  const apk = await readFile('dist/android/aurora-' + feed.versionCode + '.apk');
  const sha = createHash('sha256').update(apk).digest('hex');
  if (apk.length !== feed.size || sha !== feed.sha256) throw new Error('Android APK byte count or SHA-256 mismatch');
  console.log('ANDROID_UPDATE_ASSET_BYTES_OK', feed.versionCode, apk.length, sha);
}
// Native Linux updater assets are validated and copied independently; Android remains unchanged.
if (existsSync('public/linux')) await copyLinuxReleaseAssets('public/linux','dist/linux');
await writeFile('dist/.nojekyll', '');
await writeFile('dist/preview-build.json', JSON.stringify({
  commit,
  variant: 'experimental-pages-preview',
}, null, 2));
