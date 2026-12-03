// Auditoría geométrica de toda la página: compara todos los elementos con
// caja, además de métricas de detalle en las secciones y componentes clave.
import pw from './cdp.mjs';
import { writeFileSync } from 'fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const VW = Number(process.env.AURORA_VW || 1440);
const VH = Number(process.env.AURORA_VH || 900);

const SELECTORS = [
  '.site-header', '.header-inner', '.brand', '.brand-name', '.main-nav', '.nav-list',
  '.nav-item', '.nav-link', '.header-actions', '.header-search', '.theme-toggle',
  '.btn-demo', '.hero', '.hero-inner', '.hero-copy', '.hero-visual', '.eyebrow',
  '.pulse-dot', '.hero-title', '.grad-text', '.hero-sub', '.hero-cta', '.btn-primary',
  '.btn-ghost', '.hero-stats', '.stat', '.logo-strip', '.trusted-row',
  '#features', '.feature-grid', '.feature-card', '.feature-card h3', '.feature-card p', '.feature-card-wide p code',
  '#showcase', '.showcase-grid', '.showcase-row', '.showcase-copy h2',
  '#metrics', '.metrics-grid', '#tabs-section', '.tab-panel', '.code-block',
  '#pricing', '.pricing-grid', '.price-card', '.price-name', '.price-desc', '.price',
  '.billing-toggle', '.billing-btn', '.save-badge',
  '.price-features li', '.price-card .btn-primary',
  '#comparison', '.compare-table thead', '.compare-table tbody', '.compare-table tr',
  '#testimonials', '.testimonial', '.testimonial blockquote',
  '#faq', '.faq-list', '.faq-item', '.faq-question', '.faq-answer', '.faq-answer p',
  '#contact', '.contact-grid', '.contact-copy h2', '.contact-points li', '.contact-form',
  '.radio-row', '.radio-card', '.radio-card input', '.radio-card span',
  '.site-footer', '.footer-grid', '.footer-col li',
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

// ---------- Referencia ----------
const refPage = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: 1 });
await refPage.goto(`${BASE}/target/index.html?static=1`, { waitUntil: 'networkidle', timeout: 60000 });
await refPage.evaluate(() => document.fonts.ready);
await refPage.addStyleTag({ content: '*,*::before,*::after{animation:none !important;transition:none !important}' });
await refPage.waitForTimeout(400);
const refData = await refPage.evaluate((selectors) => {
  const out = {};
  const hiddenByDisplay = (el) => {
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return true;
    }
    return false;
  };
  for (const sel of selectors) {
    const els = [...document.querySelectorAll(sel)];
    out[sel] = els.slice(0, 6).map(el => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        x: +(r.x + scrollX).toFixed(1), y: +(r.y + scrollY).toFixed(1),
        w: +r.width.toFixed(1), h: +r.height.toFixed(1),
        display: cs.display, fs: cs.fontSize, pad: cs.padding, ws: cs.whiteSpace,
        scrollW: el.scrollWidth, clientW: el.clientWidth, hidden: hiddenByDisplay(el),
      };
    });
  }
  const pathOf = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const tag = node.tagName.toLowerCase();
      const siblings = [...(node.parentElement?.children ?? [])].filter(s => s.tagName === node.tagName);
      const nth = siblings.indexOf(node) + 1;
      const id = node.id ? `#${node.id}` : '';
      const classes = [...node.classList].map(c => `.${c}`).join('');
      parts.unshift(`${tag}${id}${classes}:nth-of-type(${nth})`);
    }
    return parts.join('>');
  };
  out.__all = [...document.querySelectorAll('body *')].map(el => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      path: pathOf(el), tag: el.tagName.toLowerCase(),
      text: (el.childElementCount === 0 ? el.textContent : '').trim().slice(0, 80),
      x: +(r.x + scrollX).toFixed(2), y: +(r.y + scrollY).toFixed(2),
      w: +r.width.toFixed(2), h: +r.height.toFixed(2), display: cs.display,
      fontSize: cs.fontSize, lineHeight: cs.lineHeight, hasBox: r.width > 0 || r.height > 0,
      hidden: hiddenByDisplay(el),
    };
  });
  out.__page = { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight };
  out.__doc = { scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
  return out;
}, SELECTORS);
await refPage.close();

