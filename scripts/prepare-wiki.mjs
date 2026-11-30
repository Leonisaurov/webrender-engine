// Descarga las imágenes de wiki-raw.html (REST copy) y las localiza en
// wiki.html: mismas reglas que fetch-famous-sites (src + srcset 1x).
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = '/home/z/my-project/public/target-sites';
const UA = 'AuroraEngineTest/1.0 (https://example.org; test@example.org)';
await mkdir(path.join(ROOT, 'assets'), { recursive: true });

let html = await readFile(path.join(ROOT, 'wiki-raw.html'), 'utf-8');
const done = new Map();
let n = 0, fail = 0;

async function dl(url) {
  if (done.has(url)) return done.get(url);
  if (!/^https?:/.test(url)) return null;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
    if (!res.ok) throw new Error(String(res.status));
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 1500000) throw new Error('too big');
    const base = url.split('/').pop() || ('img' + n);
    const clean = base.split('?')[0].replace(/[^a-zA-Z0-9._-]/g, '_').slice(-70);
    const name = 'assets/wiki-' + n + '-' + clean;
    await writeFile(path.join(ROOT, name), buf);
    done.set(url, name);
    n++;
    return name;
  } catch { fail++; done.set(url, null); return null; }
}

// src de <img>
const imgTags = html.match(/<img\b[^>]*>/gi) || [];
for (const tag of imgTags) {
  const srcM = tag.match(/src=["']([^"']+)["']/i);
  if (!srcM) continue;
  let u = srcM[1];
  if (u.startsWith('//')) u = 'https:' + u;
  const name = await dl(u);
  if (name) html = html.replace(tag, tag.replace(srcM[1], `/target-sites/${name}`));
}

// srcset 1x de <source> dentro de <picture>
const srcTags = html.match(/<source\b[^>]*>/gi) || [];
for (const tag of srcTags) {
  const sm = tag.match(/srcset=["']([^"'\s]+)/i);
  if (!sm) continue;
  let u = sm[1];
  if (u.startsWith('//')) u = 'https:' + u;
  const name = await dl(u);
  if (name) html = html.replace(tag, tag.replace(sm[1], `/target-sites/${name}`));
}

// limpiar scripts + enlaces inertes (igual que el script principal)
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
html = html.replace(/href=["']https?:\/\/[^"']*["']/gi, 'href="#"');
html = html.replace(/href=["']\/\/[^"']*["']/gi, 'href="#"');
html = html.replace(/href=["']\/[^"']*["']/gi, 'href="#"');

await writeFile(path.join(ROOT, 'wiki.html'), html);
console.log(`wiki.html listo: imgs=${n} fail=${fail} size=${html.length}`);
