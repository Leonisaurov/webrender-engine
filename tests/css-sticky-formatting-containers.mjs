import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const formattingContexts = [
  { id: 'grid', tag: 'div', display: 'grid', layout: 'grid-template-columns:120px;grid-template-rows:30px;justify-items:start;align-items:start' },
  { id: 'flex', tag: 'div', display: 'flex', layout: 'justify-content:flex-start;align-items:flex-start' },
  { id: 'table', tag: 'table', display: 'table', layout: 'table-layout:fixed;border-collapse:collapse;border-spacing:0' },
];
const cases = formattingContexts.flatMap(test => ['root', 'nested'].map(scroll => ({ ...test, id: `${scroll}-${test.id}`, scroll })));
const rootStyle = 'margin:0;padding:0;height:3000px';
const wrapperStyle = test => `position:relative;width:240px;height:${test.scroll === 'nested' ? 120 : 1000}px;` +
  `margin:0;padding:0;border:0;${test.scroll === 'nested' ? 'overflow:auto' : ''}`;
const contentStyle = 'position:relative;width:240px;height:700px;margin:0;padding:0;border:0';
const stickyStyle = test => `position:sticky;top:0;display:${test.display};width:120px;height:30px;margin:4px 0 0;padding:0;border:0;${test.layout}`;
const preparedCases = cases.map(test => ({ ...test, style: stickyStyle(test), wrapper: wrapperStyle(test) }));
const itemStyle = 'width:20px;height:10px;margin:0;padding:0;border:0';

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.goto(`${base}/?vw=600&vh=400`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(({ cases, rootStyle, contentStyle, itemStyle }) => {
    const engine = window.__ENGINE__, d = engine.document;
    const root = d.documentElement, body = d.body;
    const previousRootStyle = root.getAttribute('style');
    const previousBodyStyle = body.getAttribute('style');
    root.setAttribute('style', rootStyle);
    body.setAttribute('style', 'margin:0;padding:0');
    const results = [];
    for (const test of cases) {
      const wrapper = d.createElement('div');
      wrapper.setAttribute('style', test.wrapper);
      const content = d.createElement('div');
      content.setAttribute('style', contentStyle);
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
      const flowContainer = test.scroll === 'nested' ? content : wrapper;
      flowContainer.append(spacer, sticky, after);
      if (test.scroll === 'nested') wrapper.appendChild(content);
      body.insertBefore(wrapper, body.firstChild);
      engine.invalidate('dom');
      engine.flushLayout();
      engine.setRootScroll(0, 0); engine.paint();
      const box = sticky._primaryBox;
      const flowY = box.y;
      const scrollY = flowY + 10;
      if (test.scroll === 'nested') engine.setElementScroll(wrapper, 0, scrollY);
      else engine.setRootScroll(0, scrollY);
      engine.paint();
      const stickyAfter = sticky._primaryBox;
      const itemAfter = d.querySelector('[data-sticky="' + test.id + '"] [data-probe="item"]')?._primaryBox;
      const apiRect = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
        const sticky = document.querySelector('[data-sticky="${test.id}"]');
        const item = sticky.querySelector('[data-probe="item"]');
        const port = sticky.parentElement.parentElement;
        const offset = ${test.scroll === 'nested' ? 'port.getBoundingClientRect().top' : '0'};
        return JSON.stringify([sticky.getBoundingClientRect().top - offset, item.getBoundingClientRect().top - offset]);
      })()`));
      const port = test.scroll === 'nested' ? wrapper._primaryBox : null;
      const appliedScrollY = port?.scroll?.y ?? engine.rootScroll.y;
      const scrollportY = port?.paddingBoxY ?? 0;
      results.push({ id: test.id, hasStickyData: !!stickyAfter?.sticky, flowY, scrollY: appliedScrollY,
        stickyY: (stickyAfter?.y ?? 0) - scrollportY - appliedScrollY,
        itemY: itemAfter ? itemAfter.y - scrollportY - appliedScrollY : null,
        apiStickyY: apiRect[0], apiItemY: apiRect[1] });
      wrapper.remove();
      engine.setRootScroll(0, 0); engine.invalidate('dom'); engine.flushLayout();
    }
    if (previousRootStyle === null) root.removeAttribute('style'); else root.setAttribute('style', previousRootStyle);
    if (previousBodyStyle === null) body.removeAttribute('style'); else body.setAttribute('style', previousBodyStyle);
    engine.setRootScroll(0, 0); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return results;
  }, { cases: preparedCases, rootStyle, contentStyle, itemStyle });

  const reference = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await reference.goto('about:blank');
  const expected = await reference.evaluate(({ cases, rootStyle, contentStyle, itemStyle }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{${rootStyle}}</style>`);
    document.close();
    return cases.map(test => {
      const wrapper = document.createElement('div'); wrapper.style.cssText = test.wrapper;
      const content = document.createElement('div'); content.style.cssText = contentStyle;
      const spacer = document.createElement('div'); spacer.style.cssText = 'height:80px;margin:0;padding:0';
      const sticky = document.createElement(test.tag); sticky.style.cssText = test.style;
      sticky.setAttribute('data-sticky', test.id);
      if (test.tag === 'table') sticky.innerHTML = `<tbody><tr><td style="padding:0;border:0;vertical-align:top"><div data-probe="item" style="${itemStyle}"></div></td></tr></tbody>`;
      else sticky.innerHTML = `<div data-probe="item" style="${itemStyle}"></div>`;
      const after = document.createElement('div'); after.style.cssText = 'height:600px;margin:0;padding:0';
      const flowContainer = test.scroll === 'nested' ? content : wrapper;
      flowContainer.append(spacer, sticky, after);
      if (test.scroll === 'nested') wrapper.appendChild(content);
      document.body.appendChild(wrapper);
      const portTop = test.scroll === 'nested' ? wrapper.getBoundingClientRect().top : 0;
      const flowY = sticky.getBoundingClientRect().top - portTop;
      if (test.scroll === 'nested') wrapper.scrollTop = flowY + 10;
      else window.scrollTo(0, flowY + 10);
      const stickyY = sticky.getBoundingClientRect().top - (test.scroll === 'nested' ? wrapper.getBoundingClientRect().top : 0);
      const itemY = sticky.querySelector('[data-probe="item"]').getBoundingClientRect().top -
        (test.scroll === 'nested' ? wrapper.getBoundingClientRect().top : 0);
      wrapper.remove(); window.scrollTo(0, 0);
      return { id: test.id, flowY, stickyY, itemY };
    });
  }, { cases: preparedCases, rootStyle, contentStyle, itemStyle });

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
  const horizontalFixture = `
    <div style="display:flex;justify-content:space-between;width:1600px;height:90px">
      <div id="sticky-left" style="position:sticky;left:10px;width:50px;height:20px;margin:0 0 0 5px"></div>
      <div id="sticky-right" style="position:sticky;right:10px;width:50px;height:20px;margin:0 7px 0 0"></div>
    </div>`;
  const readHorizontalRects = () => ['#sticky-left', '#sticky-right'].map(selector =>
    document.querySelector(selector).getBoundingClientRect().left);
  const horizontalActual = await page.evaluate(({ markup, source }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'width:1600px;margin:0';
    doc.body.style.cssText = 'margin:0;padding:0';
    const fixture = doc.createElement('div'); fixture.innerHTML = markup;
    doc.body.insertBefore(fixture, doc.body.firstChild);
    engine.flushLayout();
    return [0, 100, 0].map(x => {
      engine.setRootScroll(x, 0); engine.paint();
      return JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify((${source})())`));
    });
  }, { markup: horizontalFixture, source: readHorizontalRects.toString() });
  await reference.evaluate(markup => {
    document.documentElement.style.cssText = 'width:1600px;margin:0';
    document.body.innerHTML = markup;
  }, horizontalFixture);
  const horizontalExpected = [];
  for (const x of [0, 100, 0]) {
    await reference.evaluate(x => window.scrollTo(x, 0), x);
    horizontalExpected.push(await reference.evaluate(readHorizontalRects));
  }
  if (JSON.stringify(horizontalActual) !== JSON.stringify(horizontalExpected)) {
    mismatches.push({ id: 'root-horizontal-margins', engine: horizontalActual, chromium: horizontalExpected });
  }
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} sticky Grid, Flexbox, and table containers track root scrolling like Chromium`);
  console.log(JSON.stringify({ actual, expected }));
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
