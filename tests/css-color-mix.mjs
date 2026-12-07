import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const values = [
      'color-mix(in srgb, red 25%, blue 75%)',
      'color-mix(in srgb-linear, red, blue)',
      'color-mix(in display-p3, red 33%, blue 67%)',
      'color-mix(in display-p3, color(display-p3 1 0 0), color(display-p3 0 1 0))',
      'color-mix(in oklab, color(display-p3 1 0 0), color(display-p3 0 1 0))',
      'color-mix(in a98-rgb, #f398c1, #2a7744)',
      'color-mix(in prophoto-rgb, #f398c1, #2a7744)',
      'color-mix(in rec2020, #f398c1, #2a7744)',
      'color-mix(in xyz, red, blue)',
      'color-mix(in xyz-d50, red, blue)',
      'color-mix(in xyz-d65, red, blue)',
      'color-mix(in lab, red, blue)',
      'color-mix(in lch shorter hue, red, blue)',
      'color-mix(in oklab, red, blue)',
      'color-mix(in oklch longer hue, red, blue)',
      'color-mix(in hsl decreasing hue, red, blue)',
      'color-mix(in hwb increasing hue, orange 25%, blue 75%)',
      'color-mix(in oklab, transparent 25%, blue 75%)',
      'color-mix(in srgb, rgb(none 0 0), red)',
      'color-mix(in srgb, rgb(none none none), red)',
      'color-mix(in srgb, rgb(0 0 0 / none), rgb(255 0 0 / 1))',
      'color-mix(in oklch shorter hue, oklch(0.5 0.05 none), oklch(0.7 0.05 120))',
      'color-mix(in srgb, red calc(25% + 25%), blue)',
      'color-mix(in srgb, red max(20%, 30%), blue)',
    ];
    const host = document.createElement('canvas').getContext('2d');
    if (!host) return { error: 'host canvas unavailable' };
    const results = values.map(value => {
      host.clearRect(0, 0, 1, 1);
      host.fillStyle = 'rgb(1, 2, 3)';
      host.fillStyle = value;
      const accepted = host.fillStyle !== 'rgb(1, 2, 3)';
      host.fillRect(0, 0, 1, 1);
      const expected = Array.from(host.getImageData(0, 0, 1, 1).data);
      const probe = engine.document.createElement('div');
      probe.setAttribute('style', `background-color:${value}`);
      engine.document.body.appendChild(probe);
      engine.invalidate('style');
      engine.flushLayout();
      const color = probe._computedStyle.backgroundColor;
      const actual = [color.r, color.g, color.b, color.a * 255];
      probe.remove();
      engine.invalidate('dom');
      engine.flushLayout();
      return { value, accepted, expected, actual };
    });
    const contextualCases = [
      {
        name: 'inherited currentColor in color-mix',
        parentStyle: 'color: rgb(18, 86, 224)',
        childStyle: 'background-color: color-mix(in srgb, currentColor 40%, red 60%)',
        property: 'backgroundColor',
      },
      {
        name: 'same color-mix uses each element currentColor',
        parentStyle: 'color: rgb(220, 24, 142)',
        childStyle: 'background-color: color-mix(in srgb, currentColor 40%, red 60%)',
        property: 'backgroundColor',
      },
      {
        name: 'own color computed before dependent background-color',
        parentStyle: 'color: rgb(240, 160, 20)',
        childStyle: 'background-color: color-mix(in srgb, currentColor 25%, blue 75%); color: rgb(12, 220, 40)',
        property: 'backgroundColor',
      },
      {
        name: 'currentColor nested in color-mix on color',
        parentStyle: 'color: rgb(20, 80, 230)',
        childStyle: 'color: color-mix(in srgb, color-mix(in srgb, currentColor, white), red 25%)',
        property: 'color',
      },
      {
        name: 'currentColor in a gradient stop',
        parentStyle: 'color: rgb(18, 86, 224)',
        childStyle: 'background-image: linear-gradient(color-mix(in srgb, currentColor 50%, white), black)',
        property: 'gradient',
        expectedColor: 'color-mix(in srgb, rgb(18, 86, 224) 50%, white)',
      },
      {
        name: 'currentColor in a shadow color',
        parentStyle: 'color: rgb(18, 86, 224)',
        childStyle: 'box-shadow: color-mix(in srgb, currentColor 50%, white) 0 0 1px',
        property: 'shadow',
        expectedColor: 'color-mix(in srgb, rgb(18, 86, 224) 50%, white)',
      },
    ];
    const contextual = contextualCases.map(testCase => {
      const nativeParent = document.createElement('div');
      const nativeChild = document.createElement('div');
      nativeParent.style.cssText = testCase.parentStyle;
      nativeChild.style.cssText = testCase.childStyle;
      nativeParent.appendChild(nativeChild);
      document.body.appendChild(nativeParent);
      const expectedCss = testCase.expectedColor ?? getComputedStyle(nativeChild)[testCase.property];
      host.clearRect(0, 0, 1, 1);
      host.fillStyle = expectedCss;
      host.fillRect(0, 0, 1, 1);
      const expected = Array.from(host.getImageData(0, 0, 1, 1).data);

      const engineParent = engine.document.createElement('div');
      const engineChild = engine.document.createElement('div');
      engineParent.setAttribute('style', testCase.parentStyle);
      engineChild.setAttribute('style', testCase.childStyle);
      engineParent.appendChild(engineChild);
      engine.document.body.appendChild(engineParent);
      engine.invalidate('style');
      engine.flushLayout();
      const color = testCase.property === 'gradient'
        ? engineChild._computedStyle.backgroundImages[0]?.stops[0]?.color
        : testCase.property === 'shadow'
          ? engineChild._computedStyle.boxShadowList[0]?.color
          : engineChild._computedStyle[testCase.property];
      if (!color) throw new Error(`${testCase.name}: engine did not parse the contextual color`);
      const actual = [color.r, color.g, color.b, color.a * 255];
      nativeParent.remove();
      engineParent.remove();
      engine.invalidate('dom');
      engine.flushLayout();
      return { name: testCase.name, expected, actual };
    });
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('color', 'color-mix(in hwb shorter hue, red, blue)'),
      CSS.supports('color', 'color-mix(in lch longer hue, red, blue)'),
      CSS.supports('color', 'color-mix(in xyz-d50 decreasing hue, red, blue)'),
      CSS.supports('color', 'rgb(none 0 0)'),
      CSS.supports('color', 'oklch(0.5 0.1 none)'),
      CSS.supports('color', 'color(display-p3 none 0.5 0.2)'),
      CSS.supports('color', 'color-mix(in srgb, rgb(none 0 0), red)'),
      CSS.supports('color', 'color-mix(in srgb, red calc(25% + 25%), blue)'),
      CSS.supports('color', 'color-mix(in srgb, red calc(10px + 50%), blue)')
    ])`));
    return { results, contextual, supports };
  });

  const failed = report.error ? [report.error] : [
    ...report.results.filter(result => !result.accepted || result.expected.some((value, index) => Math.abs(value - result.actual[index]) > 3))
      .map(result => `${result.value}: browser=[${result.expected}] engine=[${result.actual}]`),
    ...report.contextual.filter(result => result.expected.some((value, index) => Math.abs(value - result.actual[index]) > 3))
      .map(result => `${result.name}: browser=[${result.expected}] engine=[${result.actual}]`),
    ...(JSON.stringify(report.supports) === '[true,true,false,true,true,true,true,true,false]' ? [] : [`CSS.supports=${JSON.stringify(report.supports)}`]),
  ];
  console.log(`${failed.length ? 'FAIL' : 'PASS'} color-mix across CSS Color 4 interpolation spaces, hue paths, and contextual currentColor (${report.results?.length ?? 0} values; ${report.contextual?.length ?? 0} contextual cases)`);
  for (const failure of failed) console.error(failure);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
