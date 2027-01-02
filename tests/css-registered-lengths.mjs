import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 640, height: 480 };
const registrationCss = `
  @property --e-abs { syntax: "<length>"; inherits: false; initial-value: 1in }
  @property --e-fractional { syntax: "<length>"; inherits: false; initial-value: 0.1in }
  @property --e-zero { syntax: "<length>"; inherits: false; initial-value: 0px }
  @property --e-rel { syntax: "<length>"; inherits: true; initial-value: 1px }
  @property --e-noninherit { syntax: "<length>"; inherits: false; initial-value: 1px }
  @property --e-percent { syntax: "<percentage>"; inherits: false; initial-value: calc(10% + 20%) }
  @property --e-lp { syntax: "<length-percentage>"; inherits: false; initial-value: calc(1in + 10% + 4px) }
  @property --e-chain { syntax: "<length>"; inherits: false; initial-value: 1px }
`;

const setup = `(() => {
  document.body.innerHTML = '';
  const make = (id, css = '', parent = document.body) => {
    const el = document.createElement('div'); el.id = id; el.style.cssText = css;
    parent.appendChild(el); return el;
  };
  const p = make('parent', 'font-size:20px;--e-rel:2em;--e-noninherit:3em;--e-chain:1rem');
  p.style.width = '200px';
  const inherited = make('inherited', 'font-size:10px;width:var(--e-rel)', p);
  const reset = make('reset', 'font-size:10px;width:var(--e-noninherit)', p);
  const local = make('local', 'font-size:10px;--e-rel:2em;--e-chain:var(--e-rel);width:var(--e-chain)', p);
  make('absolute', 'width:var(--e-abs)');
  make('fractional', 'width:var(--e-fractional)');
  make('zero', 'width:var(--e-zero)');
  const absVar = make('absolute-var', '--e-source:2.54cm;--e-abs:var(--e-source);width:var(--e-abs)');
  const relative = make('relative', 'font-size:18px;--e-rel:2em;width:var(--e-rel)');
  const rootRelative = make('root-relative', '--e-rel:2rem;width:var(--e-rel)');
  const percentParentA = make('percent-parent-a', 'width:200px');
  const percentA = make('percent-a', 'width:var(--e-percent)', percentParentA);
  const percentParentB = make('percent-parent-b', 'width:400px');
  const percentB = make('percent-b', 'width:var(--e-percent)', percentParentB);
  const lpParent = make('lp-parent', 'width:200px');
  const lp = make('length-percent', 'width:var(--e-lp)', lpParent);
  const unregistered = make('unregistered', 'font-size:18px;--e-raw:2em;width:var(--e-raw)');
  return { ids: ['parent','inherited','reset','local','absolute','fractional','zero','absolute-var','relative','root-relative','percent-a','percent-b','length-percent','unregistered'] };
})()`;

const measure = `(() => {
  const read = id => {
    const el = document.getElementById(id), cs = getComputedStyle(el);
    const custom = name => cs.getPropertyValue(name);
    return { fontSize: cs.fontSize, specifiedAbs: el.style.getPropertyValue('--e-abs'),
      rel: custom('--e-rel'), chain: custom('--e-chain'), noninherit: custom('--e-noninherit'), abs: custom('--e-abs'), fractional: custom('--e-fractional'), zero: custom('--e-zero'), percent: custom('--e-percent'),
      lp: custom('--e-lp'), raw: custom('--e-raw'), widthCssom: cs.width,
      width: el.getBoundingClientRect().width };
  };
  return Object.fromEntries(${setup}.ids.map(id => [id, read(id)]));
})()`;

async function runAurora(browser) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  try {
    await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    await page.evaluate(css => window.__ENGINE__.styleSheets.push(window.__auroraParseCSS(css)), registrationCss);
    await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(' + source + ')')), setup);
    await page.evaluate(() => { window.__ENGINE__.invalidate('style'); window.__ENGINE__.computeAllStyles(); window.__ENGINE__.layoutDocument(); });
    return await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(' + source + ')')), measure);
  } finally { await page.close(); }
}

async function runChromium(browser) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  try {
    await page.goto('about:blank');
    return await page.evaluate(({ css, setupSource, measureSource }) => {
      const style = document.createElement('style'); style.textContent = css; document.head.append(style);
      (0, eval)(setupSource);
      return (0, eval)(measureSource);
    }, { css: registrationCss, setupSource: setup, measureSource: measure });
  } finally { await page.close(); }
}

const browser = await pw.chromium.launch();
try {
  const [aurora, chromium] = await Promise.all([runAurora(browser), runChromium(browser)]);
  const report = { schemaVersion: 1, caseId: 'registered-typed-lengths-context', status: 'MEASURED', aurora, chromium,
    wpt: { revision: '542a238f92a317d1c6bb0e4a172f8d75904b3435', path: 'css/css-properties-values-api/registered-property-initial.html', mode: 'adapted' } };
  assert.ok(aurora && chromium, 'both production measurements must exist');
  console.log('CSS_REGISTERED_LENGTHS_PROBE=' + JSON.stringify(report));
  if (process.argv.includes('--assert')) {
    const expected = {
      parent: { rel: '40px', noninherit: '60px' }, inherited: { rel: '40px', widthCssom: '40px', width: 40 },
      reset: { rel: '40px', noninherit: '1px', widthCssom: '1px', width: 1 }, local: { rel: '20px', chain: '20px', widthCssom: '20px', width: 20 },
      absolute: { abs: '96px', widthCssom: '96px', width: 96 },
      fractional: { fractional: '9.6px' },
      zero: { zero: '0px', widthCssom: '0px', width: 0 },
      'absolute-var': { abs: '96px', widthCssom: '96px', width: 96 },
      relative: { rel: '36px', widthCssom: '36px', width: 36 },
      'root-relative': { rel: '32px', widthCssom: '32px', width: 32 },
      'percent-a': { percent: '30%', widthCssom: '60px', width: 60 },
      'percent-b': { percent: '30%', widthCssom: '120px', width: 120 },
      'length-percent': { lp: 'calc(10% + 100px)', widthCssom: '120px', width: 120 },
      unregistered: { raw: '2em', widthCssom: '36px', width: 36 },
    };
    for (const [id, fields] of Object.entries(expected)) for (const [field, value] of Object.entries(fields)) {
      assert.equal(chromium[id][field], value, `Chromium ${id}.${field}`);
      assert.equal(aurora[id][field], value, `Aurora ${id}.${field}`);
    }
    // Preserve the measured subpixel geometry difference without treating it
    // as a typed-value conformance pass: Chromium quantizes this used width to
    // 1/64 CSS px while both registered custom-property values are 9.6px.
    assert.equal(aurora.fractional.widthCssom, '9.6px', 'Aurora fractional used width');
    assert.equal(aurora.fractional.width, 9.6, 'Aurora fractional layout width');
    assert.equal(chromium.fractional.widthCssom, '9.59375px', 'Chromium fractional width quantization diagnostic');
    assert.equal(chromium.fractional.width, 9.59375, 'Chromium fractional layout quantization diagnostic');
  }
} finally { await browser.close(); }
