import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 140, height = 60;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineResult = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__;
    engine.setViewport(width, height);
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    engine.document.documentElement.style.cssText = 'margin:0;background:white';
    engine.document.body.style.cssText = 'margin:0;background:white';
    engine.styleSheets.push(window.__auroraParseCSS(`
      .gradient-stops { stop-color:tomato; stop-opacity:.75; }
      .gradient-stop-first { stop-color:rebeccapurple; stop-opacity:25%; }
      .gradient-stop-last { stop-color:orange; }
    `));
    const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 120 40');
    svg.style.cssText = 'position:fixed;left:10px;top:10px;width:120px;height:40px';
    const defs = engine.document.createElementNS(svg.namespaceURI, 'defs');
    const gradient = engine.document.createElementNS(svg.namespaceURI, 'linearGradient');
    gradient.setAttribute('id', 'css-stop-test');
    gradient.setAttribute('class', 'gradient-stops');
    gradient.setAttribute('x1', '0%'); gradient.setAttribute('x2', '100%');
    const first = engine.document.createElementNS(svg.namespaceURI, 'stop');
    first.setAttribute('offset', '0%'); first.setAttribute('stop-color', 'lime');
    first.setAttribute('class', 'gradient-stop-first');
    const last = engine.document.createElementNS(svg.namespaceURI, 'stop');
    last.setAttribute('offset', '100%'); last.setAttribute('stop-color', 'navy');
    last.setAttribute('class', 'gradient-stop-last');
    gradient.append(first, last); defs.appendChild(gradient); svg.appendChild(defs);
    const inheritedGradient = engine.document.createElementNS(svg.namespaceURI, 'linearGradient');
    inheritedGradient.setAttribute('id', 'css-stop-inherit-test');
    inheritedGradient.setAttribute('class', 'gradient-stops');
    const inheritedStop = engine.document.createElementNS(svg.namespaceURI, 'stop');
    inheritedStop.setAttribute('offset', '0%');
    inheritedGradient.appendChild(inheritedStop); defs.appendChild(inheritedGradient);
    const rect = engine.document.createElementNS(svg.namespaceURI, 'rect');
    rect.setAttribute('width', '120'); rect.setAttribute('height', '40');
    rect.setAttribute('fill', 'url(#css-stop-test)'); svg.appendChild(rect);
    engine.document.body.appendChild(svg);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      computed: [first._computedStyle.get('stop-color'), first._computedStyle.get('stop-opacity'), last._computedStyle.get('stop-color'), last._computedStyle.get('stop-opacity'), inheritedStop._computedStyle.get('stop-color'), inheritedStop._computedStyle.get('stop-opacity')],
      supports: engine.scriptRuntime.evalScript("CSS.supports('stop-color','rebeccapurple') && CSS.supports('stop-opacity','25%')"),
    };
  }, { width, height });

  const nativePage = await browser.newPage({ viewport: { width, height } });
  await nativePage.goto('about:blank');
  const markup = `<!doctype html><style>html,body{margin:0;width:${width}px;height:${height}px;background:white}.gradient-stops{stop-color:tomato;stop-opacity:.75}.gradient-stop-first{stop-color:rebeccapurple;stop-opacity:25%}.gradient-stop-last{stop-color:orange}</style><svg viewBox="0 0 120 40" style="position:fixed;left:10px;top:10px;width:120px;height:40px"><defs><linearGradient id="css-stop-test" class="gradient-stops" x1="0%" x2="100%"><stop class="gradient-stop-first" offset="0%" stop-color="lime"/><stop class="gradient-stop-last" offset="100%" stop-color="navy"/></linearGradient><linearGradient id="css-stop-inherit-test" class="gradient-stops"><stop offset="0%"/></linearGradient></defs><rect width="120" height="40" fill="url(#css-stop-test)"/></svg>`;
  await nativePage.evaluate(markup => {
    document.open();
    document.write(markup);
    document.close();
  }, markup);
  const nativeStopComputed = await nativePage.evaluate(() => {
    const stop = document.querySelector('.gradient-stop-last');
    const style = getComputedStyle(stop);
    const inherited = getComputedStyle(document.querySelector('#css-stop-inherit-test stop'));
    return [style.stopColor, style.stopOpacity, inherited.stopColor, inherited.stopOpacity];
  });

  const engineImage = PNG.sync.read(Buffer.from(engineResult.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await nativePage.screenshot({ clip: { x: 0, y: 0, width, height } }));
  const cropViewport = image => {
    const cropped = { width, height, data: new Uint8Array(width * height * 4) };
    for (let y = 0; y < height; y++) {
      const source = y * image.width * 4;
      cropped.data.set(image.data.subarray(source, source + width * 4), y * width * 4);
    }
    return cropped;
  };
  const engineViewport = cropViewport(engineImage);
  const nativeViewport = cropViewport(nativeImage);
  const points = [[15, 30], [40, 30], [70, 30], [100, 30], [134, 30]];
  const sample = (image, x, y) => {
    const offset = (y * image.width + x) * 4;
    return Array.from(image.data.slice(offset, offset + 4));
  };
  const samples = points.map(([x, y]) => ({ point: [x, y], engine: sample(engineViewport, x, y), chromium: sample(nativeViewport, x, y) }));
  const samplesMatch = samples.every(({ engine, chromium }) => engine.every((value, index) => Math.abs(value - chromium[index]) <= 5));
  const normalizeColor = value => value.toLowerCase().replaceAll(' ', '').replace('black', 'rgb(0,0,0)');
  const computedMatches = normalizeColor(engineResult.computed[2]) === normalizeColor(nativeStopComputed[0]) &&
    Number(engineResult.computed[3]) === Number(nativeStopComputed[1]) &&
    normalizeColor(engineResult.computed[4]) === normalizeColor(nativeStopComputed[2]) &&
    Number(engineResult.computed[5]) === Number(nativeStopComputed[3]);
  const diffCount = pixelmatch(nativeViewport.data, engineViewport.data, null, width, height, { threshold: 0.1 });
  const diffPercent = +(100 * diffCount / (width * height)).toFixed(3);
  const pass = samplesMatch && computedMatches && diffPercent < 0.5 && engineResult.supports === true;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS stop-color/stop-opacity cascade matches native SVG gradient`);
  console.log(JSON.stringify({ computed: engineResult.computed, nativeStopComputed, computedMatches, supports: engineResult.supports, samples, diffPercent }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
