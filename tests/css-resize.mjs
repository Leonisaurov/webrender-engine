import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const width = 360, height = 240;
const hostWidth = 1280, hostHeight = 800;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

async function drag(page, start, end) {
  for (const [type, point] of [
    ['mouseMoved', start], ['mousePressed', start], ['mouseMoved', end], ['mouseReleased', end],
  ]) {
    await page.send('Input.dispatchMouseEvent', {
      type, x: point[0], y: point[1], button: 'left', clickCount: 1,
    });
  }
}

try {
  const enginePage = await browser.newPage({ viewport: { width: hostWidth, height: hostHeight } });
  await enginePage.goto(`${base}/?vw=${width}&vh=${height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const initial = await enginePage.evaluate(({ width, height }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    engine.setViewport(width, height);
    while (doc.body.firstChild) doc.body.removeChild(doc.body.firstChild);
    doc.documentElement.style.cssText = 'margin:0;background:white';
    doc.body.style.cssText = 'margin:0;background:white';
    const area = doc.createElement('textarea');
    area.setAttribute('style', 'position:fixed;left:20px;top:20px;width:80px;height:50px;min-width:60px;max-width:130px;min-height:30px;max-height:80px;box-sizing:content-box;margin:0;padding:0;border:1px solid;overflow:auto;resize:both');
    doc.body.appendChild(area);
    const defaults = doc.createElement('textarea');
    doc.body.appendChild(defaults);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const box = area._primaryBox;
    const rect = engine.canvas.getBoundingClientRect();
    const values = ['none', 'both', 'horizontal', 'vertical', 'block', 'inline', 'diagonal'];
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(values)}.map(value => CSS.supports('resize', value)))`));
    return {
      point: [rect.left + (box.x + box.width - 3) * rect.width / engine.canvas.width * (window.devicePixelRatio || 1),
        rect.top + (box.y + box.height - 3) * rect.height / engine.canvas.height * (window.devicePixelRatio || 1)],
      debug: { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, canvas: [engine.canvas.width, engine.canvas.height],
        box: [box.x, box.y, box.width, box.height], handle: engine.input?.findResizeTarget({
          clientX: box.x + box.width - 3, clientY: box.y + box.height - 3,
          docX: box.x + box.width - 3, docY: box.y + box.height - 3,
        })?.handle ?? null },
      styleSize: [area.style.getPropertyValue('width'), area.style.getPropertyValue('height')],
      computed: area._computedStyle.get('resize'),
      defaultControl: [defaults._computedStyle.get('resize'), defaults._computedStyle.overflowX, defaults._computedStyle.overflowY],
      supports,
    };
  }, { width, height });

  const end = [initial.point[0] + 100, initial.point[1] + 100];
  await drag(enginePage, initial.point, end);
  const engineAfter = await enginePage.evaluate(() => {
    const area = window.__ENGINE__.document.body.firstChild;
    return {
      styleSize: [area.style.getPropertyValue('width'), area.style.getPropertyValue('height')],
      borderSize: [area._primaryBox.width, area._primaryBox.height],
    };
  });
  const minStart = await enginePage.evaluate(() => {
    const engine = window.__ENGINE__, area = engine.document.body.firstChild, box = area._primaryBox;
    const rect = engine.canvas.getBoundingClientRect();
    return [rect.left + (box.x + box.width - 3) * rect.width / engine.canvas.width,
      rect.top + (box.y + box.height - 3) * rect.height / engine.canvas.height];
  });
  await drag(enginePage, minStart, [minStart[0] - 100, minStart[1] - 100]);
  const engineMinAfter = await enginePage.evaluate(() => {
    const area = window.__ENGINE__.document.body.firstChild;
    return [area.style.getPropertyValue('width'), area.style.getPropertyValue('height')];
  });
  await enginePage.send('Emulation.setTouchEmulationEnabled', { enabled: true, configuration: 'mobile' });
  const touchStart = await enginePage.evaluate(() => {
    const engine = window.__ENGINE__, area = engine.document.body.firstChild, box = area._primaryBox;
    const rect = engine.canvas.getBoundingClientRect();
    return [rect.left + (box.x + box.width - 3) * rect.width / engine.canvas.width,
      rect.top + (box.y + box.height - 3) * rect.height / engine.canvas.height];
  });
  await enginePage.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: touchStart[0], y: touchStart[1] }] });
  await enginePage.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: touchStart[0] + 10, y: touchStart[1] + 12 }] });
  await enginePage.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const engineTouchAfter = await enginePage.evaluate(() => {
    const area = window.__ENGINE__.document.body.firstChild;
    return [area.style.getPropertyValue('width'), area.style.getPropertyValue('height')];
  });

  const failures = [];
  if (JSON.stringify(initial.supports) !== '[true,true,true,true,true,true,false]') {
    failures.push(`CSS.supports resize grammar=${JSON.stringify(initial.supports)}`);
  }
  if (initial.computed !== 'both' || JSON.stringify(initial.defaultControl) !== '["both","auto","auto"]') {
    failures.push(`textarea UA resize/overflow defaults=${JSON.stringify([initial.computed, initial.defaultControl])}`);
  }
  if (JSON.stringify(engineAfter.styleSize) !== '["130px","80px"]') {
    failures.push(`drag honors min/max: engine=${JSON.stringify(engineAfter)} start=${JSON.stringify(initial)}`);
  }
  if (JSON.stringify(engineMinAfter) !== '["60px","30px"]') {
    failures.push(`reverse drag honors min constraints: engine=${JSON.stringify(engineMinAfter)} point=${JSON.stringify(minStart)} afterMax=${JSON.stringify(engineAfter)}`);
  }
  if (JSON.stringify(engineTouchAfter) !== '["70px","42px"]') {
    failures.push(`touch resize input: engine=${JSON.stringify(engineTouchAfter)}`);
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} CSS resize grammar, UA defaults, drag geometry and min/max constraints`);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
