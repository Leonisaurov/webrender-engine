import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    .item { height:20px; margin:0; padding:0; break-inside:avoid }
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

function round(value) { return Math.round(value * 100) / 100; }
function nativeGeometry(ids) {
  return ids.map(id => {
    const rect = document.getElementById(id).getBoundingClientRect();
    return [id, round(rect.x), round(rect.y), round(rect.width), round(rect.height)];
  });
}
function auroraGeometry(ids) {
  const engine = window.__ENGINE__;
  engine.showScrollbars = false;
  engine.paint();
  const geometry = ids.map(id => {
    const box = engine.document.querySelector('#' + id)._primaryBox;
    return [id, round(box.x), round(box.y), round(box.width), round(box.height)];
  });
  const container = engine.document.querySelector('.container')._primaryBox;
  return {
    geometry,
    columnRules: container.columnRules.map(rule => [round(rule.x), round(rule.y), round(rule.length), rule.index]),
    rowRules: container.rowRules?.map(rule => [round(rule.x), round(rule.y), round(rule.length), rule.index]) ?? [],
    container: [round(container.x), round(container.y), round(container.width), round(container.height)],
  };
}

const browser = await pw.chromium.launch();
let failures = 0;
try {
  for (const config of cases) {
    const { markup, ids } = fixture(config);
    const documentUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
    const reference = await browser.newPage({ viewport });
    await reference.goto('about:blank');
    await reference.evaluate(source => { document.open(); document.write(source); document.close(); }, markup);
    const expected = await reference.evaluate(nativeGeometry, ids);
    const expectedOrder = await reference.evaluate(() => [...document.querySelector('.container').children].map(element => element.id));

    const rendered = await browser.newPage({ viewport });
    await rendered.goto(`${base}/?doc=${encodeURIComponent(documentUrl)}&vw=${viewport.width}&vh=${viewport.height}`);
    await rendered.waitForFunction(() => window.__ENGINE__?.ready === true);
    const actual = await rendered.evaluate(auroraGeometry, ids);
    const actualOrder = await rendered.evaluate(() => [...window.__ENGINE__.document.querySelectorAll('.container > *')].map(element => element.id));
    const geometryMatches = JSON.stringify(actual.geometry) === JSON.stringify(expected);
    const orderMatches = JSON.stringify(actualOrder) === JSON.stringify(expectedOrder);
    const firstSpannerMatches = JSON.stringify(actual.geometry.find(row => row[0] === 'spanner-1')) ===
      JSON.stringify(expected.find(row => row[0] === 'spanner-1'));
    const secondSpannerMatches = JSON.stringify(actual.geometry.find(row => row[0] === 'spanner-2')) ===
      JSON.stringify(expected.find(row => row[0] === 'spanner-2'));
    const tailMatches = JSON.stringify(actual.geometry.filter(row => row[0].startsWith('tail-'))) ===
      JSON.stringify(expected.filter(row => row[0].startsWith('tail-')));
    const ok = geometryMatches && orderMatches;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${config.name} ${JSON.stringify({ expected, actual: actual.geometry, firstSpannerMatches, secondSpannerMatches, tailMatches })}`);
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
