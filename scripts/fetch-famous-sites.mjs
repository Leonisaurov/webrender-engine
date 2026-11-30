// Descarga páginas famosas reales y prepara copias locales navegables:
// reescribe href/src a archivos descargados, quita <script> externos.
// Resultado en public/target-sites/<name>.html (+ assets).
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = '/home/z/my-project/public/target-sites';
const SITES = [
  { name: 'example', url: 'https://example.com/' },
  { name: 'cern', url: 'http://info.cern.ch/hypertext/WWW/TheProject.html' },
  { name: 'hn', url: 'https://news.ycombinator.com/' },
  { name: 'wiki', url: 'https://en.m.wikipedia.org/wiki/Web_browser' },
];

await mkdir(ROOT, { recursive: true });
await mkdir(path.join(ROOT, 'assets'), { recursive: true });

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
async function fetchBuf(url, binary) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return binary ? Buffer.from(await res.arrayBuffer()) : Buffer.from(await res.text());
}

function safeName(url, fallbackExt) {
  try {
    const u = new URL(url);
    let base = (u.pathname.split('/').pop() || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    if (base.length > 60) base = base.slice(-60);
    if (!/\.[a-zA-Z0-9]{1,5}$/.test(base)) base += fallbackExt;
    return base;
  } catch { return 'file' + fallbackExt; }
}

for (const site of SITES) {
  console.log('==', site.name, site.url);
  let html;
  try { html = (await fetchBuf(site.url, false)).toString('utf-8'); }
  catch (e) { console.log('  FAIL html:', e.message); continue; }
  const base = new URL(site.url);
  const downloaded = new Map();
  let assets = 0, failed = 0;

  // 1. CSS links
  const cssRe = /<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi;
  const linkTags = html.match(cssRe) || [];
  for (const tag of linkTags) {
    const hrefM = tag.match(/href=["']?([^"'\s>]+)/i);
    if (!hrefM) continue;
    const abs = new URL(hrefM[1], base).href;
    try {
      if (!downloaded.has(abs)) {
        const css = (await fetchBuf(abs, false)).toString('utf-8');
        const fname = 'assets/' + site.name + '-' + safeName(abs, '.css');
        await writeFile(path.join(ROOT, fname), css);
        downloaded.set(abs, fname);
        assets++;
        // fuentes/imágenes referenciadas por el CSS (primer nivel, hasta 12)
        const urls = [...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map(m => m[2]).slice(0, 12);
        for (const u of urls) {
          if (/^data:/.test(u)) continue;
          try {
            const abs2 = new URL(u, abs).href;
            if (downloaded.has(abs2)) continue;
            const buf = await fetchBuf(abs2, true);
            if (buf.length > 900000) continue;
            const f2 = 'assets/' + site.name + '-' + safeName(abs2, path.extname(abs2) || '.bin');
            await writeFile(path.join(ROOT, f2), buf);
            downloaded.set(abs2, f2);
            assets++;
          } catch { failed++; }
        }
      }
      html = html.replace(tag, `<link rel="stylesheet" href="/target-sites/${downloaded.get(abs)}">`);
    } catch (e) { failed++; html = html.replace(tag, ''); }
  }

  // 2. imágenes <img src>
  const imgRe = /<img\b[^>]*>/gi;
  for (const tag of html.match(imgRe) || []) {
    const srcM = tag.match(/src=["']?([^"'\s>]+)/i);
    if (!srcM) continue;
    const abs = new URL(srcM[1], base).href;
    try {
      if (!downloaded.has(abs)) {
        const buf = await fetchBuf(abs, true);
        if (buf.length > 1500000) throw new Error('too big');
        const f = 'assets/' + site.name + '-' + safeName(abs, path.extname(new URL(abs).pathname) || '.img');
        await writeFile(path.join(ROOT, f), buf);
        downloaded.set(abs, f); assets++;
      }
      html = html.replace(tag, tag.replace(srcM[1], `/target-sites/${downloaded.get(abs)}`));
    } catch { failed++; }
  }

  // 3. quitar scripts (el motor no debe ejecutar JS de terceros en la prueba)
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<script\b[^>]*\/>/gi, '');
  // quitar favicons (href relativo → 404 ruidoso; no afectan al render)
  html = html.replace(/<link\b[^>]*rel=["']?(?:shortcut )?icon["']?[^>]*>/gi, '');

  // 4. enlaces <a> → inertes (que no naveguen fuera). NO tocar <link>:
  //    la hoja de estilos ya fue reescrita a su copia local.
  html = html.replace(/(<a\b[^>]*?)href=["'](?:https?:\/\/|\/)[^"']*["']/gi, '$1href="#"');

  const out = path.join(ROOT, site.name + '.html');
  await writeFile(out, html);
  console.log(`  ok: ${out} assets=${assets} failed=${failed} size=${html.length}`);
}
console.log('listo');
