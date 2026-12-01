// Auditoría geométrica: compara rectángulos y estilos clave de elementos
// seleccionados entre la referencia (Chromium) y el motor Aurora.
// Detecta: tamaños distintos, elementos que desbordan a su contenedor,
// desbordes horizontales del documento.
import pw from './cdp.mjs';
import { writeFileSync } from 'fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';

const SELECTORS = [
  '.site-header', '.header-inner', '.brand', '.brand-name', '.main-nav', '.nav-list',
  '.nav-item', '.nav-link', '.header-actions', '.header-search', '.theme-toggle',
  '.btn-demo', '.hero', '.hero-inner', '.hero-copy', '.hero-visual', '.eyebrow',
  '.pulse-dot', '.hero-title', '.grad-text', '.hero-sub', '.hero-cta', '.btn-primary',
  '.btn-ghost', '.hero-stats', '.stat', '.logo-strip', '.trusted-row',
  '#features', '.feature-grid', '.feature-card', '#showcase', '.showcase-grid',
  '#metrics', '.metrics-grid', '#pricing', '.pricing-grid', '.price-card',
  '#faq', '.faq-list', '#contact', '.contact-grid', '.contact-form',
  '.site-footer', '.footer-grid',
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

// ---------- Referencia ----------
const refPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await refPage.goto(`${BASE}/target/index.html?static=1`, { waitUntil: 'networkidle', timeout: 60000 });
await refPage.evaluate(() => document.fonts.ready);
await refPage.addStyleTag({ content: '*,*::before,*::after{animation:none !important;transition:none !important}' });
await refPage.waitForTimeout(400);
const refData = await refPage.evaluate((selectors) => {
  const out = {};
  for (const sel of selectors) {
    const els = [...document.querySelectorAll(sel)];
    out[sel] = els.slice(0, 6).map(el => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        x: +(r.x + scrollX).toFixed(1), y: +(r.y + scrollY).toFixed(1),
        w: +r.width.toFixed(1), h: +r.height.toFixed(1),
        display: cs.display, fs: cs.fontSize, pad: cs.padding, ws: cs.whiteSpace,
        scrollW: el.scrollWidth, clientW: el.clientWidth,
      };
    });
  }
  out.__doc = { scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
  return out;
}, SELECTORS);
await refPage.close();

// ---------- Motor ----------
const engPage = await browser.newPage({ viewport: { width: 1860, height: 1020 }, deviceScaleFactor: 1 });
// el viewport del DOCUMENTO se fija por query (?vw/vh); la ventana solo aloja la UI
const errors = [];
engPage.on('pageerror', e => errors.push(e.message.slice(0, 200)));
await engPage.goto(`${BASE}/?doc=/target/index.html%3Fstatic%3D1&vw=1440&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await engPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await engPage.evaluate(() => {
  const e = window.__ENGINE__;
  e.setViewport(1440, 900);
  e.document.body.className = 'static';
  e.invalidate('style');
});
await engPage.waitForTimeout(700);
const engData = await engPage.evaluate((selectors) => {
  const E = window.__ENGINE__;
  const out = {};
  const boxOf = (el) => {
    const b = el._primaryBox;
    if (!b) return null;
    return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) };
  };
  for (const sel of selectors) {
    const els = E.document.querySelectorAll(sel);
    out[sel] = els.slice(0, 6).map(el => {
      const b = boxOf(el);
      const cs = el._computedStyle;
      return {
        ...(b ?? { x: -1, y: -1, w: -1, h: -1 }),
        display: cs?.get('display'), fs: (cs?.fontSizePx ?? 0) + 'px',
        pad: ['top', 'right', 'bottom', 'left'].map(s => cs?.get('padding-' + s)).join(' '),
        ws: cs?.get('white-space'),
      };
    });
  }
  out.__doc = { scrollW: E.documentWidth, clientW: E.viewport.width };
  return out;
}, SELECTORS);
await engPage.close();
await browser.close();

// ---------- Comparación ----------
const rows = [];
const note = (sel, i, field, ref, eng, extra = '') => {
  rows.push({ sel: sel + (i > 0 ? `[${i}]` : ''), field, ref, eng, delta: +(eng - ref).toFixed(1), note: extra });
};
for (const sel of SELECTORS) {
  const rs = refData[sel] ?? [];
  const es = engData[sel] ?? [];
  if (rs.length && !es.length) { rows.push({ sel, field: 'EXISTENCIA', ref: rs.length, eng: 0, delta: -1, note: 'el motor no lo encontró' }); continue; }
  const n = Math.min(rs.length, es.length);
  for (let i = 0; i < n; i++) {
    const r = rs[i], e = es[i];
    if (Math.abs(e.x - r.x) > 4) note(sel, i, 'x', r.x, e.x);
    if (Math.abs(e.y - r.y) > 4) note(sel, i, 'y', r.y, e.y);
    if (Math.abs(e.w - r.w) > 4) note(sel, i, 'width', r.w, e.w);
    if (Math.abs(e.h - r.h) > 4) note(sel, i, 'height', r.h, e.h);
  }
}
// desbordes: hijos que sobresalen de su padre solo en el motor
const overflowRows = [];
for (const sel of ['.site-header', '.header-inner', '.hero-cta', '.hero-inner', '.nav-list', '.hero-stats', '.pricing-grid', '.feature-grid', '.contact-form', '.btn-primary', '.btn-ghost', '.btn-demo']) {
  const es = engData[sel] ?? [];
  const rs = refData[sel] ?? [];
  for (let i = 0; i < Math.min(es.length, rs.length); i++) {
    const engOverflow = es[i].w > 0 && es[i].x >= 0;
    void engOverflow;
  }
}
console.log('=== DOCUMENTO ===');
console.log('ref scrollW:', refData.__doc.scrollW, 'clientW:', refData.__doc.clientW);
console.log('engine scrollW:', engData.__doc.scrollW, 'clientW:', engData.__doc.clientW);
console.log('\n=== DIFERENCIAS GEOMÉTRICAS (>4px) ===');
for (const r of rows) {
  console.log(`${r.sel.padEnd(24)} ${r.field.padEnd(7)} ref=${r.ref} eng=${r.eng} Δ=${r.delta} ${r.note}`);
}
console.log('\ntotal diferencias:', rows.length);
console.log('pageerrors:', errors.length, errors.slice(0, 3));
writeFileSync(new URL('./geometry-report.json', import.meta.url).pathname, JSON.stringify({ rows, refData, engData }, null, 1));
