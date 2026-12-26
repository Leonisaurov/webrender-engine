import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 260, height: 250 };
const beforeIds = Array.from({ length: 5 }, (_, i) => `before-${i + 1}`);
const afterIds = Array.from({ length: 5 }, (_, i) => `after-${i + 1}`);
const tailIds = Array.from({ length: 4 }, (_, i) => `tail-${i + 1}`);
const block = (id, color) => `<div class="item" id="${id}" style="background:${color}"></div>`;
const markup = `<!doctype html>
<style>
  * { box-sizing: border-box }
  body { margin: 0 }
  .container {
    width: 200px; column-count: 2; column-width: 90px;
    column-height: 40px; column-wrap: wrap; column-fill: auto;
    column-gap: 20px; row-gap: 10px;
    column-rule: 2px solid blue; row-rule: 1px solid gold;
    rule-visibility-items: all;
  }
  .item { height: 20px; margin: 0; padding: 0; break-inside: avoid; }
  .spanner { column-span: all; height: 55px; margin: 0; padding: 0; background: #d080d0; }
  #spanner-2 { height: 20px; background: #80c0d0; }
</style>
<div class="container">
  ${beforeIds.map((id, i) => block(id, ['#e05050','#50a050','#5050e0','#d0a040','#40a0a0'][i])).join('')}
  <div class="spanner" id="spanner-1"></div>
  ${afterIds.map((id, i) => block(id, ['#e05050','#50a050','#5050e0','#d0a040','#40a0a0'][i])).join('')}
  <div class="spanner" id="spanner-2"></div>
  ${tailIds.map((id, i) => block(id, ['#e05050','#50a050','#5050e0','#d0a040'][i])).join('')}
</div>`;
const ids = [...beforeIds, 'spanner-1', ...afterIds, 'spanner-2', ...tailIds];
const documentUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
const browser = await pw.chromium.launch();

function nativeGeometry(ids) {
  return ids.map(id => {
    const rect = document.getElementById(id).getBoundingClientRect();
    const round = value => Math.round(value * 100) / 100;
    return [id, round(rect.x), round(rect.y), round(rect.width), round(rect.height)];
  });
}

try {
  const reference = await browser.newPage({ viewport });
  await reference.goto('about:blank');
  await reference.evaluate(source => { document.open(); document.write(source); document.close(); }, markup);
  const expected = await reference.evaluate(nativeGeometry, ids);
  const expectedOrder = await reference.evaluate(() => [...document.querySelector('.container').children].map(e => e.id));
  const expectedPng = PNG.sync.read(await reference.screenshot());

  const rendered = await browser.newPage({ viewport });
  await rendered.goto(`${base}/?doc=${encodeURIComponent(documentUrl)}&vw=${viewport.width}&vh=${viewport.height}`);
  await rendered.waitForFunction(() => window.__ENGINE__?.ready === true);
  const actual = await rendered.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.paint();
    const ids = [...engine.document.querySelectorAll('.container > *')].map(element => element.id);
    const geometry = ids.map(id => {
      const box = engine.document.querySelector('#' + id)._primaryBox;
      const round = value => Math.round(value * 100) / 100;
      return [id, round(box.x), round(box.y), round(box.width), round(box.height)];
    });
    const container = engine.document.querySelector('.container')._primaryBox;
    return {
      geometry,
      order: ids,
      columnRules: container.columnRules.map(rule => [rule.x, rule.y, rule.length, rule.index]),
      rowRules: container.rowRules?.map(rule => [rule.x, rule.y, rule.length, rule.index]) ?? [],
      canvas: engine.canvas.toDataURL().split(',')[1],
    };
  });
  const actualPng = PNG.sync.read(Buffer.from(actual.canvas, 'base64'));
  const diff = new PNG({ width: viewport.width, height: viewport.height });
  const differingPixels = pixelmatch(actualPng.data, expectedPng.data, diff.data, viewport.width, viewport.height);
  const geometryMatches = JSON.stringify(actual.geometry) === JSON.stringify(expected);
  const orderMatches = JSON.stringify(actual.order) === JSON.stringify(expectedOrder);
  const spansCurrentRow = actual.geometry.find(row => row[0] === 'spanner-1')?.[3] === 200 &&
    actual.geometry.find(row => row[0] === 'spanner-2')?.[3] === 200;
  const postSpannerStartsAfter = (spannerId, postId) => {
    const spanner = actual.geometry.find(row => row[0] === spannerId);
    const post = actual.geometry.find(row => row[0] === postId);
    return !!spanner && !!post && post[2] >= spanner[2] + spanner[4];
  };
  const resumedAfterBoth = postSpannerStartsAfter('spanner-1', 'after-1') &&
    postSpannerStartsAfter('spanner-2', 'tail-1');
  const ok = geometryMatches && orderMatches && spansCurrentRow && resumedAfterBoth && differingPixels === 0;
  console.log(`${ok ? 'PASS' : 'FAIL'} wrapped multicolumn spanners close and resume column sets against Chromium (${differingPixels} differing pixels)`);
  if (!ok) {
    console.error(JSON.stringify({ expected, actual: { ...actual, canvas: undefined }, expectedOrder,
      geometryMatches, orderMatches, spansCurrentRow, resumedAfterBoth, differingPixels }, null, 2));
    if (process.env.AURORA_DIAGNOSTIC_DIR) {
      mkdirSync(process.env.AURORA_DIAGNOSTIC_DIR, { recursive: true });
      writeFileSync(join(process.env.AURORA_DIAGNOSTIC_DIR, 'spanner-reference.png'), PNG.sync.write(expectedPng));
      writeFileSync(join(process.env.AURORA_DIAGNOSTIC_DIR, 'spanner-aurora.png'), PNG.sync.write(actualPng));
      writeFileSync(join(process.env.AURORA_DIAGNOSTIC_DIR, 'spanner-diff.png'), PNG.sync.write(diff));
    }
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
