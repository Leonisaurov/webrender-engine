import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 900, height = 100;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    const names = [
      'AccentColor', 'AccentColorText', 'ActiveText', 'ButtonBorder', 'ButtonFace', 'ButtonText',
      'Canvas', 'CanvasText', 'Field', 'FieldText', 'GrayText', 'Highlight', 'HighlightText',
      'LinkText', 'Mark', 'MarkText', 'SelectedItem', 'SelectedItemText', 'VisitedText',
    ];
    const cases = [
      ...['light', 'dark'].flatMap((scheme, row) => names.map(name => ({ scheme, value: name, x: 8 + (names.indexOf(name) % 30) * 28, y: 8 + row * 38 }))),
      { scheme: 'light', value: 'color-mix(in srgb, Canvas 50%, red)', x: 8, y: 78 },
      { scheme: 'dark', value: 'color-mix(in srgb, Canvas 50%, red)', x: 36, y: 78 },
      { scheme: 'light', value: 'Highlight', property: 'color', x: 64, y: 78 },
      { scheme: 'dark', value: 'Highlight', property: 'color', x: 92, y: 78 },
      { scheme: 'light', value: 'AccentColor', property: 'color', x: 120, y: 78 },
      { scheme: 'dark', value: 'AccentColor', property: 'color', x: 148, y: 78 },
      { scheme: 'normal', value: 'Canvas', x: 176, y: 78 },
      { scheme: 'normal', value: 'Highlight', x: 204, y: 78 },
      { scheme: null, value: 'Canvas', x: 232, y: 78 },
      { scheme: 'light', value: 'light-dark(red, blue)', x: 260, y: 78 },
      { scheme: 'dark', value: 'light-dark(red, blue)', x: 288, y: 78 },
      { scheme: 'light', value: 'light-dark(CanvasText, Canvas)', x: 316, y: 78 },
      { scheme: 'dark', value: 'light-dark(CanvasText, Canvas)', x: 344, y: 78 },
    ];
    const hostCanvas = document.createElement('canvas').getContext('2d');
    if (!hostCanvas) return { error: 'reference canvas unavailable' };
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.setAttribute('style', 'margin:0;background:white;color-scheme:dark');
    doc.body.setAttribute('style', 'margin:0;background:white');
    document.documentElement.style.colorScheme = 'dark';
    const engineElements = [];
    const results = cases.map(testCase => {
      const host = document.createElement('div');
      host.style.cssText = `${testCase.scheme === null ? '' : `color-scheme:${testCase.scheme};`}${testCase.property === 'color'
        ? `color:${testCase.value};background-color:currentColor` : `background-color:${testCase.value}`}`;
      document.body.appendChild(host);
      const expectedCss = getComputedStyle(host).backgroundColor;
      hostCanvas.fillStyle = 'white'; hostCanvas.fillRect(0, 0, 1, 1);
      hostCanvas.fillStyle = expectedCss;
      hostCanvas.fillRect(0, 0, 1, 1);
      const expected = Array.from(hostCanvas.getImageData(0, 0, 1, 1).data);
      host.remove();

      const element = doc.createElement('div');
      element.setAttribute('style', `position:fixed;left:${testCase.x}px;top:${testCase.y}px;width:12px;height:12px;${testCase.scheme === null ? '' : `color-scheme:${testCase.scheme};`}${testCase.property === 'color'
        ? `color:${testCase.value};background-color:currentColor` : `background-color:${testCase.value}`}`);
      doc.body.appendChild(element);
      engineElements.push(element);
      return { ...testCase, expected };
    });
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const measured = results.map((testCase, index) => ({
      ...testCase,
      actual: Array.from(engine.ctx2d.getImageData(
        Math.round((testCase.x + 6) * dpr), Math.round((testCase.y + 6) * dpr), 1, 1,
      ).data),
      computed: (() => { const c = engineElements[index]?._computedStyle.backgroundColor; return c ? [c.r, c.g, c.b, c.a] : null; })(),
      engineScheme: engineElements[index]?._computedStyle.get('color-scheme'),
    }));
    const supportCases = [
      ['color', 'Canvas'], ['color', 'AccentColorText'], ['color', 'light-dark(red, blue)'],
      ['color', 'light-dark(red, blue, black)'],
      ['color-scheme', 'light dark'], ['color-scheme', 'dark only'],
      ['color-scheme', 'normal dark'], ['color-scheme', 'light light'],
      ['color-scheme', 'custom Custom'], ['color-scheme', 'none'],
      ['color-scheme', 'only only'],
    ];
    const nativeSupports = supportCases.map(([property, value]) => CSS.supports(property, value));
    const engineSupports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(supportCases)}.map(([property, value]) => CSS.supports(property, value)))`));
    return { measured, nativeSupports, engineSupports };
  });
  const failures = report.error ? [report.error] : [
    ...report.measured.filter(testCase => testCase.expected.some((value, index) => Math.abs(value - testCase.actual[index]) > 2))
      .map(testCase => `${testCase.scheme} ${testCase.value}: native=[${testCase.expected}] engine=[${testCase.actual}] computed=[${testCase.computed}] scheme=${testCase.engineScheme}`),
    ...(JSON.stringify(report.nativeSupports) === JSON.stringify(report.engineSupports) ? [] : [
      `CSS.supports native=${JSON.stringify(report.nativeSupports)} engine=${JSON.stringify(report.engineSupports)}`,
    ]),
  ];
  console.log(`${failures.length ? 'FAIL' : 'PASS'} CSS system colors follow color-scheme (${report.measured?.length ?? 0} palette and color-mix cases)`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
