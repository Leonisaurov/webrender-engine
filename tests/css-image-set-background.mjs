import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const failures = [];
try {
  for (const dpr of [1, 2]) {
    const page = await browser.newPage({ viewport: { width: 1760, height: 800 }, deviceScaleFactor: dpr });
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
      const gradientSource = 'image-set(linear-gradient(red, red) 1x, radial-gradient(blue, blue) 2x)';
      const gradientMaskSource = 'image-set(conic-gradient(white, white) 1x, radial-gradient(transparent, transparent) 2x)';
      const fadeRed = svgUrl(30, '#ff0000');
      const fadeBlue = svgUrl(30, 'blue');
      const crossFadeSource = `-webkit-cross-fade(url("${fadeRed}"), url("${fadeBlue}"), 50%)`;
      const gradientCrossFadeSource = `-webkit-cross-fade(linear-gradient(red, blue), url("${fadeBlue}"), 50%)`;
      const imageSetCrossFadeSource = `cross-fade(image-set(linear-gradient(red, red) 1x, radial-gradient(red, red) 2x) 50%, url("${fadeBlue}") 50%)`;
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
      const gradientBackground = engine.document.createElement('div');
      gradientBackground.setAttribute('style', `position:fixed;left:500px;top:100px;width:60px;height:60px;background-image:${gradientSource};background-repeat:no-repeat;background-size:30px 30px`);
      engine.document.body.appendChild(gradientBackground);
      const gradientMaskBackdrop = engine.document.createElement('div');
      gradientMaskBackdrop.setAttribute('style', 'position:fixed;left:580px;top:100px;width:60px;height:60px;background:blue');
      engine.document.body.appendChild(gradientMaskBackdrop);
      const gradientMasked = engine.document.createElement('div');
      gradientMasked.setAttribute('style', `position:fixed;left:580px;top:100px;width:60px;height:60px;background:red;mask-image:${gradientMaskSource};mask-mode:alpha;mask-repeat:no-repeat;mask-size:30px 30px`);
      engine.document.body.appendChild(gradientMasked);
      const faded = engine.document.createElement('div');
      faded.id = 'image-set-test-cross-fade';
      faded.setAttribute('style', `position:fixed;left:340px;top:100px;width:60px;height:60px;background-image:${crossFadeSource};background-repeat:no-repeat;background-size:30px 30px`);
      engine.document.body.appendChild(faded);
      const gradientFaded = engine.document.createElement('div');
      gradientFaded.id = 'image-set-test-gradient-cross-fade';
      gradientFaded.setAttribute('style', `position:fixed;left:420px;top:100px;width:60px;height:60px;background-image:${gradientCrossFadeSource};background-repeat:no-repeat;background-size:30px 30px`);
      engine.document.body.appendChild(gradientFaded);
      const imageSetFaded = engine.document.createElement('div');
      imageSetFaded.setAttribute('style', `position:fixed;left:660px;top:100px;width:60px;height:60px;background-image:${imageSetCrossFadeSource};background-repeat:no-repeat;background-size:30px 30px`);
      engine.document.body.appendChild(imageSetFaded);
      engine.invalidate('style'); engine.flushLayout();
      await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
      engine.invalidate('layout'); engine.flushLayout(); engine.paint();
      const actualDpr = engine.canvas.width / 900;
      const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * actualDpr), Math.round(y * actualDpr), 1, 1).data);
      const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('background-image', ${JSON.stringify(source)}),
        CSS.supports('background', ${JSON.stringify(`${source} no-repeat 0 0 / 30px 30px`)}),
        CSS.supports('background-image', 'image-set(url("a.png") 1x 2x)'),
        CSS.supports('mask-image', ${JSON.stringify(maskSource)}),
        CSS.supports('background-image', ${JSON.stringify(gradientSource)}),
        CSS.supports('mask-image', ${JSON.stringify(gradientMaskSource)}),
        CSS.supports('background-image', ${JSON.stringify(crossFadeSource)}),
        CSS.supports('background-image', ${JSON.stringify(gradientCrossFadeSource)}),
        CSS.supports('background-image', ${JSON.stringify(imageSetCrossFadeSource)})
      ])`));
      return {
        actualDpr,
        longhandPixel: pixel(105, 105),
        shorthandPixel: pixel(185, 105),
        maskPixel: pixel(265, 105),
        gradientBackgroundPixel: pixel(505, 105),
        gradientMaskPixel: pixel(585, 105),
        crossFadePixel: pixel(345, 105),
        gradientCrossFadePixel: pixel(425, 100),
        imageSetCrossFadePixel: pixel(665, 100),
        imageSetCrossFadeSupported: engine.scriptRuntime.evalScript(`CSS.supports('background-image', ${JSON.stringify(imageSetCrossFadeSource)})`),
        crossFadeStyle: engine.document.getElementById('image-set-test-cross-fade')._computedStyle?.get('background-image'),
        crossFadeImages: engine.document.getElementById('image-set-test-cross-fade')._computedStyle?.backgroundImages?.map(image => image.type),
        oneXLoaded: !!engine.resources.getCachedImage(oneX),
        twoXLoaded: !!engine.resources.getCachedImage(twoX),
        maskOneXLoaded: !!engine.resources.getCachedImage(maskOneX),
        maskTwoXLoaded: !!engine.resources.getCachedImage(maskTwoX),
        supports,
        oneX,
        twoX,
        maskSource,
        crossFadeSource,
        gradientCrossFadeSource,
        gradientSource,
        gradientMaskSource,
        imageSetCrossFadeSource,
        source,
      };
    });

    const nativeSupports = await page.evaluate(({ source, maskSource, gradientSource, gradientMaskSource, crossFadeSource, gradientCrossFadeSource, imageSetCrossFadeSource }) => [
      CSS.supports('background-image', source),
      CSS.supports('background', `${source} no-repeat 0 0 / 30px 30px`),
      CSS.supports('background-image', 'image-set(url("a.png") 1x 2x)'),
      CSS.supports('mask-image', maskSource),
      CSS.supports('background-image', gradientSource),
      CSS.supports('mask-image', gradientMaskSource),
      CSS.supports('background-image', crossFadeSource),
      CSS.supports('background-image', gradientCrossFadeSource),
      CSS.supports('background-image', imageSetCrossFadeSource),
    ], { source: report.source, maskSource: report.maskSource, gradientSource: report.gradientSource,
      gradientMaskSource: report.gradientMaskSource, crossFadeSource: report.crossFadeSource,
      gradientCrossFadeSource: report.gradientCrossFadeSource, imageSetCrossFadeSource: report.imageSetCrossFadeSource });
    await page.evaluate(({ source, maskSource, gradientSource, gradientMaskSource, crossFadeSource, gradientCrossFadeSource, imageSetCrossFadeSource }) => {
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
      const gradientBackground = document.createElement('div');
      gradientBackground.style.cssText = `position:fixed;left:1400px;top:100px;width:60px;height:60px;background-image:${gradientSource};background-repeat:no-repeat;background-size:30px 30px`;
      document.body.appendChild(gradientBackground);
      const gradientMaskBackdrop = document.createElement('div');
      gradientMaskBackdrop.style.cssText = 'position:fixed;left:1480px;top:100px;width:60px;height:60px;background:blue';
      document.body.appendChild(gradientMaskBackdrop);
      const gradientMasked = document.createElement('div');
      gradientMasked.style.cssText = `position:fixed;left:1480px;top:100px;width:60px;height:60px;background:red;mask-image:${gradientMaskSource};mask-mode:alpha;mask-repeat:no-repeat;mask-size:30px 30px`;
      document.body.appendChild(gradientMasked);
      const faded = document.createElement('div');
      faded.style.cssText = `position:fixed;left:1240px;top:100px;width:60px;height:60px;background-image:${crossFadeSource};background-repeat:no-repeat;background-size:30px 30px`;
      document.body.appendChild(faded);
      const gradientFaded = document.createElement('div');
      gradientFaded.style.cssText = `position:fixed;left:1320px;top:100px;width:60px;height:60px;background-image:${gradientCrossFadeSource};background-repeat:no-repeat;background-size:30px 30px`;
      document.body.appendChild(gradientFaded);
      const imageSetFaded = document.createElement('div');
      imageSetFaded.style.cssText = `position:fixed;left:1560px;top:100px;width:60px;height:60px;background-image:${imageSetCrossFadeSource};background-repeat:no-repeat;background-size:30px 30px`;
      document.body.appendChild(imageSetFaded);
    }, { source: report.source, maskSource: report.maskSource, gradientSource: report.gradientSource,
      gradientMaskSource: report.gradientMaskSource, crossFadeSource: report.crossFadeSource,
      gradientCrossFadeSource: report.gradientCrossFadeSource, imageSetCrossFadeSource: report.imageSetCrossFadeSource });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const screenshot = await page.screenshot();
    const png = PNG.sync.read(screenshot);
    const scale = png.width / 1760;
    const sample = (x, y) => Array.from(png.data.slice(
      (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4,
      (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4 + 4,
    ));
    const nativeLonghandPixel = sample(1005, 105);
    const nativeShorthandPixel = sample(1085, 105);
    const nativeMaskPixel = sample(1165, 105);
    const nativeGradientBackgroundPixel = sample(1405, 105);
    const nativeGradientMaskPixel = sample(1485, 105);
    const nativeCrossFadePixel = sample(1245, 105);
    const nativeGradientCrossFadePixel = sample(1325, 100);
    const nativeImageSetCrossFadePixel = sample(1565, 100);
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
    const expectedGradientBackground = dpr === 1 ? [255, 0, 0] : [0, 0, 255];
    if (report.gradientBackgroundPixel.slice(0, 3).some((channel, index) => Math.abs(channel - expectedGradientBackground[index]) > 4) ||
        report.gradientBackgroundPixel.some((channel, index) => Math.abs(channel - nativeGradientBackgroundPixel[index]) > 4)) {
      failures.push(`DPR ${dpr} gradient background image-set differs: Aurora ${JSON.stringify(report.gradientBackgroundPixel)}, Chromium ${JSON.stringify(nativeGradientBackgroundPixel)}`);
    }
    const expectedGradientMask = dpr === 1 ? [255, 0, 0] : [0, 0, 255];
    if (report.gradientMaskPixel.slice(0, 3).some((channel, index) => Math.abs(channel - expectedGradientMask[index]) > 4) ||
        report.gradientMaskPixel.some((channel, index) => Math.abs(channel - nativeGradientMaskPixel[index]) > 4)) {
      failures.push(`DPR ${dpr} gradient mask image-set differs: Aurora ${JSON.stringify(report.gradientMaskPixel)}, Chromium ${JSON.stringify(nativeGradientMaskPixel)}`);
    }
    if (JSON.stringify(report.supports.slice(0, 6)) !== JSON.stringify(nativeSupports.slice(0, 6)) ||
        report.supports[2] !== false || report.supports.slice(6).some((accepted, index) => !accepted ||
          nativeSupports[index + 6] && accepted !== nativeSupports[index + 6])) {
      failures.push(`DPR ${dpr} image-set supports grammar differs: Aurora ${JSON.stringify(report.supports)}, Chromium ${JSON.stringify(nativeSupports)}`);
    }
    const expectedImageSetCrossFade = [128, 0, 128];
    if (!report.imageSetCrossFadeSupported ||
        report.imageSetCrossFadePixel.slice(0, 3).some((channel, index) => Math.abs(channel - expectedImageSetCrossFade[index]) > 8) ||
        nativeSupports.at(-1) && report.imageSetCrossFadePixel.some((channel, index) => Math.abs(channel - nativeImageSetCrossFadePixel[index]) > 8)) {
      failures.push(`DPR ${dpr} cross-fade with image-set gradient differs: Aurora ${JSON.stringify(report.imageSetCrossFadePixel)}, Chromium ${JSON.stringify(nativeImageSetCrossFadePixel)}, Aurora supports=${report.imageSetCrossFadeSupported}, Chromium supports=${nativeSupports.at(-1)}`);
    }
    for (const [name, actual, native, expected] of [
      ['URL cross-fade', report.crossFadePixel, nativeCrossFadePixel, [128, 0, 128]],
      ['gradient cross-fade', report.gradientCrossFadePixel, nativeGradientCrossFadePixel, [128, 0, 128]],
    ]) {
      if (actual.some((channel, index) => Math.abs(channel - native[index]) > 8) ||
          actual.slice(0, 3).some((channel, index) => Math.abs(channel - expected[index]) > 12)) {
        failures.push(`DPR ${dpr} ${name} background differs: Aurora ${JSON.stringify(actual)}, Chromium ${JSON.stringify(native)}; parsed=${JSON.stringify({ style: report.crossFadeStyle, images: report.crossFadeImages })}`);
      }
    }
    await page.close();
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} background/mask image-set and cross-fade selection, precaching, and pixels match Chromium at DPR 1 and 2`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