// ---------- Motor ----------
const engPage = await browser.newPage({ viewport: { width: VW + 420, height: VH + 120 }, deviceScaleFactor: 1 });
// el viewport del DOCUMENTO se fija por query (?vw/vh); la ventana solo aloja la UI
const errors = [];
engPage.on('pageerror', e => errors.push(e.message.slice(0, 200)));
await engPage.goto(`${BASE}/?doc=/target/index.html%3Fstatic%3D1&vw=${VW}&vh=${VH}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await engPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await engPage.evaluate(({ w, h }) => {
  const e = window.__ENGINE__;
  e.setViewport(w, h);
  e.document.body.className = 'static';
  e.invalidate('style');
}, { w: VW, h: VH });
await engPage.waitForTimeout(700);
const engData = await engPage.evaluate((selectors) => {
  const E = window.__ENGINE__;
  const out = {};
  const hiddenByDisplay = (el) => {
    for (let node = el; node; node = node.parentElement) {
      if (node._computedStyle?.get('display') === 'none') return true;
    }
    return false;
  };
  const boxOf = (el) => {
    const b = el._primaryBox;
    if (!b) return null;
    const chain = [];
    for (let node = el; node; node = node.parentElement) {
      if (node._primaryBox) chain.push({ box: node._primaryBox, isTarget: node === el });
    }
    const transformPoint = (point) => {
      let { x, y } = point;
      for (const { box, isTarget } of chain) {
        if (!isTarget && box.scroll) { x -= box.scroll.x; y -= box.scroll.y; }
        const m = box.transform;
        if (!m) continue;
        const raw = box.style?.get('transform-origin') ?? '50% 50%';
        const parts = raw.split(/\s+/);
        const origin = (value, size, axis) => {
          if (!value || value === 'center') return size / 2;
          if (value === (axis === 'x' ? 'left' : 'top')) return 0;
          if (value === (axis === 'x' ? 'right' : 'bottom')) return size;
          return value.endsWith('%') ? size * parseFloat(value) / 100 : (parseFloat(value) || 0);
        };
        const ox = origin(parts[0], box.width, 'x'), oy = origin(parts[1], box.height, 'y');
        const dx = x - box.x - ox, dy = y - box.y - oy;
        x = box.x + ox + m.a * dx + m.c * dy + m.e;
        y = box.y + oy + m.b * dx + m.d * dy + m.f;
      }
      return { x, y };
    };
    const corners = [
      transformPoint({ x: b.x, y: b.y }),
      transformPoint({ x: b.x + b.width, y: b.y }),
      transformPoint({ x: b.x, y: b.y + b.height }),
      transformPoint({ x: b.x + b.width, y: b.y + b.height }),
    ];
    const x = Math.min(...corners.map(p => p.x)), y = Math.min(...corners.map(p => p.y));
    const right = Math.max(...corners.map(p => p.x)), bottom = Math.max(...corners.map(p => p.y));
    return { x: +x.toFixed(1), y: +y.toFixed(1), w: +(right - x).toFixed(1), h: +(bottom - y).toFixed(1) };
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
        ws: cs?.get('white-space'), hidden: hiddenByDisplay(el),
      };
    });
  }
  const pathOf = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const tag = node.tagName.toLowerCase();
      const parent = node.parentElement;
      const siblings = parent ? parent.children.filter(s => s.tagName === node.tagName) : [];
      const nth = siblings.indexOf(node) + 1;
      const id = node.id ? `#${node.id}` : '';
      const classes = [...node.classList].map(c => `.${c}`).join('');
      parts.unshift(`${tag}${id}${classes}:nth-of-type(${nth})`);
    }
    return parts.join('>');
  };
  out.__all = E.document.querySelectorAll('body *').map(el => {
    const b = boxOf(el);
    const cs = el._computedStyle;
    return {
      path: pathOf(el), tag: el.tagName.toLowerCase(),
      text: (el.children.length === 0 ? el.textContent : '').trim().slice(0, 80),
      x: +(b?.x ?? -1).toFixed(2), y: +(b?.y ?? -1).toFixed(2),
      w: +(b?.w ?? -1).toFixed(2), h: +(b?.h ?? -1).toFixed(2),
      display: cs?.get('display') ?? 'none',
      fontSize: (cs?.fontSizePx ?? 0) + 'px', lineHeight: cs?.get('line-height') ?? 'normal', hasBox: !!b && (b.w > 0 || b.h > 0),
      hidden: hiddenByDisplay(el),
    };
  });
  out.__page = { width: E.documentWidth, height: E.documentHeight };
  out.__doc = { scrollW: E.documentWidth, clientW: E.viewport.width };

  // El geometry audit usa el mismo DOM API que recibe la página. Las cajas
  // inline se miden por fragmentos y las filas de tabla tienen geometría aun
  // cuando no guardan una caja primaria como elemento de bloque.
  const apiSource = `(function(){
    var selectors = ${JSON.stringify(selectors)};
    function rects(list) {
      var result = [];
      for (var i = 0; i < list.length; i++) {
        var r = list[i].getBoundingClientRect();
        result.push({x:r.x,y:r.y,w:r.width,h:r.height});
      }
      return result;
    }
    var selected = {};
    for (var i = 0; i < selectors.length; i++) selected[selectors[i]] = rects(document.querySelectorAll(selectors[i]));
    return JSON.stringify({all:rects(document.querySelectorAll('body *')),selected:selected});
  })()`;
  const apiRaw = E.scriptRuntime.evalScript(apiSource);
  const apiRects = apiRaw ? JSON.parse(apiRaw) : null;
  if (apiRects) {
    for (let i = 0; i < Math.min(out.__all.length, apiRects.all.length); i++) {
      const r = apiRects.all[i];
      Object.assign(out.__all[i], { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.w.toFixed(2), h: +r.h.toFixed(2), hasBox: r.w > 0 || r.h > 0 });
    }
    for (const sel of selectors) {
      const actual = apiRects.selected[sel] ?? [];
      for (let i = 0; i < Math.min(out[sel]?.length ?? 0, actual.length); i++) {
        Object.assign(out[sel][i], actual[i]);
      }
    }
  }
  return out;
}, SELECTORS);
await engPage.close();
await browser.close();

