// Mide el recálculo y layout con una página que usa consultas de contenedor.
// CONTAINER_ELEMENTS controla la cantidad de descendientes (por defecto 1000).
import { openEngine } from './lib.mjs';

const count = Math.max(1, Number(process.env.CONTAINER_ELEMENTS || 1000));
const { browser, page } = await openEngine();

const result = await page.evaluate((elementCount) => {
  const engine = window.__ENGINE__;
  const container = engine.document.createElement('div');
  container.className = 'cq-perf-container';
  for (let i = 0; i < elementCount; i++) {
    const child = engine.document.createElement('div');
    child.className = 'cq-perf-child';
    container.appendChild(child);
  }
  engine.document.body.appendChild(container);
  const baseSheet = window.__auroraParseCSS(`
    .cq-perf-container { width: 600px; container: perf / inline-size }
    .cq-perf-child { height: 10px }
  `);
  engine.styleSheets.push(baseSheet);
  engine.invalidate('style');
  let start = performance.now();
  engine.computeAllStyles();
  engine.layoutDocument();
  const baselineMs = performance.now() - start;

  const querySheet = window.__auroraParseCSS(`
    .cq-perf-child { height: 10px }
    @container perf (min-width: 500px) { .cq-perf-child { height: 12px } }
  `);
  engine.styleSheets.push(querySheet);
  engine.invalidate('style');
  let evaluations = 0;
  const evaluate = engine.evaluateContainerCondition.bind(engine);
  engine.evaluateContainerCondition = (...args) => {
    evaluations++;
    return evaluate(...args);
  };
  start = performance.now();
  engine.computeAllStyles();
  engine.layoutDocument();
  const elapsed = performance.now() - start;
  const actual = {
    elements: elementCount,
    evaluations,
    baselineMs: +baselineMs.toFixed(2),
    withQueriesMs: +elapsed.toFixed(2),
    firstChildHeight: container.children[0]?._computedStyle.get('height'),
    containerType: container._computedStyle.get('container-type'),
    containerName: container._computedStyle.get('container-name'),
    queryApplied: container.children[0]?._computedStyle.get('height') === '12px',
    containerWidth: container._primaryBox?.contentW,
  };
  engine.evaluateContainerCondition = evaluate;
  engine.styleSheets.pop();
  engine.styleSheets.pop();
  container.remove();
  engine.invalidate('style');
  engine.computeAllStyles();
  engine.layoutDocument();
  return actual;
}, count);

console.log(JSON.stringify(result, null, 1));
await browser.close();
