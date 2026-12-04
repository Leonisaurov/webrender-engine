import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const initial = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const spacer = d.createElement('div');
    spacer.id = 'api-scroll-root-spacer';
    spacer.style.cssText = 'height:2000px;width:1px';
    d.body.appendChild(spacer);
    const scroller = d.createElement('div');
    scroller.id = 'api-scroll-scroller';
    scroller.style.cssText = 'position:fixed;left:20px;top:20px;width:100px;height:100px;overflow:auto;scroll-behavior:smooth';
    const items = [];
    for (let i = 0; i < 3; i++) {
      const item = d.createElement('div');
      item.id = `api-scroll-item-${i}`;
      item.style.cssText = 'height:100px;width:100px;margin:0';
      scroller.appendChild(item);
      items.push(item);
    }
    d.body.appendChild(scroller);
    engine.invalidate('style'); engine.flushLayout();
    const values = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
      const scroller = document.getElementById('api-scroll-scroller');
      scroller.scrollTo({ top: 40, behavior: 'instant' });
      const to = scroller.scrollTop;
      scroller.scrollBy({ top: 30, behavior: 'instant' });
      const by = scroller.scrollTop;
      scroller.scroll({ top: 20, behavior: 'instant' });
      const alias = scroller.scrollTop;
      document.getElementById('api-scroll-item-2').scrollIntoView({ block: 'end', inline: 'nearest', behavior: 'instant' });
      const into = scroller.scrollTop;
      scroller.scrollTop = 0;
      scroller.scrollTo({ top: 150 });
      const smoothStart = scroller.scrollTop;
      window.scrollTo({ top: 40, behavior: 'instant' });
      const windowTo = window.scrollY;
      window.scrollBy({ top: 20, behavior: 'instant' });
      const windowBy = window.scrollY;
      window.scroll({ top: 10, behavior: 'instant' });
      const windowAlias = window.scrollY;
      window.scrollTo({ top: 80 });
      const windowSmoothStart = window.scrollY;
      return JSON.stringify({ to, by, alias, into, smoothStart,
        windowScroll: [windowTo, windowBy, windowAlias, windowSmoothStart],
        methods: [typeof scroller.scrollTo, typeof scroller.scrollBy, typeof scroller.scroll],
        support: [CSS.supports('scroll-behavior', 'smooth'), CSS.supports('scroll-behavior', 'instant')] });
    })()`));
    return { values, rootSize: { documentHeight: engine.documentHeight, viewport: engine.viewport.height,
      spacerHeight: spacer._primaryBox?.height, rootStyle: engine.rootBox?.style.get('scroll-behavior') } };
  });
  const smoothFinished = await page.waitForFunction(() => {
    const engine = window.__ENGINE__;
    return engine?.rootScroll.y >= 79.9 &&
      engine?.scriptRuntime.evalScript(`document.getElementById('api-scroll-scroller').scrollTop`) >= 149.9;
  }, null, { timeout: 5000 });
  const smoothEnd = await page.evaluate(() => ({
    nested: window.__ENGINE__.scriptRuntime.evalScript(`document.getElementById('api-scroll-scroller').scrollTop`),
    root: window.__ENGINE__.rootScroll.y,
  }));
  await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`(() => {
    const scroller = document.getElementById('api-scroll-scroller');
    scroller.scrollTo({ top: 160 });
    scroller.scrollTop = 30;
  })()`));
  await page.waitForTimeout(350);
  const canceledEnd = await page.evaluate(() =>
    window.__ENGINE__.scriptRuntime.evalScript(`document.getElementById('api-scroll-scroller').scrollTop`));
  const clampEnd = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.scriptRuntime.evalScript(`(() => {
      const scroller = document.getElementById('api-scroll-scroller');
      scroller.scrollTop = 150;
      document.getElementById('api-scroll-item-1').style.setProperty('height', '0px');
      document.getElementById('api-scroll-item-2').style.setProperty('height', '0px');
    })()`);
    engine.invalidate('style'); engine.flushLayout();
    return engine.scriptRuntime.evalScript(`document.getElementById('api-scroll-scroller').scrollTop`);
  });
  const v = initial.values;
  const ok = v.to === 40 && v.by === 70 && v.alias === 20 && v.into === 200 && v.smoothStart === 0 &&
    JSON.stringify(v.windowScroll) === '[40,60,10,10]' &&
    JSON.stringify(v.methods) === '["function","function","function"]' &&
    JSON.stringify(v.support) === '[true,false]' && smoothFinished && smoothEnd.nested >= 149.9 &&
    smoothEnd.root >= 79.9 && canceledEnd === 30 && clampEnd === 0;
  console.log(`${ok ? 'PASS' : 'FAIL'} CSSOM scroll methods honor alignment options and scroll-behavior`);
  if (!ok) {
    console.error(JSON.stringify({ ...v, rootSize: initial.rootSize, smoothFinished, smoothEnd, canceledEnd, clampEnd }, null, 2));
    process.exitCode = 1;
  }
  await page.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.document.getElementById('api-scroll-scroller').remove();
    engine.document.getElementById('api-scroll-root-spacer').remove();
    engine.invalidate('dom'); engine.flushLayout();
  });
} finally {
  await browser.close();
}
