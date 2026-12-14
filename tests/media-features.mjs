import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const element = engine.document.createElement('div');
    element.className = 'media-profile-probe';
    engine.document.body.appendChild(element);
    const replacementProbe = engine.document.createElement('div');
    replacementProbe.className = 'media-replacement-probe';
    engine.document.body.appendChild(replacementProbe);
    const replacementSheet = window.__auroraParseCSS(
      '.media-replacement-probe { color: rgb(12, 34, 56); }');
    engine.styleSheets.push(replacementSheet);
    const original = { ...engine.mediaFeatures };
    engine.styleSheets.push(window.__auroraParseCSS(`
      .media-profile-probe { color: black; background-color: white; }
      @media (prefers-color-scheme: dark) { .media-profile-probe { color: white; } }
      @media (hover: none) and (pointer: coarse) { .media-profile-probe { background-color: blue; } }
    `));
    engine.setMediaFeatures({
      colorScheme: 'dark', reducedMotion: 'reduce', prefersContrast: 'more',
      forcedColors: 'active', invertedColors: 'inverted', pointer: 'coarse',
      anyPointer: ['coarse', 'fine'], hover: 'none', anyHover: 'hover', displayMode: 'standalone',
      update: 'slow', scripting: 'enabled',
    });
    engine.computeAllStyles();
    const queries = [
      '(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)',
      '(prefers-contrast: more)', '(forced-colors: active)', '(inverted-colors: inverted)',
      '(pointer: coarse)', '(any-pointer: fine)', '(any-pointer: coarse)', '(hover: none)', '(any-hover: hover)',
      '(display-mode: standalone)', '(update: slow)', '(scripting: enabled)',
      '(hover: hover)', '(pointer: fine)',
    ];
    const queryResults = queries.map(query => engine.evaluateMediaQuery(query));
    engine.setMediaFeatures({ anyPointer: [] });
    const noPointerResults = [
      engine.evaluateMediaQuery('(any-pointer: none)'),
      engine.evaluateMediaQuery('(any-pointer: coarse)'),
      engine.evaluateMediaQuery('(any-pointer)'),
    ];
    engine.setMediaFeatures({ anyPointer: ['coarse', 'fine'] });
    const style = [element._computedStyle.get('color'), element._computedStyle.get('background-color')];
    const replacementBefore = replacementProbe._computedStyle.get('color');
    engine.replaceStyleSheetRules(replacementSheet,
      '.media-replacement-probe { color: rgb(56, 34, 12); }');
    engine.computeAllStyles();
    const replacementAfter = replacementProbe._computedStyle.get('color');
    engine.scriptRuntime.evalScript(`
      globalThis.__mediaPreferenceList = matchMedia('(prefers-color-scheme: dark)');
      globalThis.__mediaPreferenceChanges = [];
      __mediaPreferenceList.addEventListener('change', event => __mediaPreferenceChanges.push(event.matches));
    `);
    engine.setMediaFeatures({ colorScheme: 'light', hover: 'hover', pointer: 'fine' });
    engine.computeAllStyles();
    const styleAfterPreferenceChange = [element._computedStyle.get('color'), element._computedStyle.get('background-color')];
    const changed = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      __mediaPreferenceList.matches, __mediaPreferenceChanges
    ])`));
    engine.styleSheets.pop();
    engine.styleSheets.pop();
    element.remove();
    replacementProbe.remove();
    engine.setMediaFeatures(original);
    engine.computeAllStyles();
    return { queryResults, noPointerResults, style, styleAfterPreferenceChange, replacementBefore, replacementAfter, changed };
  });
  const expectedQueries = '[true,true,true,true,true,true,true,true,true,true,true,true,true,false,false]';
  const ok = JSON.stringify(actual.queryResults) === expectedQueries &&
    JSON.stringify(actual.noPointerResults) === '[true,false,false]' &&
    JSON.stringify(actual.style) === '["rgb(255, 255, 255)","rgb(0, 0, 255)"]' &&
    JSON.stringify(actual.styleAfterPreferenceChange) === '["rgb(0, 0, 0)","rgb(255, 255, 255)"]' &&
    actual.replacementBefore === 'rgb(12, 34, 56)' && actual.replacementAfter === 'rgb(56, 34, 12)' &&
    JSON.stringify(actual.changed) === '[false,[false]]';
  console.log(`${ok ? 'PASS' : 'FAIL'} CSS media preferences and input capabilities`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
