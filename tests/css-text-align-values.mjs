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
    const make = (id, css, parent = d.body) => {
      const element = d.createElement('div');
      element.setAttribute('data-align-case', id);
      element.style.cssText = `position:fixed;left:20px;top:20px;width:160px;margin:0;font:16px/24px monospace;${css}`;
      element.appendChild(d.createTextNode('one two'));
      parent.appendChild(element);
      return element;
    };
    const justifyAll = make('justify-all', 'text-align:justify-all');
    const reference = make('reference', 'text-align:justify;text-align-last:justify');
    const override = make('override', 'text-align:justify-all;text-align-last:left');
    const reset = make('reset', 'text-align-last:justify;text-align:left');
    const rtlParent = d.createElement('div');
    rtlParent.style.cssText = 'direction:rtl;text-align:center';
    const matchParent = make('match-parent', 'direction:ltr;text-align:match-parent', rtlParent);
    d.body.appendChild(rtlParent);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const read = element => ({
      align: element._computedStyle.get('text-align'),
      last: element._computedStyle.get('text-align-last'),
      lineWidth: element._primaryBox?.lineInfos?.[0]?.width ?? null,
      fragmentX: element._primaryBox?.fragments?.map(fragment => fragment.x) ?? [],
    });
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-align','match-parent'), CSS.supports('text-align','justify-all'),
      CSS.supports('text-align','justify-everything')
    ])`));
    return {
      justifyAll: read(justifyAll), reference: read(reference), override: read(override),
      reset: read(reset), matchParent: read(matchParent), support,
    };
  });
  const ok = JSON.stringify(actual.support) === '[true,true,false]' &&
    actual.justifyAll.align === 'justify-all' && actual.justifyAll.last === 'justify' &&
    actual.justifyAll.lineWidth === 160 && actual.reference.lineWidth === 160 &&
    JSON.stringify(actual.justifyAll.fragmentX) === JSON.stringify(actual.reference.fragmentX) &&
    actual.override.last === 'left' && actual.override.lineWidth < 159 &&
    actual.reset.last === 'auto' && actual.matchParent.align === 'center';
  console.log(`${ok ? 'PASS' : 'FAIL'} text-align match-parent, justify-all and shorthand resets`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
