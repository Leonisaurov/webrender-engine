import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureFont() {
  const properties = [
    'font', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
    'font-kerning', 'font-variant-caps', 'font-variant-numeric', 'line-height',
  ];
  const cases = {
    basic: '16px serif',
    ordered: 'italic 700 16px serif',
    permuted: '700 italic 16px serif',
    stretchWeightStyle: 'condensed 700 italic 16px serif',
    normalItalic: 'normal italic 16px serif',
    explicitNormal: 'normal normal normal 16px serif',
    slashTight: '16px/1.5 serif',
    slashSpaced: '16px / 1.5 serif',
    slashLeft: '16px /1.5 serif',
    slashRight: '16px/ 1.5 serif',
    calcSize: 'calc(10px + 6px)/1.5 serif',
    calcLineHeight: '16px/calc(10px + 6px) serif',
    calcLineHeightUnitless: '16px/calc(1 + .5) serif',
    negativeLineHeight: '16px/-1 serif',
    negativePercentLineHeight: '16px/-10% serif',
    invalidCalcSizeDimension: 'calc(1px + 1) serif',
    invalidCalcLineHeightDimension: '16px/calc(1px + 1) serif',
    quotedFamily: '16px "Example Font", serif',
    quotedComma: '16px "Example, Font", monospace',
    missingFamily: '16px',
    missingSize: 'italic serif',
    duplicateStyle: 'italic oblique 16px serif',
    duplicateWeight: '700 800 16px serif',
    unknownBeforeSize: 'bogus 16px serif',
    invalidSize: '-16px serif',
    malformedSlash: '16px//1.5 serif',
    mixedWide: 'italic inherit 16px serif',
    initial: 'initial',
    inherit: 'inherit',
    unset: 'unset',
    validVariable: 'var(--font-valid)',
    invalidVariable: 'var(--font-invalid)',
    missingVariableWithFallback: 'var(--font-missing, italic 16px serif)',
  };
  const seed = [
    'font-size:20px', 'font-family:serif', 'font-style:normal', 'font-weight:400',
    'font-stretch:condensed', 'font-kerning:none', 'font-variant-caps:small-caps',
    'font-variant-numeric:tabular-nums', 'line-height:1.4',
    '--font-valid:italic 16px serif', '--font-invalid:invalid-font-value',
  ].join(';');
  const result = {};
  for (const [id, value] of Object.entries(cases)) {
    const parent = document.createElement('div');
    parent.style.cssText = 'font-size:24px;font-family:monospace;line-height:1.5';
    const element = document.createElement('div');
    parent.appendChild(element);
    document.body.appendChild(parent);
    element.style.cssText = seed;
    element.style.setProperty('font', value);
    const style = getComputedStyle(element);
    const declared = {}, computed = {};
    for (const property of properties) {
      declared[property] = element.style.getPropertyValue(property);
      computed[property] = style.getPropertyValue(property);
    }
    result[id] = { input: value, supports: CSS.supports('font', value), cssText: element.style.cssText, declared, computed };
    parent.remove();
  }

  const sourceOrder = document.createElement('div');
  sourceOrder.style.cssText = 'font:italic 700 18px/1.2 serif;font-size:22px';
  const reverseOrder = document.createElement('div');
  reverseOrder.style.cssText = 'font-size:22px;font:italic 700 18px/1.2 serif';
  const priority = document.createElement('div');
  priority.style.cssText = 'font:italic 700 18px/1.2 serif !important;font-size:22px';
  for (const element of [sourceOrder, reverseOrder, priority]) document.body.appendChild(element);
  const summary = element => {
    const style = getComputedStyle(element);
    return {
      cssText: element.style.cssText,
      priority: element.style.getPropertyPriority('font'),
      fontSize: style.fontSize,
      fontStyle: style.fontStyle,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
    };
  };
  result.cascade = { longhandAfter: summary(sourceOrder), shorthandAfter: summary(reverseOrder), important: summary(priority) };
  const removal = document.createElement('div');
  removal.style.cssText = 'font:italic 700 18px/1.2 serif';
  result.cssom = {
    before: removal.style.cssText,
    fontRead: removal.style.getPropertyValue('font'),
    removedSize: removal.style.removeProperty('font-size'),
    afterSizeRemoval: removal.style.cssText,
  };
  const sheetElement = document.createElement('div');
  sheetElement.className = 'font-sheet-case';
  document.body.appendChild(sheetElement);
  const sheetComputed = getComputedStyle(sheetElement);
  result.stylesheet = {
    fontSize: sheetComputed.fontSize,
    fontStyle: sheetComputed.fontStyle,
    fontWeight: sheetComputed.fontWeight,
    fontFamily: sheetComputed.fontFamily,
  };
  sheetElement.remove();
  return result;
}

