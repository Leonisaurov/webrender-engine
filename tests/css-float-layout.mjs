import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 1280, height = 800;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

const fixture = `
  <div id="container" style="position:fixed;left:100px;top:100px;display:flow-root;width:100px;margin:0;padding:0;border:0">
    <div id="left" style="float:left;width:60px;height:40px;margin:0;background:red"></div>
    <div id="right" style="float:right;width:60px;height:30px;margin:0;background:blue"></div>
    <div id="clear" style="clear:both;width:100%;height:10px;margin:0;background:green"></div>
  </div>`;

try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await enginePage.evaluate((markup) => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const host = doc.createElement('div');
    host.innerHTML = markup;
    while (host.firstChild) doc.body.appendChild(host.firstChild);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const bounds = id => {
      const el = doc.getElementById(id), box = el?._primaryBox;
      return box && [box.x, box.y, box.width, box.height];
    };
    return Object.fromEntries(['container', 'left', 'right', 'clear'].map(id => [id, bounds(id)]));
  }, fixture);

  const nativePage = await browser.newPage({ viewport: { width, height } });
  await nativePage.evaluate((markup) => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = markup;
  }, fixture);
  const native = await nativePage.evaluate(() => Object.fromEntries(
    ['container', 'left', 'right', 'clear'].map(id => {
      const rect = document.getElementById(id).getBoundingClientRect();
      return [id, [rect.x, rect.y, rect.width, rect.height]];
    }),
  ));

  const failures = [];
  for (const id of ['container', 'left', 'right', 'clear']) {
    const actual = engine[id], expected = native[id];
    if (!actual || !expected || actual.some((value, index) => Math.abs(value - expected[index]) > 0.5)) {
      failures.push(`${id} geometry engine=${JSON.stringify(actual)} Chromium=${JSON.stringify(expected)}`);
    }
  }
  if (engine.right?.[1] !== 140 || engine.clear?.[1] !== 170) {
    failures.push(`floats do not overlap and clear follows both: ${JSON.stringify({ right: engine.right, clear: engine.clear })}`);
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} float placement around occupied bands, clear and flow-root sizing`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
