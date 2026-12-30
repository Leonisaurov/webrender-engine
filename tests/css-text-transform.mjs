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
    const element = (id, style, value) => {
      const el = d.createElement('div');
      el.setAttribute('data-transform-test', id);
      el.style.cssText = `position:fixed;left:-3000px;top:0;font:24px/30px Arial;${style}`;
      el.appendChild(d.createTextNode(value)); d.body.appendChild(el);
      return el;
    };
    const fullWidth = element('full-width', 'text-transform:full-width', 'A9!¢ｶ');
    const fullWidthRef = element('full-width-ref', 'text-transform:none', 'Ａ９！￠カ');
    const fullKana = element('full-kana', 'text-transform:full-size-kana', 'ぁゕっゃヵㇰｧ');
    const fullKanaRef = element('full-kana-ref', 'text-transform:none', 'あかつやカクｱ');
    const combined = element('combined', 'text-transform:full-width full-size-kana', 'ｧ');
    const combinedRef = element('combined-ref', 'text-transform:none', 'ア');
    const mathHost = d.createElement('div');
    mathHost.setAttribute('data-transform-test', 'math-host');
    mathHost.style.cssText = 'position:fixed;left:-3000px;top:0;font:24px/30px Arial'; d.body.appendChild(mathHost);
    const math = d.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
    const single = d.createElementNS('http://www.w3.org/1998/Math/MathML', 'mi');
    const word = d.createElementNS('http://www.w3.org/1998/Math/MathML', 'mi');
    const normal = d.createElementNS('http://www.w3.org/1998/Math/MathML', 'mi');
    single.appendChild(d.createTextNode('c')); word.appendChild(d.createTextNode('cos'));
    normal.setAttribute('mathvariant', 'normal'); normal.appendChild(d.createTextNode('c'));
    math.appendChild(single); math.appendChild(word); math.appendChild(normal); mathHost.appendChild(math);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const rendered = el => el._primaryBox.fragments.map(fragment => fragment.text).join('');
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-transform','full-width'),
      CSS.supports('text-transform','full-size-kana'),
      CSS.supports('text-transform','uppercase full-width full-size-kana'),
      CSS.supports('text-transform','math-auto'),
      CSS.supports('text-transform','math-auto full-width'),
      CSS.supports('text-transform','uppercase lowercase'),
      CSS.supports('text-transform','full-width full-width')
    ])`));
    return {
      rendered: [rendered(fullWidth), rendered(fullWidthRef), rendered(fullKana), rendered(fullKanaRef), rendered(combined), rendered(combinedRef),
        mathHost._primaryBox.fragments.map(fragment => fragment.text).join('')],
      mathStyles: [single._computedStyle.get('text-transform'), word._computedStyle.get('text-transform'), normal._computedStyle.get('text-transform')],
      mathSourceMap: mathHost._primaryBox.fragments.filter(fragment => fragment.text === '𝑐').map(fragment => [fragment.text, fragment.sourceMap, fragment.sourceMapEnd]),
      supports,
    };
  });
  const expected = {
    rendered: ['Ａ９！￠カ', 'Ａ９！￠カ', 'あかつやカクｱ', 'あかつやカクｱ', 'ア', 'ア', '𝑐cosc'],
    mathStyles: ['math-auto', 'math-auto', 'none'],
    supports: [true, true, true, true, false, false, false],
  };
  const mismatches = [];
  if (JSON.stringify(actual.rendered) !== JSON.stringify(expected.rendered)) mismatches.push({ rendered: actual.rendered, expected: expected.rendered });
  if (JSON.stringify(actual.mathStyles) !== JSON.stringify(expected.mathStyles)) mismatches.push({ mathStyles: actual.mathStyles, expected: expected.mathStyles });
  if (JSON.stringify(actual.supports) !== JSON.stringify(expected.supports)) mismatches.push({ supports: actual.supports, expected: expected.supports });
  const map = actual.mathSourceMap[0];
  if (JSON.stringify(map) !== JSON.stringify(['𝑐', [0, 0], [1, 1]])) mismatches.push({ mathSourceMap: actual.mathSourceMap });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} text-transform: CSS Text 4 full-width/full-size-kana, MathML math-auto, computed style, supports and source offsets`, JSON.stringify(mismatches.length ? mismatches : actual));
  if (mismatches.length) process.exitCode = 1;
} finally {
  await browser.close();
}
