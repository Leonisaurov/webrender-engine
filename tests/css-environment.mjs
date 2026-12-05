import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const document = engine.document;
    engine.setEnvironmentVariables({
      'safe-area-inset-top': '24px',
      'viewport-segment-width 0 0': '320px',
      'preferred-text-scale': '1.25',
    });
    const sheet = window.__auroraParseCSS(`
      .environment-probe {
        position: fixed; left: 0; top: 0;
        width: env(viewport-segment-width 0 0);
        padding-top: env(safe-area-inset-top);
        padding-bottom: var(--safe-area);
        padding-left: calc(10px + env(safe-area-inset-top));
        margin-left: env(unknown-gap, 7px);
        font-size: calc(10px * env(preferred-text-scale));
        --safe-area: env(safe-area-inset-top);
      }
    `);
    engine.styleSheets.push(sheet);
    const probe = document.createElement('div');
    probe.className = 'environment-probe';
    document.body.appendChild(probe);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const read = () => ({
      width: probe._computedStyle.get('width'),
      paddingTop: probe._computedStyle.get('padding-top'),
      paddingBottom: probe._computedStyle.get('padding-bottom'),
      paddingLeft: probe._computedStyle.get('padding-left'),
      marginLeft: probe._computedStyle.get('margin-left'),
      fontSize: probe._computedStyle.get('font-size'),
      safeArea: probe._computedStyle.customProps.get('--safe-area'),
    });
    const configured = read();
    engine.setEnvironmentVariables({ 'safe-area-inset-top': '30px' });
    engine.computeAllStyles(); engine.layoutDocument();
    const updated = read();
    engine.setEnvironmentVariables({
      'safe-area-inset-top': null,
      'viewport-segment-width 0 0': null,
    });
    engine.computeAllStyles(); engine.layoutDocument();
    const defaults = read();
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('padding-top', 'env(safe-area-inset-top)'),
      CSS.supports('width', 'env(viewport-segment-width 0 0, 100vw)'),
      CSS.supports('width', 'env(viewport-segment-width 0 0')
    ])`));
    return { configured, updated, defaults, support };
  });
  const ok = JSON.stringify(actual.configured) === JSON.stringify({
    width: '320px', paddingTop: '24px', paddingBottom: '24px',
    paddingLeft: '34px', marginLeft: '7px', fontSize: '12.5px', safeArea: '24px',
  }) && JSON.stringify(actual.updated) === JSON.stringify({
    width: '320px', paddingTop: '30px', paddingBottom: '30px',
    paddingLeft: '40px', marginLeft: '7px', fontSize: '12.5px', safeArea: '30px',
  }) && JSON.stringify(actual.defaults) === JSON.stringify({
    width: '900px', paddingTop: '0px', paddingBottom: '0px',
    paddingLeft: '10px', marginLeft: '7px', fontSize: '12.5px', safeArea: '0px',
  }) && JSON.stringify(actual.support) === '[true,true,false]';
  console.log(`${ok ? 'PASS' : 'FAIL'} CSS env() defaults, fallbacks, variables, calc(), and recascade`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
