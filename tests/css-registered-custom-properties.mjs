import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 640, height: 480 };
const registrations = `
  @property --d1-length { syntax: "<length>"; inherits: false; initial-value: 3px }
  @property --d1-inherited { syntax: "<length>"; inherits: true; initial-value: 4px }
  @property --d1-self { syntax: "<length>"; inherits: false; initial-value: 2px }
  @property --d1-cycle-a { syntax: "<length>"; inherits: false; initial-value: 1px }
  @property --d1-cycle-b { syntax: "<length>"; inherits: false; initial-value: 2px }
  @property --d1-empty { syntax: "<length>"; inherits: false; initial-value: 6px }
  @property --d1-calc { syntax: "<length>"; inherits: false; initial-value: calc(1px + 2px) }
  @property --d1-number { syntax: "<number>"; inherits: false; initial-value: 1 }
  @property --d1-color { syntax: "<color>"; inherits: true; initial-value: rgb(1, 2, 3) }
`;
const cascadeStyles = `
  .d1-cascade-invalid { --d1-length: 10px; --d1-length: var(--d1-missing); }
  .d1-cascade-valid { --d1-source: 12px; --d1-length: 10px; --d1-length: var(--d1-source); }
`;

const setupGuest = `(() => {
  const register = (name, syntax, initialValue, inherits = false) => {
    try { CSS.registerProperty({ name, syntax, inherits, initialValue }); return 'registered'; }
    catch (error) { return error.name; }
  };
  const apiRegistration = register('--d1-api-length', '<length>', '7px');
  const rejectedInitial = register('--d1-api-bad-initial', '<length>', 'red');
  document.body.innerHTML = '';
  const make = (id, css = '', parent = document.body) => {
    const element = document.createElement('div'); element.id = id;
    element.style.cssText = css; parent.appendChild(element); return element;
  };
  make('valid-substitution', '--d1-length:10px;--d1-source:12px;--d1-length:var(--d1-source);width:var(--d1-length);height:20px');
  make('invalid-winning', '--d1-length:10px;--d1-length:var(--d1-missing)');
  make('cascade-invalid').className = 'd1-cascade-invalid';
  make('cascade-valid').className = 'd1-cascade-valid';
  make('invalid-type', '--d1-length:11px;--d1-bad:red;--d1-length:var(--d1-bad)');
  make('fallback', '--d1-length:var(--d1-missing,14px)');
  make('empty-substitution', '--d1-empty-source:;--d1-empty:var(--d1-empty-source,15px)');
  make('api-substitution', '--d1-api-source:22px;--d1-api-length:var(--d1-api-source);width:var(--d1-api-length);height:20px');
  const parent = make('inherited-parent', '--d1-inherited:20px');
  make('inherited-invalid-child', '--d1-inherited:var(--d1-missing)', parent);
  make('inherited-valid-child', '--d1-inherited-source:22px;--d1-inherited:var(--d1-inherited-source)', parent);
  make('initial-child', '--d1-inherited:initial', parent);
  make('inherit-child', '--d1-inherited:inherit', parent);
  make('unset-child', '--d1-inherited:unset', parent);
  make('self-cycle', '--d1-self:8px;--d1-self:var(--d1-self)');
  make('mutual-cycle', '--d1-cycle-a:7px;--d1-cycle-b:8px;--d1-cycle-a:var(--d1-cycle-b);--d1-cycle-b:var(--d1-cycle-a)');
  make('mixed-cycle', '--d1-cycle-a:9px;--d1-cycle-a:var(--d1-unregistered);--d1-unregistered:var(--d1-cycle-a);width:var(--d1-unregistered,33px);height:20px');
  make('typed-computed', '--d1-calc:calc(4px + 2px);--d1-number:calc(2 + 3);--d1-color-source:rgb(20, 40, 60);--d1-color:var(--d1-color-source);color:var(--d1-color);width:var(--d1-calc);height:20px');
  return { apiRegistration, rejectedInitial };
})()`;

const measureGuest = `(() => {
  const value = (id, name) => getComputedStyle(document.getElementById(id)).getPropertyValue(name);
  const width = id => getComputedStyle(document.getElementById(id)).width;
  return {
    validSubstitution: { value: value('valid-substitution', '--d1-length'), width: width('valid-substitution') },
    invalidWinning: value('invalid-winning', '--d1-length'),
    cascadeInvalid: value('cascade-invalid', '--d1-length'),
    cascadeValid: value('cascade-valid', '--d1-length'),
    invalidType: value('invalid-type', '--d1-length'),
    fallback: value('fallback', '--d1-length'),
    emptySubstitution: value('empty-substitution', '--d1-empty'),
    apiSubstitution: { value: value('api-substitution', '--d1-api-length'), width: width('api-substitution') },
    inheritance: {
      parent: value('inherited-parent', '--d1-inherited'),
      invalidChild: value('inherited-invalid-child', '--d1-inherited'),
      validChild: value('inherited-valid-child', '--d1-inherited'),
      initial: value('initial-child', '--d1-inherited'),
      inherit: value('inherit-child', '--d1-inherited'),
      unset: value('unset-child', '--d1-inherited'),
      root: getComputedStyle(document.documentElement).getPropertyValue('--d1-inherited'),
    },
    cycles: {
      self: value('self-cycle', '--d1-self'),
      a: value('mutual-cycle', '--d1-cycle-a'),
      b: value('mutual-cycle', '--d1-cycle-b'),
      mixedRegistered: value('mixed-cycle', '--d1-cycle-a'),
      mixedUnregistered: value('mixed-cycle', '--d1-unregistered'),
      mixedConsumerWidth: width('mixed-cycle'),
    },
    typed: {
      calcCssom: value('typed-computed', '--d1-calc'),
      calcConsumerWidth: width('typed-computed'),
      numberCssom: value('typed-computed', '--d1-number'),
      colorCssom: value('typed-computed', '--d1-color'),
      colorConsumer: getComputedStyle(document.getElementById('typed-computed')).color,
    },
  };
})()`;

