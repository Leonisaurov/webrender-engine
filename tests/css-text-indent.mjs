import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [
  ['base', '24px'],
  ['each', '24px each-line'],
  ['hanging', '24px hanging'],
  ['both', '24px hanging each-line'],
];
const words = ['aa ', 'bb ', 'cc ', 'dd', null, 'ee ', 'ff ', 'gg ', 'hh'];
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
  const actual = await page.evaluate(({ cases, words }) => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const nativeHosts = new Map();
    const engineHosts = new Map();
    for (const [name, indent] of cases) {
      const css = `position:fixed;left:100px;top:100px;width:96px;margin:0;padding:0;border:0;font:16px/20px monospace;white-space:normal;text-indent:${indent}`;
      const target = d.createElement('div');
      target.setAttribute('data-indent-case', name);
      target.style.cssText = css;
      const native = document.createElement('div');
      native.style.cssText = css;
      for (let index = 0; index < words.length; index++) {
        const word = words[index];
        if (word === null) {
          target.appendChild(d.createElement('br'));
          native.appendChild(document.createElement('br'));
          continue;
        }
        const span = d.createElement('span');
        span.setAttribute('data-indent-word', String(index));
        span.appendChild(d.createTextNode(word));
        target.appendChild(span);
        const nativeSpan = document.createElement('span');
        nativeSpan.dataset.indentWord = String(index);
        nativeSpan.textContent = word;
        native.appendChild(nativeSpan);
      }
      d.body.appendChild(target);
      document.body.appendChild(native);
      nativeHosts.set(name, native);
      engineHosts.set(name, target);
    }
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const output = {};
    for (const [name, indent] of cases) {
      const target = engineHosts.get(name);
      const box = target._primaryBox;
      const byIndex = new Map(box.fragments.map(fragment => [fragment.element.getAttribute('data-indent-word'), fragment]));
      const native = nativeHosts.get(name);
      const nativeParentX = native.getBoundingClientRect().x;
      const engineParentX = box.x;
      output[name] = {
        computed: target._computedStyle.get('text-indent'),
        engine: [...Array(8)].map((_, index) => {
          const fragment = byIndex.get(String(index < 4 ? index : index + 1));
          return fragment ? [Math.round(fragment.x - engineParentX), fragment.lineIndex] : null;
        }),
        native: [...native.querySelectorAll('span')].map(span => {
          const rect = span.getBoundingClientRect();
          const lineIndex = Math.round((rect.y - native.getBoundingClientRect().y) / 20);
          return [Math.round(rect.x - nativeParentX), lineIndex];
        }),
      };
    }
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-indent','calc(1em + 2px)'),
      CSS.supports('text-indent','1em hanging'), CSS.supports('text-indent','1em each-line'),
      CSS.supports('text-indent','1em hanging each-line'), CSS.supports('text-indent','1em hanging hanging'),
      CSS.supports('text-indent','1em unknown')
    ])`));
    return { output, support };
  }, { cases, words });
  const expectedX = {
    base: [24, 53, 0, 29, 0, 29, 58, 0],
    each: [24, 53, 0, 29, 24, 53, 0, 29],
    hanging: [0, 29, 58, 24, 24, 53, 24, 53],
    both: [0, 29, 58, 24, 0, 29, 58, 24],
  };
  const mismatches = [];
  for (const [name] of cases) {
    const result = actual.output[name];
    const engineX = result.engine.map(point => point?.[0]);
    const nativeX = result.native.map(point => point[0]);
    const expectedIndent = cases.find(([caseName]) => caseName === name)?.[1];
    if (result.computed !== expectedIndent || JSON.stringify(engineX) !== JSON.stringify(expectedX[name]) || JSON.stringify(engineX) !== JSON.stringify(nativeX)) {
      mismatches.push({ name, engine: result.engine, native: result.native, expected: expectedX[name] });
    }
  }
  if (JSON.stringify(actual.support) !== '[true,true,true,true,false,false]') mismatches.push({ support: actual.support });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} text-indent length, hanging and each-line match Chromium wrapping`);
  if (mismatches.length) {
    console.error(JSON.stringify(mismatches, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
