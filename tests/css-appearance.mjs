import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 120, height = 60;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineResult = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const parent = doc.createElement('div');
    parent.setAttribute('style', 'position:fixed;left:-1000px;top:0;appearance:none');
    const inherited = doc.createElement('input'); inherited.setAttribute('type', 'checkbox');
    parent.appendChild(inherited); doc.body.appendChild(parent);
    const checkbox = doc.createElement('input'); checkbox.setAttribute('type', 'checkbox'); checkbox.setAttribute('checked', '');
    checkbox.setAttribute('style', 'position:fixed;left:10px;top:10px;width:24px;height:24px;margin:0;appearance:none;background:red;border:3px solid blue;border-radius:0');
    const radio = doc.createElement('input'); radio.setAttribute('type', 'radio'); radio.setAttribute('checked', '');
    radio.setAttribute('style', 'position:fixed;left:50px;top:10px;width:24px;height:24px;margin:0;appearance:none;background:lime;border:2px solid purple;border-radius:50%');
    const baseProbe = doc.createElement('div'); baseProbe.setAttribute('style', 'appearance:base');
    const selectProbe = doc.createElement('select'); selectProbe.setAttribute('style', 'appearance:base-select');
    const defaultControl = doc.createElement('button');
    const hiddenControl = doc.createElement('input'); hiddenControl.setAttribute('type', 'hidden');
    doc.body.append(checkbox, radio, baseProbe, selectProbe, defaultControl, hiddenControl);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const supportCases = ['auto', 'none', 'button', 'checkbox', 'listbox', 'menulist', 'menulist-button', 'meter', 'progress-bar', 'radio', 'searchfield', 'textarea', 'textfield', 'push-button', 'slider-horizontal', 'unknown'];
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(supportCases)}.map(value => CSS.supports('appearance', value)))`));
    const specOnlySupports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(['base', 'base-select', 'slider-vertical'].map(value => CSS.supports('appearance', value)))`));
    return {
      image: engine.canvas.toDataURL('image/png'),
      computed: [checkbox._computedStyle.get('appearance'), radio._computedStyle.get('appearance'), inherited._computedStyle.get('appearance'),
        baseProbe._computedStyle.get('appearance'), selectProbe._computedStyle.get('appearance'),
        defaultControl._computedStyle.get('appearance'), hiddenControl._computedStyle.get('appearance')],
      supports, specOnlySupports,
    };
  }, { width, height });

  const nativePage = await browser.newPage({ viewport: { width, height } });
  await nativePage.goto('about:blank');
  await nativePage.evaluate(() => {
    document.documentElement.style.cssText = 'margin:0;background:white';
    document.body.style.cssText = 'margin:0;background:white';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = true;
    checkbox.style.cssText = 'position:fixed;left:10px;top:10px;width:24px;height:24px;margin:0;appearance:none;background:red;border:3px solid blue;border-radius:0';
    const radio = document.createElement('input'); radio.type = 'radio'; radio.checked = true;
    radio.style.cssText = 'position:fixed;left:50px;top:10px;width:24px;height:24px;margin:0;appearance:none;background:lime;border:2px solid purple;border-radius:50%';
    document.body.append(checkbox, radio);
  });
  const nativeSupports = await nativePage.evaluate(() => ['auto', 'none', 'button', 'checkbox', 'listbox', 'menulist', 'menulist-button', 'meter', 'progress-bar', 'radio', 'searchfield', 'textarea', 'textfield', 'push-button', 'slider-horizontal', 'unknown'].map(value => CSS.supports('appearance', value)));
  const engineImage = PNG.sync.read(Buffer.from(engineResult.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await nativePage.screenshot());
  const sample = (image, x, y) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
  const points = [[22, 22], [62, 22], [11, 22], [50, 22]];
  const pixels = points.map(([x, y]) => ({ point: [x, y], engine: sample(engineImage, x, y), chromium: sample(nativeImage, x, y) }));
  const failures = [
    ...pixels.filter(({ point, engine, chromium }) => engine.some((value, index) => Math.abs(value - chromium[index]) > (point[0] === 50 ? 12 : 5)))
      .map(item => `appearance:none pixel ${item.point}: engine=${item.engine} Chromium=${item.chromium}`),
    ...(JSON.stringify(engineResult.supports) === JSON.stringify(nativeSupports) ? [] :
      [`CSS.supports native=${JSON.stringify(nativeSupports)} engine=${JSON.stringify(engineResult.supports)}`]),
    ...(JSON.stringify(engineResult.specOnlySupports) === '[true,true,false]' ? [] :
      [`CSS.supports for standard CSS UI values=${JSON.stringify(engineResult.specOnlySupports)}`]),
    ...(JSON.stringify(engineResult.computed) === '["none","none","auto","base","base-select","auto","none"]' ? [] :
      [`computed appearance=${JSON.stringify(engineResult.computed)}`]),
  ];
  console.log(`${failures.length ? 'FAIL' : 'PASS'} CSS appearance grammar, computed values, inheritance and appearance:none painting`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
