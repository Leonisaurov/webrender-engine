import pw from './cdp.mjs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const deviceScaleFactor = Number(process.env.DPR) || 1;
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    while (engine.document.body.firstChild) engine.document.body.removeChild(engine.document.body.firstChild);
    engine.document.documentElement.setAttribute('style', 'margin:0;background:#fff');
    engine.document.body.setAttribute('style', 'margin:0;background:#fff');
    const cases = [
      { id: 'rotate-y', x: 40, y: 45, w: 120, h: 80, style: 'transform:rotateY(42deg);transform-origin:20% 50%;' },
      { id: 'rotate-x', x: 210, y: 45, w: 120, h: 80, style: 'transform:rotateX(48deg);transform-origin:center;' },
      { id: 'inline-perspective', x: 380, y: 45, w: 120, h: 80, style: 'transform:perspective(260px) rotateY(48deg);' },
      { id: 'individual-rotate', x: 550, y: 45, w: 120, h: 80, style: 'rotate:y 46deg;transform-origin:right center;' },
      { id: 'backface', x: 720, y: 45, w: 120, h: 80, style: 'transform:rotateY(180deg);backface-visibility:hidden;' },
      { id: 'behind-camera', x: 300, y: 350, w: 120, h: 80, style: 'transform:perspective(80px) translateZ(120px);' },
      { id: 'rotate-3d-vector', x: 40, y: 145, w: 120, h: 70, style: 'transform:rotate3d(0,1,0,42deg);' },
      { id: 'matrix-3d', x: 210, y: 145, w: 120, h: 70, style: 'transform:matrix3d(.743145,0,-.669131,0,0,1,0,0,.669131,0,.743145,0,0,0,0,1);' },
      { id: 'scale-z', x: 380, y: 145, w: 120, h: 70, style: 'transform:perspective(300px) scaleZ(1.6) rotateX(35deg);' },
      { id: 'z-em-and-translate', x: 550, y: 145, w: 120, h: 70, style: 'font-size:20px;translate:0 0 2em;transform:perspective(300px) rotateY(35deg);' },
      { id: 'animated-rotate', x: 720, y: 145, w: 120, h: 70, style: 'transform:rotateY(45deg);' },
      { id: 'shadowed-perspective', x: 40, y: 570, w: 120, h: 70, style: 'transform:perspective(240px) rotateY(34deg);box-shadow:0 8px 12px 3px #f21d4b;' },
      { id: 'shadowed-flat', x: 40, y: 450, w: 120, h: 70, style: 'box-shadow:0 8px 12px 3px #f21d4b;' },
      { id: 'transform-origin-z', x: 210, y: 570, w: 120, h: 70, style: 'transform:perspective(320px) rotateY(38deg) translateZ(8px);transform-origin:20% 50% 24px;' },
      { id: 'transform-origin-offset', x: 40, y: 360, w: 120, h: 70, style: 'transform:perspective(280px) rotateY(38deg) translateZ(8px);transform-origin:right 10px 16px;' },
      { id: 'transform-box-content', x: 550, y: 570, w: 120, h: 70, style: 'padding:14px;border:6px solid #f21d4b;transform-box:content-box;transform-origin:20% 75% 12px;translate:10% 20% 5px;transform:perspective(280px) rotateY(42deg) translateZ(12px);' },
    ];
    const parents = [
      { id: 'parent-perspective', x: 60, y: 210, w: 150, h: 110, style: 'perspective:280px;perspective-origin:right 10px bottom 20px;', child: 'transform:rotateY(45deg);' },
      { id: 'parent-perspective-z', x: 280, y: 210, w: 150, h: 110, style: 'perspective:240px;perspective-origin:top;', child: 'transform:translateZ(55px) rotateX(32deg);' },
    ];
    const refs = [];
    const addBox = (test, reference = false) => {
      const element = (reference ? document : engine.document).createElement('div');
      element.id = `${reference ? 'native-' : 'engine-'}${test.id}`;
      let style = test.style;
      if (!reference && test.id === 'animated-rotate') {
        const value = engine.animationEngine.interpolate('transform', 'rotateY(0deg)', 'rotateY(90deg)', 0.5, element);
        style = `transform:${value};`;
      }
      element.style.cssText = `position:fixed;left:${test.x}px;top:${test.y}px;width:${test.w}px;height:${test.h}px;margin:0;padding:0;border:0;background:#f21d4b;${style}`;
      (reference ? document.body : engine.document.body).appendChild(element);
      if (!reference) refs.push(element);
      return element;
    };
    for (const test of cases) addBox(test);
    for (const test of cases) addBox(test, true);
    const clickable = {
      id: 'click-3d', x: 520, y: 220, w: 120, h: 80,
      style: 'transform:perspective(250px) rotateY(40deg);background:#12b886;'
    };
    addBox(clickable);
    const clickableRef = addBox(clickable, true);
    for (const test of parents) {
      const makeTree = (reference) => {
        const target = reference ? document : engine.document;
        const parent = target.createElement('div');
        parent.id = `${reference ? 'native-' : 'engine-'}${test.id}`;
        parent.style.cssText = `position:fixed;left:${test.x}px;top:${test.y}px;width:${test.w}px;height:${test.h}px;margin:0;padding:0;border:0;${test.style}`;
        const child = target.createElement('div');
        child.id = `${reference ? 'native-' : 'engine-'}${test.id}-child`;
        child.style.cssText = `position:absolute;left:20px;top:15px;width:110px;height:75px;margin:0;padding:0;border:0;background:#345bdb;${test.child}`;
        parent.appendChild(child);
        target.body.appendChild(parent);
        if (!reference) refs.push(parent);
      };
      makeTree(false); makeTree(true);
    }
    const preserveStyle = 'position:fixed;left:500px;top:365px;width:200px;height:170px;margin:0;padding:0;border:0;overflow:clip;perspective:340px;transform-style:preserve-3d;';
    const makePreserveTree = (reference) => {
      const target = reference ? document : engine.document;
      const parent = target.createElement('div');
      parent.style.cssText = preserveStyle;
      const blue = target.createElement('div');
      blue.id = `${reference ? 'native' : 'engine'}-preserve-near`;
      blue.style.cssText = 'position:absolute;left:40px;top:40px;width:110px;height:80px;background:#345bdb;transform:translateZ(55px) rotateY(-18deg);';
      const yellow = target.createElement('div');
      yellow.id = `${reference ? 'native' : 'engine'}-preserve-far`;
      yellow.style.cssText = 'position:absolute;left:40px;top:40px;width:110px;height:80px;background:#f7b731;transform:translateZ(-55px) rotateY(18deg);';
      parent.appendChild(blue); parent.appendChild(yellow);
      target.body.appendChild(parent);
      if (!reference) refs.push(parent);
    };
    makePreserveTree(false); makePreserveTree(true);
    const nestedParentStyle = 'position:fixed;left:725px;top:365px;width:165px;height:175px;margin:0;padding:0;border:0;perspective:320px;transform-style:preserve-3d;';
    const nestedWrapperStyle = 'position:absolute;left:15px;top:20px;width:135px;height:130px;transform:rotateX(180deg) rotateY(-12deg);transform-style:preserve-3d;';
    const nestedFacesMarkup = `<div style="${nestedParentStyle}"><div style="${nestedWrapperStyle}"><div style="position:absolute;left:15px;top:20px;width:100px;height:80px;background:#345bdb;transform:translateZ(50px) rotateY(-12deg)"></div><div style="position:absolute;left:15px;top:20px;width:100px;height:80px;background:#f7b731;transform:translateZ(-50px) rotateY(12deg)"></div></div></div>`;
    const staticPerspectiveStyle = 'margin:500px 0 0 350px;width:120px;height:150px;padding:0;border:0;perspective:280px;perspective-origin:20% 40%;';
    const staticPerspectiveMarkup = `<div style="${staticPerspectiveStyle}"><div id="native-static-perspective-child" style="position:absolute;left:10px;top:20px;width:100px;height:80px;background:#345bdb;transform:rotateY(42deg)"></div><div id="native-static-perspective-fixed" style="position:fixed;left:20px;top:95px;width:90px;height:40px;background:#f7b731;transform:rotateX(18deg) rotateY(28deg)"></div></div>`;
    const opacityParentStyle = 'position:fixed;left:725px;top:550px;width:165px;height:130px;margin:0;padding:0;border:0;perspective:300px;transform-style:preserve-3d;opacity:.6;';
    const opacityFacesMarkup = `<div id="native-opacity-parent" style="${opacityParentStyle}"><div id="native-opacity-near" style="position:absolute;left:30px;top:25px;width:105px;height:80px;background:#345bdb;transform:translateZ(45px) rotateY(-16deg)"></div><div id="native-opacity-far" style="position:absolute;left:30px;top:25px;width:105px;height:80px;background:#f7b731;transform:translateZ(-45px) rotateY(16deg)"></div></div>`;
    const makeNestedPreserveTree = (reference) => {
      const target = reference ? document : engine.document;
      const parent = target.createElement('div');
      parent.style.cssText = nestedParentStyle;
      const wrapper = target.createElement('div');
      wrapper.style.cssText = nestedWrapperStyle;
      for (const [id, color, transform] of [
        ['near', '#345bdb', 'translateZ(50px) rotateY(-12deg)'],
        ['far', '#f7b731', 'translateZ(-50px) rotateY(12deg)'],
      ]) {
        const face = target.createElement('div');
        face.id = `${reference ? 'native' : 'engine'}-nested-${id}`;
        face.style.cssText = `position:absolute;left:15px;top:20px;width:100px;height:80px;background:${color};transform:${transform};`;
        wrapper.appendChild(face);
      }
      parent.appendChild(wrapper);
      target.body.appendChild(parent);
      if (!reference) refs.push(parent);
    };
    makeNestedPreserveTree(false); makeNestedPreserveTree(true);
    const opacityParent = engine.document.createElement('div');
    opacityParent.style.cssText = opacityParentStyle;
    for (const [id, color, transform] of [
      ['near', '#345bdb', 'translateZ(45px) rotateY(-16deg)'],
      ['far', '#f7b731', 'translateZ(-45px) rotateY(16deg)'],
    ]) {
      const face = engine.document.createElement('div');
      face.id = `engine-opacity-${id}`;
      face.style.cssText = `position:absolute;left:30px;top:25px;width:105px;height:80px;background:${color};transform:${transform};`;
      opacityParent.appendChild(face);
    }
    engine.document.body.appendChild(opacityParent);
    refs.push(opacityParent);
    const referenceOpacityParent = document.createElement('div');
    referenceOpacityParent.id = 'native-opacity-parent';
    referenceOpacityParent.style.cssText = opacityParentStyle;
    for (const [id, color, transform] of [
      ['near', '#345bdb', 'translateZ(45px) rotateY(-16deg)'],
      ['far', '#f7b731', 'translateZ(-45px) rotateY(16deg)'],
    ]) {
      const face = document.createElement('div');
      face.id = `native-opacity-${id}`;
      face.style.cssText = `position:absolute;left:30px;top:25px;width:105px;height:80px;background:${color};transform:${transform};`;
      referenceOpacityParent.appendChild(face);
    }
    document.body.appendChild(referenceOpacityParent);
    const staticPerspectiveParent = engine.document.createElement('div');
    staticPerspectiveParent.style.cssText = staticPerspectiveStyle;
    const staticPerspectiveChild = engine.document.createElement('div');
    staticPerspectiveChild.id = 'engine-static-perspective-child';
    staticPerspectiveChild.style.cssText = 'position:absolute;left:10px;top:20px;width:100px;height:80px;background:#345bdb;transform:rotateY(42deg);';
    staticPerspectiveParent.appendChild(staticPerspectiveChild);
    const staticPerspectiveFixed = engine.document.createElement('div');
    staticPerspectiveFixed.id = 'engine-static-perspective-fixed';
    staticPerspectiveFixed.style.cssText = 'position:fixed;left:20px;top:95px;width:90px;height:40px;background:#f7b731;transform:rotateX(18deg) rotateY(28deg);';
    staticPerspectiveParent.appendChild(staticPerspectiveFixed);
    engine.document.body.appendChild(staticPerspectiveParent);
    const referenceStaticPerspectiveParent = document.createElement('div');
    referenceStaticPerspectiveParent.style.cssText = staticPerspectiveStyle;
    const referenceStaticPerspectiveChild = document.createElement('div');
    referenceStaticPerspectiveChild.id = 'native-static-perspective-child';
    referenceStaticPerspectiveChild.style.cssText = 'position:absolute;left:10px;top:20px;width:100px;height:80px;background:#345bdb;transform:rotateY(42deg);';
    referenceStaticPerspectiveParent.appendChild(referenceStaticPerspectiveChild);
    const referenceStaticPerspectiveFixed = document.createElement('div');
    referenceStaticPerspectiveFixed.id = 'native-static-perspective-fixed';
    referenceStaticPerspectiveFixed.style.cssText = 'position:fixed;left:20px;top:95px;width:90px;height:40px;background:#f7b731;transform:rotateX(18deg) rotateY(28deg);';
    referenceStaticPerspectiveParent.appendChild(referenceStaticPerspectiveFixed);
    document.body.appendChild(referenceStaticPerspectiveParent);
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const nestedNearRect = document.getElementById('native-nested-near').getBoundingClientRect();
    const nestedFarRect = document.getElementById('native-nested-far').getBoundingClientRect();
    const nestedHitX = (Math.max(nestedNearRect.left, nestedFarRect.left) + Math.min(nestedNearRect.right, nestedFarRect.right)) / 2;
    const nestedHitY = (Math.max(nestedNearRect.top, nestedFarRect.top) + Math.min(nestedNearRect.bottom, nestedFarRect.bottom)) / 2;
    const nestedHit = engine.input.hit({ clientX: nestedHitX, clientY: nestedHitY, docX: nestedHitX, docY: nestedHitY });
    const opacityNearRect = document.getElementById('native-opacity-near').getBoundingClientRect();
    const opacityFarRect = document.getElementById('native-opacity-far').getBoundingClientRect();
    const opacityHitX = (Math.max(opacityNearRect.left, opacityFarRect.left) + Math.min(opacityNearRect.right, opacityFarRect.right)) / 2;
    const opacityHitY = (Math.max(opacityNearRect.top, opacityFarRect.top) + Math.min(opacityNearRect.bottom, opacityFarRect.bottom)) / 2;
    const opacityHit = engine.input.hit({ clientX: opacityHitX, clientY: opacityHitY, docX: opacityHitX, docY: opacityHitY });
    const supportRaw = engine.scriptRuntime.evalScript(`JSON.stringify([
      ['transform','rotateX(30deg)'],
      ['transform','rotate3d(1, 2, 3, 40deg)'],
      ['transform','translateZ(12px) perspective(300px)'],
      ['transform','matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)'],
      ['transform','scaleZ(1.2) rotate3d(1,0,0,30deg)'],
      ['transform','rotate(calc(30deg + 20deg))'],
      ['transform','rotate(calc(1))'],
      ['transform','translateX(calc(2))'],
      ['transform','matrix3d(1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1)'],
      ['transform','rotate3d(1 0 0 30deg)'],
      ['transform','translate(1px 2px)'],
      ['perspective','calc(250px + 2em)'],
      ['perspective','calc(2)'],
      ['perspective','0px'],
      ['transform','translateZ(5%)'],
      ['transform-style','preserve-3d'],
      ['backface-visibility','hidden'],
      ['perspective-origin','right 20%'],
      ['perspective-origin','right 10px bottom 20px'],
      ['perspective-origin','top'],
      ['perspective-origin','left top 3px'],
      ['transform-box','content-box'],
      ['transform-box','border-box'],
      ['transform-box','fill-box'],
      ['transform-box','stroke-box'],
      ['transform-box','view-box'],
      ['transform-origin','left top 3px'],
      ['transform-origin','right 10px'],
      ['transform-origin','right bottom 16px'],
      ['transform-origin','top 10px']
    ].map(([p,v]) => { try { return CSS.supports(p,v); } catch (e) { return 'ERR:' + e; } }))`);
    const support = supportRaw ? JSON.parse(supportRaw) : null;
    const nativeSupport = [
      CSS.supports('transform','rotateX(30deg)'),
      CSS.supports('transform','rotate3d(1, 2, 3, 40deg)'),
      CSS.supports('transform','translateZ(12px) perspective(300px)'),
      CSS.supports('transform','matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)'),
      CSS.supports('transform','scaleZ(1.2) rotate3d(1,0,0,30deg)'),
      CSS.supports('transform','rotate(calc(30deg + 20deg))'),
      CSS.supports('transform','rotate(calc(1))'),
      CSS.supports('transform','translateX(calc(2))'),
      CSS.supports('transform','matrix3d(1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1)'),
      CSS.supports('transform','rotate3d(1 0 0 30deg)'),
      CSS.supports('transform','translate(1px 2px)'),
      CSS.supports('perspective','calc(250px + 2em)'),
      CSS.supports('perspective','calc(2)'),
      CSS.supports('perspective','0px'),
      CSS.supports('transform','translateZ(5%)'),
      CSS.supports('transform-style','preserve-3d'),
      CSS.supports('backface-visibility','hidden'),
      CSS.supports('perspective-origin','right 20%'),
      CSS.supports('perspective-origin','right 10px bottom 20px'),
      CSS.supports('perspective-origin','top'),
      CSS.supports('perspective-origin','left top 3px'),
      CSS.supports('transform-box','content-box'),
      CSS.supports('transform-box','border-box'),
      CSS.supports('transform-box','fill-box'),
      CSS.supports('transform-box','stroke-box'),
      CSS.supports('transform-box','view-box'),
      CSS.supports('transform-origin','left top 3px'),
      CSS.supports('transform-origin','right 10px'),
      CSS.supports('transform-origin','right bottom 16px'),
      CSS.supports('transform-origin','top 10px'),
    ];
    const r = clickableRef.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = engine.input.hit({ clientX: x, clientY: y, docX: x, docY: y });
    const childRect = document.querySelector('#native-parent-perspective > div').getBoundingClientRect();
    const childX = childRect.left + childRect.width / 2, childY = childRect.top + childRect.height / 2;
    const childHit = engine.input.hit({ clientX: childX, clientY: childY, docX: childX, docY: childY });
    const behindCameraHit = engine.input.hit({ clientX: 350, clientY: 390, docX: 350, docY: 390 });
    const originOffsetRect = document.getElementById('native-transform-origin-offset').getBoundingClientRect();
    const originOffsetX = originOffsetRect.left + originOffsetRect.width / 2;
    const originOffsetY = originOffsetRect.top + originOffsetRect.height / 2;
    const originOffsetHit = engine.input.hit({
      clientX: originOffsetX, clientY: originOffsetY, docX: originOffsetX, docY: originOffsetY,
    });
    const nearRect = document.getElementById('native-preserve-near').getBoundingClientRect();
    const farRect = document.getElementById('native-preserve-far').getBoundingClientRect();
    const overlapX = (Math.max(nearRect.left, farRect.left) + Math.min(nearRect.right, farRect.right)) / 2;
    const overlapY = (Math.max(nearRect.top, farRect.top) + Math.min(nearRect.bottom, farRect.bottom)) / 2;
    const preserveHit = engine.input.hit({ clientX: overlapX, clientY: overlapY, docX: overlapX, docY: overlapY });
    const dpr = engine.canvas.width / 900;
    const backfacePixel = Array.from(engine.ctx2d.getImageData(Math.round(780 * dpr), Math.round(85 * dpr), 1, 1).data);
    const backgroundPixel = Array.from(engine.ctx2d.getImageData(2, 2, 1, 1).data);
    const transformInterpolation = engine.animationEngine.interpolate('transform',
      'rotateY(0deg) translateZ(0px)', 'rotateY(90deg) translateZ(100px)', 0.5,
      engine.document.createElement('div'));
    const transform2DInterpolation = engine.animationEngine.interpolate('transform',
      'rotate(0deg) translateX(0px)', 'rotate(90deg) translateX(100px)', 0.5,
      engine.document.createElement('div'));
    const transformIncompatible3D = engine.animationEngine.interpolate('transform',
      'rotateY(0deg) translateZ(0px)', 'rotateY(90deg) translateZ(100px) scale3d(2, 1, 1)', 0.5,
      engine.document.createElement('div'));
    const transformIncompatiblePair3D = engine.animationEngine.interpolate('transform',
      'rotateY(0deg) translateZ(0px)', 'rotateY(90deg) scaleZ(2)', 0.5,
      engine.document.createElement('div'));
    const transformPerspectiveInterpolation = engine.animationEngine.interpolate('transform',
      'perspective(100px)', 'perspective(500px)', 0.5, engine.document.createElement('div'));
    const transformPerspectiveRotateInterpolation = engine.animationEngine.interpolate('transform',
      'perspective(100px) rotateY(0deg)', 'perspective(500px) rotateY(90deg)', 0.5,
      engine.document.createElement('div'));
    const transformRotate3DAxisInterpolation = engine.animationEngine.interpolate('transform',
      'rotate3d(1,0,0,30deg)', 'rotate3d(0,1,0,90deg)', 0.5,
      engine.document.createElement('div'));
    const geometryRaw = engine.scriptRuntime.evalScript(`JSON.stringify(['engine-parent-perspective-child','engine-parent-perspective-z-child','engine-static-perspective-child','engine-static-perspective-fixed','engine-transform-origin-offset','engine-transform-box-content'].map(id => { const rect = document.getElementById(id).getBoundingClientRect(); return [rect.left, rect.top, rect.width, rect.height]; }))`);
    const apiRects = geometryRaw ? JSON.parse(geometryRaw) : null;
    const markup = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:900px;height:700px;overflow:hidden;background:rgb(${backgroundPixel[0]},${backgroundPixel[1]},${backgroundPixel[2]})}*{box-sizing:border-box}</style>` +
      cases.map(test => `<div id="native-${test.id}" style="position:fixed;left:${test.x}px;top:${test.y}px;width:${test.w}px;height:${test.h}px;margin:0;padding:0;border:0;background:#f21d4b;${test.style}"></div>`).join('') +
      `<div style="position:fixed;left:${clickable.x}px;top:${clickable.y}px;width:${clickable.w}px;height:${clickable.h}px;margin:0;padding:0;border:0;${clickable.style}"></div>` +
      parents.map(test => `<div id="native-${test.id}" style="position:fixed;left:${test.x}px;top:${test.y}px;width:${test.w}px;height:${test.h}px;margin:0;padding:0;border:0;${test.style}"><div id="native-${test.id}-child" style="position:absolute;left:20px;top:15px;width:110px;height:75px;margin:0;padding:0;border:0;background:#345bdb;${test.child}"></div></div>`).join('');
    const preserveMarkup = `<div style="${preserveStyle}"><div style="position:absolute;left:40px;top:40px;width:110px;height:80px;background:#345bdb;transform:translateZ(55px) rotateY(-18deg)"></div><div style="position:absolute;left:40px;top:40px;width:110px;height:80px;background:#f7b731;transform:translateZ(-55px) rotateY(18deg)"></div></div>`;
    refs.forEach(element => element.remove());
    engine.invalidate('dom'); engine.flushLayout();
    return {
      image: engine.canvas.toDataURL('image/png'), dpr, markup: markup + preserveMarkup + nestedFacesMarkup + opacityFacesMarkup + staticPerspectiveMarkup, support, nativeSupport,
      paintMs: engine.paintEngine?.stats.timeMs ?? null,
      paintedBoxes: engine.paintEngine?.stats.boxes ?? null,
      clickTarget: hit?.element?.id ?? null, childClickTarget: childHit?.element?.id ?? null,
      behindCameraHit: behindCameraHit?.element?.id === 'engine-behind-camera',
      transformOriginClickTarget: originOffsetHit?.element?.id ?? null,
      preserveClickTarget: preserveHit?.element?.id ?? null,
      nestedClickTarget: nestedHit?.element?.id ?? null,
      opacityClickTarget: opacityHit?.element?.id ?? null,
      nativePreserveClickTarget: document.elementFromPoint(overlapX, overlapY)?.id ?? null,
      preserveOverlap: [overlapX, overlapY],
      transformInterpolation, transform2DInterpolation, transformIncompatible3D, transformIncompatiblePair3D, apiRects,
      transformPerspectiveInterpolation, transformPerspectiveRotateInterpolation,
      transformRotate3DAxisInterpolation,
      clickableRect: { left: r.left, top: r.top, width: r.width, height: r.height }, backfacePixel,
      regions: [
        { name: 'rotate-y', x: 25, y: 30, w: 150, h: 115, color: 'red' },
        { name: 'rotate-x', x: 195, y: 30, w: 150, h: 115, color: 'red' },
        { name: 'inline-perspective', x: 365, y: 30, w: 150, h: 115, color: 'red' },
        { name: 'individual-rotate', x: 535, y: 30, w: 150, h: 115, color: 'red' },
        { name: 'backface', x: 705, y: 30, w: 150, h: 115, color: 'red' },
        { name: 'behind-camera', x: 280, y: 330, w: 160, h: 120, color: 'red' },
        { name: 'rotate-3d-vector', x: 25, y: 135, w: 150, h: 90, color: 'red' },
        { name: 'matrix-3d', x: 195, y: 135, w: 150, h: 90, color: 'red' },
        { name: 'scale-z', x: 365, y: 135, w: 150, h: 90, color: 'red' },
        { name: 'z-em-and-translate', x: 535, y: 135, w: 150, h: 90, color: 'red' },
        { name: 'animated-rotate', x: 705, y: 135, w: 150, h: 90, color: 'red' },
        { name: 'parent-perspective', x: 45, y: 195, w: 180, h: 140, color: 'blue' },
        { name: 'parent-perspective-z', x: 265, y: 195, w: 180, h: 140, color: 'blue' },
        { name: 'click-3d', x: 495, y: 205, w: 170, h: 120, color: 'green' },
        { name: 'preserve-3d-depth', x: 485, y: 350, w: 230, h: 200, color: 'preserve' },
        { name: 'nested-preserve-3d-depth', x: 710, y: 350, w: 185, h: 200, color: 'preserve' },
        { name: 'preserve-3d-opacity-flatten', x: 710, y: 550, w: 185, h: 140, color: 'composite' },
        { name: 'static-perspective-containing-block', x: 345, y: 510, w: 130, h: 130, color: 'blue' },
        { name: 'static-perspective-fixed-child', x: 345, y: 585, w: 130, h: 65, color: 'yellow' },
        { name: 'shadowed-flat', x: 25, y: 435, w: 150, h: 100, color: 'red' },
        { name: 'shadowed-perspective', x: 25, y: 555, w: 150, h: 100, color: 'red' },
        { name: 'transform-origin-z', x: 195, y: 555, w: 150, h: 100, color: 'red' },
        { name: 'transform-origin-offset', x: 25, y: 350, w: 150, h: 100, color: 'red' },
        { name: 'transform-box-content', x: 535, y: 555, w: 150, h: 100, color: 'red' },
      ],
    };
  });
  const engineImage = PNG.sync.read(Buffer.from(result.image.split(',')[1], 'base64'));
  const referencePage = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor });
  await referencePage.goto('about:blank');
  await referencePage.evaluate(markup => { document.open(); document.write(markup); document.close(); }, result.markup);
  await referencePage.waitForTimeout(80);
  result.nativeTransformInterpolation = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'rotateY(0deg) translateZ(0px)' },
      { transform: 'rotateY(90deg) translateZ(100px)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause();
    animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel();
    element.remove();
    return value;
  });
  result.nativeTransform2DInterpolation = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'rotate(0deg) translateX(0px)' },
      { transform: 'rotate(90deg) translateX(100px)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause();
    animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel();
    element.remove();
    return value;
  });
  result.nativeTransformIncompatible3D = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'rotateY(0deg) translateZ(0px)' },
      { transform: 'rotateY(90deg) translateZ(100px) scale3d(2, 1, 1)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause();
    animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel();
    element.remove();
    return value;
  });
  result.nativeTransformIncompatiblePair3D = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'rotateY(0deg) translateZ(0px)' },
      { transform: 'rotateY(90deg) scaleZ(2)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause();
    animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel();
    element.remove();
    return value;
  });
  result.nativeTransformPerspectiveInterpolation = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'perspective(100px)' }, { transform: 'perspective(500px)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause(); animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel(); element.remove();
    return value;
  });
  result.nativeTransformPerspectiveRotateInterpolation = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'perspective(100px) rotateY(0deg)' },
      { transform: 'perspective(500px) rotateY(90deg)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause(); animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel(); element.remove();
    return value;
  });
  result.nativeTransformRotate3DAxisInterpolation = await referencePage.evaluate(() => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const animation = element.animate([
      { transform: 'rotate3d(1,0,0,30deg)' }, { transform: 'rotate3d(0,1,0,90deg)' },
    ], { duration: 1000, easing: 'linear', fill: 'both' });
    animation.pause(); animation.currentTime = 500;
    const value = getComputedStyle(element).transform;
    animation.cancel(); element.remove();
    return value;
  });
  result.nativeApiRects = await referencePage.evaluate(() =>
    ['native-parent-perspective-child','native-parent-perspective-z-child','native-static-perspective-child','native-static-perspective-fixed','native-transform-origin-offset','native-transform-box-content']
      .map(id => {
        const rect = document.getElementById(id).getBoundingClientRect();
        return [rect.left, rect.top, rect.width, rect.height];
      }));
  result.nativeBehindCameraHit = await referencePage.evaluate(() =>
    document.elementFromPoint(350, 390)?.id === 'native-behind-camera');
  const nativeImage = PNG.sync.read(await referencePage.screenshot());
  const pageDiffCount = pixelmatch(nativeImage.data, engineImage.data, null, nativeImage.width, nativeImage.height, { threshold: 0.12 });
  const pageDiffPercent = +(100 * pageDiffCount / (nativeImage.width * nativeImage.height)).toFixed(3);
  const staticPerspectiveRect = await referencePage.evaluate(() => {
    const rect = document.getElementById('native-static-perspective-child').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });
  result.staticPerspectiveClickTarget = await page.evaluate(({ x, y }) => {
    const hit = window.__ENGINE__?.input.hit({ clientX: x, clientY: y, docX: x, docY: y });
    return hit?.element?.id ?? null;
  }, { x: staticPerspectiveRect.left + staticPerspectiveRect.width / 2, y: staticPerspectiveRect.top + staticPerspectiveRect.height / 2 });
  const staticPerspectiveFixedRect = await referencePage.evaluate(() => {
    const rect = document.getElementById('native-static-perspective-fixed').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });
  result.staticPerspectiveFixedClickTarget = await page.evaluate(({ x, y }) => {
    const hit = window.__ENGINE__?.input.hit({ clientX: x, clientY: y, docX: x, docY: y });
    return hit?.element?.id ?? null;
  }, { x: staticPerspectiveFixedRect.left + staticPerspectiveFixedRect.width / 2, y: staticPerspectiveFixedRect.top + staticPerspectiveFixedRect.height / 2 });
  await referencePage.close();
  const nativeScale = nativeImage.width / 900;
  const samplePixel = (image, scale, [x, y]) => {
    const offset = (Math.floor(y * scale) * image.width + Math.floor(x * scale)) * 4;
    return Array.from(image.data.slice(offset, offset + 4));
  };
  const preserveOverlapPixels = result.preserveOverlap ? {
    engine: samplePixel(engineImage, result.dpr, result.preserveOverlap),
    chromium: samplePixel(nativeImage, nativeScale, result.preserveOverlap),
  } : null;
  const regionDiffs = result.regions.map(region => {
    let mismatch = 0, union = 0, enginePixels = 0, nativePixels = 0, colorError = 0, sharedPixels = 0;
    const classify = (data, index) => {
      if (data[index] > 130 && data[index + 1] < 115 && data[index + 2] < 155) return 'red';
      if (data[index + 2] > 140 && data[index] < 120 && data[index + 1] < 150) return 'blue';
      if (data[index + 1] > 105 && data[index] < 90 && data[index + 2] > 70) return 'green';
      if (data[index] > 170 && data[index + 1] > 110 && data[index + 2] < 100) return 'yellow';
      return null;
    };
    const active = (data, index) => {
      const color = classify(data, index);
      return color !== null && (region.color === 'preserve' || color === region.color);
    };
    for (let y = region.y; y < region.y + region.h; y++) for (let x = region.x; x < region.x + region.w; x++) {
      const engineX = Math.min(engineImage.width - 1, Math.floor(x * result.dpr));
      const engineY = Math.min(engineImage.height - 1, Math.floor(y * result.dpr));
      const ei = (engineY * engineImage.width + engineX) * 4;
      const ni = (Math.floor(y * nativeScale) * nativeImage.width + Math.floor(x * nativeScale)) * 4;
      if (region.color === 'composite') {
        const error = Math.abs(engineImage.data[ei] - nativeImage.data[ni]) +
          Math.abs(engineImage.data[ei + 1] - nativeImage.data[ni + 1]) +
          Math.abs(engineImage.data[ei + 2] - nativeImage.data[ni + 2]);
        union++;
        if (error > 24) mismatch++;
        colorError += error;
        sharedPixels++;
        continue;
      }
      const engineOn = active(engineImage.data, ei), nativeOn = active(nativeImage.data, ni);
      if (engineOn) enginePixels++;
      if (nativeOn) nativePixels++;
      if (engineOn || nativeOn) union++;
      if (engineOn !== nativeOn || region.color === 'preserve' && classify(engineImage.data, ei) !== classify(nativeImage.data, ni)) mismatch++;
      if (engineOn && nativeOn) {
        colorError += Math.abs(engineImage.data[ei] - nativeImage.data[ni]) +
          Math.abs(engineImage.data[ei + 1] - nativeImage.data[ni + 1]) +
          Math.abs(engineImage.data[ei + 2] - nativeImage.data[ni + 2]);
        sharedPixels++;
      }
    }
    return {
      name: region.name,
      diffPercent: +(100 * mismatch / Math.max(union, 1)).toFixed(2),
      meanColorError: +(colorError / Math.max(sharedPixels * 3, 1)).toFixed(2),
      enginePixels, nativePixels,
    };
  });
  const supportPass = JSON.stringify(result.support) === JSON.stringify(result.nativeSupport);
  const matrixValues = value => value?.match(/matrix3d\(([^)]+)\)/)?.[1].split(',').map(Number) ?? null;
  const engineInterpolationValues = matrixValues(result.transformInterpolation);
  const nativeInterpolationValues = matrixValues(result.nativeTransformInterpolation);
  const interpolationDelta = engineInterpolationValues && nativeInterpolationValues
    ? Math.max(...engineInterpolationValues.map((value, index) => Math.abs(value - nativeInterpolationValues[index])))
    : Infinity;
  const interpolationPass = interpolationDelta < 0.002;
  const matrix2DValues = value => value?.match(/matrix\(([^)]+)\)/)?.[1].split(',').map(Number) ?? null;
  const engine2DInterpolationValues = matrix2DValues(result.transform2DInterpolation);
  const native2DInterpolationValues = matrix2DValues(result.nativeTransform2DInterpolation);
  const interpolation2DDelta = engine2DInterpolationValues && native2DInterpolationValues
    ? Math.max(...engine2DInterpolationValues.map((value, index) => Math.abs(value - native2DInterpolationValues[index])))
    : Infinity;
  const interpolation2DPass = interpolation2DDelta < 0.002;
  const incompatible3DEngineValues = matrixValues(result.transformIncompatible3D);
  const incompatible3DNativeValues = matrixValues(result.nativeTransformIncompatible3D);
  const incompatible3DDelta = incompatible3DEngineValues && incompatible3DNativeValues
    ? Math.max(...incompatible3DEngineValues.map((value, index) => Math.abs(value - incompatible3DNativeValues[index])))
    : Infinity;
  const incompatiblePair3DEngineValues = matrixValues(result.transformIncompatiblePair3D);
  const incompatiblePair3DNativeValues = matrixValues(result.nativeTransformIncompatiblePair3D);
  const incompatiblePair3DDelta = incompatiblePair3DEngineValues && incompatiblePair3DNativeValues
    ? Math.max(...incompatiblePair3DEngineValues.map((value, index) => Math.abs(value - incompatiblePair3DNativeValues[index])))
    : Infinity;
  const enginePerspectiveValues = matrixValues(result.transformPerspectiveInterpolation);
  const nativePerspectiveValues = matrixValues(result.nativeTransformPerspectiveInterpolation);
  const perspectiveInterpolationDelta = enginePerspectiveValues && nativePerspectiveValues
    ? Math.max(...enginePerspectiveValues.map((value, index) => Math.abs(value - nativePerspectiveValues[index])))
    : Infinity;
  const enginePerspectiveRotateValues = matrixValues(result.transformPerspectiveRotateInterpolation);
  const nativePerspectiveRotateValues = matrixValues(result.nativeTransformPerspectiveRotateInterpolation);
  const perspectiveRotateInterpolationDelta = enginePerspectiveRotateValues && nativePerspectiveRotateValues
    ? Math.max(...enginePerspectiveRotateValues.map((value, index) => Math.abs(value - nativePerspectiveRotateValues[index])))
    : Infinity;
  const engineRotate3DAxisValues = matrixValues(result.transformRotate3DAxisInterpolation);
  const nativeRotate3DAxisValues = matrixValues(result.nativeTransformRotate3DAxisInterpolation);
  const rotate3DAxisInterpolationDelta = engineRotate3DAxisValues && nativeRotate3DAxisValues
    ? Math.max(...engineRotate3DAxisValues.map((value, index) => Math.abs(value - nativeRotate3DAxisValues[index])))
    : Infinity;
  const apiRectDeltas = result.apiRects && result.nativeApiRects
    ? result.apiRects.map((rect, i) => Math.max(...rect.map((value, j) => Math.abs(value - result.nativeApiRects[i][j]))))
    : [];
  const geometryPass = apiRectDeltas.length === 6 && apiRectDeltas.every(delta => delta < 0.75);
  // CSS Transforms 2 §7.1 exempts overflow:clip from the grouping values that
  // flatten preserve-3d. Chromium currently paints/hit-tests this overlap as
  // flat, so validate the standard result directly and keep its diff visible.
  const clipPreservePass = result.preserveClickTarget === 'engine-preserve-near' &&
    preserveOverlapPixels?.engine?.[2] > 140;
  const visualPass = regionDiffs.filter(region => region.name !== 'backface' && region.name !== 'preserve-3d-depth')
    .every(region => region.name === 'shadowed-perspective' || region.name === 'shadowed-flat'
      ? region.diffPercent < 3.5 && region.meanColorError < 3.5
      : region.name === 'preserve-3d-opacity-flatten'
        ? region.diffPercent < 3 && region.meanColorError < 2
      : region.diffPercent < 3 && region.meanColorError < 2);
  const backfacePass = regionDiffs.find(region => region.name === 'backface').enginePixels < 20;
  const hitPass = result.clickTarget === 'engine-click-3d';
  const behindCameraHitPass = !result.behindCameraHit && !result.nativeBehindCameraHit;
  const childHitPass = result.childClickTarget === 'engine-parent-perspective-child';
  const originHitPass = result.transformOriginClickTarget === 'engine-transform-origin-offset';
  const preserveHitPass = result.preserveClickTarget === 'engine-preserve-near';
  const nestedHitPass = result.nestedClickTarget === 'engine-nested-far';
  const opacityHitPass = result.opacityClickTarget === 'engine-opacity-far';
  const staticPerspectiveHitPass = result.staticPerspectiveClickTarget === 'engine-static-perspective-child';
  const staticPerspectiveFixedHitPass = result.staticPerspectiveFixedClickTarget === 'engine-static-perspective-fixed';
  const pass = pageDiffPercent < 5 && supportPass && visualPass && clipPreservePass && backfacePass && hitPass && behindCameraHitPass && childHitPass && originHitPass && preserveHitPass && nestedHitPass && opacityHitPass && staticPerspectiveHitPass && staticPerspectiveFixedHitPass && interpolationPass && interpolation2DPass && incompatible3DDelta < 0.002 && incompatiblePair3DDelta < 0.002 && perspectiveInterpolationDelta < 0.002 && perspectiveRotateInterpolationDelta < 0.002 && rotate3DAxisInterpolationDelta < 0.002 && geometryPass;
  console.log(`${pass ? 'PASS' : 'FAIL'} 3D transforms: projection, perspective-origin, geometry APIs, animation, CSS.supports and hit testing`);
  console.log(JSON.stringify({ pageDiffPercent, support: result.support, nativeSupport: result.nativeSupport, regionDiffs, paintMs: result.paintMs, paintedBoxes: result.paintedBoxes, dpr: result.dpr, clickTarget: result.clickTarget, behindCameraHit: result.behindCameraHit, nativeBehindCameraHit: result.nativeBehindCameraHit, childClickTarget: result.childClickTarget, transformOriginClickTarget: result.transformOriginClickTarget, preserveClickTarget: result.preserveClickTarget, nativePreserveClickTarget: result.nativePreserveClickTarget, preserveOverlapPixels, clipPreservePass, nestedClickTarget: result.nestedClickTarget, opacityClickTarget: result.opacityClickTarget, staticPerspectiveClickTarget: result.staticPerspectiveClickTarget, staticPerspectiveFixedClickTarget: result.staticPerspectiveFixedClickTarget, transformInterpolation: result.transformInterpolation, nativeTransformInterpolation: result.nativeTransformInterpolation, interpolationDelta, transform2DInterpolation: result.transform2DInterpolation, nativeTransform2DInterpolation: result.nativeTransform2DInterpolation, interpolation2DDelta, transformIncompatible3D: result.transformIncompatible3D, nativeTransformIncompatible3D: result.nativeTransformIncompatible3D, incompatible3DDelta, transformIncompatiblePair3D: result.transformIncompatiblePair3D, nativeTransformIncompatiblePair3D: result.nativeTransformIncompatiblePair3D, incompatiblePair3DDelta, transformPerspectiveInterpolation: result.transformPerspectiveInterpolation, nativeTransformPerspectiveInterpolation: result.nativeTransformPerspectiveInterpolation, perspectiveInterpolationDelta, transformPerspectiveRotateInterpolation: result.transformPerspectiveRotateInterpolation, nativeTransformPerspectiveRotateInterpolation: result.nativeTransformPerspectiveRotateInterpolation, perspectiveRotateInterpolationDelta, transformRotate3DAxisInterpolation: result.transformRotate3DAxisInterpolation, nativeTransformRotate3DAxisInterpolation: result.nativeTransformRotate3DAxisInterpolation, rotate3DAxisInterpolationDelta, apiRects: result.apiRects, nativeApiRects: result.nativeApiRects, apiRectDeltas }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
