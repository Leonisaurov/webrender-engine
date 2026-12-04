import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const columns = d.createElement('div');
    columns.id = 'avoid-columns';
    columns.style.cssText = 'position:fixed;left:20px;top:20px;width:220px;height:40px;column-count:2;column-gap:20px;column-fill:auto';
    const paragraph = d.createElement('p');
    paragraph.style.cssText = 'font:16px/20px Arial;margin:0;white-space:pre-line;break-inside:avoid-column';
    paragraph.textContent = 'Alpha\nBravo\nCharlie';
    const following = d.createElement('div');
    following.style.cssText = 'height:10px;margin:0';
    columns.append(paragraph, following);

    const boundary = d.createElement('div');
    boundary.style.cssText = 'position:fixed;left:300px;top:20px;width:220px;height:40px;column-count:2;column-gap:20px;column-fill:auto';
    const before = d.createElement('div');
    before.style.cssText = 'height:30px;margin:0';
    const avoidBefore = d.createElement('div');
    avoidBefore.style.cssText = 'height:20px;margin:0;break-before:avoid-column';
    boundary.append(before, avoidBefore);
    d.body.append(columns, boundary);
    engine.invalidate('style'); engine.flushLayout();
    const result = {
      paragraphLineXs: [...new Set(paragraph._primaryBox.lineInfos.map(line => Math.round(line.x)))],
      followingX: Math.round(following._primaryBox.x - columns._primaryBox.paddingBoxX),
      columns: columns._primaryBox.columns,
      boundaryPositions: [before, avoidBefore].map(el => [Math.round(el._primaryBox.x - boundary._primaryBox.paddingBoxX), Math.round(el._primaryBox.y - boundary._primaryBox.paddingBoxY)]),
      support: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('break-inside', 'avoid-column'), CSS.supports('break-before', 'avoid-column')
      ])`)),
    };
    columns.remove(); boundary.remove();
    engine.invalidate('dom'); engine.flushLayout();
    return result;
  });
  const ok = actual.paragraphLineXs.length === 1 && actual.followingX === 120 &&
    actual.boundaryPositions[1][0] === actual.boundaryPositions[0][0] &&
    actual.boundaryPositions[1][1] - actual.boundaryPositions[0][1] === 30 &&
    JSON.stringify(actual.support) === '[true,true]';
  console.log(`${ok ? 'PASS' : 'FAIL'} multicol respeta break-inside y break-before avoid-column`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
