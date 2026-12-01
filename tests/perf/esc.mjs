// Retraso del cierre del modal con Esc (el caso que hacía fallar la prueba
// de interacciones cuando el hilo se bloqueaba ~1 s).
//
//   node tests/perf/esc.mjs
import { openEngine } from './lib.mjs';

const runs = Number(process.env.PERF_RUNS || 3);
const { browser, page } = await openEngine();

for (let i = 0; i < runs; i++) {
  await page.evaluate(() => window.__ENGINE__.document.querySelector('#openModal').click());
  await page.waitForTimeout(700);
  const delay = await page.evaluate(
    () =>
      new Promise((res) => {
        const overlay = window.__ENGINE__.document.querySelector('#modalOverlay');
        const t0 = performance.now();
        const poll = () => {
          const now = performance.now();
          if (overlay.hidden) return res(+(now - t0).toFixed(0));
          if (now - t0 > 5000) return res(null);
          requestAnimationFrame(poll);
        };
        document
          .querySelector('canvas')
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        requestAnimationFrame(poll);
      }),
  );
  console.log(`run ${i + 1}: ${delay === null ? 'no cerró' : delay + ' ms'}`);
  await page.waitForTimeout(600);
}

await browser.close();
