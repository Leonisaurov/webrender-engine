import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const makePair = (id, style, childStyle = '', childText = '') => {
      const element = engine.document.createElement('div');
      element.id = `contain-${id}`;
      element.setAttribute('style', style);
      if (childStyle || childText) {
        const child = engine.document.createElement('div');
        child.id = `contain-child-${id}`;
        child.setAttribute('style', childStyle);
        child.textContent = childText;
        element.appendChild(child);
      }
      engine.document.body.appendChild(element);
      const native = document.createElement('div');
      native.id = `native-contain-${id}`;
      native.style.cssText = style;
      if (childStyle || childText) {
        const child = document.createElement('div');
        child.style.cssText = childStyle;
        child.textContent = childText;
        native.appendChild(child);
      }
      document.body.appendChild(native);
      return { element, native };
    };
    const pairs = [
      makePair('size', 'position:fixed;left:80px;top:70px;display:inline-block;contain:size;contain-intrinsic-size:40px 24px;font:16px Arial;margin:0;padding:0;border:0', '', 'wide content that would otherwise make this inline block much larger'),
      makePair('inline-size', 'position:fixed;left:160px;top:70px;display:inline-block;contain:inline-size;contain-intrinsic-size:40px 24px;font:16px Arial;margin:0;padding:0;border:0', '', 'wide content that would otherwise make this inline block much larger'),
      makePair('layout', 'position:fixed;left:250px;top:100px;width:100px;height:80px;margin:0;padding:15px 0 0 20px;border:0', 'position:static;left:0;top:0;width:60px;height:50px;margin:0;padding:0;border:0;contain:layout'),
      makePair('paint', 'position:fixed;left:500px;top:100px;width:50px;height:50px;contain:paint;background:red;margin:0;padding:0;border:0', 'position:absolute;left:40px;top:10px;width:30px;height:20px;margin:0;padding:0;border:0;background:lime'),
      makePair('hidden', 'position:fixed;left:350px;top:100px;width:70px;content-visibility:hidden;contain-intrinsic-size:50px 30px;background:red;margin:0;padding:0;border:0', 'position:absolute;inset:0;margin:0;padding:0;border:0;background:blue'),
    ];
    const layoutAbs = engine.document.createElement('div');
    layoutAbs.setAttribute('style', 'position:absolute;left:7px;top:5px;width:10px;height:10px;margin:0;padding:0;border:0');
    pairs[2].element.firstElementChild.appendChild(layoutAbs);
    const nativeLayoutAbs = document.createElement('div');
    nativeLayoutAbs.style.cssText = 'position:absolute;left:7px;top:5px;width:10px;height:10px;margin:0;padding:0;border:0';
    pairs[2].native.firstElementChild.appendChild(nativeLayoutAbs);
    engine.invalidate('style'); engine.flushLayout();
    engine.paint();

    const engineRects = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(['size','inline-size','layout','paint','hidden'])}.map(id => {
      const e = document.getElementById('contain-' + id), r = e.getBoundingClientRect();
      const c = document.getElementById('contain-child-' + id), cr = c?.getBoundingClientRect();
      const abs = id === 'layout' ? c?.firstElementChild?.getBoundingClientRect() : null;
      return {left:r.left,top:r.top,width:r.width,height:r.height,child:c ? {left:cr.left,top:cr.top,width:cr.width,height:cr.height} : null,
        abs:abs ? {left:abs.left,top:abs.top,width:abs.width,height:abs.height} : null};
    }))`));
    const measurements = pairs.map(({ native }, index) => {
      const rect = native.getBoundingClientRect();
      const child = native.firstElementChild?.getBoundingClientRect();
      const abs = native.firstElementChild?.firstElementChild?.getBoundingClientRect();
      return { name:['size','inline-size','layout','paint','hidden'][index], engine:engineRects[index], chromium:{
        left:rect.left,top:rect.top,width:rect.width,height:rect.height,
        child:child ? {left:child.left,top:child.top,width:child.width,height:child.height} : null,
        abs:abs ? {left:abs.left,top:abs.top,width:abs.width,height:abs.height} : null,
      }};
    });
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('contain','content'), CSS.supports('contain','strict'),
      CSS.supports('contain','paint layout'), CSS.supports('contain','inline-size style'),
      CSS.supports('contain','size inline-size'), CSS.supports('contain','paint paint'),
      CSS.supports('content-visibility','hidden'), CSS.supports('content-visibility','auto'),
      CSS.supports('content-visibility','collapse')
    ])`));
    const nativeSupport = [
      CSS.supports('contain','content'), CSS.supports('contain','strict'),
      CSS.supports('contain','paint layout'), CSS.supports('contain','inline-size style'),
      CSS.supports('contain','size inline-size'), CSS.supports('contain','paint paint'),
      CSS.supports('content-visibility','hidden'), CSS.supports('content-visibility','auto'),
      CSS.supports('content-visibility','collapse'),
    ];
    const dpr = engine.canvas.width / 900;
    const pixel = (x,y) => Array.from(engine.ctx2d.getImageData(Math.round(x*dpr),Math.round(y*dpr),1,1).data);
    const samples = { paintInside:pixel(545,115), paintOutside:pixel(555,115), hiddenBackground:pixel(360,110), hiddenChild:pixel(385,110) };
    const computed = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      getComputedStyle(document.getElementById('contain-size')).contain,
      getComputedStyle(document.getElementById('contain-hidden')).contentVisibility
    ])`));
    pairs.forEach(({element,native}) => { element.remove(); native.remove(); });
    engine.invalidate('dom'); engine.flushLayout();
    return { measurements, support, nativeSupport, samples, computed };
  });
  const mismatches = result.measurements.filter(({engine,chromium}) => {
    const differs = (a,b) => a && b && ['left','top','width','height'].some(key => Math.abs(a[key]-b[key]) > 1);
    return differs(engine,chromium) || differs(engine.child,chromium.child) || differs(engine.abs,chromium.abs);
  });
  const pixelPass = result.samples.paintInside[1] > 200 && result.samples.paintInside[0] < 10 &&
    result.samples.paintOutside[1] < 80 && result.samples.hiddenBackground[0] > 200 &&
    result.samples.hiddenChild[0] > 200 && result.samples.hiddenChild[2] < 20;
  const pass = mismatches.length === 0 && JSON.stringify(result.support) === JSON.stringify(result.nativeSupport) &&
    pixelPass && JSON.stringify(result.computed) === '["size","hidden"]';
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS containment, intrinsic sizing and hidden content match Chromium`);
  if (!pass) console.error(JSON.stringify({ ...result, mismatches, pixelPass }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
