import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 420 } });
  await page.goto(`${base}/?vw=640&vh=420`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
  const cases = [
    { id: 'collapse', declaration: 'white-space-collapse:collapse;text-wrap-mode:wrap' },
    { id: 'form-feed-word-advance', declaration: 'white-space-collapse:collapse;text-wrap-mode:wrap', text: 'F G H I\fK' },
    { id: 'preserve-wrap', declaration: 'white-space-collapse:preserve;text-wrap-mode:wrap' },
    { id: 'preserve-nowrap', declaration: 'white-space-collapse:preserve;text-wrap-mode:nowrap' },
    { id: 'preserve-breaks', declaration: 'white-space-collapse:preserve-breaks;text-wrap-mode:wrap' },
    { id: 'break-spaces', declaration: 'white-space-collapse:break-spaces;text-wrap-mode:wrap' },
    { id: 'shorthand-pre', declaration: 'white-space:pre' },
    { id: 'shorthand-pre-wrap', declaration: 'white-space:pre-wrap' },
    { id: 'shorthand-pre-line', declaration: 'white-space:pre-line' },
    { id: 'longhand-overrides-shorthand', declaration: 'white-space:pre;white-space-collapse:collapse;text-wrap-mode:wrap' },
    { id: 'modern-preserve-nowrap', declaration: 'white-space:preserve nowrap' },
    { id: 'modern-wrap-only', declaration: 'white-space:wrap' },
    { id: 'modern-collapse-only', declaration: 'white-space:collapse' },
    { id: 'modern-preserve-breaks-only', declaration: 'white-space:preserve-breaks' },
    { id: 'modern-collapse-wrap', declaration: 'white-space:collapse wrap' },
    { id: 'modern-order-reversed', declaration: 'white-space:wrap preserve' },
    { id: 'modern-preserve-breaks-nowrap', declaration: 'white-space:preserve-breaks nowrap' },
    { id: 'modern-break-spaces-nowrap', declaration: 'white-space:break-spaces nowrap' },
    { id: 'spec-preserve-spaces-longhand', declaration: 'white-space-collapse:preserve-spaces;text-wrap-mode:wrap', specOnly: true, referenceDeclaration: 'white-space:pre-wrap', expectedCollapse: 'preserve-spaces', expectedWhiteSpace: 'preserve-spaces', expectedWrapMode: 'wrap' },
    { id: 'spec-preserve-spaces-shorthand', declaration: 'white-space:preserve-spaces nowrap', specOnly: true, referenceDeclaration: 'white-space:pre', expectedCollapse: 'preserve-spaces', expectedWhiteSpace: 'preserve-spaces nowrap', expectedWrapMode: 'nowrap' },
    { id: 'spec-discard-longhand', declaration: 'white-space-collapse:discard;text-wrap-mode:wrap', specOnly: true, referenceDeclaration: 'white-space:normal', expectedCollapse: 'discard', expectedWhiteSpace: 'discard', expectedWrapMode: 'wrap' },
    { id: 'spec-discard-shorthand', declaration: 'white-space:discard', specOnly: true, referenceDeclaration: 'white-space:normal', expectedCollapse: 'discard', expectedWhiteSpace: 'discard', expectedWrapMode: 'wrap' },
  ];
  const cascadeCases = [
    { id: 'inherit-legacy', parent: 'white-space:pre-wrap', child: '' },
    { id: 'inherit-modern', parent: 'white-space:preserve-breaks nowrap', child: '' },
    { id: 'longhand-overrides-inherited', parent: 'white-space:pre', child: 'white-space-collapse:collapse' },
    { id: 'shorthand-resets-inherited-mode', parent: 'text-wrap-mode:nowrap', child: 'white-space:preserve' },
    { id: 'shorthand-initial', parent: 'white-space:pre', child: 'white-space:initial' },
    { id: 'shorthand-inherit', parent: 'white-space:break-spaces nowrap', child: 'white-space:inherit' },
    { id: 'longhand-initial', parent: 'white-space:pre', child: 'white-space-collapse:initial' },
  ];
  const text = 'A       B C D E F G H I J\r\n C    D E F G H I\fK';
  for (const test of cases.filter(test => test.specOnly)) {
    let referenceText = '', referenceSourceIndices = [];
    for (let index = 0; index < text.length;) {
      const character = text[index];
      if (test.expectedCollapse === 'preserve-spaces' && character === '\r' && text[index + 1] === '\n') {
        referenceText += ' '; referenceSourceIndices.push(index); index += 2; continue;
      }
      if (test.expectedCollapse === 'preserve-spaces' && character === '\n') {
        referenceText += ' '; referenceSourceIndices.push(index); index++; continue;
      }
      if (test.expectedCollapse === 'discard' && /[ \t\n\r]/.test(character)) { index++; continue; }
      referenceText += character; referenceSourceIndices.push(index); index++;
    }
    test.referenceText = referenceText;
    test.referenceSourceIndices = referenceSourceIndices;
    test.expectedComputedStyle = JSON.stringify({
      whiteSpace: test.expectedWhiteSpace,
      collapse: test.expectedCollapse,
      collapseValue: test.expectedCollapse,
      wrapMode: test.expectedWrapMode,
      enumerated: true,
    });
  }
  const actual = await page.evaluate(({ cases, cascadeCases, text }) => {
    const engine = window.__ENGINE__, d = engine.document;
    for (const test of cases) {
      const block = d.createElement('div');
      block.setAttribute('data-white-space-test', test.id);
      block.style.cssText = `position:fixed;left:20px;top:20px;width:68px;font:16px/20px Arial;${test.declaration}`;
      block.appendChild(d.createTextNode(test.text ?? text));
      d.body.appendChild(block);
      const innerTextProbe = d.createElement('div');
      innerTextProbe.setAttribute('data-white-space-innertext', test.id);
      innerTextProbe.style.cssText = `position:fixed;left:-2000px;top:0;width:1000px;font:16px/20px Arial;${test.declaration}`;
      innerTextProbe.appendChild(d.createTextNode(test.text ?? text));
      d.body.appendChild(innerTextProbe);
    }
    for (const test of cascadeCases) {
      const parent = d.createElement('div'), child = d.createElement('div');
      parent.setAttribute('data-white-space-cascade', test.id);
      parent.style.cssText = `position:fixed;left:-3000px;${test.parent}`;
      child.style.cssText = test.child;
      parent.appendChild(child); d.body.appendChild(parent);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('white-space-collapse', 'collapse'),
      CSS.supports('white-space-collapse', 'preserve'),
      CSS.supports('white-space-collapse', 'preserve-breaks'),
      CSS.supports('white-space-collapse', 'break-spaces'),
      CSS.supports('white-space-collapse', 'preserve-spaces'),
      CSS.supports('white-space-collapse', 'discard'),
      CSS.supports('white-space', 'preserve nowrap'),
      CSS.supports('white-space', 'wrap preserve'),
      CSS.supports('white-space', 'wrap'),
      CSS.supports('white-space', 'collapse'),
      CSS.supports('white-space', 'preserve-spaces wrap'),
      CSS.supports('white-space', 'discard'),
      CSS.supports('white-space', 'normal nowrap')
    ])`);
    return { support, cases: cases.map(test => {
      const block = [...d.body.children].find(node => node.getAttribute('data-white-space-test') === test.id);
      const box = block._primaryBox;
      const sourceText = test.text ?? text;
      return {
        id: test.id,
        sourceText,
        whiteSpace: block._computedStyle.get('white-space'),
        collapse: block._computedStyle.get('white-space-collapse'),
        wrapMode: block._computedStyle.get('text-wrap-mode'),
        innerText: engine.scriptRuntime.evalScript(`JSON.stringify(document.querySelector('[data-white-space-innertext=${JSON.stringify(test.id)}]').innerText)`),
        computedStyle: engine.scriptRuntime.evalScript(`JSON.stringify((()=>{const style=getComputedStyle(document.querySelector('[data-white-space-test=${JSON.stringify(test.id)}]'));let enumerated=false;for(let i=0;i<style.length;i++)if(style.item(i)==='white-space-collapse')enumerated=true;return {whiteSpace:style.whiteSpace,collapse:style.whiteSpaceCollapse,collapseValue:style.getPropertyValue('white-space-collapse'),wrapMode:style.textWrapMode,enumerated}})())`),
        mode: engine.layoutEngine.whiteSpaceMode(block._computedStyle),
        lines: box.lineInfos.map(line => [line.y, line.x, line.width]),
        lineItems: box.lines.map(line => line.items.map(item => ({
          text: item.fragment?.text ?? '', width: item.width, spaceBefore: item._spaceBefore,
          wordText: item.word?.text, wordWidth: item.word?.width, wordSpaceBefore: item.word?.spaceBefore,
        }))),
        characters: box.lines.flatMap((line, lineIndex) => line.items.flatMap(item => {
          const fragment = item.fragment;
          if (!fragment?.sourceMap) return [];
          return [...fragment.text].flatMap((character, characterIndex) => {
            const sourceIndex = fragment.sourceMap[characterIndex];
            return sourceIndex !== undefined && /\S/.test(sourceText[sourceIndex]) ? [[sourceIndex, lineIndex]] : [];
          });
        })),
      };
    }), cascade: cascadeCases.map(test => {
      const parent = [...d.body.children].find(node => node.getAttribute('data-white-space-cascade') === test.id);
      const computed = parent?.firstChild?._computedStyle;
      return { id: test.id, whiteSpace: computed?.get('white-space'), collapse: computed?.get('white-space-collapse'), wrapMode: computed?.get('text-wrap-mode') };
    }) };
  }, { cases, cascadeCases, text });
  const reference = await browser.newPage({ viewport: { width: 640, height: 420 } });
  await reference.goto('about:blank');
  await reference.evaluate(({ cases, cascadeCases, text }) => {
    document.open(); document.write('<!doctype html><style>html,body{margin:0}</style>'); document.close();
    for (const test of cases) {
      const block = document.createElement('div');
      block.dataset.whiteSpaceTest = test.id;
      block.style.cssText = `position:fixed;left:20px;top:20px;width:68px;font:16px/20px Arial;${test.referenceDeclaration ?? test.declaration}`;
      block.appendChild(document.createTextNode(test.text ?? test.referenceText ?? text));
      document.body.appendChild(block);
      const innerTextProbe = document.createElement('div');
      innerTextProbe.dataset.whiteSpaceInnertext = test.id;
      innerTextProbe.style.cssText = `position:fixed;left:-2000px;top:0;width:1000px;font:16px/20px Arial;${test.referenceDeclaration ?? test.declaration}`;
      innerTextProbe.appendChild(document.createTextNode(test.text ?? test.referenceText ?? text));
      document.body.appendChild(innerTextProbe);
    }
    for (const test of cascadeCases) {
      const parent = document.createElement('div'), child = document.createElement('div');
      parent.dataset.whiteSpaceCascade = test.id;
      parent.style.cssText = `position:fixed;left:-3000px;${test.parent}`;
      child.style.cssText = test.child;
      parent.appendChild(child); document.body.appendChild(parent);
    }
  }, { cases, cascadeCases, text });
  const expected = await reference.evaluate(({ cases, cascadeCases, text }) => {
    const support = JSON.stringify([
      CSS.supports('white-space-collapse', 'collapse'),
      CSS.supports('white-space-collapse', 'preserve'),
      CSS.supports('white-space-collapse', 'preserve-breaks'),
      CSS.supports('white-space-collapse', 'break-spaces'),
      CSS.supports('white-space-collapse', 'preserve-spaces'),
      CSS.supports('white-space-collapse', 'discard'),
      CSS.supports('white-space', 'preserve nowrap'),
      CSS.supports('white-space', 'wrap preserve'),
      CSS.supports('white-space', 'wrap'),
      CSS.supports('white-space', 'collapse'),
      CSS.supports('white-space', 'preserve-spaces wrap'),
      CSS.supports('white-space', 'discard'),
      CSS.supports('white-space', 'normal nowrap')
    ]);
    const results = [...document.querySelectorAll('[data-white-space-test]')].map(block => {
      const textNode = block.firstChild;
      const range = document.createRange(); range.selectNodeContents(block);
      const rects = [...range.getClientRects()];
      const lineYs = [...new Set(rects.map(rect => rect.y))];
      const characters = [];
      for (let index = 0; index < textNode.length; index++) {
        if (!/\S/.test(textNode.data[index])) continue;
        range.setStart(textNode, index); range.setEnd(textNode, index + 1);
        const rect = range.getBoundingClientRect();
        if (rect.height > 0) characters.push([cases.find(test => test.id === block.dataset.whiteSpaceTest)?.referenceSourceIndices?.[index] ?? index, lineYs.indexOf(rect.y)]);
      }
      return {
        id: block.dataset.whiteSpaceTest,
        sourceText: textNode.data,
        whiteSpace: cases.find(test => test.id === block.dataset.whiteSpaceTest)?.expectedWhiteSpace ?? getComputedStyle(block).whiteSpace,
        collapse: cases.find(test => test.id === block.dataset.whiteSpaceTest)?.expectedCollapse ?? getComputedStyle(block).whiteSpaceCollapse,
        wrapMode: cases.find(test => test.id === block.dataset.whiteSpaceTest)?.expectedWrapMode ?? getComputedStyle(block).textWrapMode,
        innerText: JSON.stringify(document.querySelector(`[data-white-space-innertext="${block.dataset.whiteSpaceTest}"]`).innerText),
        computedStyle: cases.find(test => test.id === block.dataset.whiteSpaceTest)?.expectedComputedStyle ?? JSON.stringify((() => {
          const style = getComputedStyle(block);
          return { whiteSpace: style.whiteSpace, collapse: style.whiteSpaceCollapse,
            collapseValue: style.getPropertyValue('white-space-collapse'), wrapMode: style.textWrapMode,
            enumerated: Array.from({ length: style.length }, (_, index) => style.item(index)).includes('white-space-collapse') };
        })()),
        lines: lineYs.map(y => {
          const fragments = rects.filter(rect => rect.y === y);
          const left = Math.min(...fragments.map(rect => rect.x));
          const right = Math.max(...fragments.map(rect => rect.right));
          return [y, left, right - left];
        }),
        characters,
      };
    });
    const cascade = cascadeCases.map(test => {
      const parent = document.querySelector(`[data-white-space-cascade="${test.id}"]`);
      const computed = parent && getComputedStyle(parent.firstChild);
      return { id: test.id, whiteSpace: computed?.whiteSpace, collapse: computed?.whiteSpaceCollapse, wrapMode: computed?.textWrapMode };
    });
    return { support, cases: results, cascade };
  }, { cases, cascadeCases, text });
  const byId = new Map(expected.cases.map(test => [test.id, test]));
  const mismatches = actual.cases.flatMap(test => {
    const native = byId.get(test.id);
    if (!native || test.whiteSpace !== native.whiteSpace || test.collapse !== native.collapse ||
        test.wrapMode !== native.wrapMode || test.innerText !== native.innerText ||
        test.computedStyle !== native.computedStyle || test.lines.length !== native.lines.length) {
      return [{ id: test.id,
        engine: { whiteSpace: test.whiteSpace, collapse: test.collapse, wrapMode: test.wrapMode, innerText: test.innerText, computedStyle: test.computedStyle, lines: test.lines,
          lineText: test.lines.map((_, line) => test.characters.filter(([, index]) => index === line).map(([index]) => test.sourceText[index]).join('')),
          lineItems: test.lineItems },
        chromium: native && { whiteSpace: native.whiteSpace, collapse: native.collapse, wrapMode: native.wrapMode, innerText: native.innerText, computedStyle: native.computedStyle, lines: native.lines,
          lineText: native.lines.map((_, line) => native.characters.filter(([, index]) => index === line).map(([index]) => test.sourceText[index]).join('')) } }];
    }
    const engineCharacters = new Map(test.characters);
    const nativeCharacters = new Map(native.characters);
    return [...new Set([...engineCharacters.keys(), ...nativeCharacters.keys()])].flatMap(index =>
      engineCharacters.get(index) !== nativeCharacters.get(index)
        ? [{ id: test.id, character: test.sourceText[index], sourceIndex: index,
            engineLine: engineCharacters.get(index), chromiumLine: nativeCharacters.get(index) }]
        : []);
  });
  const nativeCascade = new Map(expected.cascade.map(test => [test.id, test]));
  for (const test of actual.cascade) {
    const native = nativeCascade.get(test.id);
    if (!native || test.whiteSpace !== native.whiteSpace || test.collapse !== native.collapse || test.wrapMode !== native.wrapMode) {
      mismatches.push({ cascade: test.id, engine: test, chromium: native });
    }
  }
  const nativeSupport = JSON.parse(expected.support), implementedSupport = JSON.parse(actual.support);
  const specOnlySupport = new Set([4, 5, 10, 11]);
  const expectedEngineSupport = nativeSupport.map((supported, index) => specOnlySupport.has(index) ? true : supported);
  if (JSON.stringify(implementedSupport) !== JSON.stringify(expectedEngineSupport)) {
    mismatches.push({ support: implementedSupport, expectedEngine: expectedEngineSupport, chromium: nativeSupport });
  }
  const extentDifferences = actual.cases.flatMap(test => {
    const native = byId.get(test.id);
    return test.lines.flatMap((line, index) => {
      const chromiumWidth = native?.lines[index]?.[2] ?? line[2];
      return Math.abs(line[2] - chromiumWidth) > 0.5
        ? [{ id: test.id, line: index, engine: line[2], chromium: chromiumWidth, delta: line[2] - chromiumWidth }]
        : [];
    });
  });
  console.log(`${mismatches.length ? 'FAIL' : 'PASS'} white-space-collapse and modern white-space shorthand: ${actual.cases.length} text + ${actual.cascade.length} cascade cases including an isolated form-feed word-advance check; Chromium values match natively and CSS Text 4 draft values match equivalent references; computed-style API, inheritance, innerText and character line breaks pass; ${extentDifferences.length} Range extent vs inline advance readings differ by >0.5px`);
  if (extentDifferences.length) {
    const maxDelta = Math.max(...extentDifferences.map(item => Math.abs(item.delta)));
    console.log(`hanging-space/font measurement diagnostic: maximum difference ${maxDelta.toFixed(2)}px (not a line-break assertion)`);
  }
  if (mismatches.length) { console.error(JSON.stringify({ mismatches }, null, 2)); process.exitCode = 1; }
} finally {
  await browser.close();
}
