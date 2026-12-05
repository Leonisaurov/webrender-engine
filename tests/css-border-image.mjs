import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const report = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const colors = [
      ['#ff0000', '#00ff00', '#0000ff'],
      ['#ffff00', '#ff00ff', '#00ffff'],
      ['#00ff00', '#ffffff', '#000000'],
    ];
    const rects = colors.flatMap((row, y) => row.map((color, x) =>
      `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="${color}"/>`)).join('');
    const url = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30">${rects}</svg>`)}`;
    const loaded = await engine.resources.loadImage(url);
    if (!loaded) return { error: 'border image failed to preload' };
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
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const dpr = engine.canvas.width / 900;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const points = [[105,105],[120,105],[135,105],[105,120],[120,120],[135,120],[105,135],[120,135],[135,135]];
    const enginePixels = points.map(([x, y]) => pixel(x, y));
    const shorthandPixels = points.map(([x, y]) => pixel(x + 100, y));
    const repeatOffsets = [2, 8, 14, 20, 23];
    const repeatPixels = modes.map((_, index) => repeatOffsets.map(offset => pixel(100 + index * 80 + 10 + offset, 225)));
    const outsetPixel = pixel(96, 320);
    const gradientOffsets = [5, 20, 35];
    const gradientPixels = gradientCases.map((_, index) => gradientOffsets.flatMap(y => gradientOffsets.map(x => pixel(400 + index * 90 + x, 100 + y))));
    const cssSupports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('border-image-source','url("data:image/png;base64,AA==")'),
      CSS.supports('border-image-source','linear-gradient(red, blue)'),
      CSS.supports('border-image-source','repeating-radial-gradient(circle, red, blue)'),
      CSS.supports('border-image','linear-gradient(90deg, red, blue) 10 fill / 1'),
      CSS.supports('border-image-slice','10 20% 30 40% fill'),
      CSS.supports('border-image-slice','fill'), CSS.supports('border-image-slice','-1'),
      CSS.supports('border-image-width','1 auto 2px 3%'), CSS.supports('border-image-width','1 -1'),
      CSS.supports('border-image-outset','1 2px 3 4px'), CSS.supports('border-image-outset','10%'),
      CSS.supports('border-image-repeat','round space'), CSS.supports('border-image-repeat','stretch repeat round'),
      CSS.supports('border-image','url("data:image/png;base64,AA==") 10 fill / 1 / 0 stretch'),
      CSS.supports('border-image','-1 / 1')
    ])`));
    const nativeSupports = [
      CSS.supports('border-image-source','url("data:image/png;base64,AA==")'),
      CSS.supports('border-image-source','linear-gradient(red, blue)'),
      CSS.supports('border-image-source','repeating-radial-gradient(circle, red, blue)'),
      CSS.supports('border-image','linear-gradient(90deg, red, blue) 10 fill / 1'),
      CSS.supports('border-image-slice','10 20% 30 40% fill'), CSS.supports('border-image-slice','fill'), CSS.supports('border-image-slice','-1'),
      CSS.supports('border-image-width','1 auto 2px 3%'), CSS.supports('border-image-width','1 -1'),
      CSS.supports('border-image-outset','1 2px 3 4px'), CSS.supports('border-image-outset','10%'),
      CSS.supports('border-image-repeat','round space'), CSS.supports('border-image-repeat','stretch repeat round'),
      CSS.supports('border-image','url("data:image/png;base64,AA==") 10 fill / 1 / 0 stretch'),
      CSS.supports('border-image','-1 / 1'),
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
    return { enginePixels, shorthandPixels, repeatPixels, outsetPixel, gradientPixels, cssSupports, nativeSupports, computed, nativeLayout };
  });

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
  console.log(`${failures.length ? 'FAIL' : 'PASS'} border-image nine-slice painting, shorthand, and syntax match Chromium`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
