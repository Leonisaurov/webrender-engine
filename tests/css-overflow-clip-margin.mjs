import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 1280, height = 800;
const fixture = `
  <div id="clip" style="position:fixed;left:50px;top:50px;width:60px;height:60px;border-radius:20px;background:white;overflow:clip;overflow-clip-margin:10px">
    <div id="corner" style="position:absolute;left:-8px;top:-8px;width:20px;height:20px;background:blue"></div>
    <div id="extended" style="position:absolute;left:55px;top:20px;width:12px;height:12px;background:red"></div>
    <div id="fixed" style="position:fixed;left:100px;top:150px;width:12px;height:12px;background:green"></div>
  </div>
  <div id="axis-clip" style="position:fixed;left:200px;top:50px;width:60px;height:30px;background:white;overflow-x:clip;overflow-y:visible;overflow-clip-margin:10px">
    <div id="axis" style="position:absolute;left:55px;top:20px;width:12px;height:12px;background:green"></div>
  </div>
  <div id="scroll-clip" style="position:fixed;left:350px;top:50px;width:60px;height:30px;background:white;overflow:hidden;overflow-clip-margin:-5px">
    <div id="inset-child" style="position:absolute;left:45px;top:5px;width:12px;height:12px;background:purple"></div>
  </div>`;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const pixel = (png, x, y) => Array.from(png.data.slice((y * png.width + x) * 4, (y * png.width + x) * 4 + 4));

try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await enginePage.evaluate((markup) => {
    const engine = window.__ENGINE__, doc = engine.document;
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const host = doc.createElement('div'); host.innerHTML = markup;
    while (host.firstChild) doc.body.appendChild(host.firstChild);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      hits: [doc.elementFromPoint(115, 75)?.id ?? '', doc.elementFromPoint(42, 42)?.id ?? '', doc.elementFromPoint(105, 155)?.id ?? '', doc.elementFromPoint(265, 81)?.id ?? '', doc.elementFromPoint(402, 60)?.id ?? '', doc.elementFromPoint(406, 60)?.id ?? ''],
      margin: doc.getElementById('clip')._computedStyle.get('overflow-clip-margin'),
    };
  }, fixture);

  const nativePage = await browser.newPage({ viewport: { width, height } });
  await nativePage.evaluate((markup) => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    document.body.innerHTML = markup;
  }, fixture);
  const native = await nativePage.evaluate(() => [
    document.elementFromPoint(115, 75)?.id ?? '', document.elementFromPoint(42, 42)?.id ?? '', document.elementFromPoint(105, 155)?.id ?? '', document.elementFromPoint(265, 81)?.id ?? '', document.elementFromPoint(402, 60)?.id ?? '', document.elementFromPoint(406, 60)?.id ?? '',
  ]);
  const engineImage = PNG.sync.read(Buffer.from(engine.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await nativePage.screenshot());
  const samples = [
    { point: [115, 75], engine: pixel(engineImage, 115, 75), chromium: pixel(nativeImage, 115, 75) },
    { point: [42, 42], engine: pixel(engineImage, 42, 42), chromium: pixel(nativeImage, 42, 42) },
    { point: [50, 50], engine: pixel(engineImage, 50, 50), chromium: pixel(nativeImage, 50, 50) },
    { point: [105, 155], engine: pixel(engineImage, 105, 155), chromium: pixel(nativeImage, 105, 155) },
    { point: [265, 81], engine: pixel(engineImage, 265, 81), chromium: pixel(nativeImage, 265, 81) },
    { point: [402, 60], engine: pixel(engineImage, 402, 60), chromium: pixel(nativeImage, 402, 60) },
    { point: [406, 60], engine: pixel(engineImage, 406, 60), chromium: pixel(nativeImage, 406, 60) },
  ];
  const failures = [];
  if (JSON.stringify(engine.hits.slice(0, 3)) !== JSON.stringify(native.slice(0, 3)) ||
      engine.hits[0] !== 'extended' || engine.hits[1] === 'corner' || engine.hits[2] !== 'fixed' || engine.hits[3] !== 'axis' ||
      engine.hits[4] !== 'inset-child' || engine.hits[5] === 'inset-child') {
    failures.push(`overflow clip-margin hit test engine=${JSON.stringify(engine.hits)} Chromium=${JSON.stringify(native)}`);
  }
  if (engine.margin !== '10px') failures.push(`computed overflow-clip-margin=${engine.margin}`);
  for (const sample of samples.slice(0, 4)) {
    if (sample.engine.some((value, index) => value !== sample.chromium[index])) {
      failures.push(`clip margin pixel ${sample.point}: engine=${sample.engine} Chromium=${sample.chromium}`);
    }
  }
  const axisSample = samples[4];
  if (JSON.stringify(axisSample.engine) !== '[0,128,0,255]') {
    failures.push(`single-axis overflow clip margin did not paint per CSS Overflow: ${JSON.stringify(axisSample.engine)}`);
  }
  if (JSON.stringify(samples[5].engine) !== '[128,0,128,255]' || JSON.stringify(samples[6].engine) !== '[255,255,255,255]') {
    failures.push(`negative overflow-clip-margin did not inset the scrollport clip: ${JSON.stringify(samples.slice(5).map(sample => sample.engine))}`);
  }
  const chromiumDiffers = native[3] !== 'axis' || axisSample.chromium[0] !== 0 || axisSample.chromium[1] !== 128 ||
    native[4] !== 'inset-child' || native[5] === 'inset-child';
  console.log(`${failures.length ? 'FAIL' : 'PASS'} overflow-clip-margin painting and hit testing${chromiumDiffers ? ' (Chromium differs on single-axis expansion or negative scrollport insets)' : ''}`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
