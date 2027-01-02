import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 240, height: 220 };
const markup = `<!doctype html><style>
  html, body { margin: 0; background: white }
  #bordered { position: absolute; left: 12.5px; top: 17.25px; width: 28px; height: 29px;
    background: lightblue; border: 1px solid blue }
  #plain { position: absolute; left: 56.25px; top: 24.5px; width: 24px; height: 48px; background: green }
</style><div id="bordered"></div><div id="plain"></div>`;

const browser = await pw.chromium.launch();
try {
  for (const deviceScaleFactor of [1, 2]) {
    const native = await browser.newPage({ viewport, deviceScaleFactor });
    await native.goto('about:blank');
    await native.evaluate(markup => { document.open(); document.write(markup); document.close(); }, markup);
    const expected = PNG.sync.read(await native.screenshot());

    const page = await browser.newPage({ viewport, deviceScaleFactor });
    const doc = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
    await page.goto(`${base}/?doc=${encodeURIComponent(doc)}&vw=${viewport.width}&vh=${viewport.height}`);
    await page.waitForFunction(() => window.__ENGINE__?.ready === true);
    // Static pages initialize their isolated guest only for explicit tooling.
    await page.evaluate(async () => {
      if (!await window.__ENGINE__.ensureScriptRuntime()) throw new Error('guest runtime unavailable in test fixture');
    });
    const { image, left } = await page.evaluate(() => {
      const engine = window.__ENGINE__;
      engine.showScrollbars = false;
      engine.paint();
      return { image: engine.canvas.toDataURL().split(',')[1], left: engine.scriptRuntime.evalScript(
        "document.getElementById('bordered').getBoundingClientRect().left"
      ) };
    });
    const actual = PNG.sync.read(Buffer.from(image, 'base64'));
    const difference = pixelmatch(actual.data, expected.data, null, expected.width, expected.height, { threshold: 0.1 });
    console.log(`DPR ${deviceScaleFactor}: ${difference} differing pixels, DOM left ${left}`);
    if (difference || left !== 12.5) process.exitCode = 1;
    await page.close();
    await native.close();
  }
} finally {
  await browser.close();
}