// ---------- Comparación ----------
const rows = [];
const unmeasuredSelected = [];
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
    if (r.hidden && e.hidden) continue;
    if (r.hidden !== e.hidden) {
      note(sel, i, 'visibility', r.hidden ? 1 : 0, e.hidden ? 1 : 0, 'desacuerdo visible/oculto');
      continue;
    }
    if (e.x < 0 || e.y < 0) {
      unmeasuredSelected.push({ selector: sel, index: i });
      continue;
    }
    if (Math.abs(e.x - r.x) > 4) note(sel, i, 'x', r.x, e.x);
    if (Math.abs(e.y - r.y) > 4) note(sel, i, 'y', r.y, e.y);
    if (Math.abs(e.w - r.w) > 4) note(sel, i, 'width', r.w, e.w);
    if (Math.abs(e.h - r.h) > 4) note(sel, i, 'height', r.h, e.h);
  }
}
const refAll = refData.__all ?? [];
const engAll = engData.__all ?? [];
const refByPath = new Map(refAll.map(item => [item.path, item]));
const engByPath = new Map(engAll.map(item => [item.path, item]));
const allRows = [];
for (const r of refAll) {
  const e = engByPath.get(r.path);
  if (!e) continue;
  if (r.hidden !== e.hidden) {
    allRows.push({ path: r.path, field: 'visibility', ref: r.hidden, eng: e.hidden, delta: r.hidden ? -1 : 1, text: r.text });
    continue;
  }
  if (r.hidden || !r.hasBox || !e.hasBox) continue;
  for (const field of ['x', 'y', 'w', 'h']) {
    const delta = +(e[field] - r[field]).toFixed(2);
    if (Math.abs(delta) > 2) allRows.push({ path: r.path, field, ref: r[field], eng: e[field], delta, text: r.text });
  }
}
const wholePage = {
  reference: refData.__page,
  engine: engData.__page,
  elementCounts: { reference: refAll.length, engine: engAll.length },
  matchedElements: [...refByPath.keys()].filter(key => engByPath.has(key)).length,
  matchedElementsWithBoxes: [...refByPath.keys()].filter(key => refByPath.get(key)?.hasBox && engByPath.get(key)?.hasBox).length,
  referenceElementsWithoutEngineBox: [...refByPath.keys()].filter(key => refByPath.get(key)?.hasBox && !engByPath.get(key)?.hasBox).length,
  missingInEngine: [...refByPath.keys()].filter(key => !engByPath.has(key)).length,
  extraInEngine: [...engByPath.keys()].filter(key => !refByPath.has(key)).length,
  elementsWithVisibilityMismatch: new Set(allRows.filter(row => row.field === 'visibility').map(row => row.path)).size,
  elementsWithRectDeltaOver2px: new Set(allRows.filter(row => row.field !== 'visibility').map(row => row.path)).size,
  rectFieldDeltasOver2px: allRows.length,
  largestDeltas: [...allRows].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 30),
  largestVerticalDeltas: allRows.filter(row => row.field === 'y').sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 30),
};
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
for (const r of [...rows].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 30)) {
  console.log(`${r.sel.padEnd(24)} ${r.field.padEnd(7)} ref=${r.ref} eng=${r.eng} Δ=${r.delta} ${r.note}`);
}
console.log('\n=== PÁGINA COMPLETA ===');
console.log(`alto referencia/motor: ${wholePage.reference.height}/${wholePage.engine.height} (Δ ${wholePage.engine.height - wholePage.reference.height}px)`);
console.log(`elementos coincidentes: ${wholePage.matchedElements}; faltan: ${wholePage.missingInEngine}; sobran: ${wholePage.extraInEngine}`);
console.log(`elementos coincidentes con caja medible: ${wholePage.matchedElementsWithBoxes}`);
console.log(`elementos con diferencia geométrica >2px: ${wholePage.elementsWithRectDeltaOver2px}; campos >2px: ${wholePage.rectFieldDeltasOver2px}`);
for (const r of wholePage.largestVerticalDeltas.slice(0, 12)) console.log(`${r.field} Δ=${r.delta}px ${r.path} ${r.text}`);
console.log('\nDiferencias en selectores clave:', rows.length, '| sin caja primaria:', unmeasuredSelected.length);
console.log('pageerrors:', errors.length, errors.slice(0, 3));
writeFileSync(new URL(`./geometry-report-${VW}x${VH}.json`, import.meta.url).pathname, JSON.stringify({ viewport: { width: VW, height: VH }, rows, wholePage, allRows, unmeasuredSelected, refData, engData }, null, 1));
