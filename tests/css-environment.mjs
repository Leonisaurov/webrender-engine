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
      'viewport-segment-width 0 0': '390px',
      'viewport-segment-top 0 0': '0px',
      'viewport-segment-left 1 0': '410px',
      'preferred-text-scale': '1.25',
    });
    const sheet = window.__auroraParseCSS(`
      .environment-probe {
        position: fixed; left: 0; top: 0;
        width: env(viewport-segment-width 0 0, 123px);
        height: env(viewport-segment-top 0 0, 14px);
        margin-top: env(viewport-segment-left +01 0, 7px);
        margin-right: env(titlebar-area-width, 9px);
        top: 12px;
        top: env(viewport-segment-top -1 0, 9px);
        left: calc(8px env(unavailable-gap,));
        margin-bottom: 88px;
        margin-bottom: calc(4px + env(unavailable-gap));
        padding-right: var(--missing-environment, 13px);
        --missing-environment: env(unavailable-gap);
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
      height: probe._computedStyle.get('height'),
      top: probe._computedStyle.get('top'),
      left: probe._computedStyle.get('left'),
      marginTop: probe._computedStyle.get('margin-top'),
      marginRight: probe._computedStyle.get('margin-right'),
      marginBottom: probe._computedStyle.get('margin-bottom'),
      paddingRight: probe._computedStyle.get('padding-right'),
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
      'viewport-segment-top 0 0': null,
      'viewport-segment-left 1 0': null,
    });
    engine.computeAllStyles(); engine.layoutDocument();
    const defaults = read();
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('padding-top', 'env(safe-area-inset-top)'),
      CSS.supports('width', 'env(viewport-segment-width 0 0, 100vw)'),
      CSS.supports('width', 'env(viewport-segment-width 0 0'),
      CSS.supports('width', 'env(viewport-segment-width -1 0, 123px)'),
      CSS.supports('width', 'env(viewport-segment-width 0 0 0, 123px)')
    ])`));
    return { configured, updated, defaults, support };
  });
  const reference = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await reference.goto('about:blank');
  const referenceProbe = () => {
    const viewport = document.createElement('meta');
    viewport.name = 'viewport'; viewport.content = 'width=device-width,initial-scale=1';
    document.head.replaceChildren(viewport);
    const item = document.createElement('div');
    item.style.cssText = `
      position: fixed;
      width: env(viewport-segment-width 0 0, 123px);
      top: 12px;
      top: env(viewport-segment-top -1 0, 9px);
      left: calc(8px env(unavailable-gap,));
      height: env(viewport-segment-top 0 0, 14px);
      margin-top: env(viewport-segment-left +01 0, 7px);
      margin-right: env(titlebar-area-width, 9px);
      margin-bottom: 88px;
      margin-bottom: calc(4px + env(unavailable-gap));
      padding-right: var(--missing-environment, 13px);
      --missing-environment: env(unavailable-gap);
    `;
    document.body.replaceChildren(item);
    const style = getComputedStyle(item);
    return {
      width: style.width, height: style.height, top: style.top, left: style.left, marginTop: style.marginTop, marginRight: style.marginRight,
      marginBottom: style.marginBottom, paddingRight: style.paddingRight,
    };
  };
  const continuous = await reference.evaluate(referenceProbe);
  await reference.send('Emulation.setDeviceMetricsOverride', {
    width: 900, height: 700, deviceScaleFactor: 2, mobile: true,
    displayFeature: { orientation: 'vertical', offset: 390, maskLength: 20 },
    devicePosture: { type: 'folded' },
  });
  const folded = await reference.evaluate(referenceProbe);

  const ok = JSON.stringify(actual.configured) === JSON.stringify({
    ...folded, paddingTop: '24px', paddingBottom: '24px',
    paddingLeft: '34px', marginLeft: '7px', fontSize: '12.5px', safeArea: '24px',
  }) && JSON.stringify(actual.updated) === JSON.stringify({
    ...folded, paddingTop: '30px', paddingBottom: '30px',
    paddingLeft: '40px', marginLeft: '7px', fontSize: '12.5px', safeArea: '30px',
  }) && JSON.stringify(actual.defaults) === JSON.stringify({
    ...continuous, paddingTop: '0px', paddingBottom: '0px',
    paddingLeft: '10px', marginLeft: '7px', fontSize: '12.5px', safeArea: '0px',
  }) && JSON.stringify(actual.support) === '[true,true,false,false,true]';
  console.log(`${ok ? 'PASS' : 'FAIL'} CSS env() defaults, fallbacks, variables, calc(), and recascade`);
  if (!ok) {
    console.error(JSON.stringify({ actual, continuous, folded }, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
