import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const probes = [];
    const row = (id, itemExtra = '') => {
      const host = engine.document.createElement('div');
      host.setAttribute('style', 'position:fixed;left:0;top:0;width:120px;height:24px;display:flex');
      const item = engine.document.createElement('div');
      item.setAttribute('style', `flex-grow:1;flex-shrink:1;flex-basis:200px;height:20px;white-space:nowrap;${itemExtra}`);
      item.textContent = 'WWWWWWWWWWWWWWWWWWWWWW';
      const fixed = engine.document.createElement('div');
      fixed.setAttribute('style', 'flex-grow:0;flex-shrink:0;flex-basis:40px;height:20px');
      host.append(item, fixed);
      engine.document.body.appendChild(host);
      probes.push(host);
      return { item, fixed };
    };
    const autoRow = row('auto-row');
    const zeroRow = row('zero-row', 'min-width:0');
    const scrollRow = row('scroll-row', 'overflow-x:auto');
    const crossScrollRow = row('cross-scroll-row', 'overflow-y:auto');
    const column = (itemExtra = '') => {
      const host = engine.document.createElement('div');
      host.setAttribute('style', 'position:fixed;left:0;top:0;width:60px;height:80px;display:flex;flex-direction:column');
      const item = engine.document.createElement('div');
      item.setAttribute('style', `flex-grow:1;flex-shrink:1;flex-basis:100px;${itemExtra}`);
      item.textContent = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa';
      const fixed = engine.document.createElement('div');
      fixed.setAttribute('style', 'flex-grow:0;flex-shrink:0;flex-basis:20px;height:20px');
      host.append(item, fixed);
      engine.document.body.appendChild(host);
      probes.push(host);
      return item;
    };
    const visibleColumn = column();
    const scrollColumn = column('overflow-y:auto');
    const crossScrollColumn = column('overflow-x:auto');
    engine.invalidate('style');
    engine.flushLayout();
    const actual = {
      autoRow: autoRow.item._primaryBox.width,
      zeroRow: zeroRow.item._primaryBox.width,
      zeroFixed: zeroRow.fixed._primaryBox.width,
      scrollRow: scrollRow.item._primaryBox.width,
      crossScrollRow: crossScrollRow.item._primaryBox.width,
      visibleColumn: visibleColumn._primaryBox.height,
      scrollColumn: scrollColumn._primaryBox.height,
      crossScrollColumn: crossScrollColumn._primaryBox.height,
      supports: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('min-width', '0'), CSS.supports('min-width', 'min-content'),
        CSS.supports('overflow-x', 'auto')
      ])`)),
    };
    probes.forEach(probe => probe.remove());
    engine.invalidate('dom');
    engine.flushLayout();
    return actual;
  });
  const pass = result.autoRow > 80 && Math.abs(result.zeroRow - 80) < 0.1 &&
    Math.abs(result.zeroFixed - 40) < 0.1 && Math.abs(result.scrollRow - 80) < 0.1 &&
    Math.abs(result.crossScrollRow - 80) < 0.1 && result.visibleColumn > 60 &&
    Math.abs(result.scrollColumn - 60) < 0.1 && Math.abs(result.crossScrollColumn - 60) < 0.1 &&
    JSON.stringify(result.supports) === '[true,true,true]';
  console.log(`${pass ? 'PASS' : 'FAIL'} Flex automatic minimum sizes, min-width:0, and scroll-container exceptions`);
  if (!pass) console.error(JSON.stringify(result));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
