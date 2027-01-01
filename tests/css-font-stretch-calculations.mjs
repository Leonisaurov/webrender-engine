import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureFontStretchCalculations() {
  const values = {
    zero: '0%', belowLegacyMinimum: '49.9%', legacyMinimum: '50%', normal: '100%',
    legacyMaximum: '200%', aboveLegacyMaximum: '200.1%', larger: '300%', negative: '-0.1%',
    sum: 'calc(75% + 12.5%)', product: 'calc(50% * 1.5)', quotient: 'calc(100% / 2)',
    calculatedZero: 'calc(25% - 25%)', calculatedLarge: 'calc(200% + 50%)',
    calculatedNegative: 'calc(25% - 50%)',
    numberDimension: 'calc(50% / 50%)', lengthDimension: 'calc(1px + 1px)',
    mixedDimension: 'calc(100% + 1px)', divideByZero: 'calc(100% / 0)',
  };
  const read = element => {
    const computed = getComputedStyle(element);
    return {
      supportsStored: CSS.supports('font-stretch', element.style.getPropertyValue('font-stretch')),
      declared: element.style.getPropertyValue('font-stretch'),
      accessor: String(computed.fontStretch),
      getPropertyValue: computed.getPropertyValue('font-stretch'),
      cssText: element.style.cssText,
    };
  };
  const direct = {};
  for (const [id, value] of Object.entries(values)) {
    const element = document.createElement('div');
    element.style.setProperty('font-stretch', value);
    document.body.appendChild(element);
    direct[id] = { input: value, supportsInput: CSS.supports('font-stretch', value), ...read(element) };
    element.remove();
  }

  const cssTextElement = document.createElement('div');
  document.body.appendChild(cssTextElement);
  cssTextElement.style.cssText = 'font-stretch:75%;font-stretch:calc(50% + 25%)';
  const cssTextValid = read(cssTextElement);
  cssTextElement.style.cssText = 'font-stretch:75%';
  cssTextElement.style.cssText += ';font-stretch:calc(1 + 1)';
  const cssTextInvalidNumber = { supportsInput: CSS.supports('font-stretch', 'calc(1 + 1)'), ...read(cssTextElement) };
  cssTextElement.style.cssText = 'font-stretch:75%';
  const setPropertyInvalidLengthSupports = CSS.supports('font-stretch', 'calc(1px + 1px)');
  cssTextElement.style.setProperty('font-stretch', 'calc(1px + 1px)');
  const setPropertyInvalidLength = { supportsInput: setPropertyInvalidLengthSupports, ...read(cssTextElement) };
  cssTextElement.remove();

  const validSheetElement = document.createElement('div');
  validSheetElement.className = 'stretch-valid-sheet';
  const invalidSheetElement = document.createElement('div');
  invalidSheetElement.className = 'stretch-invalid-sheet';
  document.body.appendChild(validSheetElement);
  document.body.appendChild(invalidSheetElement);
  const stylesheet = { validCalc: read(validSheetElement), invalidLengthRecovery: read(invalidSheetElement) };
  validSheetElement.remove();
  invalidSheetElement.remove();

  const parent = document.createElement('div');
  parent.style.cssText = 'font-stretch:125%';
  const validVariable = document.createElement('div');
  validVariable.style.cssText = '--stretch:calc(50% + 25%);font-stretch:var(--stretch)';
  const fallbackVariable = document.createElement('div');
  fallbackVariable.style.cssText = 'font-stretch:var(--missing, calc(25% * 2))';
  const invalidVariable = document.createElement('div');
  invalidVariable.style.cssText = '--stretch:calc(1px + 1px);font-stretch:var(--stretch)';
  parent.append(validVariable, fallbackVariable, invalidVariable);
  document.body.appendChild(parent);
  const variables = {
    valid: { supportsInput: CSS.supports('font-stretch', 'var(--stretch)'), ...read(validVariable) },
    fallback: { supportsInput: CSS.supports('font-stretch', 'var(--missing, calc(25% * 2))'), ...read(fallbackVariable) },
    invalidDimension: { supportsInput: CSS.supports('font-stretch', 'var(--stretch)'), ...read(invalidVariable) },
  };
  parent.remove();

  const shorthand = document.createElement('div');
  shorthand.style.cssText = 'font:condensed 16px serif;font-stretch:calc(75% + 12.5%)';
  document.body.appendChild(shorthand);
  const shorthandInteraction = read(shorthand);
  shorthand.style.font = 'expanded 16px serif';
  const shorthandReset = read(shorthand);
  shorthand.remove();

  const hidden = document.createElement('div');
  hidden.style.cssText = 'display:none;font-stretch:calc(50% + 25%)';
  document.body.appendChild(hidden);
  const noRenderedBox = read(hidden);
  hidden.remove();

  return {
    values, direct, cssTextValid, cssTextInvalidNumber, setPropertyInvalidLength,
    stylesheet, variables, shorthandInteraction, shorthandReset, noRenderedBox,
  };
}

