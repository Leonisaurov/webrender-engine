import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  { id: 'grid', tag: 'div', display: 'grid', layout: 'grid-template-columns:120px;grid-template-rows:30px;justify-items:start;align-items:start' },
  { id: 'flex', tag: 'div', display: 'flex', layout: 'justify-content:flex-start;align-items:flex-start' },
  { id: 'table', tag: 'table', display: 'table', layout: 'table-layout:fixed;border-collapse:collapse;border-spacing:0' },
];
const rootStyle = 'margin:0;padding:0;height:3000px';
const wrapperStyle = 'position:relative;width:240px;height:1000px;margin:0;padding:0;border:0';
const stickyStyle = test => `position:sticky;top:0;display:${test.display};width:120px;height:30px;margin:0;padding:0;border:0;${test.layout}`;
const preparedCases = cases.map(test => ({ ...test, style: stickyStyle(test) }));
const itemStyle = 'width:20px;height:10px;margin:0;padding:0;border:0';

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.goto(`${base}/?vw=600&vh=400`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(({ cases, rootStyle, wrapperStyle, itemStyle }) => {
    const engine = window.__ENGINE__, d = engine.document;
    const root = d.documentElement, body = d.body;
    const previousRootStyle = root.getAttribute('style');
    const previousBodyStyle = body.getAttribute('style');
    root.setAttribute('style', rootStyle);
    body.setAttribute('style', 'margin:0;padding:0');
    const results = [];
    for (const test of cases) {
      const wrapper = d.createElement('div');
      wrapper.setAttribute('style', wrapperStyle);
      const spacer = d.createElement('div');
      spacer.setAttribute('style', 'height:80px;margin:0;padding:0');
      const sticky = d.createElement(test.tag);
      sticky.setAttribute('data-sticky', test.id);
      sticky.setAttribute('style', test.style);
      const item = d.createElement('div');
      item.setAttribute('data-probe', 'item');
      item.setAttribute('style', itemStyle);
      if (test.tag === 'table') sticky.innerHTML = `<tbody><tr><td style="padding:0;border:0;vertical-align:top"><div data-probe="item" style="${itemStyle}"></div></td></tr></tbody>`;
      else sticky.appendChild(item);
      const after = d.createElement('div');
      after.setAttribute('style', 'height:600px;margin:0;padding:0');
      wrapper.append(spacer, sticky, after);
      body.insertBefore(wrapper, body.firstChild);
      engine.invalidate('dom');
      engine.flushLayout();
      engine.setRootScroll(0, 0); engine.paint();
      const box = sticky._primaryBox;
      const flowY = box.y;
      const scrollY = flowY + 10;
      engine.setRootScroll(0, scrollY); engine.paint();
      const stickyAfter = sticky._primaryBox;
      const itemAfter = d.querySelector('[data-sticky="' + test.id + '"] [data-probe="item"]')?._primaryBox;
      const apiRect = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
        const sticky = document.querySelector('[data-sticky="${test.id}"]');
        const item = sticky.querySelector('[data-probe="item"]');
        return JSON.stringify([sticky.getBoundingClientRect().top, item.getBoundingClientRect().top]);
      })()`));
      results.push({ id: test.id, hasStickyData: !!stickyAfter?.sticky, flowY, scrollY: engine.rootScroll.y,
        stickyY: (stickyAfter?.y ?? 0) - engine.rootScroll.y,
        itemY: itemAfter ? itemAfter.y - engine.rootScroll.y : null, apiStickyY: apiRect[0], apiItemY: apiRect[1] });
      wrapper.remove();
      engine.setRootScroll(0, 0); engine.invalidate('dom'); engine.flushLayout();
    }
    if (previousRootStyle === null) root.removeAttribute('style'); else root.setAttribute('style', previousRootStyle);
    if (previousBodyStyle === null) body.removeAttribute('style'); else body.setAttribute('style', previousBodyStyle);
    engine.setRootScroll(0, 0); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return results;
  }, { cases: preparedCases, rootStyle, wrapperStyle, itemStyle });

  const reference = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(({ cases, rootStyle, wrapperStyle, itemStyle }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{${rootStyle}}</style>`);
    document.close();
    return cases.map(test => {
      const wrapper = document.createElement('div'); wrapper.style.cssText = wrapperStyle;
      const spacer = document.createElement('div'); spacer.style.cssText = 'height:80px;margin:0;padding:0';
      const sticky = document.createElement(test.tag); sticky.style.cssText = test.style;
      sticky.setAttribute('data-sticky', test.id);
      if (test.tag === 'table') sticky.innerHTML = `<tbody><tr><td style="padding:0;border:0;vertical-align:top"><div data-probe="item" style="${itemStyle}"></div></td></tr></tbody>`;
      else sticky.innerHTML = `<div data-probe="item" style="${itemStyle}"></div>`;
      const after = document.createElement('div'); after.style.cssText = 'height:600px;margin:0;padding:0';
      wrapper.append(spacer, sticky, after); document.body.appendChild(wrapper);
      const flowY = sticky.getBoundingClientRect().y;
      window.scrollTo(0, flowY + 10);
      const stickyY = sticky.getBoundingClientRect().y;
      const itemY = sticky.querySelector('[data-probe="item"]').getBoundingClientRect().y;
      wrapper.remove(); window.scrollTo(0, 0);
      return { id: test.id, flowY, stickyY, itemY };
    });
  }, { cases: preparedCases, rootStyle, wrapperStyle, itemStyle });

  const byId = new Map(expected.map(test => [test.id, test]));
  const mismatches = actual.flatMap(test => {
    const target = byId.get(test.id);
    return [
      ...(!test.hasStickyData ? [{ field: 'sticky metadata', engine: false, chromium: true }] : []),
      ...([['flowY', test.flowY, target.flowY], ['stickyY', test.stickyY, target.stickyY], ['itemY', test.itemY, target.itemY],
        ['apiStickyY', test.apiStickyY, target.stickyY], ['apiItemY', test.apiItemY, target.itemY]]
        .filter(([, value, reference]) => !Number.isFinite(reference) || Math.abs(value - reference) > 1)
        .map(([field, engine, chromium]) => ({ field, engine, chromium }))),
    ].map(error => ({ id: test.id, ...error }));
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} sticky Grid, Flexbox, and table containers track root scrolling like Chromium`);
  console.log(JSON.stringify({ actual, expected }));
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
