// Perfil CPU dentro de paint(): solo muestras cuya pila pasa por PaintEngine.paint,
// para no contaminar con el bucle rAF del documento.
//
//   node tests/perf/paintprofile.mjs
import { openEngine } from './lib.mjs';

const { browser, page } = await openEngine();
await page.send('Profiler.enable');
await page.send('Profiler.setSamplingInterval', { interval: 40 });
await page.send('Profiler.start');
const ms = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const s = performance.now();
  for (let i = 0; i < 15; i++) E.paint();
  return +((performance.now() - s) / 15).toFixed(1);
});
const { profile } = await page.send('Profiler.stop');

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);

const insidePaint = (id) => {
  let cur = id;
  while (cur !== undefined) {
    const n = byId.get(cur);
    if (n && n.callFrame.functionName === 'paint') return true;
    cur = parent.get(cur);
  }
  return false;
};

const self = new Map();
let counted = 0;
for (let i = 0; i < profile.samples.length; i++) {
  const id = profile.samples[i];
  if (!insidePaint(id)) continue;
  const dt = profile.timeDeltas[i] ?? 0;
  counted += dt;
  self.set(id, (self.get(id) || 0) + dt);
}
const agg = new Map();
for (const [id, us] of self) {
  const f = byId.get(id).callFrame;
  const key = `${f.functionName || '(anon)'} @${(f.url || 'native').split('/').pop().slice(0, 22)}:${f.lineNumber + 1}`;
  agg.set(key, (agg.get(key) || 0) + us);
}
console.log('avg paint ms', ms, '| muestras dentro de paint:', +(counted / 1000).toFixed(0), 'ms de', +(profile.endTime - profile.startTime).toFixed(0));
console.log([...agg.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 24)
  .map(([k, us]) => `${String(Math.round(us / 150) / 10).padStart(7)}ms  ${k}`)
  .join('\n'));
await browser.close();
