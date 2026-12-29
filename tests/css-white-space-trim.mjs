import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 420 } });
  await page.goto(`${base}/?vw=640&vh=420`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const make = (id, css, children) => {
      const element = d.createElement('div');
      element.setAttribute('data-white-space-trim', id);
      element.style.cssText = `position:fixed;left:-3000px;top:0;font:16px/20px Arial;${css}`;
      for (const child of children) element.appendChild(child);
      d.body.appendChild(element);
      return element;
    };
    const text = value => d.createTextNode(value);
    const before = d.createElement('span');
    before.style.cssText = 'white-space-trim:discard-before';
    before.appendChild(text('B'));
    make('before', '', [text('A   '), before]);
    const wrappedBefore = d.createElement('span'), nestedBefore = d.createElement('i');
    nestedBefore.style.cssText = 'white-space-trim:discard-before';
    nestedBefore.appendChild(text('B')); wrappedBefore.appendChild(nestedBefore);
    make('cross-before', '', [text('A   '), wrappedBefore]);
    const after = d.createElement('span');
    after.style.cssText = 'white-space-trim:discard-after';
    after.appendChild(text('A'));
    make('after', '', [after, text('   B')]);
    const wrappedAfter = d.createElement('span'), nestedAfter = d.createElement('i');
    nestedAfter.style.cssText = 'white-space-trim:discard-after';
    nestedAfter.appendChild(text('A')); wrappedAfter.appendChild(nestedAfter);
    make('cross-after', '', [wrappedAfter, text('   B')]);
    const inner = d.createElement('span');
    inner.style.cssText = 'white-space-trim:discard-inner';
    inner.appendChild(text('   C  D   '));
    make('inline-inner', '', [text('L'), inner, text('R')]);
    const pre = make('block-inner', 'white-space:pre;white-space-trim:discard-inner', [text('\n  X\n  Y\n  ')]);
    const shorthand = make('shorthand', 'white-space:preserve nowrap discard-after discard-before', [text(' Z ')]);
    const inheritedParent = d.createElement('div'), inheritedChild = d.createElement('span');
    inheritedParent.style.cssText = 'white-space-trim:discard-inner';
    inheritedParent.appendChild(inheritedChild); d.body.appendChild(inheritedParent);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const get = id => d.querySelector(`[data-white-space-trim="${id}"]`);
    const innerText = id => engine.scriptRuntime.evalScript(`JSON.stringify(document.querySelector('[data-white-space-trim="${id}"]').innerText)`);
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('white-space-trim','none'),
      CSS.supports('white-space-trim','discard-before discard-inner'),
      CSS.supports('white-space-trim','discard-before discard-before'),
      CSS.supports('white-space','preserve nowrap discard-inner discard-after'),
      CSS.supports('white-space','preserve nowrap discard-inner discard-inner')
    ])`));
    return {
      rendered: [innerText('before'), innerText('cross-before'), innerText('after'), innerText('cross-after'), innerText('inline-inner'), innerText('block-inner')],
      styles: [get('shorthand')._computedStyle.get('white-space'), get('shorthand')._computedStyle.get('white-space-trim'), inheritedChild._computedStyle.get('white-space-trim')],
      supports,
    };
  });
  const expected = {
    rendered: ['"AB"', '"AB"', '"AB"', '"AB"', '"LC DR"', '"  X\\n  Y"'],
    styles: ['preserve nowrap discard-before discard-after', 'discard-before discard-after', 'none'],
    supports: [true, true, false, true, false],
  };
  const mismatches = [];
  if (JSON.stringify(actual.rendered) !== JSON.stringify(expected.rendered)) mismatches.push({ rendered: actual.rendered, expected: expected.rendered });
  if (JSON.stringify(actual.styles) !== JSON.stringify(expected.styles)) mismatches.push({ styles: actual.styles, expected: expected.styles });
  if (JSON.stringify(actual.supports) !== JSON.stringify(expected.supports)) mismatches.push({ supports: actual.supports, expected: expected.supports });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} white-space-trim: grammar, shorthand, non-inheritance, inline edge trimming and preformatted block trimming`, JSON.stringify(mismatches.length ? mismatches : actual));
  if (mismatches.length) process.exitCode = 1;
} finally {
  await browser.close();
}
