import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const executeGuest = async source => {
    const result = await page.evaluate(source => {
      const wrapped = `JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`;
      return window.__ENGINE__.scriptRuntime.evalScript(wrapped);
    }, source);
    if (typeof result !== 'string') throw new Error(`Aurora guest script returned no result: ${String(result)}`);
    const value = JSON.parse(result);
    if (value && typeof value === 'object' && value.__guestError) throw new Error(`Aurora guest script failed: ${value.__guestError}`);
    return value;
  };

  await executeGuest(`(() => {
    document.body.innerHTML = '';
    const make = id => { const e = document.createElement('div'); e.id = id; document.body.appendChild(e); return e; };

    const inline = make('inline-target');
    inline.setAttribute('style', 'display:block;width:100px;height:20px;width:invalid');

    const sheetTarget = make('stylesheet-target');
    const sheet = document.createElement('style');
    sheet.textContent = '#stylesheet-target{display:block;width:100px;height:20px;width:invalid}';
    document.head.appendChild(sheet);

    const cssom = make('cssom-target');
    cssom.style.cssText = 'display:block;width:100px;width:120px;height:20px';
    cssom.style.setProperty('width', 'invalid');
    cssom.style.width = 'invalid';
    cssom.style.setProperty('width', '130px', 'unsupported');
    cssom.style.setProperty('width', '140px', 'important');

    const validLater = make('valid-later-target');
    validLater.style.cssText = 'display:block;width:invalid;width:120px;height:20px';

    const priority = make('priority-target');
    priority.style.cssText = 'display:block;width:100px !important;width:120px;height:20px';

    const empty = make('empty-target');
    empty.style.cssText = 'display:block;width:100px;height:20px';
    empty.style.setProperty('width', '');

    const parent = make('deferred-parent');
    parent.style.cssText = 'display:block;width:300px;height:30px';
    const deferred = document.createElement('div');
    deferred.id = 'deferred-target';
    deferred.style.cssText = 'display:block;width:100px;width:var(--missing-size);height:20px';
    parent.appendChild(deferred);

    const supportsTarget = make('supports-target');
    supportsTarget.style.cssText = 'display:block;width:100px;height:20px';
    const supportsSheet = document.createElement('style');
    supportsSheet.textContent = '@supports (width: calc(10px + 10%)) { #supports-target { height:30px } } @supports (width: invalid) { #supports-target { height:90px } }';
    document.head.appendChild(supportsSheet);

    return 'ready';
  })()`);
  await page.evaluate(() => { window.__ENGINE__.invalidate('style'); window.__ENGINE__.flushLayout(); window.__ENGINE__.paint(); });

  const actual = await executeGuest(`(() => {
    const box = id => document.getElementById(id).getBoundingClientRect().width;
    const inline = document.getElementById('inline-target');
    const sheet = document.getElementById('stylesheet-target');
    const cssom = document.getElementById('cssom-target');
    const priority = document.getElementById('priority-target');
    const empty = document.getElementById('empty-target');
    const deferred = document.getElementById('deferred-target');
    const supportedValues = ['0', '0px', '50%', 'calc(20px + 30%)', 'min-content', 'max-content', 'fit-content'];
    const properties = ['width','height','inline-size','block-size','min-width','min-height','min-inline-size','min-block-size','max-width','max-height','max-inline-size','max-block-size'];
    const family = properties.map(property => {
      const e = document.createElement('div');
      const base = property.startsWith('max-') ? 'none' : 'auto';
      e.style.setProperty(property, base);
      const accepted = supportedValues.map(value => [value, CSS.supports(property, value)]);
      const negative = CSS.supports(property, '-1px');
      const unitless = CSS.supports(property, '1');
      const unknown = CSS.supports(property, 'invalid');
      const malformedMath = CSS.supports(property, 'calc(1px + )');
      const cssWide = ['inherit','initial','unset','revert','revert-layer'].every(value => CSS.supports(property, value));
      const auto = CSS.supports(property, 'auto');
      const none = CSS.supports(property, 'none');
      const variable = CSS.supports(property, 'var(--size)');
      const malformedVariable = CSS.supports(property, 'var()');
      const environment = CSS.supports(property, 'env(safe-area-inset-left)');
      e.style.setProperty(property, 'invalid');
      e.style.setProperty(property, 'calc(1px + )');
      e.style.setProperty(property, 'var()');
      return { property, base, retained: e.style.getPropertyValue(property), accepted, negative, unitless, unknown, malformedMath, cssWide, auto, none, variable, malformedVariable, environment };
    });
    const styleOf = element => ({
      specified: element.style.width,
      value: element.style.getPropertyValue('width'),
      cssText: element.style.cssText,
      computed: getComputedStyle(element).width,
      layout: element.getBoundingClientRect().width,
    });
    return {
      inline: styleOf(inline),
      stylesheet: { computed: getComputedStyle(sheet).width, layout: box('stylesheet-target') },
      cssom: { value: cssom.style.getPropertyValue('width'), priority: cssom.style.getPropertyPriority('width'), cssText: cssom.style.cssText, layout: box('cssom-target') },
      validLater: { value: document.getElementById('valid-later-target').style.getPropertyValue('width'), layout: box('valid-later-target') },
      priority: { value: priority.style.getPropertyValue('width'), priority: priority.style.getPropertyPriority('width') },
      empty: { value: empty.style.getPropertyValue('width'), computed: getComputedStyle(empty).width },
      deferred: { value: deferred.style.getPropertyValue('width'), supported: CSS.supports('width', deferred.style.getPropertyValue('width')), layout: box('deferred-target') },
      supports: { invalid: CSS.supports('width', 'invalid'), validMath: CSS.supports('width', 'calc(10px + 10%)'), validVar: CSS.supports('width', 'var(--size)'), conditionalHeight: getComputedStyle(document.getElementById('supports-target')).height },
      family,
    };
  })()`);
  const familyValid = actual.family.length === 12 && actual.family.every(item =>
    item.retained === item.base && item.accepted.every(([, accepted]) => accepted) &&
    !item.negative && !item.unitless && !item.unknown && !item.malformedMath && item.cssWide &&
    item.auto === !item.property.startsWith('max-') && item.none === item.property.startsWith('max-') &&
    item.variable && !item.malformedVariable && item.environment);
  const passed =
    actual.inline.specified === '100px' && actual.inline.value === '100px' &&
    actual.inline.cssText === 'display: block; width: 100px; height: 20px;' &&
    actual.inline.computed === '100px' && actual.inline.layout === 100 &&
    actual.stylesheet.computed === '100px' && actual.stylesheet.layout === 100 &&
    actual.cssom.value === '140px' && actual.cssom.priority === 'important' && actual.cssom.layout === 140 &&
    actual.validLater.value === '120px' && actual.validLater.layout === 120 &&
    actual.priority.value === '100px' && actual.priority.priority === 'important' &&
    actual.empty.value === '' && actual.empty.computed !== '100px' &&
    actual.deferred.value === 'var(--missing-size)' && actual.deferred.supported && actual.deferred.layout === 300 &&
    !actual.supports.invalid && actual.supports.validMath && actual.supports.validVar && actual.supports.conditionalHeight === '30px' &&
    familyValid;
  console.log(`${passed ? 'PASS' : 'FAIL'} sizing declaration validation and recovery (${actual.family.length} physical/logical properties)`);
  if (!passed) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
