import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const result = await page.evaluate(async () => {
    const makeBackend = (advance) => {
      const calls = { measureText: 0, fontMetrics: 0 };
      const backend = {
        measureText(text) {
          calls.measureText++;
          return [...text].length * advance;
        },
        fontMetrics(style) {
          calls.fontMetrics++;
          return { ascent: style.size * 0.8, descent: style.size * 0.2, lineHeight: style.size, xHeight: style.size * 0.5 };
        },
        tabularDigitAdvance() { return advance; },
        inlineLineAdvance() { return null; },
        lineStrutMetrics() { return null; },
        alignedBaselineShift() { return 0; },
      };
      return { backend, calls };
    };
    const html = '<!doctype html><html><head><style>body{margin:0}#probe{width:65px;font:10px Arial}</style></head><body><div id="probe">abc def</div></body></html>';
    const createEngine = (textBackend) => new window.__ENGINE__.constructor({
      canvas: document.createElement('canvas'),
      viewport: { width: 320, height: 480 },
      textBackend,
    });

    const first = makeBackend(20);
    const firstEngine = createEngine(first.backend);
    await firstEngine.loadDocument(html, 'about:blank');
    const firstLineCount = firstEngine.document.getElementById('probe')._primaryBox.lines.length;
    const firstBackendPassedToLayout = firstEngine.layoutEngine.textBackend === first.backend;
    firstEngine.destroy();

    const second = makeBackend(4);
    const secondEngine = createEngine(second.backend);
    await secondEngine.loadDocument(html, 'about:blank');
    const secondLineCount = secondEngine.document.getElementById('probe')._primaryBox.lines.length;
    const secondBackendPassedToLayout = secondEngine.layoutEngine.textBackend === second.backend;
    secondEngine.destroy();

    return {
      firstLineCount,
      secondLineCount,
      firstBackendPassedToLayout,
      secondBackendPassedToLayout,
      firstCalls: first.calls,
      secondCalls: second.calls,
    };
  });

  assert.equal(result.firstBackendPassedToLayout, true);
  assert.equal(result.secondBackendPassedToLayout, true);
  assert.equal(result.firstLineCount, 2);
  assert.equal(result.secondLineCount, 1);
  assert(result.firstCalls.measureText > 0 && result.firstCalls.fontMetrics > 0);
  assert(result.secondCalls.measureText > 0 && result.secondCalls.fontMetrics > 0);
  console.log('Per-engine text backend injection and layout cache isolation passed');
} finally {
  await browser.close();
}
