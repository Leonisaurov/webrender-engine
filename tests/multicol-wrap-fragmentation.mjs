import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 240, height: 220 };
const lineCount = 13;
const lineMarkup = Array.from({ length: lineCount }, (_, index) =>
  `<span class="line" data-index="${index}">L${String(index).padStart(2, '0')}</span>${index + 1 < lineCount ? '<br>' : ''}`,
).join('');
const markup = `<!doctype html>
<style>
  * { box-sizing: border-box }
  body { margin: 0 }
  .container {
    width: 200px; height: 130px;
    column-count: 3; column-height: 40px; column-wrap: wrap; column-fill: auto;
    column-gap: 10px; row-gap: 10px;
    column-rule: 2px solid blue; row-rule: 1px solid gold;
    rule-visibility-items: all;
  }
  p { margin: 0; padding: 0; font: 10px/10px monospace; widows: 2; orphans: 2; }
  /* Inline DOM rects include font ink metrics; compare line boxes and gap paint
     independently from Chrome's subpixel text antialiasing. */
  .line { color: transparent; }
  .line { display: inline; white-space: pre; }
</style>
<div class="container"><p id="fragmented">${lineMarkup}</p></div>`;
const documentUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
const browser = await pw.chromium.launch();

function round(value) { return Math.round(value * 100) / 100; }
function geometry() {
  const round = value => Math.round(value * 100) / 100;
  return [...document.querySelectorAll('.line')].map(element => {
    const rect = element.getBoundingClientRect();
    const lineHeight = Number.parseFloat(getComputedStyle(element.parentElement).lineHeight);
    // Inline element rectangles include font ascent/descent; derive the
    // containing line box using the resolved line-height.
    const inkExtra = Math.max(0, rect.height - lineHeight);
    return [element.dataset.index, round(rect.x), round(rect.y + inkExtra), round(rect.width), round(lineHeight)];
  });
}

