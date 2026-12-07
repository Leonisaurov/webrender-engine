import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const colors = [
      '#3182ce',
      'rgb(120 20 211 / 0.8)',
      'color(display-p3 1 0 0)',
      'color(display-p3 0 1 0)',
      'color(display-p3 0 0 1)',
      'color(display-p3 1 0.5 0)',
      'color(rec2020 1 0 0)',
      'lab(60 120 80)',
      'oklch(0.7 0.4 30)',
      'color(display-p3 0.8 0.2 0.1 / 0.6)',
      'color(display-p3 none 0.5 0.2)',
      'lab(none 20 30)',
      'oklch(0.5 0.05 none)',
      'hsl(none 50% 50%)',
      'rgb(none 20 30 / none)',
    ];
    const native = document.createElement('canvas').getContext('2d');
    if (!native) return { error: 'reference canvas unavailable' };
    const probes = colors.map((color, index) => {
      const element = engine.document.createElement('div');
      element.setAttribute('style', `position:fixed;left:${20 + index * 42}px;top:20px;width:32px;height:32px;background-color:${color}`);
      engine.document.body.appendChild(element);
      return element;
    });
    engine.invalidate('style');
    engine.flushLayout();
    engine.paint();
    const dpr = engine.dpr ?? 1;
    const results = colors.map((color, index) => {
      native.clearRect(0, 0, 1, 1);
      native.fillStyle = 'rgb(1, 2, 3)';
      native.fillStyle = color;
      const accepted = native.fillStyle !== 'rgb(1, 2, 3)';
      native.fillStyle = 'white';
      native.fillRect(0, 0, 1, 1);
      native.fillStyle = color;
      native.fillRect(0, 0, 1, 1);
      const expected = Array.from(native.getImageData(0, 0, 1, 1).data);
      const x = 24 + index * 42;
      const actual = Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(24 * dpr), 1, 1).data);
      const computed = probes[index]._computedStyle.backgroundColor;
      return { color, accepted, expected, actual, computed: [computed.r, computed.g, computed.b, computed.a] };
    });
    probes.forEach(element => element.remove());
    engine.invalidate('dom');
    engine.flushLayout();
    engine.paint();
    return { results };
  });
  const failures = report.error ? [report.error] : report.results
    .filter(result => !result.accepted || result.expected.some((value, index) => Math.abs(value - result.actual[index]) > 2))
    .map(result => `${result.color}: browser=[${result.expected}] engine=[${result.actual}] computed=[${result.computed}]`);
  console.log(`${failures.length ? 'FAIL' : 'PASS'} CSS Color 4 local-MINDE and missing-component painting (${report.results?.length ?? 0} colors)`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
