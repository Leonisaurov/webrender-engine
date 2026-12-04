import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const values = [
      ['calc(sin(30deg) * 100px)', 50],
      ['calc(cos(60deg) * 100px)', 50],
      ['calc(tan(45deg) * 10px)', 10],
      ['calc(sin(asin(.5)) * 100px)', 50],
      ['calc(sin(atan2(1, 1)) * 100px)', Math.SQRT1_2 * 100],
      ['hypot(3px, 4px)', 5],
      ['round(up, 14px, 5px)', 15],
      ['round(to-zero, 14px, 5px)', 10],
      ['calc(pow(3, 2) * 1px)', 9],
      ['calc(sqrt(81) * 1px)', 9],
      ['calc(exp(0) * 1px)', 1],
      ['calc(log(exp(2)) * 1px)', 2],
      ['calc(log(8, 2) * 1px)', 3],
      ['calc(abs(-12) * 1px)', 12],
      ['calc(sign(-12) * -12px)', 12],
      ['calc(mod(23px, 10px))', 3],
      ['calc(abs(mod(-23px, 10px)))', 7],
      ['calc(abs(rem(-23px, 10px)))', 3],
      ['clamp(4px, hypot(3px, 4px), 6px)', 5],
    ];
    const host = engine.document.createElement('div');
    host.setAttribute('style', 'position:fixed;left:0;top:0;width:200px;height:200px');
    const probes = values.map(([value], index) => {
      const element = engine.document.createElement('div');
      element.setAttribute('style', `position:absolute;left:0;top:${index * 2}px;height:1px;width:${value}`);
      host.appendChild(element);
      return element;
    });
    engine.document.body.appendChild(host);
    engine.invalidate('style');
    engine.flushLayout();
    const widths = probes.map(element => element._primaryBox?.width ?? null);
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('width', 'calc(sin(30deg) * 100px)'),
      CSS.supports('width', 'round(up, 14px, 5px)'),
      CSS.supports('width', 'calc(pow(3, 2) * 1px)'),
      CSS.supports('width', 'calc(pow(3) * 1px)'),
      CSS.supports('width', 'round(sideways, 10px, 5px)'),
      CSS.supports('width', '30deg')
    ])`));
    host.remove();
    engine.invalidate('dom');
    engine.flushLayout();
    return { values, widths, support };
  });
  const failures = actual.values.flatMap(([value, expected], index) => {
    const width = actual.widths[index];
    return width !== null && Math.abs(width - expected) < 0.03 ? [] : [`${value}: ${width}px, esperado ${expected}px`];
  });
  if (JSON.stringify(actual.support) !== '[true,true,true,false,false,false]') failures.push(`CSS.supports=${JSON.stringify(actual.support)}`);
  console.log(`${failures.length ? 'FAIL' : 'PASS'} CSS math functions resolve angles, rounding, remainders, powers, and roots (${actual.values.length} cases)`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
