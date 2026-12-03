// Compara recascada/layout de reglas equivalentes con y sin @scope.
// SCOPE_ELEMENTS controla la cantidad de descendientes (por defecto 1000).
import { openEngine } from './lib.mjs';

const count = Math.max(1, Number(process.env.SCOPE_ELEMENTS || 1000));
const runs = Math.max(3, Number(process.env.SCOPE_RUNS || 5));
const { browser, page } = await openEngine();

const result = await page.evaluate(({ elementCount, sampleCount }) => {
  const engine = window.__ENGINE__;
  const root = engine.document.createElement('div');
  root.className = 'scope-perf-root';
  for (let i = 0; i < elementCount; i++) {
    const child = engine.document.createElement('div');
    child.className = 'scope-perf-child';
    root.appendChild(child);
  }
  engine.document.body.appendChild(root);
  const plain = window.__auroraParseCSS('.scope-perf-child { padding-left: 2px }');
  const scoped = window.__auroraParseCSS(`
    @scope (.scope-perf-root) { .scope-perf-child { padding-left: 2px } }
  `);
  const sample = (sheet) => {
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    const start = performance.now();
    engine.computeAllStyles();
    engine.layoutDocument();
    const elapsed = performance.now() - start;
    engine.styleSheets.pop();
    return elapsed;
  };
  const plainTimes = [];
  const scopedTimes = [];
  const pairedDeltas = [];
  sample(plain);
  sample(scoped);
  for (let i = 0; i < sampleCount; i++) {
    const plainFirst = i % 2 === 0;
    let plainMs;
    let scopedMs;
    if (plainFirst) {
      plainMs = sample(plain);
      scopedMs = sample(scoped);
    } else {
      scopedMs = sample(scoped);
      plainMs = sample(plain);
    }
    plainTimes.push(plainMs);
    scopedTimes.push(scopedMs);
    pairedDeltas.push(scopedMs - plainMs);
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const actual = {
    elements: elementCount,
    samples: sampleCount,
    plainMedianMs: +median(plainTimes).toFixed(2),
    scopedMedianMs: +median(scopedTimes).toFixed(2),
    pairedAddedMedianMs: +median(pairedDeltas).toFixed(2),
    scopeMatched: root.children[0]?._computedStyle.get('padding-left') === '2px',
  };
  root.remove();
  engine.invalidate('style');
  engine.computeAllStyles();
  engine.layoutDocument();
  return actual;
}, { elementCount: count, sampleCount: runs });

console.log(JSON.stringify(result, null, 1));
await browser.close();
