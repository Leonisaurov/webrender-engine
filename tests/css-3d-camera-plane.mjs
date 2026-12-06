import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 700, height: 500 };
const deviceScaleFactor = Number(process.env.DPR) || 1;
const cases = [
  {
    name: 'rotateY crosses camera plane',
    markup: '<div id="camera-plane-probe" style="position:fixed;left:200px;top:150px;width:280px;height:200px;background:#345bdb;transform:perspective(60px) rotateY(-80deg);transform-origin:50% 50%"></div>',
  },
  {
    name: 'rotateX crosses camera plane',
    markup: '<div id="camera-plane-probe" style="position:fixed;left:220px;top:120px;width:260px;height:260px;background:#12b886;transform:perspective(90px) rotateX(82deg);transform-origin:50% 50%"></div>',
  },
  {
    name: 'transparent transformed group crosses camera plane',
    markup: '<div id="camera-plane-probe" style="position:fixed;left:200px;top:150px;width:280px;height:200px;opacity:.62;transform:perspective(60px) rotateY(-80deg);transform-origin:50% 50%"><div style="position:absolute;left:0;top:0;width:50%;height:100%;background:#345bdb"></div><div style="position:absolute;left:50%;top:0;width:50%;height:100%;background:#f7b731"></div></div>',
  },
  {
    name: 'child under perspective parent crosses camera plane',
    markup: '<div style="position:fixed;left:190px;top:130px;width:300px;height:240px;perspective:70px;perspective-origin:50% 50%"><div id="camera-plane-probe" style="position:absolute;left:10px;top:20px;width:280px;height:200px;background:#f21d4b;transform:rotateY(-80deg);transform-origin:50% 50%"></div></div>',
  },
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport, deviceScaleFactor });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const referencePage = await browser.newPage({ viewport, deviceScaleFactor });
  await referencePage.goto('about:blank');

  const results = [];
  for (const testCase of cases) {
    const engineDataUrl = await enginePage.evaluate(markup => {
      const engine = window.__ENGINE__;
      engine.document.documentElement.setAttribute('style', 'margin:0;background:#fff');
      engine.document.body.setAttribute('style', 'margin:0;background:#fff');
      engine.document.body.innerHTML = markup;
      engine.invalidate('dom'); engine.flushLayout(); engine.paint();
      const rectRaw = engine.scriptRuntime.evalScript(`(()=>{const r=document.getElementById('camera-plane-probe').getBoundingClientRect();return JSON.stringify([r.left,r.top,r.width,r.height])})()`);
      const scale = engine.canvas.width / 700;
      const points = [], missed = [];
      const pixels = engine.ctx2d.getImageData(0, 0, engine.canvas.width, engine.canvas.height).data;
      const visiblyPainted = (x, y) => {
        if (x < 0 || y < 0 || x >= 700 || y >= 500) return false;
        const pixel = (Math.floor(y * scale) * engine.canvas.width + Math.floor(x * scale)) * 4;
        return 765 - pixels[pixel] - pixels[pixel + 1] - pixels[pixel + 2] >= 90;
      };
      for (let y = 5; y < 500; y += 10) for (let x = 5; x < 700; x += 10) {
        if (![[-2, 0], [2, 0], [0, -2], [0, 2]].every(([dx, dy]) => visiblyPainted(x + dx, y + dy))) continue;
        points.push([x, y]);
        let hit = engine.input.hit({ clientX: x, clientY: y, docX: x, docY: y })?.element ?? null;
        while (hit && hit.id !== 'camera-plane-probe') hit = hit.parentElement;
        if (!hit) missed.push([x, y]);
      }
      return { image: engine.canvas.toDataURL('image/png'), rect: rectRaw ? JSON.parse(rectRaw) : null, points, missed };
    }, testCase.markup);
    const referenceMarkup = `<!doctype html><style>html,body{margin:0;width:${viewport.width}px;height:${viewport.height}px;overflow:hidden;background:#fff}</style>${testCase.markup}`;
    await referencePage.evaluate(markup => { document.open(); document.write(markup); document.close(); }, referenceMarkup);
    const nativeApi = await referencePage.evaluate(() => {
      const rect = document.getElementById('camera-plane-probe').getBoundingClientRect();
      return [rect.left, rect.top, rect.width, rect.height];
    });
    const nativeHits = await referencePage.evaluate(points => points.filter(([x, y]) => {
      let hit = document.elementFromPoint(x, y);
      while (hit && hit.id !== 'camera-plane-probe') hit = hit.parentElement;
      return !!hit;
    }).length, engineDataUrl.points);
    const engineImage = PNG.sync.read(Buffer.from(engineDataUrl.image.split(',')[1], 'base64'));
    const nativeImage = PNG.sync.read(await referencePage.screenshot());
    const diff = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
    const diffPercent = 100 * diff / (nativeImage.width * nativeImage.height);
    const rectDelta = engineDataUrl.rect && nativeApi
      ? Math.max(...engineDataUrl.rect.map((value, index) => Math.abs(value - nativeApi[index])))
      : Infinity;
    results.push({
      name: testCase.name,
      diffPercent: +diffPercent.toFixed(3),
      rectDelta: +rectDelta.toFixed(4),
      visibleSamples: engineDataUrl.points.length,
      engineVisibleHits: engineDataUrl.points.length - engineDataUrl.missed.length,
      engineMissExamples: engineDataUrl.missed.slice(0, 6),
      chromiumVisibleHits: nativeHits,
    });
  }

  const pass = results.every(result => result.diffPercent < 2 && result.rectDelta < 0.05 && result.engineVisibleHits === result.visibleSamples);
  console.log(`${pass ? 'PASS' : 'FAIL'} 3D camera-plane paint, API geometry and visible-surface hit testing`);
  console.log(JSON.stringify(results));
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
