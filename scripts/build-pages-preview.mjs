import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

const base = process.env.AURORA_PAGES_BASE || '/webrender-engine/';
if (!/^\/[A-Za-z0-9._-]+\/$/.test(base)) throw new Error('Expected a project Pages base path');
execFileSync(process.execPath, ['scripts/build.mjs', '--minify'], { stdio: 'inherit' });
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
const anchor = 'Referencia ↗\n        </a>';
if (!html.includes(anchor)) throw new Error('Preview links anchor missing');
html = html.replace(anchor, anchor + '\n        <a class="ghost" href="?doc=' + base + 'target/lua-grimorio.html">Grimorio Lua</a>\n        <a class="ghost" href="?doc=' + base + 'target/lua-polyglot.html">Demo Lua</a>');
await writeFile('dist/index.html', html);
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
await writeFile('dist/.nojekyll', '');
await writeFile('dist/preview-build.json', JSON.stringify({
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  variant: 'experimental-pages-preview',
}, null, 2));
