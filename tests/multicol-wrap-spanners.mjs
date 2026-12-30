import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 420, height: 420 };
const cases = [
  { name: 'original-two-spanners', before: 5, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'one-partial-row', before: 1, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 20, secondSpan: 20 },
  { name: 'one-full-row', before: 4, after: 4, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 20, secondSpan: 20 },
  { name: 'two-full-rows', before: 8, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 20, secondSpan: 20 },
  { name: 'three-rows-partial', before: 9, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 20, secondSpan: 20 },
  { name: 'row-gap-zero', before: 5, after: 1, tail: 1, columns: 2, height: 40, rowGap: 0, firstSpan: 55, secondSpan: 20 },
  { name: 'row-gap-twenty', before: 5, after: 1, tail: 1, columns: 2, height: 40, rowGap: 20, firstSpan: 55, secondSpan: 20 },
  { name: 'column-height-thirty', before: 5, after: 1, tail: 1, columns: 2, height: 30, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'column-height-sixty', before: 5, after: 1, tail: 1, columns: 2, height: 60, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'three-columns-partial', before: 7, after: 1, tail: 1, columns: 3, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'four-columns-partial', before: 9, after: 1, tail: 1, columns: 4, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'more-content-before', before: 7, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'full-after-row', before: 5, after: 4, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'partial-after-row-two-items', before: 5, after: 2, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 20 },
  { name: 'consecutive-spanners', before: 5, after: 0, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 20, secondSpan: 20 },
  { name: 'short-first-spanner', before: 5, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 10, secondSpan: 20 },
  { name: 'tall-second-spanner', before: 5, after: 1, tail: 1, columns: 2, height: 40, rowGap: 10, firstSpan: 55, secondSpan: 55 },
];

const block = (id, index) => `<div class="item" id="${id}" style="background:hsl(${index * 47 % 360} 55% 55%)"></div>`;
function fixture(config) {
  const before = Array.from({ length: config.before }, (_, i) => `before-${i + 1}`);
  const after = Array.from({ length: config.after }, (_, i) => `after-${i + 1}`);
  const tail = Array.from({ length: config.tail }, (_, i) => `tail-${i + 1}`);
  const width = config.columns * 90 + (config.columns - 1) * 20;
  const markup = `<!doctype html><style>
    * { box-sizing: border-box } body { margin: 0 }
    .container { width:${width}px; column-count:${config.columns}; column-width:90px;
      column-height:${config.height}px; column-wrap:wrap; column-fill:auto;
      column-gap:20px; row-gap:${config.rowGap}px; column-rule:2px solid blue; row-rule:1px solid gold;
      rule-visibility-items:all }
    .item { height:20px; margin:0; padding:0; border:2px solid #202020; break-inside:avoid }
    .spanner { column-span:all; margin:0; padding:0; height:${config.firstSpan}px; background:#d080d0 }
    #spanner-2 { height:${config.secondSpan}px; background:#80c0d0 }
  </style><div class="container">
    ${before.map((id, i) => block(id, i)).join('')}
    <div class="spanner" id="spanner-1"></div>
    ${after.map((id, i) => block(id, i + before.length)).join('')}
    <div class="spanner" id="spanner-2"></div>
    ${tail.map((id, i) => block(id, i + before.length + after.length)).join('')}
  </div>`;
  return { markup, ids: [...before, 'spanner-1', ...after, 'spanner-2', ...tail] };
}

function nativeGeometry(ids) {
  const round = value => Math.round(value * 100) / 100;
  const container = document.querySelector('.container').getBoundingClientRect();
  return {
    children: ids.map(id => {
      const element = document.getElementById(id);
      const rect = element.getBoundingClientRect();
      const clientRects = [...element.getClientRects()];
      return {
        bounds: [id, round(rect.x), round(rect.y), round(rect.width), round(rect.height)],
        clientRects: clientRects.map(item => [round(item.x), round(item.y), round(item.width), round(item.height)]),
        hitIds: clientRects.map(item => document.elementFromPoint(item.x + item.width / 2, item.y + item.height / 2)?.id ?? null),
        gapHitIds: clientRects.flatMap((leftRect, index) => clientRects.slice(index + 1).flatMap(rightRect => {
          const top = Math.max(leftRect.top, rightRect.top);
          const bottom = Math.min(leftRect.bottom, rightRect.bottom);
          if (bottom <= top) return [];
          const gapLeft = leftRect.right < rightRect.left ? leftRect.right : rightRect.right < leftRect.left ? rightRect.right : null;
          const gapRight = leftRect.right < rightRect.left ? rightRect.left : rightRect.right < leftRect.left ? leftRect.left : null;
          if (gapLeft === null || gapRight === null) return [];
          return [document.elementFromPoint((gapLeft + gapRight) / 2, (top + bottom) / 2)?.id ?? null];
        })),
      };
    }),
    container: [round(container.x), round(container.y), round(container.width), round(container.height)],
  };
}

