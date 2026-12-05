import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const failures = [];
try {
  for (const dpr of [1, 2]) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: dpr });
    await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    const report = await page.evaluate(async () => {
      const engine = window.__ENGINE__;
      const svgUrl = (size, color) => `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="${color}"/></svg>`,
      )}`;
      const oneX = svgUrl(30, 'red');
      const twoX = svgUrl(60, 'magenta');
      const source = `image-set(url("${oneX}") 1x, url("${twoX}") 2x)`;
      const longhand = engine.document.createElement('div');
      longhand.setAttribute('style', `position:fixed;left:100px;top:100px;width:60px;height:60px;background-image:${source};background-repeat:no-repeat;background-size:30px 30px`);
      engine.document.body.appendChild(longhand);
      const shorthand = engine.document.createElement('div');
      shorthand.setAttribute('style', `position:fixed;left:180px;top:100px;width:60px;height:60px;background:${source} no-repeat 0 0 / 30px 30px`);
      engine.document.body.appendChild(shorthand);
      engine.invalidate('style'); engine.flushLayout();
      await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
      engine.invalidate('layout'); engine.flushLayout(); engine.paint();
      const actualDpr = engine.canvas.width / 900;
      const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * actualDpr), Math.round(y * actualDpr), 1, 1).data);
      const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('background-image', ${JSON.stringify(source)}),
        CSS.supports('background', ${JSON.stringify(`${source} no-repeat 0 0 / 30px 30px`)}),
        CSS.supports('background-image', 'image-set(url("a.png") 1x 2x)')
      ])`));
      return {
        actualDpr,
        longhandPixel: pixel(105, 105),
        shorthandPixel: pixel(185, 105),
        oneXLoaded: !!engine.resources.getCachedImage(oneX),
        twoXLoaded: !!engine.resources.getCachedImage(twoX),
        supports,
        oneX,
        twoX,
        source,
      };
    });

    const nativeSupports = await page.evaluate(source => [
      CSS.supports('background-image', source),
      CSS.supports('background', `${source} no-repeat 0 0 / 30px 30px`),
      CSS.supports('background-image', 'image-set(url("a.png") 1x 2x)'),
    ], report.source);
    await page.evaluate(source => {
      const longhand = document.createElement('div');
      longhand.style.cssText = `position:fixed;left:1000px;top:100px;width:60px;height:60px;background-image:${source};background-repeat:no-repeat;background-size:30px 30px`;
      document.body.appendChild(longhand);
      const shorthand = document.createElement('div');
      shorthand.style.cssText = `position:fixed;left:1080px;top:100px;width:60px;height:60px;background:${source} no-repeat 0 0 / 30px 30px`;
      document.body.appendChild(shorthand);
    }, report.source);
    const screenshot = await page.screenshot();
    const png = PNG.sync.read(screenshot);
    const scale = png.width / 1400;
    const sample = (x, y) => Array.from(png.data.slice(
      (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4,
      (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4 + 4,
    ));
    const nativeLonghandPixel = sample(1005, 105);
    const nativeShorthandPixel = sample(1085, 105);
    const expected = dpr === 1 ? [255, 0, 0] : [255, 0, 255];
    for (const [name, actual, native] of [
      ['longhand', report.longhandPixel, nativeLonghandPixel],
      ['shorthand', report.shorthandPixel, nativeShorthandPixel],
    ]) {
      if (actual.slice(0, 3).some((channel, index) => Math.abs(channel - expected[index]) > 4) ||
          actual.some((channel, index) => Math.abs(channel - native[index]) > 4)) {
        failures.push(`DPR ${dpr} ${name} background image-set differs: Aurora ${JSON.stringify(actual)}, Chromium ${JSON.stringify(native)}`);
      }
    }
    if (report.actualDpr < dpr - 0.1 || report.oneXLoaded !== (dpr === 1) || report.twoXLoaded !== (dpr === 2)) {
      failures.push(`DPR ${dpr} background image-set loaded wrong candidates: ${JSON.stringify({
        actualDpr: report.actualDpr, oneXLoaded: report.oneXLoaded, twoXLoaded: report.twoXLoaded,
      })}`);
    }
    if (JSON.stringify(report.supports) !== JSON.stringify(nativeSupports) || report.supports[2] !== false) {
      failures.push(`DPR ${dpr} image-set supports grammar differs: Aurora ${JSON.stringify(report.supports)}, Chromium ${JSON.stringify(nativeSupports)}`);
    }
    await page.close();
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} background image-set selection, shorthand, precaching, and pixels match Chromium at DPR 1 and 2`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
