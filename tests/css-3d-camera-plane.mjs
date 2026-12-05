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
      return { image: engine.canvas.toDataURL('image/png'), rect: rectRaw ? JSON.parse(rectRaw) : null };
    }, testCase.markup);
    const referenceMarkup = `<!doctype html><style>html,body{margin:0;width:${viewport.width}px;height:${viewport.height}px;overflow:hidden;background:#fff}</style>${testCase.markup}`;
    await referencePage.evaluate(markup => { document.open(); document.write(markup); document.close(); }, referenceMarkup);
    const nativeApi = await referencePage.evaluate(() => {
      const rect = document.getElementById('camera-plane-probe').getBoundingClientRect();
      return [rect.left, rect.top, rect.width, rect.height];
    });
    const engineImage = PNG.sync.read(Buffer.from(engineDataUrl.image.split(',')[1], 'base64'));
    const nativeImage = PNG.sync.read(await referencePage.screenshot());
    const diff = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
    const diffPercent = 100 * diff / (nativeImage.width * nativeImage.height);
    const rectDelta = engineDataUrl.rect && nativeApi
      ? Math.max(...engineDataUrl.rect.map((value, index) => Math.abs(value - nativeApi[index])))
      : Infinity;
    results.push({ name: testCase.name, diffPercent: +diffPercent.toFixed(3), rectDelta: +rectDelta.toFixed(4) });
  }

  const pass = results.every(result => result.diffPercent < 2 && result.rectDelta < 0.05);
  console.log(`${pass ? 'PASS' : 'FAIL'} 3D camera-plane paint and bounding geometry`);
  console.log(JSON.stringify(results));
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
