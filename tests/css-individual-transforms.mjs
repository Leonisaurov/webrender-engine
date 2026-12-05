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

    const animationCases = [
      { id: 'translate-components', property: 'translate', from: '0px 0px 0px', to: '60% 40px 100px', x: 100 },
      { id: 'rotate-different-axes', property: 'rotate', from: 'x 60deg', to: 'y 90deg', x: 250 },
      { id: 'scale-components', property: 'scale', from: '1 2 1', to: '3 .5 2', x: 400 },
      { id: 'transform-origin', property: 'transform-origin', from: 'left top 0px', to: 'right bottom 30px', x: 700, transform: 'transform:perspective(220px) rotateY(35deg);' },
      { id: 'translate-neutral', property: 'translate', from: 'none', to: '60% 40px 100px', x: 100, y: 450 },
      { id: 'rotate-neutral', property: 'rotate', from: 'none', to: 'x 90deg', x: 250, y: 450 },
      { id: 'scale-neutral', property: 'scale', from: 'none', to: '3 2 2', x: 400, y: 450 },
    ];
    const animated = animationCases.map(test => {
      const id = test.id ?? test.property;
      const style = `position:fixed;left:${test.x}px;top:${test.y ?? 300}px;width:80px;height:60px;margin:0;padding:0;border:0;background:#345bdb;transform-origin:0 0;${test.transform ?? ''}`;
      const engineElement = engine.document.createElement('div');
      engineElement.id = `engine-animated-${id}`;
      engineElement.setAttribute('style', style);
      engine.document.body.appendChild(engineElement);
      const nativeElement = document.createElement('div');
      nativeElement.id = `native-animated-${id}`;
      nativeElement.style.cssText = style;
      document.body.appendChild(nativeElement);
      return { ...test, id, engineElement, nativeElement };
    });

    const enginePerspectiveParent = engine.document.createElement('div');
    enginePerspectiveParent.id = 'engine-animated-perspective-parent';
    enginePerspectiveParent.setAttribute('style', 'position:fixed;left:550px;top:300px;width:110px;height:100px;margin:0;padding:0;border:0;');
    const enginePerspectiveChild = engine.document.createElement('div');
    enginePerspectiveChild.id = 'engine-animated-perspective-child';
    enginePerspectiveChild.setAttribute('style', 'position:absolute;left:10px;top:10px;width:80px;height:60px;background:#f21d4b;transform:rotateY(42deg);transform-origin:0 0;');
    enginePerspectiveParent.appendChild(enginePerspectiveChild);
    engine.document.body.appendChild(enginePerspectiveParent);
    const nativePerspectiveParent = document.createElement('div');
    nativePerspectiveParent.id = 'native-animated-perspective-parent';
    nativePerspectiveParent.style.cssText = 'position:fixed;left:550px;top:300px;width:110px;height:100px;margin:0;padding:0;border:0;';
    const nativePerspectiveChild = document.createElement('div');
    nativePerspectiveChild.id = 'native-animated-perspective-child';
    nativePerspectiveChild.style.cssText = 'position:absolute;left:10px;top:10px;width:80px;height:60px;background:#f21d4b;transform:rotateY(42deg);transform-origin:0 0;';
    nativePerspectiveParent.appendChild(nativePerspectiveChild);
    document.body.appendChild(nativePerspectiveParent);

    engine.invalidate('layout'); engine.flushLayout();
    for (const test of animated) {
      const value = engine.animationEngine.interpolate(test.property, test.from, test.to, .5, test.engineElement);
      if (value === null) throw new Error(`No interpolation for ${test.property}`);
      test.engineElement.setAttribute('style', `position:fixed;left:${test.x}px;top:${test.y ?? 300}px;width:80px;height:60px;margin:0;padding:0;border:0;background:#345bdb;transform-origin:0 0;${test.transform ?? ''}${test.property}:${value};`);
      const keyframeProperty = test.property.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      const animation = test.nativeElement.animate([
        { [keyframeProperty]: test.from }, { [keyframeProperty]: test.to },
      ], { duration: 1000, fill: 'both', easing: 'linear' });
      animation.pause(); animation.currentTime = 500;
    }
    const perspectiveValue = engine.animationEngine.interpolate('perspective', '200px', '500px', .5, enginePerspectiveParent);
    if (perspectiveValue === null) throw new Error('No interpolation for perspective');
    enginePerspectiveParent.setAttribute('style', `position:fixed;left:550px;top:300px;width:110px;height:100px;margin:0;padding:0;border:0;perspective:${perspectiveValue};`);
    const perspectiveAnimation = nativePerspectiveParent.animate([
      { perspective: '200px' }, { perspective: '500px' },
    ], { duration: 1000, fill: 'both', easing: 'linear' });
    perspectiveAnimation.pause(); perspectiveAnimation.currentTime = 500;
    engine.invalidate('style'); engine.flushLayout();

    const engineAnimatedRects = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(animated.map(test => test.id))}.map(id => {
      const r = document.getElementById('engine-animated-' + id).getBoundingClientRect();
      return { left:r.left, top:r.top, width:r.width, height:r.height };
    }))`));
    const animatedMeasurements = animated.map((test, index) => {
      const engineRect = engineAnimatedRects[index];
      const nativeRect = test.nativeElement.getBoundingClientRect();
      return { name: test.id,
        engine: { left: engineRect.left, top: engineRect.top, width: engineRect.width, height: engineRect.height },
        chromium: { left: nativeRect.left, top: nativeRect.top, width: nativeRect.width, height: nativeRect.height },
        value: engine.scriptRuntime.evalScript(`document.getElementById('engine-animated-${test.id}').style.getPropertyValue('${test.property}')`),
      };
    });
    const enginePerspectiveRect = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify((r => ({left:r.left,top:r.top,width:r.width,height:r.height}))(document.getElementById('engine-animated-perspective-child').getBoundingClientRect()))`));
    const nativePerspectiveRect = nativePerspectiveChild.getBoundingClientRect();
    animatedMeasurements.push({ name: 'perspective',
      engine: { left: enginePerspectiveRect.left, top: enginePerspectiveRect.top, width: enginePerspectiveRect.width, height: enginePerspectiveRect.height },
      chromium: { left: nativePerspectiveRect.left, top: nativePerspectiveRect.top, width: nativePerspectiveRect.width, height: nativePerspectiveRect.height },
      value: engine.scriptRuntime.evalScript(`document.getElementById('engine-animated-perspective-parent').style.getPropertyValue('perspective')`),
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
    return { measurements, animatedMeasurements, supports };
  });
  const mismatches = result.measurements.filter(({ engine, chromium }) =>
    ['left','top','width','height'].some(key => Math.abs(engine[key] - chromium[key]) > 1));
  const animationMismatches = result.animatedMeasurements.filter(({ engine, chromium }) =>
    ['left','top','width','height'].some(key => Math.abs(engine[key] - chromium[key]) > 1));
  const pass = mismatches.length === 0 && animationMismatches.length === 0 &&
    JSON.stringify(result.supports) === '[true,true,false,true,false,true,false]';
  console.log(`${pass ? 'PASS' : 'FAIL'} Individual transforms and their animations match Chromium geometry and syntax`);
  if (!pass) console.error(JSON.stringify({ ...result, mismatches, animationMismatches }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
