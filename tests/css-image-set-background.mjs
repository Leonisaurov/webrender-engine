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
      const maskOneX = svgUrl(30, 'white');
      const maskTwoX = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="white" fill-opacity="0"/></svg>')}`;
      const maskSource = `image-set(url("${maskOneX}") 1x, url("${maskTwoX}") 2x)`;
      const longhand = engine.document.createElement('div');
      longhand.setAttribute('style', `position:fixed;left:100px;top:100px;width:60px;height:60px;background-image:${source};background-repeat:no-repeat;background-size:30px 30px`);
      engine.document.body.appendChild(longhand);
      const shorthand = engine.document.createElement('div');
      shorthand.setAttribute('style', `position:fixed;left:180px;top:100px;width:60px;height:60px;background:${source} no-repeat 0 0 / 30px 30px`);
      engine.document.body.appendChild(shorthand);
      const maskBackdrop = engine.document.createElement('div');
      maskBackdrop.setAttribute('style', 'position:fixed;left:260px;top:100px;width:60px;height:60px;background:blue');
      engine.document.body.appendChild(maskBackdrop);
      const masked = engine.document.createElement('div');
      masked.setAttribute('style', `position:fixed;left:260px;top:100px;width:60px;height:60px;background:red;mask-image:${maskSource};mask-mode:alpha;mask-repeat:no-repeat;mask-size:30px 30px`);
      engine.document.body.appendChild(masked);
      engine.invalidate('style'); engine.flushLayout();
      await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
      engine.invalidate('layout'); engine.flushLayout(); engine.paint();
      const actualDpr = engine.canvas.width / 900;
      const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * actualDpr), Math.round(y * actualDpr), 1, 1).data);
      const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('background-image', ${JSON.stringify(source)}),
        CSS.supports('background', ${JSON.stringify(`${source} no-repeat 0 0 / 30px 30px`)}),
        CSS.supports('background-image', 'image-set(url("a.png") 1x 2x)'),
        CSS.supports('mask-image', ${JSON.stringify(maskSource)})
      ])`));
      return {
        actualDpr,
        longhandPixel: pixel(105, 105),
        shorthandPixel: pixel(185, 105),
        maskPixel: pixel(265, 105),
        oneXLoaded: !!engine.resources.getCachedImage(oneX),
        twoXLoaded: !!engine.resources.getCachedImage(twoX),
        maskOneXLoaded: !!engine.resources.getCachedImage(maskOneX),
        maskTwoXLoaded: !!engine.resources.getCachedImage(maskTwoX),
        supports,
        oneX,
        twoX,
        maskSource,
        source,
      };
    });

    const nativeSupports = await page.evaluate(({ source, maskSource }) => [
      CSS.supports('background-image', source),
      CSS.supports('background', `${source} no-repeat 0 0 / 30px 30px`),
      CSS.supports('background-image', 'image-set(url("a.png") 1x 2x)'),
      CSS.supports('mask-image', maskSource),
    ], { source: report.source, maskSource: report.maskSource });
    await page.evaluate(({ source, maskSource }) => {
      const longhand = document.createElement('div');
      longhand.style.cssText = `position:fixed;left:1000px;top:100px;width:60px;height:60px;background-image:${source};background-repeat:no-repeat;background-size:30px 30px`;
      document.body.appendChild(longhand);
      const shorthand = document.createElement('div');
      shorthand.style.cssText = `position:fixed;left:1080px;top:100px;width:60px;height:60px;background:${source} no-repeat 0 0 / 30px 30px`;
      document.body.appendChild(shorthand);
      const maskBackdrop = document.createElement('div');
      maskBackdrop.style.cssText = 'position:fixed;left:1160px;top:100px;width:60px;height:60px;background:blue';
      document.body.appendChild(maskBackdrop);
      const masked = document.createElement('div');
      masked.style.cssText = `position:fixed;left:1160px;top:100px;width:60px;height:60px;background:red;mask-image:${maskSource};mask-mode:alpha;mask-repeat:no-repeat;mask-size:30px 30px`;
      document.body.appendChild(masked);
    }, { source: report.source, maskSource: report.maskSource });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const screenshot = await page.screenshot();
    const png = PNG.sync.read(screenshot);
    const scale = png.width / 1400;
    const sample = (x, y) => Array.from(png.data.slice(
      (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4,
      (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4 + 4,
    ));
    const nativeLonghandPixel = sample(1005, 105);
    const nativeShorthandPixel = sample(1085, 105);
    const nativeMaskPixel = sample(1165, 105);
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
    const expectedMask = dpr === 1 ? [255, 0, 0] : [0, 0, 255];
    if (report.maskPixel.slice(0, 3).some((channel, index) => Math.abs(channel - expectedMask[index]) > 4) ||
        nativeMaskPixel.slice(0, 3).some((channel, index) => Math.abs(channel - expectedMask[index]) > 4)) {
      failures.push(`DPR ${dpr} mask image-set should reveal ${dpr === 1 ? 'red foreground' : 'blue backdrop'}: Aurora ${JSON.stringify(report.maskPixel)}, Chromium ${JSON.stringify(nativeMaskPixel)}`);
    }
    if (report.actualDpr < dpr - 0.1 || report.oneXLoaded !== (dpr === 1) || report.twoXLoaded !== (dpr === 2)) {
      failures.push(`DPR ${dpr} background image-set loaded wrong candidates: ${JSON.stringify({
        actualDpr: report.actualDpr, oneXLoaded: report.oneXLoaded, twoXLoaded: report.twoXLoaded,
      })}`);
    }
    if (report.maskOneXLoaded !== (dpr === 1) || report.maskTwoXLoaded !== (dpr === 2) ||
        (dpr === 1 && report.maskPixel[0] < 240) || (dpr === 2 && report.maskPixel[0] > 240)) {
      failures.push(`DPR ${dpr} mask image-set selected or painted the wrong candidate: ${JSON.stringify({
        maskPixel: report.maskPixel, oneXLoaded: report.maskOneXLoaded, twoXLoaded: report.maskTwoXLoaded,
      })}`);
    }
    if (JSON.stringify(report.supports) !== JSON.stringify(nativeSupports) || report.supports[2] !== false) {
      failures.push(`DPR ${dpr} image-set supports grammar differs: Aurora ${JSON.stringify(report.supports)}, Chromium ${JSON.stringify(nativeSupports)}`);
    }
    await page.close();
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} background/mask image-set selection, shorthand, precaching, and pixels match Chromium at DPR 1 and 2`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
