// Prueba de runtime de animaciones: fadeUp debe ejecutarse UNA vez (0 → 1 y
// quedarse), blobFloat debe seguir en bucle, y el coste por frame debe bajar
// (recascada solo cuando toca).
import pw from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1860, height: 1020 } });
await page.goto('http://localhost:3000/?doc=/target/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(300);

const samples = [];
for (let i = 0; i < 14; i++) {
  const s = await page.evaluate(() => {
    const E = window.__ENGINE__;
    const copy = E.document.querySelector('.hero-copy');
    const visual = E.document.querySelector('.hero-visual');
    const dot = E.document.querySelector('.pulse-dot');
    return {
      t: Math.round(performance.now()),
      copyOpacity: +((copy._computedStyle.get('opacity') ?? '1')),
      visualOpacity: +((visual._computedStyle.get('opacity') ?? '1')),
      dotTransform: dot._computedStyle.get('transform'),
      fps: E.fps,
      anims: E.animationEngine.hasActiveAnimations(),
      running: E.animationEngine.hasRunningAnimations(),
    };
  });
  samples.push(s);
  await page.waitForTimeout(350);
}
console.log('t(ms)  copy  visual  fps  anims  running  dot-transform');
for (const s of samples) {
  console.log(String(s.t).padEnd(6), String(s.copyOpacity).padEnd(5), String(s.visualOpacity).padEnd(7), String(s.fps).padEnd(4), String(s.anims).padEnd(6), String(s.running).padEnd(8), s.dotTransform.slice(0, 40));
}
// verificación: tras ~2s la opacidad de copy debe ser 1 y permanecer
const tail = samples.slice(6);
const stable = tail.every(s => s.copyOpacity === 1 && s.visualOpacity === 1);
const dotMoves = new Set(samples.map(s => s.dotTransform)).size > 1;
console.log('\nfadeUp termina y se queda:', stable ? 'SÍ ✓' : 'NO ✗');
console.log('pulse-dot anima en bucle (transform cambia):', dotMoves ? 'SÍ ✓' : 'NO ✗');
await browser.close();
