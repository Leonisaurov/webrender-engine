import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 500, height: 600 } });
  await page.goto(`${base}/?vw=500&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    const cases = [
      { name: 'row-main-from-cross', direction: 'row', container: 'width:200px', item: 'height:40px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'row-cross-from-main', direction: 'row', container: 'width:200px', item: 'width:80px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'column-main-from-cross', direction: 'column', container: 'height:120px', item: 'width:80px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'column-cross-from-main', direction: 'column', container: 'height:120px', item: 'height:40px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'row-border-box-transfer', direction: 'row', container: 'width:200px', item: 'height:60px;aspect-ratio:2 / 1;box-sizing:border-box;padding:5px;border:2px solid;align-self:flex-start' },
      { name: 'column-border-box-transfer', direction: 'column', container: 'height:120px', item: 'height:40px;aspect-ratio:2 / 1;box-sizing:border-box;padding:5px;border:2px solid;align-self:flex-start' },
      { name: 'row-content-box-transfer', direction: 'row', container: 'width:200px', item: 'height:60px;aspect-ratio:2 / 1;padding:5px;border:2px solid;align-self:flex-start' },
      { name: 'column-content-box-transfer', direction: 'column', container: 'height:120px', item: 'height:40px;aspect-ratio:2 / 1;padding:5px;border:2px solid;align-self:flex-start' },
      { name: 'row-min-width-clamps-ratio', direction: 'row', container: 'width:200px', item: 'height:40px;min-width:100px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'row-max-width-clamps-ratio', direction: 'row', container: 'width:200px', item: 'height:40px;max-width:60px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'explicit-flex-basis-overrides-ratio', direction: 'row', container: 'width:200px', item: 'height:40px;flex:0 1 30px;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'row-grow-recomputes-auto-cross-size', direction: 'row', container: 'width:200px', item: 'flex:1 1 0;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'column-grow-transfers-main-to-cross', direction: 'column', container: 'width:200px;height:120px', item: 'flex:1 1 0;aspect-ratio:2 / 1;align-self:flex-start' },
      { name: 'column-stretch-overrides-auto-cross-size', direction: 'column', container: 'width:200px;height:120px', item: 'height:40px;aspect-ratio:2 / 1;align-self:stretch' },
    ];
    const native = [], engineItems = [];
    cases.forEach((test, index) => {
      const containerStyle = `display:flex;flex-direction:${test.direction};${test.container};padding:0;margin:0;align-items:stretch`;
      const childStyle = `flex:0 1 auto;min-width:0;min-height:0;${test.item}`;
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:-3000px;top:${index * 40}px;${containerStyle}`;
      const hostChild = document.createElement('div'); hostChild.style.cssText = childStyle; host.appendChild(hostChild); document.body.appendChild(host);
      const reference = hostChild.getBoundingClientRect();
      native.push([reference.width, reference.height]);

      const engineContainer = doc.createElement('div');
      engineContainer.setAttribute('style', `position:fixed;left:${20 + index * 70}px;top:20px;${containerStyle}`);
      const engineChild = doc.createElement('div'); engineChild.setAttribute('style', childStyle);
      engineContainer.appendChild(engineChild); doc.body.appendChild(engineContainer); engineItems.push(engineChild);
    });
    engine.invalidate('style'); engine.flushLayout();
    const actual = engineItems.map(item => item._primaryBox ? [item._primaryBox.width, item._primaryBox.height] : null);
    return { names: cases.map(test => test.name), native, actual };
  });
  const failures = report.names.flatMap((name, index) => {
    const expected = report.native[index], actual = report.actual[index];
    return !actual || expected.some((value, axis) => Math.abs(value - actual[axis]) > 0.75)
      ? [`${name}: Chromium=${JSON.stringify(expected)} engine=${JSON.stringify(actual)}`]
      : [];
  });
  console.log(`${failures.length ? 'FAIL' : 'PASS'} aspect-ratio participates in flex main/cross sizing (${report.names.length} row/column cases)`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
