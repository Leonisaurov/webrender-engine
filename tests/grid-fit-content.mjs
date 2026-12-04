import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const pairs = [];
    const makeGrid = (style, text, column = true) => {
      const parent = engine.document.createElement('div');
      parent.setAttribute('style', `position:fixed;left:-2000px;top:0;display:grid;margin:0;padding:0;visibility:hidden;${style}`);
      const item = engine.document.createElement('div');
      item.setAttribute('style', 'margin:0;padding:0;border:0;font:16px Arial');
      item.textContent = text; parent.appendChild(item); engine.document.body.appendChild(parent);

      const nativeParent = document.createElement('div');
      nativeParent.style.cssText = `position:fixed;left:-2000px;top:0;display:grid;margin:0;padding:0;visibility:hidden;${style}`;
      const nativeItem = document.createElement('div');
      nativeItem.style.cssText = 'margin:0;padding:0;border:0;font:16px Arial';
      nativeItem.textContent = text; nativeParent.appendChild(nativeItem); document.body.appendChild(nativeParent);
      pairs.push({ parent, nativeParent, item, nativeItem, column });
    };
    makeGrid('width:300px;grid-template-columns:fit-content(120px);grid-template-rows:auto;justify-content:start;align-content:start',
      'alpha beta gammalongword delta epsilon zeta');
    makeGrid('width:300px;grid-template-columns:fit-content(30px);grid-template-rows:auto;justify-content:start;align-content:start',
      'unbreakabletoken');
    makeGrid('width:300px;grid-template-columns:fit-content(200px);grid-template-rows:auto;justify-content:start;align-content:start',
      'tiny text');
    makeGrid('width:90px;grid-template-columns:90px;grid-template-rows:fit-content(30px);justify-content:start;align-content:start',
      'one two three four five six seven eight nine', false);
    makeGrid('width:90px;grid-template-columns:90px;grid-template-rows:fit-content(30px);justify-content:start;align-content:start',
      'one two three four five six seven eight nine', false);
    makeGrid('width:100px;grid-template-columns:100px;grid-template-rows:fit-content(35px);justify-content:start;align-content:start',
      'text', false);
    const wrappingRowItem = pairs[3].item, wrappingNativeItem = pairs[3].nativeItem;
    wrappingRowItem.setAttribute('style', 'line-height:20px;margin:0;padding:0;border:0');
    wrappingNativeItem.style.lineHeight = '20px';
    const scrollRowItem = pairs[4].item, scrollNativeItem = pairs[4].nativeItem;
    scrollRowItem.setAttribute('style', 'line-height:20px;overflow:auto;margin:0;padding:0;border:0');
    scrollNativeItem.style.cssText = 'line-height:20px;overflow:auto;margin:0;padding:0;border:0';
    const rowItem = pairs[5].item, rowNativeItem = pairs[5].nativeItem;
    rowItem.setAttribute('style', 'height:70px;margin:0;padding:0;border:0');
    rowNativeItem.style.height = '70px';

    engine.invalidate('style'); engine.flushLayout();
    const measurements = pairs.map(pair => ({
      engine: pair.column ? pair.item._primaryBox.width : pair.parent._primaryBox.height,
      chromium: pair.column ? pair.nativeItem.getBoundingClientRect().width : pair.nativeParent.getBoundingClientRect().height,
    }));
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('grid-template-columns','fit-content(120px)'),
      CSS.supports('grid-auto-rows','fit-content(35px)'),
      CSS.supports('grid-template-columns','minmax(fit-content(20px), 1fr)'),
      CSS.supports('grid-template-columns','fit-content(-1px)'),
      CSS.supports('width','fit-content(120px)')
    ])`));
    pairs.forEach(pair => { pair.parent.remove(); pair.nativeParent.remove(); });
    engine.invalidate('dom'); engine.flushLayout();
    return { measurements, supports };
  });
  const mismatches = result.measurements.filter(item => Math.abs(item.engine - item.chromium) > 1);
  const pass = mismatches.length === 0 && JSON.stringify(result.supports) === '[true,true,false,false,false]';
  console.log(`${pass ? 'PASS' : 'FAIL'} Grid fit-content tracks match Chromium and validate only track syntax`);
  if (!pass) console.error(JSON.stringify({ ...result, mismatches }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