function ruleMasks(data) {
  const png = PNG.sync.read(data);
  const column = Buffer.alloc(png.width * png.height);
  const row = Buffer.alloc(png.width * png.height);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const offset = (y * png.width + x) * 4;
      const red = png.data[offset], green = png.data[offset + 1], blue = png.data[offset + 2], alpha = png.data[offset + 3];
      if (alpha === 255 && red === 0 && green === 0 && blue === 255) column[y * png.width + x] = 1;
      if (alpha === 255 && red === 255 && green === 215 && blue === 0) row[y * png.width + x] = 1;
    }
  }
  return { column, row, width: png.width, height: png.height };
}

function compareRuleMasks(expected, actual) {
  if (expected.width !== actual.width || expected.height !== actual.height) return { matches: false, columnPixels: -1, rowPixels: -1 };
  const countDifferences = (a, b) => {
    let count = 0;
    for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) count++;
    return count;
  };
  const differenceBands = (a, b) => {
    const bands = [];
    let start = -1, total = 0, expectedOnly = 0, actualOnly = 0;
    for (let y = 0; y < expected.height; y++) {
      let row = 0, rowExpectedOnly = 0, rowActualOnly = 0;
      for (let x = 0; x < expected.width; x++) {
        const index = y * expected.width + x;
        if (a[index] !== b[index]) {
          row++;
          if (a[index]) rowExpectedOnly++;
          else rowActualOnly++;
        }
      }
      if (row > 0) {
        if (start < 0) start = y;
        total += row;
        expectedOnly += rowExpectedOnly;
        actualOnly += rowActualOnly;
      } else if (start >= 0) {
        bands.push([start, y - 1, total, expectedOnly, actualOnly]);
        start = -1; total = 0; expectedOnly = 0; actualOnly = 0;
      }
    }
    if (start >= 0) bands.push([start, expected.height - 1, total, expectedOnly, actualOnly]);
    return bands;
  };
  const differenceSpans = (a, b) => {
    const spans = [];
    const open = new Map();
    const closeOpen = (key, endY) => {
      const span = open.get(key);
      if (span) spans.push([span.startY, endY, span.x1, span.x2, span.side]);
      open.delete(key);
    };
    for (let y = 0; y < expected.height; y++) {
      const present = new Set();
      let x = 0;
      while (x < expected.width) {
        const index = y * expected.width + x;
        if (a[index] === b[index]) { x++; continue; }
        const side = a[index] ? 'expected-only' : 'aurora-only';
        const start = x++;
        while (x < expected.width) {
          const next = y * expected.width + x;
          if (a[next] === b[next] || (a[next] ? 'expected-only' : 'aurora-only') !== side) break;
          x++;
        }
        const key = side + ':' + start + ':' + (x - 1);
        present.add(key);
        if (!open.has(key)) open.set(key, { startY: y, x1: start, x2: x - 1, side });
      }
      for (const key of [...open.keys()]) if (!present.has(key)) closeOpen(key, y - 1);
    }
    for (const key of [...open.keys()]) closeOpen(key, expected.height - 1);
    return spans;
  };
  const columnPixels = countDifferences(expected.column, actual.column);
  const rowPixels = countDifferences(expected.row, actual.row);
  return {
    matches: columnPixels === 0 && rowPixels === 0, columnPixels, rowPixels,
    columnDifferenceBands: differenceBands(expected.column, actual.column),
    columnDifferenceSpans: differenceSpans(expected.column, actual.column),
    rowDifferenceBands: differenceBands(expected.row, actual.row),
    rowDifferenceSpans: differenceSpans(expected.row, actual.row),
  };
}
function auroraGeometry(ids) {
  const round = value => Math.round(value * 100) / 100;
  const engine = window.__ENGINE__;
  engine.showScrollbars = false;
  engine.paint();
  const apiGeometry = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(ids)}.map(id => {
    const element = document.getElementById(id);
    const bounds = element.getBoundingClientRect();
    return {
      bounds: [id, Math.round(bounds.x * 100) / 100, Math.round(bounds.y * 100) / 100,
        Math.round(bounds.width * 100) / 100, Math.round(bounds.height * 100) / 100],
      clientRects: Array.from(element.getClientRects(), rect => [
        Math.round(rect.x * 100) / 100, Math.round(rect.y * 100) / 100,
        Math.round(rect.width * 100) / 100, Math.round(rect.height * 100) / 100,
      ]),
      hitIds: Array.from(element.getClientRects(), rect =>
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.id ?? null),
      gapHitIds: (() => {
        const rects = Array.from(element.getClientRects());
        return rects.flatMap((leftRect, index) => rects.slice(index + 1).flatMap(rightRect => {
          const top = Math.max(leftRect.top, rightRect.top);
          const bottom = Math.min(leftRect.bottom, rightRect.bottom);
          if (bottom <= top) return [];
          const gapLeft = leftRect.right < rightRect.left ? leftRect.right : rightRect.right < leftRect.left ? rightRect.right : null;
          const gapRight = leftRect.right < rightRect.left ? rightRect.left : rightRect.right < leftRect.left ? leftRect.left : null;
          if (gapLeft === null || gapRight === null) return [];
          return [document.elementFromPoint((gapLeft + gapRight) / 2, (top + bottom) / 2)?.id ?? null];
        }));
      })(),
    };
  }))`));
  const geometry = ids.map(id => {
    const element = engine.document.querySelector('#' + id);
    const box = element._primaryBox;
    const clientRects = box.multiColumnFragments?.map(rect =>
      [round(rect.x), round(rect.y), round(rect.width), round(rect.height)]) ??
      [[round(box.x), round(box.y), round(box.width), round(box.height)]];
    const left = Math.min(...clientRects.map(rect => rect[0]));
    const top = Math.min(...clientRects.map(rect => rect[1]));
    const right = Math.max(...clientRects.map(rect => rect[0] + rect[2]));
    const bottom = Math.max(...clientRects.map(rect => rect[1] + rect[3]));
    return {
      bounds: [id, round(left), round(top), round(right - left), round(bottom - top)],
      primary: [id, round(box.x), round(box.y), round(box.width), round(box.height)],
      clientRects,
      lines: box.lineInfos.map(line => [round(line.x), round(line.y), round(line.width), round(line.height)]),
      fragments: box.fragments.map(fragment => [round(fragment.x), round(fragment.y), round(fragment.width), round(fragment.height), fragment.lineIndex]),
    };
  });
  const container = engine.document.querySelector('.container')._primaryBox;
    const repeatedGeometry = (() => {
      const target = engine.document.querySelector('#tail-1');
      const originalStyle = target.getAttribute('style') ?? '';
      target.setAttribute('style', `${originalStyle}; outline:1px solid transparent`);
      engine.flushLayout();
      target.setAttribute('style', originalStyle);
      engine.flushLayout();
      const raw = engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(ids)}.map(id => {
        const element = document.getElementById(id);
        const bounds = element.getBoundingClientRect();
        return [id, Math.round(bounds.x * 100) / 100, Math.round(bounds.y * 100) / 100,
          Math.round(bounds.width * 100) / 100, Math.round(bounds.height * 100) / 100,
          Array.from(element.getClientRects(), rect => [Math.round(rect.x * 100) / 100,
            Math.round(rect.y * 100) / 100, Math.round(rect.width * 100) / 100,
            Math.round(rect.height * 100) / 100])];
      }))`);
      return JSON.parse(raw);
    })();
  return {
    apiGeometry,
      repeatedGeometry,
    geometry,
    columnRules: container.columnRules.map(rule => [round(rule.x), round(rule.y), round(rule.length), rule.index]),
    rowRules: container.rowRules?.map(rule => [round(rule.x), round(rule.y), round(rule.length), rule.index]) ?? [],
    container: [round(container.x), round(container.y), round(container.width), round(container.height)],
    canvas: engine.canvas.toDataURL().split(',')[1],
  };
}

