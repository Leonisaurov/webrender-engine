import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 240, height: 100 };
const points = [[24, 42], [40, 42], [36, 27], [68, 55], [40, 10]];
const markup = `<svg id="text-hit-root" viewBox="0 0 240 100" style="position:fixed;left:0;top:0;width:240px;height:100px"><rect id="text-hit-underlay" width="240" height="100" fill="#ffd43b"/><text id="text-hit-target" x="20" y="60" font-family="Arial,sans-serif" font-size="48" fill="#111">O</text></svg>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineHits = await enginePage.evaluate(({ html, samples }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    doc.body.innerHTML = html;
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return samples.map(([x, y]) => engine.scriptRuntime.evalScript(`document.elementFromPoint(${x},${y})?.id ?? null`));
  }, { html: markup, samples: points });

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(html => { document.body.style.cssText = 'margin:0'; document.body.innerHTML = html; }, markup);
  const referenceHits = await referencePage.evaluate(samples => samples.map(([x, y]) => document.elementFromPoint(x, y)?.id ?? null), points);
  const pass = engineHits.every((id, index) => id === referenceHits[index]);
  console.log(`${pass ? 'PASS' : 'FAIL'} SVG text visiblePainted hit-testing follows positioned glyph cells, including counters (${engineHits.join(',')})`);
  if (!pass) {
    console.log(JSON.stringify({ engine: engineHits, chromium: referenceHits, points }));
    process.exitCode = 1;
  }
  await referencePage.close();
} finally {
  await browser.close();
}
