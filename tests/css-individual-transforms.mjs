import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const cases = [
      ['translate', 'translate:40px 15px;'],
      ['rotate', 'rotate:90deg;transform-origin:0 0;'],
      ['scale', 'scale:2 .5;transform-origin:0 0;'],
      ['composed', 'translate:12px 8px;rotate:30deg;scale:1.5 .75;transform:translate(4px, 3px);transform-origin:0 0;'],
      ['percent', 'translate:50% 25%;'],
      ['rotate-x', 'rotate:x 60deg;transform-origin:0 0;'],
      ['rotate-vector', 'rotate:0 0 1 45deg;transform-origin:0 0;'],
    ];
    for (const [id, transform] of cases) {
      const style = `position:fixed;left:100px;top:100px;width:40px;height:20px;margin:0;padding:0;border:0;${transform}`;
      const element = engine.document.createElement('div');
      element.id = `individual-transform-${id}`;
      element.setAttribute('style', style);
      engine.document.body.appendChild(element);
      const native = document.createElement('div');
      native.id = `native-individual-transform-${id}`;
      native.style.cssText = style;
      document.body.appendChild(native);
    }
    engine.invalidate('style'); engine.flushLayout();
    const engineRects = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(cases.map(([id]) => id))}.map(id => {
      const r = document.getElementById('individual-transform-' + id).getBoundingClientRect();
      return {left:r.left,top:r.top,width:r.width,height:r.height};
    }))`));
    const measurements = cases.map(([id], index) => {
      const rect = document.getElementById(`native-individual-transform-${id}`).getBoundingClientRect();
      return { name:id, engine:engineRects[index], chromium:{left:rect.left,top:rect.top,width:rect.width,height:rect.height} };
    });
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('translate','10px 20%'), CSS.supports('translate','10px 20px 5px'),
      CSS.supports('translate','10px 20px 5%'), CSS.supports('rotate','x 30deg'),
      CSS.supports('rotate','0 0 0 30deg'), CSS.supports('scale','1 .5 2'),
      CSS.supports('scale','1 .5 2 3')
    ])`));
    cases.forEach(([id]) => {
      engine.document.getElementById(`individual-transform-${id}`).remove();
      document.getElementById(`native-individual-transform-${id}`).remove();
    });
    engine.invalidate('dom'); engine.flushLayout();
    return { measurements, supports };
  });
  const mismatches = result.measurements.filter(({ engine, chromium }) =>
    ['left','top','width','height'].some(key => Math.abs(engine[key] - chromium[key]) > 1));
  const pass = mismatches.length === 0 && JSON.stringify(result.supports) === '[true,true,false,true,false,true,false]';
  console.log(`${pass ? 'PASS' : 'FAIL'} Individual translate/rotate/scale match Chromium geometry and syntax`);
  if (!pass) console.error(JSON.stringify({ ...result, mismatches }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
