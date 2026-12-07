import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 280, height = 180;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width, height } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineDataUrl = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white;color-scheme:light';
    doc.body.style.cssText = 'margin:0;background:white';
    const controls = [
      { name: 'field', tag: 'input', type: 'text', x: 8, y: 8, width: 80, height: 26 },
      { name: 'button', tag: 'button', x: 98, y: 8, width: 80, height: 26 },
      { name: 'select', tag: 'select', x: 188, y: 8, width: 80, height: 26 },
      { name: 'checkbox', tag: 'input', type: 'checkbox', x: 8, y: 40, width: 18, height: 18 },
      { name: 'checkbox-checked', tag: 'input', type: 'checkbox', checked: true, x: 38, y: 40, width: 18, height: 18 },
      { name: 'radio', tag: 'input', type: 'radio', x: 68, y: 40, width: 18, height: 18 },
      { name: 'radio-checked', tag: 'input', type: 'radio', checked: true, x: 98, y: 40, width: 18, height: 18 },
      { name: 'disabled-field', tag: 'input', type: 'text', disabled: true, x: 128, y: 40, width: 80, height: 26 },
      { name: 'mark', tag: 'mark', text: 'X', x: 218, y: 40, width: 40, height: 24 },
    ];
    const disabledStyles = [];
    for (const scheme of ['light', 'dark']) for (const control of controls) {
      const element = control.tag === 'input'
        ? doc.createElement('input')
        : doc.createElement(control.tag);
      if (control.type) element.setAttribute('type', control.type);
      if (control.checked) element.setAttribute('checked', '');
      if (control.disabled) element.setAttribute('disabled', '');
      if (control.tag === 'select') element.appendChild(doc.createElement('option'));
      if (control.text) element.textContent = control.text;
      element.setAttribute('style', `position:fixed;left:${control.x}px;top:${control.y + (scheme === 'dark' ? 92 : 0)}px;width:${control.width}px;height:${control.height}px;margin:0;color-scheme:${scheme}`);
      doc.body.appendChild(element);
      if (control.name === 'disabled-field') disabledStyles.push([scheme, element]);
    }
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return {
      image: engine.canvas.toDataURL('image/png'),
      disabledStyles: disabledStyles.map(([scheme, element]) => [scheme, element._computedStyle?.get('background-color'), element._computedStyle?.get('color'), element.disabled, element.matches(':disabled')]),
    };
  }, { width, height });

  const nativePage = await browser.newPage({ viewport: { width, height } });
  await nativePage.goto('about:blank');
  await nativePage.evaluate(({ width, height }) => {
    document.documentElement.style.cssText = `margin:0;width:${width}px;height:${height}px;background:white;color-scheme:light`;
    document.body.style.cssText = `margin:0;width:${width}px;height:${height}px;background:white`;
    const controls = [
      { name: 'field', tag: 'input', type: 'text', x: 8, y: 8, width: 80, height: 26 },
      { name: 'button', tag: 'button', x: 98, y: 8, width: 80, height: 26 },
      { name: 'select', tag: 'select', x: 188, y: 8, width: 80, height: 26 },
      { name: 'checkbox', tag: 'input', type: 'checkbox', x: 8, y: 40, width: 18, height: 18 },
      { name: 'checkbox-checked', tag: 'input', type: 'checkbox', checked: true, x: 38, y: 40, width: 18, height: 18 },
      { name: 'radio', tag: 'input', type: 'radio', x: 68, y: 40, width: 18, height: 18 },
      { name: 'radio-checked', tag: 'input', type: 'radio', checked: true, x: 98, y: 40, width: 18, height: 18 },
      { name: 'disabled-field', tag: 'input', type: 'text', disabled: true, x: 128, y: 40, width: 80, height: 26 },
      { name: 'mark', tag: 'mark', text: 'X', x: 218, y: 40, width: 40, height: 24 },
    ];
    for (const scheme of ['light', 'dark']) for (const control of controls) {
      const element = document.createElement(control.tag);
      if (control.type) element.type = control.type;
      if (control.checked) element.checked = true;
      if (control.disabled) element.disabled = true;
      if (control.tag === 'select') element.appendChild(document.createElement('option'));
      if (control.text) element.textContent = control.text;
      element.style.cssText = `position:fixed;left:${control.x}px;top:${control.y + (scheme === 'dark' ? 92 : 0)}px;width:${control.width}px;height:${control.height}px;margin:0;color-scheme:${scheme}`;
      document.body.appendChild(element);
    }
  }, { width, height });

  const engineImage = PNG.sync.read(Buffer.from(engineDataUrl.image.split(',')[1], 'base64'));
  const nativeImage = PNG.sync.read(await nativePage.screenshot());
  const sample = (image, x, y) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
  const points = [
    ['field', 48, 20], ['button', 138, 20], ['select', 198, 20],
    ['checkbox', 17, 49], ['checkbox-checked', 40, 42], ['radio', 77, 49], ['radio-checked', 107, 49],
    ['disabled-field', 168, 53], ['mark-background', 220, 42],
  ];
  const comparisons = ['light', 'dark'].flatMap((scheme, row) => points.map(([name, x, y]) => {
    const offsetY = row * 92;
    return { scheme, name, engine: sample(engineImage, x, y + offsetY), chromium: sample(nativeImage, x, y + offsetY) };
  }));
  const failures = comparisons.filter(({ engine, chromium }) => engine.some((value, index) => Math.abs(value - chromium[index]) > 5));
  console.log(`${failures.length ? 'FAIL' : 'PASS'} form controls and mark follow light/dark color-scheme (${comparisons.length} interior pixels)`);
  for (const failure of failures) console.error(`${failure.scheme} ${failure.name}: engine=${failure.engine} Chromium=${failure.chromium}`);
  if (failures.some(failure => failure.name === 'disabled-field')) console.error(`disabled computed styles=${JSON.stringify(engineDataUrl.disabledStyles)}`);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
