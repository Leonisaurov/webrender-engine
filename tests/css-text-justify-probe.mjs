import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  await page.goto(`${baseUrl}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true);
  await page.evaluate(() => {
    // Aurora's guest DOM is virtual and is not exposed through Chromium's CDP DOM
    // domain. Keep a native text sample beside the canvas so CDP reports the
    // platform fallback Chromium resolves for the exact same CJK string.
    const sample = document.createElement('span');
    sample.id = 'justify-platform-font-sample';
    sample.textContent = '漢字仮名交じり文';
    sample.style.cssText = 'position:fixed;left:-10000px;top:0;font:16px/24px serif';
    document.body.appendChild(sample);
  });
  const boxes = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const result = {};
    for (const mode of ['inter-character', 'auto']) {
      const element = engine.document.createElement('div');
      element.id = `justify-probe-${mode}`;
      element.style.cssText = `position:fixed;left:20px;top:20px;width:60px;font:16px/24px serif;text-align:justify;text-align-last:justify;text-justify:${mode}`;
      element.textContent = '漢字仮名交じり文';
      engine.document.body.appendChild(element);
      engine.invalidate('style');
      engine.computeAllStyles();
      engine.layoutDocument();
      const style = element._computedStyle;
      const box = element._primaryBox;
      result[mode] = {
        computed: {
          fontFamily: style.fontFamilyList.join(', '), fontSize: style.fontSizePx,
          textAlign: style.textAlign, textAlignLast: style.get('text-align-last'),
          textJustify: style.get('text-justify'), width: style.get('width'),
        },
        geometry: {
          x: box.x, width: box.width, contentX: box.contentX, contentW: box.contentW,
          lineInfos: box.lineInfos.map(line => ({ x: line.x, width: line.width })),
          fragments: box.fragments.map(fragment => ({ text: fragment.text, x: fragment.x, width: fragment.width, line: fragment.lineIndex })),
          lines: box.lines.map(line => line.items.map(item => ({
            x: item.x, width: item.width, text: item.fragment?.text ?? '',
            justifyLetterSpacing: item.fragment?.style?.letterSpacingPx ?? null,
          }))),
        },
      };
    }
    return result;
  });

  await page.send('DOM.enable');
  await page.send('CSS.enable');
  const document = await page.send('DOM.getDocument', { depth: -1, pierce: true });
  const fontEvidence = {};
  const { nodeId } = await page.send('DOM.querySelector', {
    nodeId: document.root.nodeId, selector: '#justify-platform-font-sample',
  });
  assert(nodeId > 0, 'missing native platform font sample');
  fontEvidence.cjk = await page.send('CSS.getPlatformFontsForNode', { nodeId });
  console.log(JSON.stringify({ browser: process.env.CHROMIUM_PATH, boxes, fontEvidence }, null, 2));
} finally {
  await browser.close();
}
