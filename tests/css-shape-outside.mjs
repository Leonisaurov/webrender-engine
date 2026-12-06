import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 260, height: 170 };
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
};
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await enginePage.evaluate(({ html, cases }) => {
    const engine = window.__ENGINE__, doc = engine.document;
    doc.documentElement.style.cssText = 'margin:0'; doc.body.style.cssText = 'margin:0';
    doc.body.innerHTML = html;
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const float = doc.querySelectorAll('div')[1];
    const results = {};
    for (const [name, spec] of Object.entries(cases)) {
      float.style.setProperty('shape-outside', spec.shape);
      float.style.setProperty('shape-margin', spec.margin);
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
      CSS.supports('shape-margin','2px'), CSS.supports('shape-image-threshold','0.5'),
      CSS.supports('shape-outside','url("not-loaded.png")')
    ])`));
    return { results, supports };
  }, { html: markup, cases });

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const reference = await referencePage.evaluate(({ html, cases }) => {
    document.documentElement.style.cssText = 'margin:0'; document.body.style.cssText = 'margin:0';
    document.body.innerHTML = html;
    const float = document.querySelectorAll('div')[1];
    const results = {};
    for (const [name, spec] of Object.entries(cases)) {
      float.style.setProperty('shape-outside', spec.shape);
      float.style.setProperty('shape-margin', spec.margin);
      results[name] = Array.from({ length: 7 }, (_, i) => {
        const rect = document.getElementById(`shape-row-${i}`).getBoundingClientRect();
        return { x: rect.x, y: rect.y };
      });
    }
    return results;
  }, { html: markup, cases });
  const withinPixel = Object.keys(cases).every(name => actual.results[name].every((point, index) =>
    Math.abs(point.x - reference[name][index].x) <= 1 && Math.abs(point.y - reference[name][index].y) <= 1));
  const shapeWraps = Object.values(actual.results).every(values => values[0].x > 0 && values[6].x === 0);
  const supportsWork = actual.supports.slice(0, 8).every(value => value === true) && actual.supports[8] === false;
  const pass = withinPixel && shapeWraps && supportsWork;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS shape-outside circle/ellipse/inset/polygon/path and shape-margin match Chromium — ${JSON.stringify({ engine: actual, chromium: reference })}`);
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