const browser = await pw.chromium.launch();
let failures = 0;
try {
  for (const config of cases) {
    const { markup: fixtureMarkup, ids } = fixture(config);
    const markup = `${fixtureMarkup}<script>void 0</script>`;
    const documentUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
    const reference = await browser.newPage({ viewport });
    await reference.goto('about:blank');
    await reference.evaluate(source => { document.open(); document.write(source); document.close(); }, markup);
    const expected = await reference.evaluate(nativeGeometry, ids);
    const expectedPng = PNG.sync.read(await reference.screenshot());
    const expectedRules = ruleMasks(PNG.sync.write(expectedPng));
    const expectedOrder = await reference.evaluate(() => [...document.querySelector('.container').children].map(element => element.id));

    const rendered = await browser.newPage({ viewport });
    await rendered.goto(`${base}/?doc=${encodeURIComponent(documentUrl)}&vw=${viewport.width}&vh=${viewport.height}`);
    await rendered.waitForFunction(() => window.__ENGINE__?.ready === true);
    const actual = await rendered.evaluate(auroraGeometry, ids);
    const actualOrder = await rendered.evaluate(() => [...window.__ENGINE__.document.querySelectorAll('.container > *')].map(element => element.id));
    const geometryMatches = JSON.stringify(actual.geometry.map(item => item.bounds)) ===
      JSON.stringify(expected.children.map(item => item.bounds));
    const fragmentGeometryMatches = JSON.stringify(actual.geometry.map(item => item.clientRects)) ===
      JSON.stringify(expected.children.map(item => item.clientRects));
    const domGeometryMatches = JSON.stringify(actual.apiGeometry) === JSON.stringify(expected.children);
    const gapHitMatches = actual.apiGeometry.every((item, index) =>
      JSON.stringify(item.gapHitIds) === JSON.stringify(expected.children[index].gapHitIds) &&
      item.gapHitIds.every(targetId => targetId !== item.bounds[0]));
    const repeatedGeometryMatches = JSON.stringify(actual.repeatedGeometry) === JSON.stringify(actual.geometry.map(item => [
      ...item.bounds, item.clientRects,
    ]));
    const containerMatches = JSON.stringify(actual.container) === JSON.stringify(expected.container);
    const actualRules = ruleMasks(Buffer.from(actual.canvas, 'base64'));
    const ruleComparison = compareRuleMasks(expectedRules, actualRules);
    const actualPng = PNG.sync.read(Buffer.from(actual.canvas, 'base64'));
    const paintDiff = new PNG({ width: viewport.width, height: viewport.height });
    const paintPixels = pixelmatch(expectedPng.data,
      actualPng.data, paintDiff.data, viewport.width, viewport.height);
    const paintDifferenceSamples = [];
    for (let y = 0; y < viewport.height && paintDifferenceSamples.length < 12; y++) {
      for (let x = 0; x < viewport.width && paintDifferenceSamples.length < 12; x++) {
        const offset = 4 * (y * viewport.width + x);
        if (expectedPng.data[offset] === actualPng.data[offset] &&
            expectedPng.data[offset + 1] === actualPng.data[offset + 1] &&
            expectedPng.data[offset + 2] === actualPng.data[offset + 2] &&
            expectedPng.data[offset + 3] === actualPng.data[offset + 3]) continue;
        paintDifferenceSamples.push({ x, y,
          expected: Array.from(expectedPng.data.subarray(offset, offset + 4)),
          actual: Array.from(actualPng.data.subarray(offset, offset + 4)),
        });
      }
    }
    const orderMatches = JSON.stringify(actualOrder) === JSON.stringify(expectedOrder);
    const firstSpannerMatches = JSON.stringify(actual.geometry.find(row => row.bounds[0] === 'spanner-1')?.bounds) ===
      JSON.stringify(expected.children.find(row => row.bounds[0] === 'spanner-1')?.bounds);
    const secondSpannerMatches = JSON.stringify(actual.geometry.find(row => row.bounds[0] === 'spanner-2')?.bounds) ===
      JSON.stringify(expected.children.find(row => row.bounds[0] === 'spanner-2')?.bounds);
    const tailMatches = JSON.stringify(actual.geometry.filter(row => row.bounds[0].startsWith('tail-')).map(row => row.bounds)) ===
      JSON.stringify(expected.children.filter(row => row.bounds[0].startsWith('tail-')).map(row => row.bounds));
    const ok = geometryMatches && fragmentGeometryMatches && domGeometryMatches && gapHitMatches && repeatedGeometryMatches && containerMatches && orderMatches && ruleComparison.matches && paintPixels === 0;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${config.name} ${JSON.stringify({ expected: expected.children, actual: actual.geometry, actualDomGeometry: actual.apiGeometry, domGeometryMatches, gapHitMatches, repeatedGeometryMatches, expectedContainer: expected.container, actualContainer: actual.container, columnRuleSegments: actual.columnRules, rowRuleSegments: actual.rowRules, ruleComparison, paintPixels, paintDifferenceSamples, firstSpannerMatches, secondSpannerMatches, tailMatches })}`);
    if (!ok) failures++;
    await reference.close();
    await rendered.close();
  }
} finally {
  await browser.close();
}
if (failures) {
  console.error(`${failures}/${cases.length} wrapped multicol spanner geometry fixtures differ from Chromium`);
  process.exitCode = 1;
} else {
  console.log(`PASS all ${cases.length} wrapped multicol spanner geometry fixtures match Chromium`);
}