try {
  const reference = await browser.newPage({ viewport });
  await reference.goto('about:blank');
  await reference.evaluate(source => { document.open(); document.write(source); document.close(); }, markup);
  const expectedGeometry = await reference.evaluate(geometry);
  const expectedText = await reference.evaluate(() => document.querySelector('#fragmented').textContent);
  const expectedPng = PNG.sync.read(await reference.screenshot());

  const rendered = await browser.newPage({ viewport });
  await rendered.goto(`${base}/?doc=${encodeURIComponent(documentUrl)}&vw=${viewport.width}&vh=${viewport.height}`);
  await rendered.waitForFunction(() => window.__ENGINE__?.ready === true);
  const actual = await rendered.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.paint();
    const paragraph = engine.document.querySelector('#fragmented');
    const container = engine.document.querySelector('.container');
    return {
      canvas: engine.canvas.toDataURL().split(',')[1],
      geometry: paragraph._primaryBox.lineInfos.map((line, index) => {
        const round = value => Math.round(value * 100) / 100;
        return [String(index), round(line.x), round(line.y), round(line.width), round(line.height)];
      }),
      text: paragraph.textContent,
      lines: paragraph._primaryBox.lineInfos.map(line => [line.x, line.y, line.width, line.height]),
      columns: container._primaryBox.columns,
      columnRules: container._primaryBox.columnRules.length,
      rowRules: container._primaryBox.rowRules?.map(rule => [rule.x, rule.y, rule.length]) ?? [],
    };
  });
  const actualPng = PNG.sync.read(Buffer.from(actual.canvas, 'base64'));
  const diffPng = new PNG({ width: viewport.width, height: viewport.height });
  const differingPixels = pixelmatch(actualPng.data, expectedPng.data, diffPng.data, viewport.width, viewport.height);
  const geometryMatches = JSON.stringify(actual.geometry) === JSON.stringify(expectedGeometry);
  const contentPreserved = actual.text === expectedText && actual.geometry.length === lineCount;
  const rowBreak = actual.geometry.some(([, , y], index) => index > 0 && y > actual.geometry[index - 1][2]);
  const lastTwoLines = actual.lines.slice(-2);
  // The last column initially has one line; widows:2 must move one line
  // from the previous column into the wrapped continuation row.
  const widowConstraintSatisfied = lastTwoLines.length === 2 &&
    Math.abs(lastTwoLines[0][0] - lastTwoLines[1][0]) < 0.01 &&
    Math.abs(lastTwoLines[1][1] - lastTwoLines[0][1] - 10) < 0.01;
  const ok = geometryMatches && contentPreserved && rowBreak && widowConstraintSatisfied && differingPixels === 0 &&
    actual.columns?.count === 3 && actual.rowRules.length === 1 &&
    actual.rowRules[0][0] === 0 && actual.rowRules[0][2] === 200 && actual.columnRules > 0;
  if (!ok && process.env.AURORA_DIAGNOSTIC_DIR) {
    mkdirSync(process.env.AURORA_DIAGNOSTIC_DIR, { recursive: true });
    writeFileSync(join(process.env.AURORA_DIAGNOSTIC_DIR, 'chromium-reference.png'), PNG.sync.write(expectedPng));
    writeFileSync(join(process.env.AURORA_DIAGNOSTIC_DIR, 'aurora-render.png'), PNG.sync.write(actualPng));
    writeFileSync(join(process.env.AURORA_DIAGNOSTIC_DIR, 'pixel-diff.png'), PNG.sync.write(diffPng));
  }

  console.log(`${ok ? 'PASS' : 'FAIL'} wrapped inline fragmentation preserves line order, widows and row/column decorations (${differingPixels} differing pixels)`);
  if (!ok) {
    console.error(JSON.stringify({
      actual: { ...actual, canvas: undefined }, expectedGeometry, expectedText,
      geometryMatches, contentPreserved, rowBreak, widowConstraintSatisfied, differingPixels,
    }, null, 2));
    process.exitCode = 1;
  }

  // The first column has only 10px free after the preceding block. With
  // orphans:2, the paragraph must keep its first two lines together even
  // though that fragment overflows the nominal column-height by one line.
  const orphanCount = 5;
  const orphanLineMarkup = Array.from({ length: orphanCount }, (_, index) =>
    `<span class="line" data-index="${index}">O${String(index).padStart(2, '0')}</span>${index + 1 < orphanCount ? '<br>' : ''}`,
  ).join('');
  const orphanMarkup = markup
    .replace(lineMarkup, orphanLineMarkup)
    .replace('<div class="container">', '<div class="container"><div class="prefix"></div>')
    .replace('  p {', '  .prefix { height: 30px; }\n  p {');
  const orphanUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(orphanMarkup);
  const orphanReference = await browser.newPage({ viewport });
  await orphanReference.goto('about:blank');
  await orphanReference.evaluate(source => { document.open(); document.write(source); document.close(); }, orphanMarkup);
  const orphanExpectedGeometry = await orphanReference.evaluate(geometry);
  const orphanExpectedText = await orphanReference.evaluate(() => document.querySelector('#fragmented').textContent);

  const orphanRendered = await browser.newPage({ viewport });
  await orphanRendered.goto(`${base}/?doc=${encodeURIComponent(orphanUrl)}&vw=${viewport.width}&vh=${viewport.height}`);
  await orphanRendered.waitForFunction(() => window.__ENGINE__?.ready === true);
  const orphanActual = await orphanRendered.evaluate(() => {
    const engine = window.__ENGINE__;
    const paragraph = engine.document.querySelector('#fragmented');
    return {
      text: paragraph.textContent,
      geometry: paragraph._primaryBox.lineInfos.map((line, index) => {
        const round = value => Math.round(value * 100) / 100;
        return [String(index), round(line.x), round(line.y), round(line.width), round(line.height)];
      }),
    };
  });
  const firstFragment = orphanActual.geometry.slice(0, 2);
  const orphanConstraintSatisfied = firstFragment.length === 2 &&
    Math.abs(firstFragment[0][1] - firstFragment[1][1]) < 0.01 &&
    Math.abs(firstFragment[0][2]) < 0.01 &&
    Math.abs(firstFragment[1][2] - firstFragment[0][2] - 10) < 0.01 &&
    firstFragment[0][1] > 0 && orphanActual.geometry[2][1] === firstFragment[0][1];
  const orphanGeometryMatches = JSON.stringify(orphanActual.geometry) === JSON.stringify(orphanExpectedGeometry);
  const orphanContentPreserved = orphanActual.text === orphanExpectedText && orphanActual.geometry.length === orphanCount;
  const orphanOk = orphanGeometryMatches && orphanContentPreserved && orphanConstraintSatisfied;
  console.log(`${orphanOk ? 'PASS' : 'FAIL'} wrapped inline fragmentation preserves orphans when only 10px remain in a column`);
  if (!orphanOk) {
    console.error(JSON.stringify({ orphanActual, orphanExpectedGeometry, orphanExpectedText, orphanGeometryMatches, orphanContentPreserved, orphanConstraintSatisfied }, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