const source = `(${measureFontStretchCalculations.toString()})()`;
try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await auroraPage.evaluate(() => {
    window.__ENGINE__.styleSheets.push(window.__auroraParseCSS([
      '.stretch-valid-sheet { font-stretch: 50%; font-stretch: calc(75% + 12.5%); }',
      '.stretch-invalid-sheet { font-stretch: 75%; font-stretch: calc(1px + 1px); }',
    ].join('\n')));
  });
  const aurora = await auroraPage.evaluate(measurement => {
    const result = window.__ENGINE__.scriptRuntime.evalScript(
      `JSON.stringify((()=>{try{return (${measurement})}catch(error){return {__guestError:String(error)}}})())`,
    );
    if (typeof result !== 'string') throw new Error('Aurora guest returned no JSON result');
    return JSON.parse(result);
  }, source);
  if (aurora?.__guestError) throw new Error(`Aurora guest failed: ${aurora.__guestError}`);

  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  await chromiumPage.addStyleTag({ content: [
    '.stretch-valid-sheet { font-stretch: 50%; font-stretch: calc(75% + 12.5%); }',
    '.stretch-invalid-sheet { font-stretch: 75%; font-stretch: calc(1px + 1px); }',
  ].join('\n') });
  const chromium = await chromiumPage.evaluate(source);
  const keys = Object.keys(aurora?.direct ?? {});
  if (keys.length !== Object.keys(chromium?.direct ?? {}).length || keys.length !== Object.keys(aurora?.values ?? {}).length) {
    throw new Error('Incomplete paired font-stretch calculation measurements');
  }
  for (const side of [aurora, chromium]) {
    for (const key of keys) {
      const row = side.direct[key];
      if (typeof row?.supportsInput !== 'boolean' || typeof row?.supportsStored !== 'boolean' || typeof row.declared !== 'string' ||
          typeof row.accessor !== 'string' || typeof row.getPropertyValue !== 'string') {
        throw new Error(`Invalid font-stretch measurement: ${key}`);
      }
    }
  }
  const expectedDirect = {
    zero: ['true', '0%'], belowLegacyMinimum: ['true', '49.9%'], legacyMinimum: ['true', '50%'],
    normal: ['true', '100%'], legacyMaximum: ['true', '200%'], aboveLegacyMaximum: ['true', '200.1%'],
    larger: ['true', '300%'], negative: ['false', '100%'], sum: ['true', '87.5%'],
    product: ['true', '75%'], quotient: ['true', '50%'], calculatedZero: ['true', '0%'],
    calculatedLarge: ['true', '250%'], calculatedNegative: ['true', '0%'],
    numberDimension: ['false', '100%'], lengthDimension: ['false', '100%'],
    mixedDimension: ['false', '100%'],
  };
  for (const [engineName, engine] of [['Aurora', aurora], ['Chromium', chromium]]) {
    for (const [id, [supports, computed]] of Object.entries(expectedDirect)) {
      const row = engine.direct[id];
      if (String(row.supportsInput) !== supports) {
        throw new Error(`${engineName} font-stretch ${id} expected supportsInput=${supports}: ${JSON.stringify(row)}`);
      }
      const accepted = supports === 'true';
      if (row.supportsStored !== accepted || (accepted ? row.declared === '' : row.declared !== '')) {
        throw new Error(`${engineName} font-stretch ${id} declaration acceptance disagrees with its input: ${JSON.stringify(row)}`);
      }
      // CSS Fonts 4 defines the computed result as a percentage. Chromium's
      // observed 49.9% -> 49.75% and 200.1% -> 200% are retained as paired
      // observations, but are not used to override that normative expectation.
      if (engineName === 'Aurora' || !['belowLegacyMinimum', 'aboveLegacyMaximum'].includes(id)) {
        if (row.accessor !== computed || row.getPropertyValue !== computed) {
          throw new Error(`${engineName} font-stretch ${id} expected computed=${computed}: ${JSON.stringify(row)}`);
        }
      }
    }
    for (const key of ['cssTextValid', 'setPropertyInvalidLength']) {
      const row = engine[key];
      if (row.accessor !== '75%' || row.getPropertyValue !== '75%') {
        throw new Error(`${engineName} ${key} must preserve the valid declaration: ${JSON.stringify(row)}`);
      }
    }
    if (engine.cssTextInvalidNumber.accessor !== '75%' ||
        engine.stylesheet.validCalc.accessor !== '87.5%' ||
        engine.stylesheet.invalidLengthRecovery.accessor !== '75%' ||
        engine.variables.valid.accessor !== '75%' || engine.variables.fallback.accessor !== '50%' ||
        engine.variables.invalidDimension.accessor !== '125%' ||
        engine.shorthandInteraction.accessor !== '87.5%' || engine.shorthandReset.accessor !== '125%' ||
        engine.noRenderedBox.accessor !== '75%') {
      throw new Error(`${engineName} font-stretch CSSOM/cascade recovery mismatch: ${JSON.stringify(engine)}`);
    }
    for (const key of ['valid', 'fallback', 'invalidDimension']) {
      if (engine.variables[key].supportsInput !== true || engine.variables[key].supportsStored !== true) {
        throw new Error(`${engineName} font-stretch ${key} var() support should be deferred to computed-value time: ${JSON.stringify(engine.variables[key])}`);
      }
    }
  }
  for (const [engineName, engine] of [['Aurora', aurora], ['Chromium', chromium]]) {
    for (const key of ['cssTextInvalidNumber', 'setPropertyInvalidLength']) {
      const row = engine[key];
      if (row.supportsInput !== false || row.declared !== '75%' || row.accessor !== '75%' || row.getPropertyValue !== '75%') {
        throw new Error(`${engineName} ${key} must reject the input and preserve the previous declaration: ${JSON.stringify(row)}`);
      }
    }
  }
  console.log('CSS_FONT_STRETCH_CALC_ASSERTIONS=' + JSON.stringify({ aurora, chromium }));
  console.log(`PASS CSS font-stretch calculations: ${keys.length} direct values plus CSSOM, stylesheet, variable and shorthand cases`);
} finally {
  await browser.close();
}
