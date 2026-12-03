// Compara recascada/layout con longitudes normales y unidades cq*.
// CQ_UNIT_ELEMENTS controla descendientes y CQ_UNIT_RUNS los pares de muestra.
import { openEngine } from './lib.mjs';

const count = Math.max(1, Number(process.env.CQ_UNIT_ELEMENTS || 1000));
const runs = Math.max(3, Number(process.env.CQ_UNIT_RUNS || 7));
const { browser, page } = await openEngine();

const result = await page.evaluate(({ elementCount, sampleCount }) => {
  const engine = window.__ENGINE__;
  const root = engine.document.createElement('div');
  root.className = 'cq-unit-perf-root';
  for (let i = 0; i < elementCount; i++) {
    const child = engine.document.createElement('div');
    child.className = 'cq-unit-perf-child';
    root.appendChild(child);
  }
  engine.document.body.appendChild(root);
  const plain = window.__auroraParseCSS(`
    .cq-unit-perf-root { width: 600px; container-type: inline-size }
    .cq-unit-perf-child { width: 60px; height: 2px }
  `);
  const units = window.__auroraParseCSS(`
    .cq-unit-perf-root { width: 600px; container-type: inline-size }
    .cq-unit-perf-child { width: 10cqi; height: 2px }
  `);
  const sample = sheet => {
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    const start = performance.now();
    engine.computeAllStyles();
    engine.layoutDocument();
    const elapsed = performance.now() - start;
    engine.styleSheets.pop();
    return elapsed;
  };
  sample(plain);
  sample(units);
  const plainTimes = [];
  const unitTimes = [];
  const deltas = [];
  for (let i = 0; i < sampleCount; i++) {
    let plainMs;
    let unitMs;
    if (i % 2 === 0) {
      plainMs = sample(plain);
      unitMs = sample(units);
    } else {
      unitMs = sample(units);
      plainMs = sample(plain);
    }
    plainTimes.push(plainMs);
    unitTimes.push(unitMs);
    deltas.push(unitMs - plainMs);
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const actual = {
    elements: elementCount,
    samples: sampleCount,
    plainMedianMs: +median(plainTimes).toFixed(2),
    unitsMedianMs: +median(unitTimes).toFixed(2),
    pairedAddedMedianMs: +median(deltas).toFixed(2),
    resolvedWidth: root.children[0]?._primaryBox?.contentW,
  };
  root.remove();
  engine.invalidate('style');
  engine.computeAllStyles();
  engine.layoutDocument();
  return actual;
}, { elementCount: count, sampleCount: runs });

console.log(JSON.stringify(result, null, 1));
await browser.close();
