// Perfil CPU de varias pasadas de pintado: funciones JS que más pesan
// (independientemente de las llamadas a canvas).
//
//   node tests/perf/paintprof.mjs
import { openEngine } from './lib.mjs';

const { browser, page } = await openEngine();
await page.send('Profiler.enable');
await page.send('Profiler.setSamplingInterval', { interval: 50 });
await page.send('Profiler.start');
const ms = await page.evaluate(() => {
  const E = window.__ENGINE__;
  const s = performance.now();
  for (let i = 0; i < 12; i++) E.paint();
  return +((performance.now() - s) / 12).toFixed(1);
});
const { profile } = await page.send('Profiler.stop');

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
for (let i = 0; i < profile.samples.length; i++) {
  const id = profile.samples[i];
  self.set(id, (self.get(id) || 0) + (profile.timeDeltas[i] ?? 0));
}
console.log('avg paint ms', ms);
console.log([...self.entries()]
  .map(([id, us]) => {
    const f = byId.get(id).callFrame;
    return { fn: `${f.functionName || '(anon)'} @${(f.url || '').split('/').pop().slice(0, 20)}:${f.lineNumber + 1}`, ms: us / 12000 };
  })
  .sort((a, b) => b.ms - a.ms)
  .slice(0, 22)
  .map((r) => `${String(Math.round(r.ms * 10) / 10).padStart(7)}ms  ${r.fn}`)
  .join('\n'));
await browser.close();
