import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const source = `
      @scope (.scope-inner) { .scope-target { color: green; } }
      @scope (.scope-outer) to (.scope-stop) {
        .scope-target { color: blue; }
        :scope > .scope-root-target { background-color: yellow; }
        .scope-outside .scope-target { border-top: 9px solid red; }
      }
      .scope-target { color: purple; }
    `;
    const buildTree = doc => {
      const outside = doc.createElement('div'); outside.className = 'scope-outside';
      const root = doc.createElement('section'); root.className = 'scope-outer';
      const direct = doc.createElement('div'); direct.className = 'scope-target';
      const inner = doc.createElement('section'); inner.className = 'scope-inner';
      const nested = doc.createElement('div'); nested.className = 'scope-target';
      inner.appendChild(nested);
      const stop = doc.createElement('div'); stop.className = 'scope-stop';
      const stopped = doc.createElement('div'); stopped.className = 'scope-target';
      stop.appendChild(stopped);
      const rootTarget = doc.createElement('div'); rootTarget.className = 'scope-root-target';
      root.append(direct, inner, stop, rootTarget);
      outside.appendChild(root);
      doc.body.appendChild(outside);
      return { outside, root, direct, nested, stopped, rootTarget };
    };

    const engineTree = buildTree(engine.document);
    const sheet = window.__auroraParseCSS(source);
    engine.styleSheets.push(sheet);
    const nativeStyle = document.createElement('style'); nativeStyle.textContent = source;
    document.head.appendChild(nativeStyle);
    const nativeTree = buildTree(document);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();

    const actual = {
      direct: engineTree.direct._computedStyle.get('color'),
      nested: engineTree.nested._computedStyle.get('color'),
      stopped: engineTree.stopped._computedStyle.get('color'),
      escapedBorder: engineTree.direct._computedStyle.get('border-top-width'),
      scopeRootChildBackground: engineTree.rootTarget._computedStyle.get('background-color'),
    };
    const native = {
      direct: getComputedStyle(nativeTree.direct).color,
      nested: getComputedStyle(nativeTree.nested).color,
      stopped: getComputedStyle(nativeTree.stopped).color,
      escapedBorder: getComputedStyle(nativeTree.direct).borderTopWidth,
      scopeRootChildBackground: getComputedStyle(nativeTree.rootTarget).backgroundColor,
    };
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    nativeStyle.remove();
    engineTree.outside.remove(); nativeTree.outside.remove();
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument();
    return { actual, native };
  });
  const keys = Object.keys(result.actual);
  const mismatches = keys.filter(key => result.actual[key] !== result.native[key]);
  const passed = mismatches.length === 0 && result.actual.direct === 'rgb(0, 0, 255)' &&
    result.actual.nested === 'rgb(0, 128, 0)' && result.actual.stopped === 'rgb(128, 0, 128)' &&
    result.actual.escapedBorder === '0px' && result.actual.scopeRootChildBackground === 'rgb(255, 255, 0)';
  console.log(`${passed ? 'PASS' : 'FAIL'} @scope roots, nested proximity, limits, :scope, and selector boundaries match Chromium`);
  if (!passed) console.error(JSON.stringify({ ...result, mismatches }));
  if (!passed) process.exitCode = 1;
} finally {
  await browser.close();
}
