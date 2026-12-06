import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 260, height: 170 };
const shapeImageUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="120" viewBox="0 0 100 120"><circle cx="50" cy="60" r="50" fill="#000"/></svg>')}`;
const shapeImageSquareUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="120" viewBox="0 0 100 120"><rect width="100" height="120" fill="#000"/></svg>')}`;
const rows = Array.from({ length: 7 }, (_, i) => `<span id="shape-row-${i}" style="display:inline-block;width:20px;height:20px"></span>${i < 6 ? '<br>' : ''}`).join('');
const markup = `<div id="shape-flow" style="position:fixed;left:0;top:0;width:240px;margin:0;font:16px/20px Arial,sans-serif">
  <div style="float:left;width:100px;height:120px;shape-margin:0;background:#e03131"></div>${rows}
</div>`;
const cases = {
  ellipse: { shape: 'ellipse(30px 50px at 50% 50%)', margin: '0' },
  circle: { shape: 'circle(50px at 50% 50%)', margin: '0' },
  circleMargin: { shape: 'circle(50px at 50% 50%)', margin: '8px' },
  inset: { shape: 'inset(10px 20px)', margin: '0' },
  insetRounded: { shape: 'inset(0 round 40px)', margin: '4px' },
  polygon: { shape: 'polygon(50% 0, 100% 100%, 0 100%)', margin: '0' },
  path: { shape: 'path("M 50 0 L 100 120 L 0 120 Z")', margin: '0' },
  shape: { shape: 'shape(from 50% 0, line to 100% 100%, line to 0% 100%, close)', margin: '0' },
  image: { shape: `url("${shapeImageUrl}")`, margin: '4px', threshold: '0.5' },
  imageSet: { shape: `image-set(url("${shapeImageUrl}") 1x, url("${shapeImageUrl}") 2x)`, margin: '4px', threshold: '0.5' },
  crossFade: { shape: `cross-fade(url("${shapeImageUrl}"), url("${shapeImageSquareUrl}"), 50%)`, margin: '0', threshold: '0.75' },
  gradientLinear: { shape: 'linear-gradient(to right, #000 50%, transparent 50%)', margin: '0', threshold: '0.5' },
  gradientMarginBox: { shape: 'linear-gradient(to right, #000 50%, transparent 50%) content-box', margin: '6px', threshold: '0.5' },
  gradientRepeating: { shape: 'repeating-linear-gradient(90deg, #000 0%, transparent 20%)', margin: '0', threshold: '0.5' },
  gradientRadial: { shape: 'radial-gradient(circle closest-side at 50% 50%, #000 0%, transparent 100%)', margin: '0', threshold: '0.5' },
  gradientRadialEllipse: { shape: 'radial-gradient(ellipse 35px 50px at 25% 50%, #000 50%, transparent 100%)', margin: '0', threshold: '0.5' },
  gradientConic: { shape: 'conic-gradient(from 0deg at 50% 50%, #000 0%, transparent 50%)', margin: '0', threshold: '0.5' },
};
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await enginePage.evaluate(async ({ html, cases, shapeImageUrl, shapeImageSquareUrl }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'margin:0'; doc.body.style.cssText = 'margin:0';
    doc.body.innerHTML = html;
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const float = doc.querySelectorAll('div')[1];
    const results = {};
    for (const [name, spec] of Object.entries(cases)) {
      float.style.setProperty('shape-image-threshold', spec.threshold ?? '0');
      float.style.setProperty('shape-outside', spec.shape);
      float.style.setProperty('shape-margin', spec.margin);
      if (name === 'image' || name === 'imageSet') {
        await engine.resources.loadImage(engine.resources.resolveUrl(shapeImageUrl, engine.baseUrl || '/'));
      } else if (name === 'crossFade') {
        await Promise.all([shapeImageUrl, shapeImageSquareUrl].map(url => engine.resources.loadImage(engine.resources.resolveUrl(url, engine.baseUrl || '/'))));
      }
      engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
      results[name] = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify(Array.from({length:7},(_,i)=>{const r=document.getElementById('shape-row-'+i).getBoundingClientRect();return{x:r.x,y:r.y}}))`));
    }
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('shape-outside','ellipse(30px 50px at 50% 50%)'),
      CSS.supports('shape-outside','circle(50px at center)'),
      CSS.supports('shape-outside','inset(10px 20px)'),
      CSS.supports('shape-outside','polygon(50% 0, 100% 100%, 0 100%)'),
      CSS.supports('shape-outside','path("M 0 0 L 100 120 L 0 120 Z")'),
      CSS.supports('shape-outside','shape(from 50% 0, line to 100% 100%, line to 0% 100%, close)'),
      CSS.supports('shape-outside','linear-gradient(to right, #000, transparent)'),
      CSS.supports('shape-outside','repeating-radial-gradient(circle, #000, transparent)'),
      CSS.supports('shape-outside','conic-gradient(from 20deg, #000, transparent) content-box'),
      CSS.supports('shape-outside','image-set(url("a.png") 1x, url("b.png") 2x)'),
      CSS.supports('shape-outside','cross-fade(url("a.png"), url("b.png"), 50%)'),
      CSS.supports('shape-margin','2px'), CSS.supports('shape-image-threshold','0.5'),
      CSS.supports('shape-outside','url("not-loaded.png")')
    ])`));
    return { results, supports };
  }, { html: markup, cases, shapeImageUrl, shapeImageSquareUrl });

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const reference = await referencePage.evaluate(async ({ html, cases, shapeImageUrl, shapeImageSquareUrl }) => {
    document.documentElement.style.cssText = 'margin:0'; document.body.style.cssText = 'margin:0';
    document.body.innerHTML = html;
    const float = document.querySelectorAll('div')[1];
    const results = {};
    for (const [name, spec] of Object.entries(cases)) {
      float.style.setProperty('shape-image-threshold', spec.threshold ?? '0');
      float.style.setProperty('shape-outside', spec.shape);
      float.style.setProperty('shape-margin', spec.margin);
      if (name === 'image' || name === 'imageSet') {
        const image = new Image(); image.src = shapeImageUrl; await image.decode();
      } else if (name === 'crossFade') {
        await Promise.all([shapeImageUrl, shapeImageSquareUrl].map(url => { const image = new Image(); image.src = url; return image.decode(); }));
      }
      results[name] = Array.from({ length: 7 }, (_, i) => {
        const rect = document.getElementById(`shape-row-${i}`).getBoundingClientRect();
        return { x: rect.x, y: rect.y };
      });
    }
    return results;
  }, { html: markup, cases, shapeImageUrl, shapeImageSquareUrl });
  const withinPixel = Object.keys(cases).every(name => actual.results[name].every((point, index) =>
    Math.abs(point.x - reference[name][index].x) <= 1 && Math.abs(point.y - reference[name][index].y) <= 1));
  const shapeWraps = Object.entries(actual.results).filter(([name]) => !name.startsWith('gradient') && name !== 'image')
    .every(([, values]) => values[0].x > 0 && values[6].x === 0);
  const imageWraps = actual.results.image.some(point => point.x > 0) && actual.results.image.at(-1).x === 0;
  const imageSetWraps = actual.results.imageSet.some(point => point.x > 0) && actual.results.imageSet.at(-1).x === 0;
  const crossFadeWraps = actual.results.crossFade.some(point => point.x > 0) && actual.results.crossFade.at(-1).x === 0;
  const gradientWraps = Object.keys(cases).filter(name => name.startsWith('gradient'))
    .every(name => actual.results[name].some(point => point.x > 0) && actual.results[name].some(point => point.x === 0));
  const supportsWork = actual.supports.every(value => value === true);
  const pass = withinPixel && shapeWraps && imageWraps && imageSetWraps && crossFadeWraps && gradientWraps && supportsWork;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS shape-outside basic shapes and alpha images match Chromium — ${JSON.stringify({ engine: actual, chromium: reference })}`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
