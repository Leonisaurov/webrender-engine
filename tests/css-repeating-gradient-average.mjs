import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const gradient = 'repeating-linear-gradient(90deg, rgb(128 0 128 / 0.5) 0px, rgb(128 0 128 / 1) 0.125px, rgb(0 0 255 / 0) 0.375px, rgb(128 0 128 / 0.5) 0.5px)';
  const styleState = await page.evaluate(cssGradient => {
    const engine = window.__ENGINE__;
    const probe = engine.document.createElement('div');
    probe.setAttribute('style', `position:fixed;left:10px;top:10px;width:6000px;height:40px;background-color:white;background-image:${cssGradient}`);
    engine.document.body.appendChild(probe);
    engine.invalidate('style');
    engine.flushLayout();
    engine.paint();
    return probe._computedStyle.get('background-image');
  }, gradient);
  await page.waitForTimeout(50);
  const referencePage = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  const markup = `<!doctype html><style>html,body{margin:0;width:900px;height:700px;background:white}.probe{position:fixed;left:10px;top:10px;width:6000px;height:40px;background-color:white;background-image:${gradient}}</style><div class="probe"></div>`;
  await referencePage.goto('about:blank', { waitUntil: 'domcontentloaded' });
  await referencePage.evaluate(html => { document.open(); document.write(html); document.close(); }, markup);
  const nativeStyle = await referencePage.evaluate(() => ({
    image: getComputedStyle(document.querySelector('.probe')).backgroundImage,
    rect: (() => { const r = document.querySelector('.probe').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })(),
  }));
  await referencePage.waitForTimeout(80);
  const referenceShot = PNG.sync.read(await referencePage.screenshot({ clip: { x: 400, y: 25, width: 1, height: 1 } }));
  const reference = Array.from(referenceShot.data.slice(0, 4));
  const engine = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const dpr = e.dpr ?? 1;
    return Array.from(e.ctx2d.getImageData(Math.round(400 * dpr), Math.round(25 * dpr), 1, 1).data);
  });
  const difference = Math.max(...reference.slice(0, 3).map((value, index) => Math.abs(value - engine[index])));
  const ok = difference <= 4 && reference[3] === 255 && engine[3] === 255 &&
    styleState.includes('repeating-linear-gradient') && nativeStyle.image.includes('repeating-linear-gradient');
  console.log(`${ok ? 'PASS' : 'FAIL'} high-frequency repeating gradient averages premultiplied alpha (native=[${reference}], engine=[${engine}])`);
  if (!ok) console.error(JSON.stringify({ parsed: styleState, nativeStyle }, null, 2));
  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
