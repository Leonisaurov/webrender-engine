import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const sourceText = 'alpha betabetabeta gamma';
    const cases = [
      { name: 'min-content', parentWidth: 220, style: 'width:min-content;padding:10px;border:2px solid;box-sizing:content-box' },
      { name: 'max-content', parentWidth: 220, style: 'width:max-content;padding:10px;border:2px solid;box-sizing:content-box' },
      { name: 'fit-content-keyword', parentWidth: 120, style: 'width:fit-content;padding:10px;border:2px solid;box-sizing:content-box' },
      { name: 'invalid-fit-content-function', parentWidth: 220, style: 'width:fit-content(120px);padding:10px;border:2px solid;box-sizing:content-box' },
      { name: 'invalid-fit-content-border-box', parentWidth: 220, style: 'width:fit-content(120px);padding:10px;border:2px solid;box-sizing:border-box' },
      { name: 'invalid-fit-content-percentage', parentWidth: 220, style: 'width:fit-content(55%);padding:10px;border:2px solid;box-sizing:content-box' },
      { name: 'max-width-min-content', parentWidth: 220, style: 'width:auto;max-width:min-content;padding:10px;border:2px solid;box-sizing:content-box' },
      { name: 'min-width-max-content', parentWidth: 72, style: 'width:auto;min-width:max-content;padding:10px;border:2px solid;box-sizing:content-box' },
    ];
    const engineParents = [];
    const nativeParents = [];
    const actual = [];
    for (const test of cases) {
      const parent = engine.document.createElement('div');
      parent.setAttribute('style', `position:fixed;left:-2000px;top:0;width:${test.parentWidth}px;margin:0;padding:0;visibility:hidden`);
      const child = engine.document.createElement('div');
      child.setAttribute('style', `display:block;height:10px;margin:0;font:16px Arial;${test.style}`);
      child.textContent = sourceText;
      parent.appendChild(child); engine.document.body.appendChild(parent);
      engineParents.push(parent);

      const nativeParent = document.createElement('div');
      nativeParent.style.cssText = `position:fixed;left:-2000px;top:0;width:${test.parentWidth}px;margin:0;padding:0;visibility:hidden`;
      const nativeChild = document.createElement('div');
      nativeChild.style.cssText = `display:block;height:10px;margin:0;font:16px Arial;${test.style}`;
      nativeChild.textContent = sourceText;
      nativeParent.appendChild(nativeChild); document.body.appendChild(nativeParent);
      nativeParents.push(nativeParent);
      actual.push({ name: test.name, engine: child, native: nativeChild });
    }

    const flex = engine.document.createElement('div');
    flex.setAttribute('style', 'position:fixed;left:-2000px;top:0;display:flex;width:max-content;margin:0;padding:0;visibility:hidden');
    const flexChild = engine.document.createElement('div');
    flexChild.setAttribute('style', 'flex:none;font:16px Arial'); flexChild.textContent = sourceText;
    flex.appendChild(flexChild); engine.document.body.appendChild(flex); engineParents.push(flex);
    const nativeFlex = document.createElement('div');
    nativeFlex.style.cssText = 'position:fixed;left:-2000px;top:0;display:flex;width:max-content;margin:0;padding:0;visibility:hidden';
    const nativeFlexChild = document.createElement('div');
    nativeFlexChild.style.cssText = 'flex:none;font:16px Arial'; nativeFlexChild.textContent = sourceText;
    nativeFlex.appendChild(nativeFlexChild); document.body.appendChild(nativeFlex); nativeParents.push(nativeFlex);
    actual.push({ name: 'flex-max-content', engine: flex, native: nativeFlex });

    const grid = engine.document.createElement('div');
    grid.setAttribute('style', 'position:fixed;left:-2000px;top:0;display:grid;width:max-content;grid-template-columns:max-content;margin:0;padding:0;visibility:hidden');
    const gridChild = engine.document.createElement('div');
    gridChild.setAttribute('style', 'font:16px Arial'); gridChild.textContent = sourceText;
    grid.appendChild(gridChild); engine.document.body.appendChild(grid); engineParents.push(grid);
    const nativeGrid = document.createElement('div');
    nativeGrid.style.cssText = 'position:fixed;left:-2000px;top:0;display:grid;width:max-content;grid-template-columns:max-content;margin:0;padding:0;visibility:hidden';
    const nativeGridChild = document.createElement('div');
    nativeGridChild.style.cssText = 'font:16px Arial'; nativeGridChild.textContent = sourceText;
    nativeGrid.appendChild(nativeGridChild); document.body.appendChild(nativeGrid); nativeParents.push(nativeGrid);
    actual.push({ name: 'grid-max-content', engine: grid, native: nativeGrid });

    engine.invalidate('style'); engine.flushLayout();
    const measurements = actual.map(item => ({
      name: item.name,
      engine: item.engine._primaryBox.width,
      chromium: item.native.getBoundingClientRect().width,
    }));
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('width','min-content'), CSS.supports('width','max-content'), CSS.supports('width','fit-content'),
      CSS.supports('width','fit-content(120px)'), CSS.supports('max-width','fit-content(50%)')
    ])`));
    engineParents.forEach(parent => parent.remove());
    nativeParents.forEach(parent => parent.remove());
    engine.invalidate('dom'); engine.flushLayout();
    return { measurements, supports };
  });
  const mismatches = result.measurements.filter(item => Math.abs(item.engine - item.chromium) > 1);
  const pass = mismatches.length === 0 && JSON.stringify(result.supports) === '[true,true,true,false,false]';
  console.log(`${pass ? 'PASS' : 'FAIL'} Intrinsic inline sizing matches Chromium across blocks, flex, grid, and box sizing`);
  if (!pass) console.error(JSON.stringify({ ...result, mismatches }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