async function runAurora(browser) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  try {
    await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    const parsed = await page.evaluate(css => {
      const sheet = window.__auroraParseCSS(css);
      window.__ENGINE__.styleSheets.push(sheet);
      return sheet.rules.filter(rule => rule.type === 'property').map(rule => rule.name);
    }, registrations);
    await page.evaluate(css => window.__ENGINE__.styleSheets.push(window.__auroraParseCSS(css)), cascadeStyles);
    const registration = await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(' + source + ')')), setupGuest);
    await page.evaluate(() => {
      window.__ENGINE__.invalidate('style');
      window.__ENGINE__.computeAllStyles();
      window.__ENGINE__.layoutDocument();
      window.__ENGINE__.paint();
    });
    const result = await page.evaluate(source => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(' + source + ')')), measureGuest);
    result.registration = { ...registration, parsedRules: parsed };
    return result;
  } finally { await page.close(); }
}

async function runChromium(browser) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  try {
    await page.goto('about:blank');
    const result = await page.evaluate(({ css, cascades, setup, measure }) => {
      const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
      const cascadeStyle = document.createElement('style'); cascadeStyle.textContent = cascades; document.head.appendChild(cascadeStyle);
      const registration = (0, eval)(setup);
      const measured = (0, eval)(measure);
      return { ...measured, registration };
    }, { css: registrations, cascades: cascadeStyles, setup: setupGuest, measure: measureGuest });
    return result;
  } finally { await page.close(); }
}

const browser = await pw.chromium.launch();
try {
  const [aurora, chromium] = await Promise.all([runAurora(browser), runChromium(browser)]);
  const report = {
    schemaVersion: 1,
    caseId: 'registered-custom-property-cascade-computed',
    status: 'MEASURED',
    browser: 'independent Chromium CDP page',
    aurora,
    chromium,
  };
  console.log('CSS_REGISTERED_CUSTOM_PROPERTIES_PROBE=' + JSON.stringify(report));
  assert.equal(report.status, 'MEASURED');
  assert.ok(aurora && chromium, 'both independent production measurements must exist');
  if (process.argv.includes('--assert')) {
    const expectations = [
      ['registration', 'apiRegistration', 'registered'],
      ['registration', 'rejectedInitial', 'SyntaxError'],
      ['validSubstitution', 'value', '12px'],
      ['invalidWinning', null, '3px'],
      ['cascadeInvalid', null, '3px'],
      ['cascadeValid', null, '12px'],
      ['invalidType', null, '3px'],
      ['fallback', null, '14px'],
      ['emptySubstitution', null, '6px'],
      ['apiSubstitution', 'value', '22px'],
      ['inheritance', 'invalidChild', '20px'],
      ['inheritance', 'validChild', '22px'],
      ['inheritance', 'initial', '4px'],
      ['inheritance', 'inherit', '20px'],
      ['inheritance', 'unset', '20px'],
      ['inheritance', 'root', '4px'],
      ['cycles', 'self', '2px'],
      ['cycles', 'a', '1px'],
      ['cycles', 'b', '2px'],
      ['cycles', 'mixedRegistered', '1px'],
      ['cycles', 'mixedUnregistered', ''],
      ['cycles', 'mixedConsumerWidth', '33px'],
      ['typed', 'calcCssom', '6px'],
      ['typed', 'calcConsumerWidth', '6px'],
      ['typed', 'numberCssom', '5'],
      ['typed', 'colorCssom', 'rgb(20, 40, 60)'],
      ['typed', 'colorConsumer', 'rgb(20, 40, 60)'],
    ];
    const read = (object, first, second) => second === null ? object[first] : object[first]?.[second];
    for (const [section, field, expected] of expectations) {
      const actual = field === null ? aurora[section] : read(aurora, section, field);
      const oracle = field === null ? chromium[section] : read(chromium, section, field);
      assert.equal(oracle, expected, `${section}.${field ?? ''}: pinned Chromium expectation`);
      assert.equal(actual, expected, `${section}.${field ?? ''}: Aurora production measurement`);
    }
  }
} finally { await browser.close(); }
