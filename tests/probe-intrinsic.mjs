import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html%3Fstatic%3D1', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.evaluate(() => { const e = window.__ENGINE__; e.setViewport(1440, 900); e.document.body.className = 'static'; e.invalidate('style'); });
await page.waitForTimeout(500);
const data = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const L = E.layoutEngine;
  const out = {};
  const probe = (sel) => {
    const el = E.document.querySelector(sel);
    if (!el) return null;
    const cs = el._computedStyle;
    const fm = L.fontStyleOf(cs);
    return {
      textContent: JSON.stringify((el.textContent ?? '').slice(0, 60)),
      children: el.children.map(c => c.tagName + '.' + (c.getAttribute('class') ?? '')),
      type: el.type,
      intrinsic: Math.round(L.measureIntrinsicWidth(el)),
      textW: Math.round(L.measureText ? 0 : 0),
      fontFamily: fm.family, fontSize: fm.size, weight: fm.weight,
      display: cs.get('display'),
    };
  };
  out['.theme-toggle'] = probe('.theme-toggle');
  out['.dropdown-trigger'] = probe('.dropdown-trigger');
  out['.header-cta'] = probe('.header-cta');
  out['.btn-lg'] = probe('.btn.btn-lg');
  // medir textos concretos
  const mt = (txt, sel) => {
    const el = E.document.querySelector(sel);
    const fm = L.fontStyleOf(el._computedStyle);
    return Math.round(L.measureText ? 0 : 0) || Math.round(require0(txt, fm));
  };
  function require0(txt, fm) {
    return E.__measureText ? E.__measureText(txt, fm) : -1;
  }
  // textos vía segmentText de una palabra
  out._direct = null;
  try {
    // medir usando un elemento de texto real
    const nav = E.document.querySelector('.nav-link');
    const fm = L.fontStyleOf(nav._computedStyle);
    const words = E.__segmentText ? null : null;
    out._fmNav = { family: fm.family, size: fm.size, weight: fm.weight };
  } catch (e) { out._err = String(e); }
  return out;
});
console.log(JSON.stringify(data, null, 1));
await browser.close();
