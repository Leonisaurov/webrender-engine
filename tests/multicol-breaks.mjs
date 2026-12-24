import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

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
    const floatColumns = d.createElement('div');
    floatColumns.style.cssText = 'position:fixed;left:560px;top:20px;width:220px;height:60px;font:16px/20px Arial;column-count:2;column-gap:20px;column-fill:auto';
    const float = d.createElement('div');
    float.style.cssText = 'float:left;width:30px;height:20px;margin:0;background:red';
    floatColumns.append(float, d.createTextNode('one two three four five six seven eight nine ten eleven twelve thirteen fourteen'));
    d.body.append(columns, boundary, floatColumns);
    engine.invalidate('style'); engine.flushLayout();
    const floatTextBox = floatColumns._primaryBox.children.find(child => child.lines.length > 0);
    const reference = document.createElement('div');
    reference.style.cssText = 'position:fixed;left:560px;top:20px;width:220px;height:60px;margin:0;opacity:0;pointer-events:none;font:16px/20px Arial;column-count:2;column-gap:20px;column-fill:auto';
    const referenceFloat = document.createElement('div');
    referenceFloat.style.cssText = 'float:left;width:30px;height:20px;margin:0;background:red';
    const referenceText = document.createTextNode('one two three four five six seven eight nine ten eleven twelve thirteen fourteen');
    reference.append(referenceFloat, referenceText);
    document.body.append(reference);
    const range = document.createRange();
    range.selectNodeContents(referenceText);
    const result = {
      paragraphLineXs: [...new Set(paragraph._primaryBox.lineInfos.map(line => Math.round(line.x)))],
      followingX: Math.round(following._primaryBox.x - columns._primaryBox.paddingBoxX),
      columns: columns._primaryBox.columns,
      floatFlow: {
        float: [Math.round(float._primaryBox.x), Math.round(float._primaryBox.y), float._primaryBox.height],
        lines: floatTextBox?.lineInfos.map(line => [Math.round(line.x), Math.round(line.y)]) ?? [],
      },
      referenceFloatFlow: {
        float: [Math.round(referenceFloat.getBoundingClientRect().x), Math.round(referenceFloat.getBoundingClientRect().y),
          Math.round(referenceFloat.getBoundingClientRect().height)],
        lines: [...range.getClientRects()].map(rect => [Math.round(rect.x), Math.round(rect.y)]),
      },
      boundaryPositions: [before, avoidBefore].map(el => [Math.round(el._primaryBox.x - boundary._primaryBox.paddingBoxX), Math.round(el._primaryBox.y - boundary._primaryBox.paddingBoxY)]),
      support: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('break-inside', 'avoid-column'), CSS.supports('break-before', 'avoid-column')
      ])`)),
    };
    columns.remove(); boundary.remove(); floatColumns.remove(); reference.remove();
    engine.invalidate('dom'); engine.flushLayout();
    return result;
  });
  const ok = actual.paragraphLineXs.length === 1 && actual.followingX === 120 &&
    actual.boundaryPositions[1][0] === actual.boundaryPositions[0][0] &&
    actual.boundaryPositions[1][1] - actual.boundaryPositions[0][1] === 30 &&
    actual.floatFlow.lines.length >= 2 &&
    actual.floatFlow.lines[0][1] === actual.floatFlow.float[1] &&
    actual.floatFlow.lines[0][0] > actual.floatFlow.float[0] &&
    actual.floatFlow.lines[1][1] >= actual.floatFlow.float[1] + actual.floatFlow.float[2] &&
    actual.floatFlow.lines[1][0] === 560 &&
    actual.floatFlow.lines.length === actual.referenceFloatFlow.lines.length &&
    actual.floatFlow.lines.every(([x, y], index) =>
      Math.abs(x - actual.referenceFloatFlow.lines[index][0]) <= 1 &&
      Math.abs(y - actual.referenceFloatFlow.lines[index][1]) <= 1) &&
    actual.floatFlow.float.every((value, index) => Math.abs(value - actual.referenceFloatFlow.float[index]) <= 1) &&
    JSON.stringify(actual.support) === '[true,true]';
  console.log(`${ok ? 'PASS' : 'FAIL'} multicol respeta saltos evitados y fluye texto junto a floats`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }

  const viewport = { width: 400, height: 350 };
  const markup = `<!doctype html><style>
    body { margin: 0 }
    section { display: block; width: 180px; height: 40px; margin-bottom: 10px;
      column-count: 3; column-gap: 15px; column-fill: auto; column-rule: 5px solid blue }
    section div { height: 40px; background: silver }
    #spanners { height: 90px; rule-visibility-items: around }
    #spanners div:not(.spanner) { width: 50px; writing-mode: vertical-rl }
    #spanners .spanner { height: 10px; column-span: all; background: teal }
  </style>
  <section><div></div></section>
  <section style="rule-visibility-items: all"><div></div></section>
  <section style="rule-visibility-items: around"><div></div></section>
  <section style="rule-visibility-items: around"><div></div><div></div></section>
  <section style="rule-visibility-items: between"><div></div><div></div></section>
  <section id="spanners"><div></div><div></div><div class="spanner"></div><div></div><div></div><div></div></section>`;
  const doc = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
  const native = await browser.newPage({ viewport });
  await native.goto('about:blank');
  await native.evaluate(markup => { document.open(); document.write(markup); document.close(); }, markup);
  const rectangles = () => Array.from(document.querySelectorAll('section > div'), element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height];
  });
  const nativeRects = await native.evaluate(rectangles);
  const expected = PNG.sync.read(await native.screenshot());
  const rendered = await browser.newPage({ viewport });
  await rendered.goto(`${base}/?doc=${encodeURIComponent(doc)}&vw=${viewport.width}&vh=${viewport.height}`);
  await rendered.waitForFunction(() => window.__ENGINE__?.ready === true);
  const { canvas, engineRects } = await rendered.evaluate(rectangles => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.paint();
    return { canvas: engine.canvas.toDataURL().split(',')[1],
      engineRects: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify((${rectangles})())`)) };
  }, String(rectangles));
  const painted = PNG.sync.read(Buffer.from(canvas, 'base64'));
  const difference = pixelmatch(painted.data, expected.data, null, viewport.width, viewport.height);
  const geometryMatches = JSON.stringify(engineRects) === JSON.stringify(nativeRects);
  console.log(`${difference === 0 && geometryMatches ? 'PASS' : 'FAIL'} visibilidad y geometría multicolumna frente a Chromium (${difference} píxeles distintos)`);
  if (difference !== 0 || !geometryMatches) {
    console.error(JSON.stringify({ engineRects, nativeRects }));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
