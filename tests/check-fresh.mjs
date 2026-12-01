// Comprueba que el bundle servido es el actual (no una versión en caché).
// Lee los recursos JS que cargó la página y los compara con dist/.
import pw from './cdp.mjs';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const DIST = 'dist/assets';

const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

await page.goto(`${BASE}/?doc=/target/index.html%3Fstatic%3D1&vw=1440&vh=900`, { timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(1200);

// Recursos JS que el navegador descargó realmente.
const loaded = await page.evaluate(() =>
  performance.getEntriesByType('resource')
    .map((e) => e.name)
    .filter((name) => name.endsWith('.js'))
    // solo el bundle de la app; /target/ es el documento objetivo de prueba
    .filter((name) => new URL(name).pathname.startsWith('/assets/')));

// Huella de cada archivo de dist/assets (mismo algoritmo de hash que en la página).
const hashBytes = (bytes) => {
  let h = 0;
  for (let i = 0; i < bytes.length; i += 97) h = (h * 31 + bytes[i]) >>> 0;
  return h;
};
const files = new Map();
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry.endsWith('.js')) {
      const body = readFileSync(full);
      // la clave es la ruta servible (/assets/…) para no confundir app.js
      // del bundle con el del documento objetivo
      const servedPath = '/' + relative('dist', full).split(sep).join('/');
      files.set(servedPath, { path: full, size: body.length, hash: hashBytes(body) });
    }
  }
};
walk(DIST);

const served = await page.evaluate(async (urls) => {
  const out = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      const buffer = await res.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let h = 0;
      for (let i = 0; i < bytes.length; i += 97) h = (h * 31 + bytes[i]) >>> 0;
      out.push({ url, status: res.status, size: bytes.length, hash: h });
    } catch (err) {
      out.push({ url, status: 0, error: String(err).slice(0, 80) });
    }
  }
  return out;
}, loaded);

const mismatched = served.filter((s) => {
  const url = new URL(s.url);
  const key = decodeURIComponent(url.pathname);
  const local = files.get(key);
  if (!local) return true;
  return s.status !== 200 || local.size !== s.size || local.hash !== s.hash;
});

const runtime = await page.evaluate(() => {
  const E = window.__ENGINE__;
  return {
    ready: E?.ready === true,
    animaciones: typeof E?.animationEngine?.clearAll === 'function'
      && typeof E?.animationEngine?.hasRunningAnimations === 'function',
    formData: E?.scriptRuntime?.evalScript('typeof FormData') === 'function',
    hasSelector: E?.document?.querySelectorAll('body :has(*)')?.length > 0,
  };
});

console.log('scripts cargados:', loaded.length, '| archivos en dist:', files.size);
console.log('coinciden con dist:', served.length - mismatched.length, '/', served.length);
for (const s of mismatched.slice(0, 5)) console.log('  DISTINTO:', new URL(s.url).pathname, s.status, s.size, s.hash);
console.log('runtime:', JSON.stringify(runtime));

const ok = mismatched.length === 0 && loaded.length > 0 && Object.values(runtime).every(Boolean);
await browser.close();
process.exit(ok ? 0 : 1);