const measure = `(${measureFont.toString()})()`;
try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await auroraPage.evaluate(() => {
    window.__ENGINE__.styleSheets.push(window.__auroraParseCSS(
      '.font-sheet-case { font: 700 italic 16px serif; font-size: 22px; }',
    ));
  });
  const aurora = await auroraPage.evaluate(source => {
    const result = window.__ENGINE__.scriptRuntime.evalScript(
      `JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`,
    );
    if (typeof result !== 'string') throw new Error('Aurora guest returned no JSON result');
    return JSON.parse(result);
  }, measure);
  if (aurora?.__guestError) throw new Error(`Aurora guest failed: ${aurora.__guestError}`);

  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  await chromiumPage.addStyleTag({ content: '.font-sheet-case { font: 700 italic 16px serif; font-size: 22px; }' });
  const chromium = await chromiumPage.evaluate(measure);
  const keys = Object.keys(aurora ?? {});
  if (keys.length < 20 || JSON.stringify(keys) !== JSON.stringify(Object.keys(chromium ?? {}))) {
    throw new Error('Incomplete paired font measurements');
  }
  for (const key of keys) {
    for (const side of [aurora, chromium]) {
      const row = side[key];
      if (key === 'cascade' || key === 'cssom' || key === 'stylesheet') continue;
      if (typeof row?.supports !== 'boolean' || typeof row.cssText !== 'string' || !row.declared || !row.computed) {
        throw new Error(`Invalid measurement: ${key}`);
      }
    }
  }
  console.log('CSS_FONT_SHORTHAND_BASELINE=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS font shorthand: ${keys.length} paired cases`);
  if (process.env.CSS_FONT_ASSERT === '1') {
    const failures = [];
    for (const id of ['permuted', 'stretchWeightStyle']) {
      if (aurora[id].computed['font-style'] !== 'italic' || aurora[id].computed['font-weight'] !== '700' ||
          aurora[id].computed['font-family'] !== 'serif' || aurora[id].computed['font-size'] !== '16px') {
        failures.push(`component-order:${id}`);
      }
    }
    for (const id of ['slashTight', 'slashSpaced', 'slashLeft', 'slashRight']) {
      if (aurora[id].computed['font-family'] !== 'serif' || aurora[id].computed['font-size'] !== '16px' ||
          aurora[id].computed['line-height'] === 'normal') failures.push(`slash-boundary:${id}`);
    }
    if (aurora.calcSize.computed['font-size'] !== '16px' || aurora.calcSize.computed['font-family'] !== 'serif') failures.push('calc-size-boundary');
    if (aurora.calcLineHeight.computed['font-family'] !== 'serif' || aurora.calcLineHeight.computed['line-height'] === 'normal') failures.push('calc-line-height-boundary');
    for (const id of ['missingFamily', 'missingSize', 'duplicateStyle', 'duplicateWeight', 'unknownBeforeSize', 'invalidSize', 'malformedSlash', 'mixedWide']) {
      if (aurora[id].supports || aurora[id].declared.font) failures.push(`atomic-invalid:${id}`);
    }
    for (const id of ['basic', 'ordered', 'permuted', 'stretchWeightStyle', 'slashTight', 'quotedFamily']) {
      if (aurora[id].computed['font-kerning'] !== 'auto' || aurora[id].computed['font-variant-caps'] !== 'normal' ||
          aurora[id].computed['font-variant-numeric'] !== 'normal') failures.push(`font-reset:${id}`);
    }
    if (aurora.quotedFamily.declared['font-family'] !== '"Example Font", serif' ||
        aurora.quotedFamily.declared['font-size'] !== '16px') failures.push('cssom-shorthand-longhand-reads');
    if (aurora.cascade.longhandAfter.fontSize !== '22px' || aurora.cascade.shorthandAfter.fontSize !== '18px' ||
        aurora.cascade.important.fontSize !== '18px') failures.push('cascade-order-priority');
    if (aurora.invalidVariable.computed['font-size'] !== '24px' ||
        aurora.invalidVariable.computed['font-family'] !== 'monospace' ||
        aurora.invalidVariable.computed['font-variant-numeric'] !== 'normal') failures.push('invalid-variable-unset');
    if (aurora.stylesheet.fontSize !== '22px' || aurora.stylesheet.fontStyle !== 'italic' ||
        aurora.stylesheet.fontWeight !== '700' || aurora.stylesheet.fontFamily !== 'serif') failures.push('stylesheet-expansion');
    if (aurora.cssom.removedSize !== '18px' || !aurora.cssom.afterSizeRemoval.includes('font-style: italic') ||
        aurora.cssom.afterSizeRemoval.includes('font:')) failures.push('cssom-constituent-removal');
    if (failures.length) {
      console.error('CSS_FONT_ASSERTIONS_FAILED=' + JSON.stringify(failures));
      process.exitCode = 1;
    } else {
      console.log('PASS CSS font shorthand production-path assertions');
    }
  }
} finally {
  await browser.close();
}
