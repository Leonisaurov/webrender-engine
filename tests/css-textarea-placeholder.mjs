import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 360, height: 300 };
const deviceScaleFactor = Number(process.env.TEST_DPR ?? 1);
const markup = `<!doctype html><style>
  html, body { margin: 0; background: white }
  header { position: sticky; top: 0; height: 24px; background: #eee }
  .space { height: 1800px }
  textarea {
    display: block; margin: 0 20px 12px; width: 140px; height: 72px;
    box-sizing: border-box; padding: 4px; border: 0; resize: none;
    font: 16px/20px monospace; background: white; color: #b20000;
  }
  textarea::placeholder { color: #b20000; text-transform: uppercase; opacity: 1 }
  #rtl { direction: rtl }
  #short { height: 27px }
</style>
<header>Reading progress</header><div class="space"></div>
<textarea id="ltr" placeholder="first line second third"></textarea>
<textarea id="rtl" placeholder="first line second third"></textarea>
<textarea id="short" placeholder="first line second third"></textarea>
<div class="space"></div>`;

const browser = await pw.chromium.launch();
try {
  const native = await browser.newPage({ viewport, deviceScaleFactor });
  await native.goto('about:blank');
  await native.evaluate(markup => {
    document.open(); document.write(markup); document.close();
  }, markup);

  const host = await browser.newPage({ viewport: { width: 830, height: 450 }, deviceScaleFactor });
  const fixture = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
  await host.goto(`${base}/?doc=${encodeURIComponent(fixture)}&vw=${viewport.width}&vh=${viewport.height}`,
    { timeout: 10000 });
  await host.waitForFunction(() => window.__ENGINE__?.ready, null, { timeout: 10000 });
  await host.evaluate(() => { window.__ENGINE__.showScrollbars = false; });

  const documentY = 1800;
  await native.send('Page.bringToFront');
  await native.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x: 270, y: 140, deltaX: 0, deltaY: documentY,
  });
  await native.waitForFunction(y => window.scrollY === y, documentY, { timeout: 5000 }).catch(async error => {
    const y = await native.evaluate(() => window.scrollY);
    throw new Error(`El scroll de Chromium quedó en ${y}: ${error.message}`);
  });
  const expected = PNG.sync.read(await native.screenshot());
  await host.send('Page.bringToFront');
  const point = await host.evaluate(() => {
    const rect = window.__ENGINE__.canvas.getBoundingClientRect();
    return { x: Math.round(rect.left + 260), y: Math.round(rect.top + 140) };
  });
  await host.send('Input.dispatchMouseEvent', {
    // CDP wheel deltas delivered to the canvas listener convert to CSS pixels.
    type: 'mouseWheel', ...point, deltaX: 0, deltaY: documentY * deviceScaleFactor,
  });
  await host.waitForFunction(y => window.__ENGINE__.rootScroll.y === y, documentY, { timeout: 5000 }).catch(async error => {
    const y = await host.evaluate(() => window.__ENGINE__.rootScroll.y);
    throw new Error(`El scroll del motor quedó en ${y}: ${error.message}`);
  });

  const state = await host.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      geometry: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify({
        stickyTop: document.querySelector('header').getBoundingClientRect().top,
        controlTop: document.querySelector('#ltr').getBoundingClientRect().top,
        hit: document.elementFromPoint(30, 34)?.id,
      })`)),
    };
  });
  const actual = PNG.sync.read(Buffer.from(state.image.split(',')[1], 'base64'));
  const regions = [
    ['LTR first line', 20, 27, 160, 47],
    ['LTR second line', 20, 47, 160, 67],
    ['RTL first line', 20, 111, 160, 131],
    ['RTL second line', 20, 131, 160, 151],
    ['clipped field first line', 20, 195, 160, 215],
    ['below clipped field', 20, 219, 160, 245],
  ];
  function countInk(image, [, x0, y0, x1, y1]) {
    let count = 0, sumX = 0;
    for (let y = y0 * deviceScaleFactor; y < y1 * deviceScaleFactor; y++) {
      for (let x = x0 * deviceScaleFactor; x < x1 * deviceScaleFactor; x++) {
        const offset = (y * image.width + x) * 4;
        const [r, g, b] = image.data.subarray(offset, offset + 3);
        if (r > g + 60 && r > b + 60) {
          count++;
          sumX += x / deviceScaleFactor;
        }
      }
    }
    return { count, centerX: count ? sumX / count : 0 };
  }
  const measurements = regions.map(region => ({
    region: region[0], engine: countInk(actual, region), chromium: countInk(expected, region),
  }));
  const failures = measurements.filter(({ engine, chromium }) => chromium.count === 0
    ? engine.count !== 0
    : engine.count < chromium.count * 0.75 || engine.count > chromium.count * 1.25 ||
      Math.abs(engine.centerX - chromium.centerX) > 4);
  const geometryOK = state.geometry.stickyTop === 0 && state.geometry.controlTop === 24 && state.geometry.hit === 'ltr';
  console.log(`${failures.length || !geometryOK ? 'FAIL' : 'PASS'} textarea text after wheel scroll at DPR ${deviceScaleFactor}`);
  if (failures.length || !geometryOK) {
    console.error(JSON.stringify({ failures, geometry: state.geometry }, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
