import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await page.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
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
  await rendered.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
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

  // WPT css-gaps multicol-gap-decorations-035: wrapped columns with a sparse final row.
  const wrappedMarkup = [
    '<!doctype html><style>',
    'body { margin: 0 }',
    '.container { border: 2px solid rgb(96 139 168); width: 200px; height: 130px;',
    '  column-count: 3; column-width: 60px; column-height: 60px;',
    '  column-gap: 10px; row-gap: 10px; column-rule: 10px solid blue; row-rule: 2px solid gold;',
    '  column-wrap: wrap; column-fill: auto; column-rule-break: intersection; row-rule-break: intersection;',
    '  rule-visibility-items: around }',
    'p { background: rgb(96 139 168 / 0.2); height: 60px; margin: 0 }',
    '</style><div class="container"><p></p><p></p><p></p><p></p></div>',
  ].join('\n');
  const wrappedDoc = 'data:text/html;charset=utf-8,' + encodeURIComponent(wrappedMarkup);
  const wrappedNative = await browser.newPage({ viewport: { width: 220, height: 200 } });
  await wrappedNative.goto('about:blank');
  await wrappedNative.evaluate(markup => { document.open(); document.write(markup); document.close(); }, wrappedMarkup);
  const wrappedNativeRects = await wrappedNative.evaluate(() =>
    [...document.querySelectorAll('.container p')].map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    }));
  const wrappedExpected = PNG.sync.read(await wrappedNative.screenshot());
  const wrappedRendered = await browser.newPage({ viewport: { width: 220, height: 200 } });
  await wrappedRendered.goto(base + '/?doc=' + encodeURIComponent(wrappedDoc) + '&vw=220&vh=200');
  await wrappedRendered.waitForFunction(() => window.__ENGINE__?.ready === true);
  await wrappedRendered.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
  const wrappedActual = await wrappedRendered.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.paint();
    const container = engine.document.querySelector('.container');
    const rects = [...engine.document.querySelectorAll('.container p')].map(element => {
      const box = element._primaryBox;
      return [box.x, box.y, box.width, box.height];
    });
    return {
      canvas: engine.canvas.toDataURL().split(',')[1], rects,
      columns: container._primaryBox.columnRules.length,
      rows: container._primaryBox.rowRules?.length ?? 0,
    rowRuleSegments: container._primaryBox.rowRules?.map(rule => [rule.x, rule.y, rule.length]) ?? [],
      support: JSON.parse(engine.scriptRuntime.evalScript("JSON.stringify([CSS.supports('column-height', '60px'), CSS.supports('column-wrap', 'wrap'), CSS.supports('column-wrap', 'auto'), CSS.supports('row-rule', '2px solid gold')])")),
    };
  });
  const wrappedPainted = PNG.sync.read(Buffer.from(wrappedActual.canvas, 'base64'));
  const wrappedDifference = pixelmatch(wrappedPainted.data, wrappedExpected.data, null, 220, 200);
  const wrappedGeometryMatches = JSON.stringify(wrappedActual.rects) === JSON.stringify(wrappedNativeRects);
  const wrappedOk = wrappedDifference === 0 && wrappedGeometryMatches && wrappedActual.columns === 3 &&
    wrappedActual.rows === 3 && wrappedActual.rowRuleSegments.length === 3 && wrappedActual.rowRuleSegments.every(segment => segment[2] === 60) && JSON.stringify(wrappedActual.support) === '[true,true,true,true]';
  console.log((wrappedOk ? 'PASS' : 'FAIL') + ' multicol column-wrap, row/column rules and incomplete final row vs Chromium (' + wrappedDifference + ' píxeles distintos)');
  if (!wrappedOk) {
    console.error(JSON.stringify({ ...wrappedActual, canvas: undefined, wrappedNativeRects, wrappedDifference }, null, 2));
    process.exitCode = 1;
  }

  // The CSS initial value is column-wrap:auto. A length column-height resolves
  // it to wrap, while row-gap:normal resolves to 1em in multicol containers.
  const implicitWrapMarkup = wrappedMarkup
    .replace('row-gap: 10px;', 'row-gap: normal;')
    .replace('column-wrap: wrap;', 'column-wrap: auto;');
  const implicitNative = await browser.newPage({ viewport: { width: 220, height: 200 } });
  await implicitNative.goto('about:blank');
  await implicitNative.evaluate(markup => { document.open(); document.write(markup); document.close(); }, implicitWrapMarkup);
  const implicitNativeRects = await implicitNative.evaluate(() =>
    [...document.querySelectorAll('.container p')].map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    }));
  const implicitExpected = PNG.sync.read(await implicitNative.screenshot());
  const implicitRendered = await browser.newPage({ viewport: { width: 220, height: 200 } });
  const implicitDoc = 'data:text/html;charset=utf-8,' + encodeURIComponent(implicitWrapMarkup);
  await implicitRendered.goto(base + '/?doc=' + encodeURIComponent(implicitDoc) + '&vw=220&vh=200');
  await implicitRendered.waitForFunction(() => window.__ENGINE__?.ready === true);
  await implicitRendered.evaluate(async () => { await window.__ENGINE__.ensureScriptRuntime(); });
  const implicitActual = await implicitRendered.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.paint();
    const container = engine.document.querySelector('.container');
    return {
      canvas: engine.canvas.toDataURL().split(',')[1],
      rects: [...engine.document.querySelectorAll('.container p')].map(element => {
        const box = element._primaryBox;
        return [box.x, box.y, box.width, box.height];
      }),
      columns: container._primaryBox.columnRules.length,
      rows: container._primaryBox.rowRules?.length ?? 0,
      rowRuleSegments: container._primaryBox.rowRules?.map(rule => [rule.x, rule.y, rule.length]) ?? [],
    };
  });
  const implicitPainted = PNG.sync.read(Buffer.from(implicitActual.canvas, 'base64'));
  const implicitDifference = pixelmatch(implicitPainted.data, implicitExpected.data, null, 220, 200);
  const implicitGeometryMatches = JSON.stringify(implicitActual.rects) === JSON.stringify(implicitNativeRects);
  const implicitOk = implicitDifference === 0 && implicitGeometryMatches && implicitActual.columns === 3 && implicitActual.rows === 3 && implicitActual.rowRuleSegments.length === 3 && implicitActual.rowRuleSegments.every(segment => segment[2] === 60);
  console.log((implicitOk ? 'PASS' : 'FAIL') + ' multicol column-wrap:auto and row-gap:normal vs Chromium (' + implicitDifference + ' píxeles distintos)');
  if (!implicitOk) {
    console.error(JSON.stringify({ ...implicitActual, canvas: undefined, implicitNativeRects, implicitDifference }, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
