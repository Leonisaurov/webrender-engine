// Perfil de CPU de una acción concreta (por defecto: cerrar el modal con Esc).
// Usa el Profiler de CDP e imprime las funciones que más tiempo consumen.
//
//   node tests/perf/profile.mjs
//   PERF_ACTION=layout node tests/perf/profile.mjs
import { openEngine } from './lib.mjs';

const action = process.env.PERF_ACTION || 'esc';
const { browser, page } = await openEngine();

await page.send('Profiler.enable');
await page.send('Profiler.setSamplingInterval', { interval: 100 });

if (action === 'esc') {
  await page.evaluate(() => window.__ENGINE__.document.querySelector('#openModal').click());
  await page.waitForTimeout(900);
}

await page.send('Profiler.start');

if (action === 'esc') {
  await page.evaluate(() => {
    document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await page.waitForTimeout(1200);
} else {
  await page.evaluate(() => {
    const E = window.__ENGINE__;
    for (let i = 0; i < 3; i++) {
      E.dirtyLayout = true;
      E.layoutDocument();
    }
  });
}

const { profile } = await page.send('Profiler.stop');

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
for (let i = 0; i < profile.samples.length; i++) {
  const id = profile.samples[i];
  const dt = profile.timeDeltas[i] ?? 0;
  self.set(id, (self.get(id) || 0) + dt);
}
const rows = [...self.entries()]
  .map(([id, us]) => {
    const f = byId.get(id).callFrame;
    const where = `${(f.url || '').split('/').pop().slice(0, 16)}:${f.lineNumber}`;
    return { fn: `${f.functionName || '(anon)'} @${where}`, ms: us / 1000 };
  })
  .sort((a, b) => b.ms - a.ms)
  .slice(0, 20);

console.log(rows.map((r) => `${String(Math.round(r.ms)).padStart(6)}ms  ${r.fn}`).join('\n'));
await browser.close();
