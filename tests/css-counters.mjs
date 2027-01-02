import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  // The owned test explicitly admits its lazy guest runtime before CSSOM/geometry evaluation.
  await page.evaluate(async () => { if (!await window.__ENGINE__.ensureScriptRuntime()) throw new Error('Owned test JS runtime unavailable'); });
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
    const customValues = d.createElement('p');
    customValues.className = 'custom-counter-values';
    const reversedCounterRoot = d.createElement('section');
    reversedCounterRoot.className = 'reversed-counter-root';
    const reversedCounterItems = [];
    for (let i = 0; i < 3; i++) {
      const item = d.createElement('p');
      item.className = 'reversed-counter-item';
      reversedCounterRoot.appendChild(item);
      reversedCounterItems.push(item);
    }
    root.append(first, second, inner, quoted, customValues, reversedCounterRoot);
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

    const customCycleList = d.createElement('ol');
    customCycleList.className = 'custom-cycle-list';
    const cycleItems = [];
    for (let i = 0; i < 3; i++) {
      const item = d.createElement('li');
      item.textContent = 'ciclo';
      customCycleList.appendChild(item);
      cycleItems.push(item);
    }
    root.appendChild(customCycleList);

    const symbolicList = d.createElement('ol');
    symbolicList.className = 'custom-cycle-list-symbolic';
    const symbolicItems = [];
    for (let i = 0; i < 3; i++) {
      const item = d.createElement('li');
      symbolicList.appendChild(item);
      symbolicItems.push(item);
    }
    root.appendChild(symbolicList);

    const fixedList = d.createElement('ol');
    fixedList.className = 'custom-fixed-list';
    fixedList.setAttribute('start', '4');
    const fixedItems = [];
    for (let i = 0; i < 2; i++) {
      const item = d.createElement('li');
      fixedList.appendChild(item);
      fixedItems.push(item);
    }
    root.appendChild(fixedList);

    const generatedMarkerList = d.createElement('ol');
    generatedMarkerList.className = 'custom-generated-marker-list';
    const generatedMarkerItems = [];
    for (let i = 0; i < 2; i++) {
      const item = d.createElement('li');
      generatedMarkerList.appendChild(item);
      generatedMarkerItems.push(item);
    }
    root.appendChild(generatedMarkerList);

    const mediaList = d.createElement('ol');
    mediaList.className = 'media-counter-list';
    const mediaListItem = d.createElement('li');
    mediaList.appendChild(mediaListItem);
    root.appendChild(mediaList);

    const sheet = window.__auroraParseCSS(`
      @counter-style custom-cycle { system: cyclic; symbols: "◆" "◇"; prefix: "["; suffix: "]: "; }
      @counter-style custom-symbolic { system: symbolic; symbols: "★" "☆"; suffix: " "; }
      @counter-style custom-alpha { system: alphabetic; symbols: "a" "b" "c" "d" "e" "f" "g" "h" "i" "j" "k" "l" "m" "n" "o" "p" "q" "r" "s" "t" "u" "v" "w" "x" "y" "z"; }
      @counter-style custom-digits { system: numeric; symbols: "0" "1" "2" "3" "4" "5" "6" "7" "8" "9"; negative: "(" ")"; pad: 4 "0"; }
      @counter-style custom-additive { system: additive; additive-symbols: 10 "X", 5 "V", 1 "I"; }
      @counter-style custom-fixed { system: fixed 3; symbols: "A" "B"; fallback: upper-roman; prefix: "{"; suffix: "}"; }
      @counter-style custom-alpha-fallback { system: alphabetic; symbols: "a" "b"; fallback: decimal; }
      @media (min-width: 800px) { @counter-style media-counter { system: cyclic; symbols: "M"; suffix: " "; } }
      @media (max-width: 100px) { @counter-style media-counter { system: cyclic; symbols: "N"; suffix: " "; } }
      .counter-root { counter-reset: item 4 }
      .counter-root { quotes: "«" "»" "‹" "›" }
      .counter-root::before { content: "outer=" counter(item) }
      .counter-root::after { content: counter(item) }
      .counter-step { counter-increment: item 2 }
      .counter-step::before { content: counter(item, upper-roman) }
      .counter-set { counter-set: item 10 }
      .counter-inner { counter-reset: item 7 }
      .counter-inner::before { content: counters(item, ".") "|" counters(item, ".", custom-alpha) }
      .counter-inner::after { content: "|" counter(item) }
      .counter-quotes::before { content: open-quote "hola " open-quote "adentro" close-quote close-quote }
      .counter-list-item::marker { content: counter(item) "/" counter(list-item) }
      .custom-counter-values { counter-reset: custom -24 additive 14 alpha 27 zero 0 }
      .custom-counter-values::before { content: counter(custom, custom-digits) "|" counter(additive, custom-additive) "|" counter(alpha, custom-alpha) "|" counter(zero, custom-alpha-fallback) }
      .reversed-counter-root { counter-reset: reversed(step) }
      .reversed-counter-root > .reversed-counter-item { counter-increment: step -1 }
      .reversed-counter-root::before, .reversed-counter-item::before { content: counter(step) }
      .custom-cycle-list { list-style-type: custom-cycle }
      .custom-cycle-list-symbolic { list-style-type: custom-symbolic }
      .custom-fixed-list { list-style: custom-fixed inside }
      .custom-generated-marker-list li::marker { content: counter(list-item, custom-alpha) " " }
      .media-counter-list { list-style-type: media-counter }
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
      CSS.supports('quotes','"a" "b" "c"'),
      CSS.supports('list-style-type','brand-index'),
      CSS.supports('list-style','brand-index inside'),
      CSS.supports('list-style-type','inherit'),
      CSS.supports('counter-reset','reversed(chapter)'),
      CSS.supports('counter-reset','reversed(chapter) -2'),
      CSS.supports('counter-increment','reversed(chapter)')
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
      customValues: customValues._pseudoBefore?.textContent,
      reversedCounter: [reversedCounterRoot._pseudoBefore?.textContent,
        ...reversedCounterItems.map(item => item._pseudoBefore?.textContent)],
      customCycle: cycleItems.map(item => item._primaryBox?.listMarker?.text),
      customSymbolic: symbolicItems.map(item => item._primaryBox?.listMarker?.text),
      customFixed: fixedItems.map(item => item._primaryBox?.listMarker?.text),
      generatedMarkers: generatedMarkerItems.map(item => item._primaryBox?.listMarker?.text),
      mediaMarker: mediaListItem._primaryBox?.listMarker?.text,
      supports,
    };
    engine.styleSheets.pop();
    root.remove(); list.remove(); customCycleList.remove(); symbolicList.remove(); fixedList.remove(); generatedMarkerList.remove(); mediaList.remove();
    engine.invalidate('style'); engine.flushLayout();
    return result;
  });

  const ok = actual.outer === 'outer=4' && actual.first === 'VI' && actual.second === 'X' &&
    actual.inner === '10.7|j.g' && actual.innerChild === 'IX' && actual.innerAfter === '|9' &&
    actual.outerAfter === '10' && actual.quoted === '«hola ‹adentro›»' &&
    JSON.stringify(actual.reversedList) === '["10/5","10/4","10/3"]' &&
    actual.customValues === '(0024)|XIIII|aa|0' &&
    JSON.stringify(actual.customCycle) === '["[◆]: ","[◇]: ","[◆]: "]' &&
    JSON.stringify(actual.customSymbolic) === '["★ ","☆ ","★★ "]' &&
    JSON.stringify(actual.customFixed) === '["{B}","{V}"]' &&
    JSON.stringify(actual.generatedMarkers) === '["a ","b "]' &&
    actual.mediaMarker === 'M ' &&
    JSON.stringify(actual.reversedCounter) === '["3","2","1","0"]' &&
    actual.supports === '[true,true,false,true,true,true,true,false,true,true,true,true,true,false]';
  console.log(`${ok ? 'PASS' : 'FAIL'} CSS counters, scopes anidados y contenido generado`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
