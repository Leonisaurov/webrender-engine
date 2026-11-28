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
  const el = E.document.querySelector('.theme-toggle');
  const cs = el._computedStyle;
  const flow = L.flowItemsOf(el);
  const itemsDesc = flow.inlineRun.map(it => ({
    type: it.itemType,
    tag: it.node?.tagName,
    cls: it.node?.getAttribute?.('class'),
    intrinsic: it.itemType === 'element' || it.itemType === 'atomic' ? Math.round(L.measureIntrinsicWidth(it.node)) : null,
  }));
  const pads = L.resolveSideLengths(cs, 'padding', undefined);
  const bds = L.readBorders(cs, undefined);
  // recomputación manual del flujo
  const font = L.fontStyleOf(cs);
  let manual = 0, itemCount = 0;
  for (const item of flow.inlineRun) {
    if (item.itemType === 'text') {
      const words = E.__seg ? null : null;
      manual += 0;
    } else if (item.itemType === 'atomic' || item.itemType === 'element') {
      manual += L.measureIntrinsicWidth(item.node);
      itemCount++;
    }
  }
  return {
    manualPartial: Math.round(manual),
    itemCount,
    pads: pads.join(','),
    borders: bds.map(b=>b.width).join(','),
    tagName: el.tagName,
    type: el.type,
    typeAttr: el.getAttribute('type'),
    intrinsic: (() => {
  const flow = L.flowItemsOf(el);
  const font = L.fontStyleOf(cs);
  const terms = flow.inlineRun.map(it => {
    if (it.itemType === 'text') {
      const words = E.__metrics ? null : (L.segmentText ? L.segmentText(it.node.data, font, L.whiteSpaceMode(cs)) : null);
      let frag = 0, pending = 0;
      for (const w of (words ?? [])) { frag += Math.max(w.spaceBefore, pending) + w.width; pending = w.spaceAfter ?? 0; }
      return { type: 'text', data: JSON.stringify(it.node.data.slice(0, 20)), nwords: words?.length, frag: Math.round(frag) };
    }
    return { type: it.itemType, w: Math.round(L.measureIntrinsicWidth(it.node)) };
  });
  const gap = L.resolveLen(cs, cs.get('column-gap'), undefined, undefined, 'x');
  const pads = L.resolveSideLengths(cs, 'padding', undefined);
  const bw = L.readBorders(cs, undefined).reduce((a, e) => a + e.width, 0);
  return { terms, gap, padsH: pads[1] + pads[3], bw, total: Math.round(terms.reduce((a, t) => a + (t.frag ?? 0) + (t.w ?? 0), 0) + (gap ?? 0) * 1 + pads[1] + pads[3] + bw) };
})(),
    display: cs.get('display'),
    colGap: cs.get('column-gap'),
    rowGap: cs.get('row-gap'),
    items: itemsDesc,
    seq: flow.seq.map(s => s.kind),
  };
});
console.log(JSON.stringify(data, null, 1));
await browser.close();
