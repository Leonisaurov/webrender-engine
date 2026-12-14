import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const nativeMetrics = document.createElement('canvas').getContext('2d');
    nativeMetrics.font = '16px serif';
    const cjkLineText = '漢字仮';
    const cjkLineWidth = nativeMetrics.measureText(cjkLineText).width;
    const cjkNextGlyphWidth = nativeMetrics.measureText('名').width;
    const cjkWidth = cjkLineWidth + Math.min(12, cjkNextGlyphWidth * 0.8);
    const cjkGlyphWidth = Math.min(...Array.from(cjkLineText, glyph => nativeMetrics.measureText(glyph).width));
    const make = (id, css, text) => {
      const element = d.createElement('div');
      element.id = id;
      element.style.cssText = `position:fixed;left:20px;top:20px;width:160px;font:16px/24px monospace;text-align:justify;text-align-last:justify;${css}`;
      element.appendChild(d.createTextNode(text));
      d.body.appendChild(element);
      return element;
    };
    const interWord = make('justify-inter-word', 'text-justify:inter-word', 'one two');
    const none = make('justify-none', 'text-justify:none', 'one two');
    const inherited = d.createElement('span');
    inherited.textContent = 'inherit';
    interWord.appendChild(inherited);
    const interCharacter = make('justify-inter-character', `text-justify:inter-character;width:${cjkWidth}px;font-family:serif`, '漢字仮名交じり文');
    const automaticCjk = make('justify-auto-cjk', `text-justify:auto;width:${cjkWidth}px;font-family:serif`, '漢字仮名交じり文');
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-justify','auto'), CSS.supports('text-justify','none'),
      CSS.supports('text-justify','inter-word'), CSS.supports('text-justify','inter-character'),
      CSS.supports('text-justify','distribute')
    ])`));
    const snapshot = element => ({
      computed: element._computedStyle.get('text-justify'),
      textAlign: element._computedStyle.get('text-align'),
      textAlignLast: element._computedStyle.get('text-align-last'),
      width: element._primaryBox?.lineInfos?.[0]?.width ?? null,
      fragments: element._primaryBox?.fragments?.map(fragment => [fragment.text, fragment.x, fragment.lineIndex]) ?? [],
    });
    return {
      support,
      interWord: snapshot(interWord),
      none: snapshot(none),
      inherited: inherited._computedStyle.get('text-justify'),
      interCharacter: snapshot(interCharacter),
      automaticCjk: snapshot(automaticCjk),
      cjkWidth,
      cjkGlyphWidth,
    };
  });
  const charLine = actual.interCharacter.fragments.filter(([, , line]) => line === 0);
  const charDeltas = charLine.slice(1).map(([, x], index) => x - charLine[index][1]);
  const autoLine = actual.automaticCjk.fragments.filter(([, , line]) => line === 0);
  const autoDeltas = autoLine.slice(1).map(([, x], index) => x - autoLine[index][1]);
  const ok = JSON.stringify(actual.support) === '[true,true,true,true,false]' &&
    actual.interWord.computed === 'inter-word' && actual.interWord.width === 160 &&
    actual.none.computed === 'none' && actual.none.width < 159 &&
    actual.inherited === 'inter-word' && actual.interCharacter.computed === 'inter-character' &&
    Math.abs(actual.interCharacter.width - actual.cjkWidth) < 0.1 && actual.interCharacter.textAlignLast === 'justify' &&
    charLine.length === 3 && charDeltas.every(delta => delta > actual.cjkGlyphWidth + 1.5) &&
    Math.abs(actual.automaticCjk.width - actual.cjkWidth) < 0.1 && actual.automaticCjk.textAlignLast === 'justify' &&
    autoLine.length === 3 && autoDeltas.every(delta => delta > actual.cjkGlyphWidth + 1.5);
  console.log(`${ok ? 'PASS' : 'FAIL'} text-justify grammar, inheritance, word spacing and character spacing`);
  if (!ok) {
    console.error(JSON.stringify({ actual, charDeltas, autoDeltas }, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
