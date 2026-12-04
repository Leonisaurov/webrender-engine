import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const vertical = d.createElement('div');
    vertical.className = 'cq-logical-vertical';
    vertical.style.cssText = 'position:fixed;left:20px;top:20px;width:100px;height:200px;writing-mode:vertical-rl;container-type:inline-size';
    const verticalChild = d.createElement('div');
    verticalChild.className = 'cq-logical-vertical-child';
    vertical.appendChild(verticalChild);
    const horizontal = d.createElement('div');
    horizontal.className = 'cq-logical-horizontal';
    horizontal.style.cssText = 'position:fixed;left:200px;top:20px;width:200px;height:100px;writing-mode:horizontal-tb;container-type:inline-size';
    const horizontalChild = d.createElement('div');
    horizontalChild.className = 'cq-logical-horizontal-child';
    horizontal.appendChild(horizontalChild);
    const verticalAuto = d.createElement('div');
    verticalAuto.className = 'cq-logical-vertical-auto';
    verticalAuto.style.cssText = 'position:fixed;left:420px;top:20px;width:100px;height:auto;writing-mode:vertical-rl;container-type:inline-size;contain-intrinsic-inline-size:80px';
    const verticalAutoChild = d.createElement('div');
    verticalAutoChild.className = 'cq-logical-vertical-auto-child';
    verticalAutoChild.style.cssText = 'height:250px';
    verticalAuto.appendChild(verticalAutoChild);
    d.body.append(vertical, horizontal, verticalAuto);
    const sheet = window.__auroraParseCSS(`
      .cq-logical-vertical-child { color:red; background-color:red; border-left:1px solid red; border-right:1px solid red }
      @container (inline-size > 150px) { .cq-logical-vertical-child { color:green } }
      @container (height > 150px) { .cq-logical-vertical-child { background-color:blue } }
      @container (width > 50px) { .cq-logical-vertical-child { border-left-width:5px } }
      @container (block-size > 50px) { .cq-logical-vertical-child { border-right-width:5px } }
      .cq-logical-horizontal-child { color:red; background-color:red; border-left:1px solid red; border-right:1px solid red }
      @container (inline-size > 150px) { .cq-logical-horizontal-child { color:green } }
      @container (width > 150px) { .cq-logical-horizontal-child { background-color:blue } }
      @container (height > 50px) { .cq-logical-horizontal-child { border-left-width:5px } }
      @container (block-size > 50px) { .cq-logical-horizontal-child { border-right-width:5px } }
      .cq-logical-vertical-auto-child { color:red }
      @container (inline-size = 80px) { .cq-logical-vertical-auto-child { color:green } }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.flushLayout();
    const style = el => el._computedStyle;
    const result = {
      vertical: [style(verticalChild).get('color'), style(verticalChild).get('background-color'),
        style(verticalChild).get('border-left-width'), style(verticalChild).get('border-right-width')],
      horizontal: [style(horizontalChild).get('color'), style(horizontalChild).get('background-color'),
        style(horizontalChild).get('border-left-width'), style(horizontalChild).get('border-right-width')],
      verticalAuto: [verticalAuto._primaryBox.contentH, style(verticalAutoChild).get('color')],
    };
    engine.styleSheets.pop(); vertical.remove(); horizontal.remove(); verticalAuto.remove();
    engine.invalidate('style'); engine.flushLayout();
    return result;
  });
  const ok = JSON.stringify(actual.vertical) === '["rgb(0, 128, 0)","rgb(0, 0, 255)","1px","1px"]' &&
    JSON.stringify(actual.horizontal) === '["rgb(0, 128, 0)","rgb(0, 0, 255)","1px","1px"]' &&
    actual.verticalAuto[0] === 80 && actual.verticalAuto[1] === 'rgb(0, 128, 0)';
  console.log(`${ok ? 'PASS' : 'FAIL'} @container mapea inline-size y block-size según writing-mode`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
