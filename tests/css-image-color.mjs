import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 320, height = 240;
const rows = Array.from({ length: 6 }, (_, i) =>
  `<span id="opaque-row-${i}" style="display:inline-block;width:20px;height:20px"></span>${i < 5 ? '<br>' : ''}`,
).join('');
const clearRows = Array.from({ length: 6 }, (_, i) =>
  `<span id="clear-row-${i}" style="display:inline-block;width:20px;height:20px"></span>${i < 5 ? '<br>' : ''}`,
).join('');
const fixture = `
  <div id="solid-image" style="position:fixed;left:10px;top:10px;width:40px;height:40px;background:#0000ff image(rgb(255 0 0 / 50%)) no-repeat"></div>
  <div id="masked-image" style="position:fixed;left:10px;top:60px;width:40px;height:40px;background:red;mask-image:image(rgb(0 0 0 / 50%))"></div>
  <div id="opaque-flow" style="position:fixed;left:80px;top:10px;width:220px;height:120px;margin:0;padding:0;border:0;font:16px/20px Arial,sans-serif">
    <div style="float:left;width:80px;height:100px;margin:0;padding:0;border:0;background:#e03131;shape-outside:image(black);shape-margin:0"></div>${rows}
  </div>
  <div id="clear-flow" style="position:fixed;left:80px;top:145px;width:220px;height:120px;margin:0;padding:0;border:0;font:16px/20px Arial,sans-serif">
    <div style="float:left;width:80px;height:100px;margin:0;padding:0;border:0;background:#e03131;shape-outside:image(transparent);shape-margin:0"></div>${clearRows}
  </div>`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await enginePage.evaluate(markup => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    doc.body.innerHTML = markup;
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('background-image','image(red)'),
      CSS.supports('background','image(red)'),
      CSS.supports('mask-image','image(rgb(0 0 0 / 50%))'),
      CSS.supports('shape-outside','image(black)'),
      CSS.supports('shape-outside','image(red, blue)')
    ])`));
    const positions = prefix => Array.from({ length: 6 }, (_, i) => {
      const box = doc.getElementById(`${prefix}-row-${i}`)._primaryBox;
      return [box.x, box.y];
    });
    return { image: engine.canvas.toDataURL('image/png'), support,
      opaque: positions('opaque'), clear: positions('clear') };
  }, fixture);

  const nativePage = await browser.newPage({ viewport: { width, height } });
  await nativePage.goto('about:blank');
  await nativePage.evaluate(markup => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = markup;
  }, fixture);
  const native = await nativePage.evaluate(() => {
    const positions = prefix => Array.from({ length: 6 }, (_, i) => {
      const rect = document.getElementById(`${prefix}-row-${i}`).getBoundingClientRect();
      return [rect.x, rect.y];
    });
    return { support: [
      CSS.supports('background-image','image(red)'),
      CSS.supports('background','image(red)'),
      CSS.supports('mask-image','image(rgb(0 0 0 / 50%))'),
      CSS.supports('shape-outside','image(black)'),
      CSS.supports('shape-outside','image(red, blue)'),
    ], opaque: positions('opaque'), clear: positions('clear') };
  });

  const engineImage = PNG.sync.read(Buffer.from(engine.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await nativePage.screenshot());
  const sample = (png, x, y) => Array.from(png.data.slice((y * png.width + x) * 4, (y * png.width + x) * 4 + 4));
  const enginePixel = sample(engineImage, 20, 20), nativePixel = sample(nativeImage, 20, 20);
  const engineMaskPixel = sample(engineImage, 20, 70), nativeMaskPixel = sample(nativeImage, 20, 70);
  const lineDiffs = [...engine.opaque, ...engine.clear].flatMap((point, index) => {
    const ref = [...native.opaque, ...native.clear][index];
    return point.some((value, axis) => Math.abs(value - ref[axis]) > 1) ? [{ engine: point, chromium: ref }] : [];
  });
  const expectedOpaque = engine.opaque.slice(0, 5).every(([x]) => x >= 159) && engine.opaque[5][0] === 80;
  const expectedClear = engine.clear.every(([x]) => x === 80);
  const failures = [];
  if (JSON.stringify(engine.support) !== '[true,true,true,true,false]' ||
      JSON.stringify(engine.support) !== JSON.stringify(native.support)) failures.push(`CSS.supports engine=${JSON.stringify(engine.support)} Chromium=${JSON.stringify(native.support)}`);
  if (enginePixel.some((value, index) => Math.abs(value - nativePixel[index]) > 1)) {
    failures.push(`image() background pixel engine=${enginePixel} Chromium=${nativePixel}`);
  }
  if (engineMaskPixel.some((value, index) => Math.abs(value - nativeMaskPixel[index]) > 1)) {
    failures.push(`image() mask pixel engine=${engineMaskPixel} Chromium=${nativeMaskPixel}`);
  }
  if (lineDiffs.length || !expectedOpaque || !expectedClear) failures.push(`image() shape-outside line positions engine=${JSON.stringify({ opaque: engine.opaque, clear: engine.clear })} Chromium=${JSON.stringify(native)}`);
  console.log(`${failures.length ? 'FAIL' : 'PASS'} CSS Images 4 image(<color>) backgrounds and shape-outside`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
