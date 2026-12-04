import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const root = d.createElement('div');
    root.className = 'counter-root';
    const first = d.createElement('p');
    first.className = 'counter-step';
    const second = d.createElement('p');
    second.className = 'counter-step counter-set';
    const inner = d.createElement('section');
    inner.className = 'counter-inner';
    const innerChild = d.createElement('p');
    innerChild.className = 'counter-step';
    inner.appendChild(innerChild);
    const quoted = d.createElement('p');
    quoted.className = 'counter-quotes';
    root.append(first, second, inner, quoted);
    d.body.appendChild(root);

    const list = d.createElement('ol');
    list.setAttribute('reversed', '');
    list.setAttribute('start', '5');
    const listItems = [];
    for (let i = 0; i < 3; i++) {
      const item = d.createElement('li');
      item.className = 'counter-list-item';
      list.appendChild(item);
      listItems.push(item);
    }
    root.appendChild(list);

    const sheet = window.__auroraParseCSS(`
      .counter-root { counter-reset: item 4 }
      .counter-root { quotes: "«" "»" "‹" "›" }
      .counter-root::before { content: "outer=" counter(item) }
      .counter-root::after { content: counter(item) }
      .counter-step { counter-increment: item 2 }
      .counter-step::before { content: counter(item, upper-roman) }
      .counter-set { counter-set: item 10 }
      .counter-inner { counter-reset: item 7 }
      .counter-inner::before { content: counters(item, ".") }
      .counter-inner::after { content: "|" counter(item) }
      .counter-quotes::before { content: open-quote "hola " open-quote "adentro" close-quote close-quote }
      .counter-list-item::marker { content: counter(item) "/" counter(list-item) }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.flushLayout();
    const supports = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('counter-reset','chapter 2 local -1'),
      CSS.supports('counter-reset','none'),
      CSS.supports('counter-reset','chapter 1.5'),
      CSS.supports('counter-increment','chapter -2'),
      CSS.supports('counter-set','chapter 10'),
      CSS.supports('quotes','auto'),
      CSS.supports('quotes','"«" "»"'),
      CSS.supports('quotes','"a" "b" "c"')
    ])`);
    const result = {
      outer: root._pseudoBefore?.textContent,
      first: first._pseudoBefore?.textContent,
      second: second._pseudoBefore?.textContent,
      inner: inner._pseudoBefore?.textContent,
      innerChild: innerChild._pseudoBefore?.textContent,
      innerAfter: inner._pseudoAfter?.textContent,
      outerAfter: root._pseudoAfter?.textContent,
      quoted: quoted._pseudoBefore?.textContent,
      reversedList: listItems.map(item => item._primaryBox?.listMarker?.text),
      supports,
    };
    engine.styleSheets.pop();
    root.remove(); list.remove();
    engine.invalidate('style'); engine.flushLayout();
    return result;
  });

  const ok = actual.outer === 'outer=4' && actual.first === 'VI' && actual.second === 'X' &&
    actual.inner === '10.7' && actual.innerChild === 'IX' && actual.innerAfter === '|9' &&
    actual.outerAfter === '10' && actual.quoted === '«hola ‹adentro›»' &&
    JSON.stringify(actual.reversedList) === '["10/5","10/4","10/3"]' &&
    actual.supports === '[true,true,false,true,true,true,true,false]';
  console.log(`${ok ? 'PASS' : 'FAIL'} CSS counters, scopes anidados y contenido generado`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
