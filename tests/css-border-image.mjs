import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const highResColors = [
  ['#ff00ff', '#00ffff', '#ff8800'],
  ['#00ff00', '#000000', '#ffffff'],
  ['#0000ff', '#ffff00', '#ff0000'],
];
const highResImage = new PNG({ width: 60, height: 60 });
for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
  const [red, green, blue] = highResColors[Math.floor(y / 20)][Math.floor(x / 20)].match(/[\da-f]{2}/gi).map(value => parseInt(value, 16));
  const index = (y * 60 + x) * 4;
  highResImage.data[index] = red; highResImage.data[index + 1] = green;
  highResImage.data[index + 2] = blue; highResImage.data[index + 3] = 255;
}
const highResUrl = `data:image/png;base64,${PNG.sync.write(highResImage).toString('base64')}`;
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(async highResUrl => {
    const engine = window.__ENGINE__;
    const colors = [
      ['#ff0000', '#00ff00', '#0000ff'],
      ['#ffff00', '#ff00ff', '#00ffff'],
      ['#00ff00', '#ffffff', '#000000'],
    ];
    const rects = colors.flatMap((row, y) => row.map((color, x) =>
      `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="${color}"/>`)).join('');
    const url = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30">${rects}</svg>`)}`;
    const imageSetOneXUrl = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30">${rects}<desc>one density candidate</desc></svg>`)}`;
    const loaded = await engine.resources.loadImage(url);
    if (!loaded) return { error: 'border image failed to preload' };
    const redUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="red"/></svg>')}`;
    const blueUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="blue"/></svg>')}`;
    const crossFadeSource = `-webkit-cross-fade(url("${redUrl}"), url("${blueUrl}"), 50%)`;
    const imageSetSource = `image-set("${imageSetOneXUrl}" 1x, url("${highResUrl}") 2x type("image/png"))`;
    const gradientImageSetSource = 'image-set(linear-gradient(red, red) 1x, conic-gradient(blue, blue) 2x)';
    const tileSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30">${colors.flatMap((row, y) => row.flatMap((color, x) => {
      if (x === 1 && y === 0) return [
        '<rect x="10" y="0" width="5" height="10" fill="#00ff00"/>',
        '<rect x="15" y="0" width="5" height="10" fill="#ff8800"/>',
      ];
      return [`<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="${color}"/>`];
    })).join('')}</svg>`;
    const tileUrl = `data:image/svg+xml,${encodeURIComponent(tileSvg)}`;
    if (!await engine.resources.loadImage(tileUrl)) return { error: 'repeat test image failed to preload' };
    const element = engine.document.createElement('div');
    element.id = 'border-image-engine';
    element.setAttribute('style', `position:fixed;left:100px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:url("${url}");border-image-slice:10 fill;border-image-width:1;border-image-outset:0;border-image-repeat:stretch`);
    engine.document.body.appendChild(element);

    const shorthand = engine.document.createElement('div');
    shorthand.id = 'border-image-shorthand';
    shorthand.setAttribute('style', `position:fixed;left:200px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image:url("${url}") 10 fill / 1 / 0 stretch`);
    engine.document.body.appendChild(shorthand);
    const modes = ['repeat', 'round', 'space'];
    const repeatElements = modes.map((mode, index) => {
      const item = engine.document.createElement('div');
      item.id = `border-image-${mode}`;
      item.setAttribute('style', `position:fixed;left:${100 + index * 80}px;top:220px;width:24px;height:24px;box-sizing:content-box;margin:0;padding:0;background:white;border:10px solid transparent;border-image:url("${tileUrl}") 10 / 10px / 0 ${mode}`);
      engine.document.body.appendChild(item);
      return item;
    });
    const outsetElement = engine.document.createElement('div');
    outsetElement.setAttribute('style', `position:fixed;left:100px;top:320px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image:url("${url}") 10 / 1 / 5px stretch`);
    engine.document.body.appendChild(outsetElement);
    const imageSetElement = engine.document.createElement('div');
    imageSetElement.setAttribute('style', `position:fixed;left:700px;top:400px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${imageSetSource};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(imageSetElement);
    const gradientImageSetElement = engine.document.createElement('div');
    gradientImageSetElement.setAttribute('style', `position:fixed;left:780px;top:400px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${gradientImageSetSource};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(gradientImageSetElement);
    const crossFadeElement = engine.document.createElement('div');
    crossFadeElement.id = 'border-image-cross-fade';
    crossFadeElement.setAttribute('style', `position:fixed;left:850px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image:${crossFadeSource} 10 fill / 1 stretch`);
    engine.document.body.appendChild(crossFadeElement);
    const crossFadeImageSetElement = engine.document.createElement('div');
    const crossFadeImageSet = `cross-fade(${imageSetSource} 50%, url("${blueUrl}") 50%)`;
    crossFadeImageSetElement.setAttribute('style', `position:fixed;left:850px;top:260px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${crossFadeImageSet};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(crossFadeImageSetElement);
    const crossFadeGradientImageSet = 'cross-fade(image-set(linear-gradient(red, red) 1x, conic-gradient(red, red) 2x) 50%, url("' + blueUrl + '") 50%)';
    const crossFadeGradientImageSetElement = engine.document.createElement('div');
    crossFadeGradientImageSetElement.setAttribute('style', `position:fixed;left:850px;top:420px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${crossFadeGradientImageSet};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(crossFadeGradientImageSetElement);
    const crossFadeGradientElement = engine.document.createElement('div');
    const crossFadeGradient = `cross-fade(linear-gradient(red, blue) 50%, url("${blueUrl}") 50%)`;
    crossFadeGradientElement.setAttribute('style', `position:fixed;left:850px;top:340px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${crossFadeGradient};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(crossFadeGradientElement);
    const gradientCases = [
      'linear-gradient(90deg, red, blue)',
      'radial-gradient(circle, red 0%, blue 100%)',
      'conic-gradient(red, blue)',
    ];
    gradientCases.forEach((gradient, index) => {
      const item = engine.document.createElement('div');
      item.id = `border-image-gradient-${index}`;
      const imageStyle = index === 0
        ? `border-image:${gradient} 10 fill / 10px / 0 stretch`
        : `border-image-source:${gradient};border-image-slice:10 fill;border-image-width:10px;border-image-outset:0;border-image-repeat:stretch`;
      item.setAttribute('style', `position:fixed;left:${400 + index * 90}px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;${imageStyle}`);
      engine.document.body.appendChild(item);
    });
    engine.invalidate('style'); engine.flushLayout();
    await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
    engine.invalidate('layout'); engine.flushLayout(); engine.paint();
    const dpr = engine.canvas.width / 900;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const points = [[105,105],[120,105],[135,105],[105,120],[120,120],[135,120],[105,135],[120,135],[135,135]];
    const enginePixels = points.map(([x, y]) => pixel(x, y));
    const shorthandPixels = points.map(([x, y]) => pixel(x + 100, y));
    const repeatOffsets = [2, 8, 14, 20, 23];
    const repeatPixels = modes.map((_, index) => repeatOffsets.map(offset => pixel(100 + index * 80 + 10 + offset, 225)));
    const outsetPixel = pixel(96, 320);
    const imageSetPixel = pixel(705, 405);
    const gradientImageSetPixel = pixel(785, 405);
    const crossFadePixel = pixel(855, 105);
    const crossFadeImageSetPixel = pixel(855, 265);
    const crossFadeGradientImageSetPixel = pixel(855, 425);
    const crossFadeGradientPixel = pixel(855, 340);
    const standardCrossFade = 'cross-fade(url("' + redUrl + '") 25%, url("' + blueUrl + '") 75%)';
    const standardCrossFadeElement = engine.document.createElement('div');
    standardCrossFadeElement.setAttribute('style', `position:fixed;left:850px;top:180px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${standardCrossFade};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(standardCrossFadeElement);
    const imageSetCandidatesLoaded = !!engine.resources.getCachedImage(imageSetOneXUrl) && !engine.resources.getCachedImage(highResUrl);
    const gradientOffsets = [5, 20, 35];
    const gradientPixels = gradientCases.map((_, index) => gradientOffsets.flatMap(y => gradientOffsets.map(x => pixel(400 + index * 90 + x, 100 + y))));
    const cssSupports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('border-image-source','url("data:image/png;base64,AA==")'),
      CSS.supports('border-image-source','linear-gradient(red, blue)'),
      CSS.supports('border-image-source','repeating-radial-gradient(circle, red, blue)'),
      CSS.supports('border-image','linear-gradient(90deg, red, blue) 10 fill / 1'),
      CSS.supports('border-image-source','image-set(url("a.png") 1x, url("b.png") 2x)'),
      CSS.supports('border-image-source','image-set("a.png" 1x, url("b.png") 2x)'),
      CSS.supports('border-image-source','image-set(linear-gradient(red, red) 1x, conic-gradient(blue, blue) 2x)'),
      CSS.supports('border-image','image-set(linear-gradient(red, red) 1x, conic-gradient(blue, blue) 2x) 10 / 1'),
      CSS.supports('border-image-source','image-set(url("a.png") type("image/png") 96dpi)'),
      CSS.supports('border-image-source','image-set(url("a.png") 1x 2x)'),
      CSS.supports('border-image','image-set(url("a.png") 1x, url("b.png") 2x) 10 / 1'),
      CSS.supports('border-image-slice','10 20% 30 40% fill'),
      CSS.supports('border-image-slice','fill'), CSS.supports('border-image-slice','-1'),
      CSS.supports('border-image-width','1 auto 2px 3%'), CSS.supports('border-image-width','1 -1'),
      CSS.supports('border-image-outset','1 2px 3 4px'), CSS.supports('border-image-outset','10%'),
      CSS.supports('border-image-repeat','round space'), CSS.supports('border-image-repeat','stretch repeat round'),
      CSS.supports('border-image','url("data:image/png;base64,AA==") 10 fill / 1 / 0 stretch'),
      CSS.supports('border-image','-1 / 1'),
      CSS.supports('border-image-source','-webkit-cross-fade(url("a.png"), url("b.png"), 50%)'),
      CSS.supports('border-image-source','-webkit-cross-fade(url("a.png"), url("b.png"), 120%)'),
      CSS.supports('border-image','-webkit-cross-fade(url("a.png"), url("b.png"), 50%) 10 / 1')
    ])`));
    const standardCrossFadeSupport = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('border-image-source','cross-fade(url("a.png") 50%, url("b.png") 50%)'),
      CSS.supports('border-image-source','cross-fade(url("a.png") 0%, linear-gradient(red, blue))')
    ])`));
    const crossFadeGradientImageSetSupported = engine.scriptRuntime.evalScript(
      `CSS.supports('border-image-source', ${JSON.stringify(crossFadeGradientImageSet)})`);
    engine.invalidate('style'); engine.flushLayout();
    await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
    engine.invalidate('layout'); engine.flushLayout(); engine.paint();
    const standardCrossFadePixel = pixel(855, 185);
    const nativeSupports = [
      CSS.supports('border-image-source','url("data:image/png;base64,AA==")'),
      CSS.supports('border-image-source','linear-gradient(red, blue)'),
      CSS.supports('border-image-source','repeating-radial-gradient(circle, red, blue)'),
      CSS.supports('border-image','linear-gradient(90deg, red, blue) 10 fill / 1'),
      CSS.supports('border-image-source','image-set(url("a.png") 1x, url("b.png") 2x)'),
      CSS.supports('border-image-source','image-set("a.png" 1x, url("b.png") 2x)'),
      CSS.supports('border-image-source','image-set(linear-gradient(red, red) 1x, conic-gradient(blue, blue) 2x)'),
      CSS.supports('border-image','image-set(linear-gradient(red, red) 1x, conic-gradient(blue, blue) 2x) 10 / 1'),
      CSS.supports('border-image-source','image-set(url("a.png") type("image/png") 96dpi)'),
      CSS.supports('border-image-source','image-set(url("a.png") 1x 2x)'),
      CSS.supports('border-image','image-set(url("a.png") 1x, url("b.png") 2x) 10 / 1'),
      CSS.supports('border-image-slice','10 20% 30 40% fill'), CSS.supports('border-image-slice','fill'), CSS.supports('border-image-slice','-1'),
      CSS.supports('border-image-width','1 auto 2px 3%'), CSS.supports('border-image-width','1 -1'),
      CSS.supports('border-image-outset','1 2px 3 4px'), CSS.supports('border-image-outset','10%'),
      CSS.supports('border-image-repeat','round space'), CSS.supports('border-image-repeat','stretch repeat round'),
      CSS.supports('border-image','url("data:image/png;base64,AA==") 10 fill / 1 / 0 stretch'),
      CSS.supports('border-image','-1 / 1'),
      CSS.supports('border-image-source','-webkit-cross-fade(url("a.png"), url("b.png"), 50%)'),
      CSS.supports('border-image-source','-webkit-cross-fade(url("a.png"), url("b.png"), 120%)'),
      CSS.supports('border-image','-webkit-cross-fade(url("a.png"), url("b.png"), 50%) 10 / 1'),
    ];
    const computed = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      getComputedStyle(document.getElementById('border-image-engine')).borderImageSource,
      getComputedStyle(document.getElementById('border-image-engine')).borderImageSlice,
      getComputedStyle(document.getElementById('border-image-engine')).borderImageWidth,
      getComputedStyle(document.getElementById('border-image-engine')).borderImageOutset,
      getComputedStyle(document.getElementById('border-image-engine')).borderImageRepeat,
      getComputedStyle(document.getElementById(${JSON.stringify(shorthand.id)})).borderImageSlice
    ])`));

    const native = document.createElement('div');
    native.id = 'native-border-image';
    native.style.cssText = `position:fixed;left:1000px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image:url("${url}") 10 fill / 1 / 0 stretch`;
    document.body.appendChild(native);
    modes.forEach((mode, index) => {
      const item = document.createElement('div');
      item.id = `native-border-image-${mode}`;
      item.style.cssText = `position:fixed;left:${1000 + index * 80}px;top:220px;width:24px;height:24px;box-sizing:content-box;margin:0;padding:0;background:white;border:10px solid transparent;border-image:url("${tileUrl}") 10 / 10px / 0 ${mode}`;
      document.body.appendChild(item);
    });
    const nativeOutset = document.createElement('div');
    nativeOutset.style.cssText = `position:fixed;left:1000px;top:320px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image:url("${url}") 10 / 1 / 5px stretch`;
    document.body.appendChild(nativeOutset);
    const nativeImageSet = document.createElement('div');
    nativeImageSet.style.cssText = `position:fixed;left:1000px;top:400px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${imageSetSource};border-image-slice:10 fill;border-image-width:1`;
    document.body.appendChild(nativeImageSet);
    const nativeGradientImageSet = document.createElement('div');
    nativeGradientImageSet.style.cssText = `position:fixed;left:1080px;top:400px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${gradientImageSetSource};border-image-slice:10 fill;border-image-width:1`;
    document.body.appendChild(nativeGradientImageSet);
    const nativeCrossFade = document.createElement('div');
    nativeCrossFade.style.cssText = `position:fixed;left:1000px;top:500px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${crossFadeSource};border-image-slice:10 fill;border-image-width:1`;
    document.body.appendChild(nativeCrossFade);
    const nativeCrossFadeGradientImageSet = document.createElement('div');
    nativeCrossFadeGradientImageSet.style.cssText = `position:fixed;left:1000px;top:420px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${crossFadeGradientImageSet};border-image-slice:10 fill;border-image-width:1`;
    document.body.appendChild(nativeCrossFadeGradientImageSet);
    gradientCases.forEach((gradient, index) => {
      const item = document.createElement('div');
      item.id = `native-border-image-gradient-${index}`;
      const imageStyle = index === 0
        ? `border-image:${gradient} 10 fill / 10px / 0 stretch`
        : `border-image-source:${gradient};border-image-slice:10 fill;border-image-width:10px;border-image-outset:0;border-image-repeat:stretch`;
      item.style.cssText = `position:fixed;left:${1080 + index * 90}px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;${imageStyle}`;
      document.body.appendChild(item);
    });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const nativeLayout = JSON.stringify(modes.map(mode => {
      const item = document.getElementById(`native-border-image-${mode}`), style = getComputedStyle(item), rect = item.getBoundingClientRect();
      return { mode, repeat: style.borderImageRepeat, width: style.borderImageWidth, slice: style.borderImageSlice, rect: [rect.left, rect.top, rect.width, rect.height] };
    }));
    return { enginePixels, shorthandPixels, repeatPixels, outsetPixel, imageSetPixel, imageSetCandidatesLoaded, crossFadePixel,
      crossFadeSource, redUrl, blueUrl, crossFadeImageSetPixel, crossFadeGradientPixel, standardCrossFadePixel, standardCrossFadeSupport,
      crossFadeGradientImageSetPixel,
      crossFadeGradientImageSetSupported,
      crossFadeGradientImageSetNativeSupported: CSS.supports('border-image-source', crossFadeGradientImageSet),
      gradientPixels, cssSupports, nativeSupports, computed,
      nativeLayout, dpr, url, imageSetOneXUrl, highResUrl, imageSetSource, gradientImageSetSource, gradientImageSetPixel };
  }, highResUrl);

  if (report.error) throw new Error(report.error);
  const screenshot = PNG.sync.read(await page.screenshot());
  const points = [[1005,105],[1020,105],[1035,105],[1005,120],[1020,120],[1035,120],[1005,135],[1020,135],[1035,135]];
  const chromiumPixels = points.map(([x, y]) => Array.from(screenshot.data.slice((y * screenshot.width + x) * 4, (y * screenshot.width + x) * 4 + 4)));
  const repeatOffsets = [2, 8, 14, 20, 23];
  const chromiumRepeatPixels = ['repeat', 'round', 'space'].map((_, index) => repeatOffsets.map(offset => {
    const x = 1000 + index * 80 + 10 + offset, y = 225;
    return Array.from(screenshot.data.slice((y * screenshot.width + x) * 4, (y * screenshot.width + x) * 4 + 4));
  }));
  const chromiumOutsetPixel = Array.from(screenshot.data.slice((320 * screenshot.width + 996) * 4, (320 * screenshot.width + 996) * 4 + 4));
  const chromiumImageSetPixel = Array.from(screenshot.data.slice((405 * screenshot.width + 1005) * 4, (405 * screenshot.width + 1005) * 4 + 4));
  const chromiumGradientImageSetPixel = Array.from(screenshot.data.slice((405 * screenshot.width + 1085) * 4, (405 * screenshot.width + 1085) * 4 + 4));
  const chromiumCrossFadeGradientImageSetPixel = Array.from(screenshot.data.slice((425 * screenshot.width + 1005) * 4, (425 * screenshot.width + 1005) * 4 + 4));
  const chromiumCrossFadePixel = Array.from(screenshot.data.slice((505 * screenshot.width + 1005) * 4, (505 * screenshot.width + 1005) * 4 + 4));
  const gradientOffsets = [5, 20, 35];
  const chromiumGradientPixels = [0, 1, 2].map(index => gradientOffsets.flatMap(y => gradientOffsets.map(x => {
    const px = 1080 + index * 90 + x, py = 100 + y;
    return Array.from(screenshot.data.slice((py * screenshot.width + px) * 4, (py * screenshot.width + px) * 4 + 4));
  })));
  const profile = (start) => Array.from({length:24}, (_,i) => {
    const p = screenshot.data.slice((225 * screenshot.width + start + i) * 4, (225 * screenshot.width + start + i) * 4 + 3);
    return p[1] > 200 ? 'G' : p[0] > 240 && p[1] > 200 ? 'W' : p[0] > 200 && p[1] > 50 ? 'O' : '?';
  }).join('');
  const colors = [[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255],[0,255,0],[255,255,255],[0,0,0]];
  const failures = [];
  for (let index = 0; index < colors.length; index++) {
    for (const [name, pixels] of [['Aurora', report.enginePixels], ['shorthand', report.shorthandPixels], ['Chromium', chromiumPixels]]) {
      if (pixels[index].slice(0, 3).some((channel, component) => Math.abs(channel - colors[index][component]) > 3)) {
        failures.push(`${name} sample ${index}: got [${pixels[index]}], expected [${colors[index]}]`);
      }
    }
    if (report.enginePixels[index].some((channel, component) => Math.abs(channel - chromiumPixels[index][component]) > 3)) {
      failures.push(`pixel ${index} differs from Chromium: Aurora [${report.enginePixels[index]}], Chromium [${chromiumPixels[index]}]`);
    }
  }
  for (let mode = 0; mode < report.repeatPixels.length; mode++) for (let index = 0; index < repeatOffsets.length; index++) {
    if (report.repeatPixels[mode][index].some((channel, component) => Math.abs(channel - chromiumRepeatPixels[mode][index][component]) > 4)) {
      failures.push(`repeat mode ${['repeat','round','space'][mode]} sample ${index} differs: Aurora [${report.repeatPixels[mode][index]}], Chromium [${chromiumRepeatPixels[mode][index]}]`);
    }
  }
  if (report.repeatPixels.some((pixels, mode) => pixels.some((pixel, index) => pixel.some((channel, component) => Math.abs(channel - chromiumRepeatPixels[mode][index][component]) > 4)))) {
    failures.push(`repeat samples Aurora=${JSON.stringify(report.repeatPixels)} Chromium=${JSON.stringify(chromiumRepeatPixels)}`);
    failures.push(`native layout=${report.nativeLayout}`);
    failures.push(`native repeat strip=${profile(1010)}`);
  }
  if (report.outsetPixel.slice(0, 3).some((channel, component) => Math.abs(channel - chromiumOutsetPixel[component]) > 3) || report.outsetPixel[0] < 240) {
    failures.push(`border-image-outset differs: Aurora [${report.outsetPixel}], Chromium [${chromiumOutsetPixel}]`);
  }
  if (!report.imageSetCandidatesLoaded || report.imageSetPixel.some((channel, component) => Math.abs(channel - chromiumImageSetPixel[component]) > 4)) {
    failures.push(`image-set 1x selection/loading differs: loaded=${report.imageSetCandidatesLoaded}, Aurora [${report.imageSetPixel}], Chromium [${chromiumImageSetPixel}]`);
  }
  if (report.gradientImageSetPixel.slice(0, 3).some((channel, component) => Math.abs(channel - [255, 0, 0][component]) > 5) ||
      report.gradientImageSetPixel.some((channel, component) => Math.abs(channel - chromiumGradientImageSetPixel[component]) > 5)) {
    failures.push(`image-set gradient 1x selection differs: Aurora [${report.gradientImageSetPixel}], Chromium [${chromiumGradientImageSetPixel}]`);
  }
  if (report.crossFadePixel.some((channel, component) => Math.abs(channel - chromiumCrossFadePixel[component]) > 5) ||
      report.crossFadePixel.slice(0, 3).some((channel, component) => Math.abs(channel - [128, 0, 128][component]) > 5)) {
    failures.push(`-webkit-cross-fade border-image differs: Aurora [${report.crossFadePixel}], Chromium [${chromiumCrossFadePixel}]`);
  }
  if (report.standardCrossFadePixel.slice(0, 3).some((channel, component) => Math.abs(channel - [64, 0, 191][component]) > 5)) {
    failures.push(`standard cross-fade percentages render incorrectly: ${JSON.stringify(report.standardCrossFadePixel)}`);
  }
  if (report.crossFadeImageSetPixel.slice(0, 3).some((channel, component) => Math.abs(channel - [128, 0, 128][component]) > 8)) {
    failures.push(`cross-fade with image-set() input rendered incorrectly: ${JSON.stringify(report.crossFadeImageSetPixel)}`);
  }
  if (report.crossFadeGradientImageSetPixel.slice(0, 3).some((channel, component) => Math.abs(channel - [128, 0, 128][component]) > 8) ||
      report.crossFadeGradientImageSetNativeSupported && report.crossFadeGradientImageSetPixel.some((channel, component) => Math.abs(channel - chromiumCrossFadeGradientImageSetPixel[component]) > 8)) {
    failures.push(`cross-fade with gradient image-set() input differs: Aurora=${JSON.stringify(report.crossFadeGradientImageSetPixel)}, Chromium=${JSON.stringify(chromiumCrossFadeGradientImageSetPixel)}, Chromium supports=${report.crossFadeGradientImageSetNativeSupported}`);
  }
  if (report.crossFadeGradientPixel.slice(0, 3).some((channel, component) => Math.abs(channel - [128, 0, 128][component]) > 10)) {
    failures.push(`cross-fade with gradient input rendered incorrectly: ${JSON.stringify(report.crossFadeGradientPixel)}`);
  }
  if (!report.standardCrossFadeSupport.every(Boolean)) {
    failures.push(`standard cross-fade syntax was not accepted: ${JSON.stringify(report.standardCrossFadeSupport)}`);
  }
  if (!report.crossFadeGradientImageSetSupported) {
    failures.push('cross-fade with a gradient image-set() input was rejected by CSS.supports()');
  }
  for (let gradient = 0; gradient < report.gradientPixels.length; gradient++) for (let index = 0; index < 9; index++) {
    if (report.gradientPixels[gradient][index].some((channel, component) => Math.abs(channel - chromiumGradientPixels[gradient][index][component]) > 5)) {
      failures.push(`border-image gradient ${gradient} pixel ${index} differs: Aurora [${report.gradientPixels[gradient][index]}], Chromium [${chromiumGradientPixels[gradient][index]}]`);
    }
  }
  if (JSON.stringify(report.cssSupports) !== JSON.stringify(report.nativeSupports)) {
    failures.push(`CSS.supports differs: Aurora ${JSON.stringify(report.cssSupports)}, Chromium ${JSON.stringify(report.nativeSupports)}`);
  }
  if (report.computed?.[1] !== '10 fill' || report.computed?.[2] !== '1' || report.computed?.[3] !== '0' || report.computed?.[4] !== 'stretch') {
    failures.push(`computed longhands incorrect: ${JSON.stringify(report.computed)}`);
  }
  const densityPage = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
  await densityPage.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await densityPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const densityReport = await densityPage.evaluate(async ({ source, oneXUrl, highResUrl }) => {
    const engine = window.__ENGINE__;
    const item = engine.document.createElement('div');
    item.setAttribute('style', `position:fixed;left:100px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${source};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(item);
    const gradientSource = 'image-set(linear-gradient(red, red) 1x, conic-gradient(blue, blue) 2x)';
    const gradientItem = engine.document.createElement('div');
    gradientItem.setAttribute('style', `position:fixed;left:160px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${gradientSource};border-image-slice:10 fill;border-image-width:1`);
    engine.document.body.appendChild(gradientItem);
    engine.invalidate('style'); engine.flushLayout();
    await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
    engine.invalidate('layout'); engine.flushLayout(); engine.paint();
    const dpr = engine.canvas.width / 900;
    const enginePixel = Array.from(engine.ctx2d.getImageData(Math.round(105 * dpr), Math.round(105 * dpr), 1, 1).data);
    const gradientEnginePixel = Array.from(engine.ctx2d.getImageData(Math.round(165 * dpr), Math.round(105 * dpr), 1, 1).data);
    const native = document.createElement('div');
    native.style.cssText = `position:fixed;left:1000px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${source};border-image-slice:10 fill;border-image-width:1`;
    document.body.appendChild(native);
    const nativeGradient = document.createElement('div');
    nativeGradient.style.cssText = `position:fixed;left:1060px;top:100px;width:20px;height:20px;box-sizing:content-box;margin:0;padding:0;border:10px solid transparent;border-image-source:${gradientSource};border-image-slice:10 fill;border-image-width:1`;
    document.body.appendChild(nativeGradient);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = native.getBoundingClientRect();
    return { enginePixel, gradientEnginePixel, dpr, loaded: !engine.resources.getCachedImage(oneXUrl) && !!engine.resources.getCachedImage(highResUrl),
      hostDpr: window.devicePixelRatio, nativeSource: getComputedStyle(native).borderImageSource,
      nativeRect: [rect.left, rect.top, rect.width, rect.height] };
  }, { source: report.imageSetSource, oneXUrl: report.imageSetOneXUrl, highResUrl: report.highResUrl });
  const densityScreenshot = PNG.sync.read(await densityPage.screenshot());
  const screenshotScale = densityScreenshot.width / 1400;
  const densityNativePixelX = Math.round(1005 * screenshotScale), densityNativePixelY = Math.round(105 * screenshotScale);
  const densityNativePixel = Array.from(densityScreenshot.data.slice(
    (densityNativePixelY * densityScreenshot.width + densityNativePixelX) * 4,
    (densityNativePixelY * densityScreenshot.width + densityNativePixelX) * 4 + 4,
  ));
  const densityNativeGradientPixel = Array.from(densityScreenshot.data.slice(
    (Math.round(105 * screenshotScale) * densityScreenshot.width + Math.round(1065 * screenshotScale)) * 4,
    (Math.round(105 * screenshotScale) * densityScreenshot.width + Math.round(1065 * screenshotScale)) * 4 + 4,
  ));
  if (densityReport.dpr < 1.9 || !densityReport.loaded ||
      densityReport.enginePixel.some((channel, component) => Math.abs(channel - densityNativePixel[component]) > 4) ||
      densityReport.enginePixel[0] < 240 || densityReport.enginePixel[1] > 20 || densityReport.enginePixel[2] < 240) {
    failures.push(`image-set 2x DPR selection differs: ${JSON.stringify({ ...densityReport, chromium: densityNativePixel })}`);
  }
  if (densityReport.gradientEnginePixel.slice(0, 3).some((channel, component) => Math.abs(channel - [0, 0, 255][component]) > 5) ||
      densityReport.gradientEnginePixel.some((channel, component) => Math.abs(channel - densityNativeGradientPixel[component]) > 5)) {
    failures.push(`image-set gradient 2x selection differs: Aurora=${JSON.stringify(densityReport.gradientEnginePixel)}, Chromium=${JSON.stringify(densityNativeGradientPixel)}`);
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} border-image nine-slice painting, shorthand, and syntax match Chromium`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
