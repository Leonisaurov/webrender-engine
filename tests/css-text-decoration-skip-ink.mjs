import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const make = (mode, left) => {
      const element = d.createElement('div');
      element.style.cssText = `position:fixed;left:${left}px;top:30px;width:180px;margin:0;font:48px/64px monospace;color:black;text-decoration-line:underline;text-decoration-color:red;text-decoration-thickness:3px;text-underline-offset:0;text-decoration-skip-ink:${mode}`;
      element.appendChild(d.createTextNode('gyp'));
      d.body.appendChild(element);
      return element;
    };
    const none = make('none', 30);
    const automatic = make('auto', 250);
    const all = make('all', 470);
    const inheritedParent = d.createElement('div');
    inheritedParent.style.cssText = 'text-decoration-skip-ink:none';
    const inheritedChild = d.createElement('span'); inheritedChild.textContent = 'inherit'; inheritedParent.appendChild(inheritedChild); d.body.appendChild(inheritedParent);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const redPixels = (left) => {
      const dpr = engine.dpr ?? 1;
      const data = engine.ctx2d.getImageData(Math.round(left * dpr), Math.round(20 * dpr), Math.round(190 * dpr), Math.round(90 * dpr)).data;
      let count = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] > 180 && data[index + 1] < 100 && data[index + 2] < 100 && data[index + 3] > 0) count++;
      }
      return count;
    };
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-decoration-skip-ink','auto'), CSS.supports('text-decoration-skip-ink','none'),
      CSS.supports('text-decoration-skip-ink','all'), CSS.supports('text-decoration-skip-ink','avoid')
    ])`));
    return {
      support,
      computed: [none._computedStyle.get('text-decoration-skip-ink'), automatic._computedStyle.get('text-decoration-skip-ink'), all._computedStyle.get('text-decoration-skip-ink'), inheritedChild._computedStyle.get('text-decoration-skip-ink')],
      pixels: [redPixels(30), redPixels(250), redPixels(470)],
    };
  });
  const [continuous, autoSkipped, allSkipped] = actual.pixels;
  const ok = JSON.stringify(actual.support) === '[true,true,true,false]' &&
    JSON.stringify(actual.computed) === '["none","auto","all","none"]' &&
    continuous > autoSkipped + 10 && autoSkipped === allSkipped;
  console.log(`${ok ? 'PASS' : 'FAIL'} text-decoration-skip-ink grammar, inheritance and underline painting`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
