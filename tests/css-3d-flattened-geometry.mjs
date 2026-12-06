import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 800, height: 500 };
const deviceScaleFactor = Number(process.env.DPR) || 1;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const markup = `
  <div id="flat-parent" style="position:fixed;left:40px;top:70px;width:300px;height:260px;background:#eeeeee;transform:perspective(420px) rotateY(34deg);transform-style:flat">
    <div id="flat-child" style="position:absolute;left:20px;top:25px;width:110px;height:100px;background:#345bdb;transform:rotateY(42deg) translateZ(70px);transform-origin:center"></div>
    <div id="flat-wrapper" style="position:absolute;left:145px;top:75px;width:130px;height:140px;transform:rotateX(18deg);transform-style:preserve-3d">
      <div id="flat-grandchild" style="position:absolute;left:8px;top:15px;width:110px;height:100px;background:#f21d4b;transform:rotateY(35deg) translateZ(60px)"></div>
    </div>
  </div>
  <div id="preserve-parent" style="position:fixed;left:430px;top:70px;width:300px;height:260px;background:#eeeeee;transform:perspective(420px) rotateY(34deg);transform-style:preserve-3d">
    <div id="preserve-wrapper" style="position:absolute;left:20px;top:25px;width:250px;height:190px;transform-style:preserve-3d">
      <div id="preserve-child" style="position:absolute;left:10px;top:10px;width:200px;height:150px;background:#12b886;transform:rotateY(42deg) translateZ(70px);transform-origin:center"></div>
    </div>
  </div>
  <div id="scroll-parent" style="position:fixed;left:270px;top:360px;width:240px;height:120px;overflow:auto;background:#eeeeee;transform:perspective(500px) rotateY(25deg);transform-style:preserve-3d">
    <div style="position:relative;width:240px;height:320px">
      <div id="scrolled-child" style="position:absolute;left:45px;top:155px;width:130px;height:100px;background:#f7b731;transform:rotateY(35deg) translateZ(40px)"></div>
    </div>
  </div>
  <div style="height:900px"></div>
  <div id="root-scroll-parent" style="position:absolute;left:80px;top:620px;width:300px;height:240px;background:#eeeeee;transform:perspective(420px) rotateY(34deg);transform-style:flat">
    <div id="root-scroll-child" style="position:absolute;left:40px;top:35px;width:160px;height:130px;background:#345bdb;transform:rotateY(42deg) translateZ(70px)"></div>
  </div>`;

try {
  const enginePage = await browser.newPage({ viewport, deviceScaleFactor });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await enginePage.evaluate(markup => {
    const engine = window.__ENGINE__;
    engine.document.documentElement.style.cssText = 'margin:0;background:#fff';
    engine.document.body.style.cssText = 'margin:0;background:#fff';
    engine.document.body.innerHTML = markup;
    engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    engine.scriptRuntime.evalScript(`document.getElementById('scroll-parent').scrollTop = 100`);
    engine.scriptRuntime.evalScript('window.scrollTo({top:300,behavior:"instant"})');
    engine.flushLayout(); engine.paint();
    const ids = ['flat-parent', 'flat-child', 'flat-wrapper', 'flat-grandchild', 'preserve-parent', 'preserve-wrapper', 'preserve-child', 'scrolled-child', 'root-scroll-parent', 'root-scroll-child'];
    const rects = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(ids)}.map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    }))`));
    return { image: engine.canvas.toDataURL('image/png'), rects };
  }, markup);

  const referencePage = await browser.newPage({ viewport, deviceScaleFactor });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(({ markup, viewport }) => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0;width:${viewport.width}px;height:${viewport.height}px;overflow:hidden;background:#fff}</style>${markup}`);
    document.close();
  }, { markup, viewport });
  await referencePage.waitForTimeout(80);
  await referencePage.evaluate(() => { document.getElementById('scroll-parent').scrollTop = 100; });
  await referencePage.evaluate(() => { window.scrollTo({ top: 300, behavior: 'instant' }); });
  const ids = ['flat-parent', 'flat-child', 'flat-wrapper', 'flat-grandchild', 'preserve-parent', 'preserve-wrapper', 'preserve-child', 'scrolled-child', 'root-scroll-parent', 'root-scroll-child'];
  const reference = await referencePage.evaluate(ids => {
    const rects = ids.map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    });
    const points = Object.fromEntries(['flat-child', 'flat-grandchild', 'preserve-child', 'scrolled-child', 'root-scroll-child'].map(id => {
      const rect = document.getElementById(id).getBoundingClientRect();
      const candidates = [];
      for (let y = Math.max(0, Math.floor(rect.top)); y < Math.min(innerHeight, rect.bottom); y += 4) {
        for (let x = Math.max(0, Math.floor(rect.left)); x < Math.min(innerWidth, rect.right); x += 4) {
          if (document.elementFromPoint(x + 2, y + 2)?.id === id) candidates.push([x + 2, y + 2]);
        }
      }
      if (!candidates.length) return [id, null];
      const score = ([x, y]) => {
        let hits = 0;
        for (const dy of [-8, -4, 0, 4, 8]) for (const dx of [-8, -4, 0, 4, 8]) {
          if (document.elementFromPoint(x + dx, y + dy)?.id === id) hits++;
        }
        return hits;
      };
      candidates.sort((a, b) => score(b) - score(a));
      return [id, candidates[0]];
    }));
    return { rects, points };
  }, ids);
  const engineHits = await enginePage.evaluate(points => Object.fromEntries(Object.entries(points).map(([id, point]) => {
    if (!point) return [id, null];
    const [clientX, clientY] = point;
    const { x: scrollX, y: scrollY } = window.__ENGINE__.rootScroll;
    const hit = window.__ENGINE__.input.hit({ clientX, clientY, docX: clientX + scrollX, docY: clientY + scrollY });
    return [id, hit?.element?.id ?? null];
  })), reference.points);

  const engineImage = PNG.sync.read(Buffer.from(engine.image.split(',')[1], 'base64'));
  const referenceImage = PNG.sync.read(await referencePage.screenshot());
  const diffPixels = pixelmatch(referenceImage.data, engineImage.data, null,
    referenceImage.width, referenceImage.height, { threshold: 0.12 });
  const pageDiffPercent = 100 * diffPixels / (referenceImage.width * referenceImage.height);
  const rectDeltas = engine.rects.map((rect, index) => Math.max(...rect.map((value, i) => Math.abs(value - reference.rects[index][i]))));
  const hitsPass = Object.entries(reference.points).every(([id, point]) => point && engineHits[id] === id);
  const pass = pageDiffPercent < 1 && rectDeltas.every(delta => delta < 0.1) && hitsPass;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS 3D flattening geometry and hit testing`);
  console.log(JSON.stringify({ pageDiffPercent: +pageDiffPercent.toFixed(4), rectDeltas, referencePoints: reference.points, engineHits }));
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
