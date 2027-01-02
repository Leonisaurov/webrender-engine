import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureFontComputedValues() {
  const propertyName = property => property === 'font-stretch' ? 'fontStretch' : 'lineHeight';
  const read = (element, property) => {
    const style = getComputedStyle(element);
    return {
      accessor: String(style[propertyName(property)]),
      getPropertyValue: style.getPropertyValue(property),
      declared: element.style.getPropertyValue(property),
      fontSize: style.getPropertyValue('font-size'),
      display: style.getPropertyValue('display'),
      rect: (() => {
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })(),
    };
  };
  const stretchValues = [
    'normal', 'ultra-condensed', 'extra-condensed', 'condensed', 'semi-condensed',
    'semi-expanded', 'expanded', 'extra-expanded', 'ultra-expanded',
    '50%', '62.5%', '75%', '87.5%', '100%', '112.5%', '125%', '150%', '200%',
  ];
  const lineHeightValues = [
    ['normal', 'normal'], ['unitless', '1.5'], ['absoluteLength', '30px'],
    ['relativeEm', '2em'], ['relativeRem', '2rem'], ['percentage', '150%'],
    ['numberCalc', 'calc(1 + .5)'], ['lengthCalc', 'calc(10px + 10px)'],
  ];
  const stretch = {};
  for (const value of stretchValues) {
    const element = document.createElement('div');
    element.style.cssText = `font-size:20px;font-family:serif;font-stretch:${value}`;
    document.body.appendChild(element);
    stretch[value] = { supports: CSS.supports('font-stretch', value), ...read(element, 'font-stretch') };
    element.remove();
  }
  const lineHeight = {};
  for (const [id, value] of lineHeightValues) {
    const element = document.createElement('div');
    element.style.cssText = `font-size:20px;font-family:serif;line-height:${value}`;
    element.textContent = 'X';
    document.body.appendChild(element);
    lineHeight[id] = { input: value, supports: CSS.supports('line-height', value), ...read(element, 'line-height') };
    element.remove();
  }

  const makePair = (id, parentStyle, childStyle = 'font-size:10px') => {
    const parent = document.createElement('div');
    parent.style.cssText = parentStyle;
    const child = document.createElement('div');
    child.style.cssText = childStyle;
    child.textContent = 'X';
    parent.appendChild(child);
    document.body.appendChild(parent);
    const result = { parent: read(parent, 'line-height'), child: read(child, 'line-height') };
    parent.remove();
    return result;
  };
  const inheritance = {
    unitless: makePair('unitless', 'font-size:20px;line-height:1.5'),
    absoluteLength: makePair('absoluteLength', 'font-size:20px;line-height:30px'),
    relativeEm: makePair('relativeEm', 'font-size:20px;line-height:2em'),
    percentage: makePair('percentage', 'font-size:20px;line-height:150%'),
    numberCalc: makePair('numberCalc', 'font-size:20px;line-height:calc(1 + .5)'),
    lengthCalc: makePair('lengthCalc', 'font-size:20px;line-height:calc(1em + 10px)'),
    normal: makePair('normal', 'font-size:20px;line-height:normal'),
    explicitInherit: makePair('explicitInherit', 'font-size:20px;line-height:2em', 'font-size:10px;line-height:inherit'),
    explicitInitial: makePair('explicitInitial', 'font-size:20px;line-height:2', 'font-size:10px;line-height:initial'),
  };

  const dynamicParent = document.createElement('div');
  dynamicParent.style.cssText = 'font-size:20px;line-height:1.5';
  const dynamicChild = document.createElement('div');
  dynamicChild.style.fontSize = '10px';
  dynamicChild.textContent = 'X';
  dynamicParent.appendChild(dynamicChild);
  document.body.appendChild(dynamicParent);
  const dynamicUnitless = { before: read(dynamicChild, 'line-height') };
  dynamicChild.style.fontSize = '12px';
  dynamicUnitless.afterChildFontSizeChange = read(dynamicChild, 'line-height');
  dynamicParent.style.fontSize = '30px';
  dynamicUnitless.afterParentFontSizeChange = read(dynamicChild, 'line-height');
  dynamicParent.remove();

  const dynamicLengthParent = document.createElement('div');
  dynamicLengthParent.style.cssText = 'font-size:20px;line-height:2em';
  const dynamicLengthChild = document.createElement('div');
  dynamicLengthChild.style.fontSize = '10px';
  dynamicLengthChild.textContent = 'X';
  dynamicLengthParent.appendChild(dynamicLengthChild);
  document.body.appendChild(dynamicLengthParent);
  const dynamicLength = { before: read(dynamicLengthChild, 'line-height') };
  dynamicLengthParent.style.fontSize = '30px';
  dynamicLength.afterParentFontSizeChange = read(dynamicLengthChild, 'line-height');
  dynamicLengthChild.style.fontSize = '12px';
  dynamicLength.afterChildFontSizeChange = read(dynamicLengthChild, 'line-height');
  dynamicLengthParent.remove();

  const interactionsElement = document.createElement('div');
  interactionsElement.style.cssText = 'font-size:20px;font:condensed 700 20px/1.5 serif;line-height:2em';
  interactionsElement.textContent = 'X';
  document.body.appendChild(interactionsElement);
  const interactions = {
    shorthandThenLonghand: {
      stretch: read(interactionsElement, 'font-stretch'),
      lineHeight: read(interactionsElement, 'line-height'),
    },
  };
  interactionsElement.style.font = 'expanded 700 20px/1.25 serif';
  interactions.afterShorthandRewrite = {
    stretch: read(interactionsElement, 'font-stretch'),
    lineHeight: read(interactionsElement, 'line-height'),
  };
  interactionsElement.remove();

  const hidden = document.createElement('div');
  hidden.style.cssText = 'display:none;font-size:20px;font-stretch:condensed;line-height:1.5';
  document.body.appendChild(hidden);
  const noRenderedBox = {
    stretch: read(hidden, 'font-stretch'),
    lineHeight: read(hidden, 'line-height'),
  };
  hidden.remove();

  return { stretch, lineHeight, inheritance, dynamicUnitless, dynamicLength, interactions, noRenderedBox };
}

const source = `(${measureFontComputedValues.toString()})()`;
try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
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
  const chromium = await chromiumPage.evaluate(source);
  if (!aurora?.stretch || !aurora?.lineHeight || !aurora?.inheritance || !chromium?.stretch || !chromium?.lineHeight || !chromium?.inheritance) {
    throw new Error('Incomplete paired font computed-value measurements');
  }
  if (Object.keys(aurora.stretch).length !== 18 || Object.keys(chromium.stretch).length !== 18 ||
      Object.keys(aurora.lineHeight).length !== 8 || Object.keys(chromium.lineHeight).length !== 8) {
    throw new Error('Unexpected font computed-value measurement count');
  }
  const stretchPercent = {
    normal: '100%', 'ultra-condensed': '50%', 'extra-condensed': '62.5%', condensed: '75%',
    'semi-condensed': '87.5%', 'semi-expanded': '112.5%', expanded: '125%',
    'extra-expanded': '150%', 'ultra-expanded': '200%',
  };
  for (const [value, expected] of Object.entries(stretchPercent)) {
    for (const engine of [aurora, chromium]) {
      const measured = engine.stretch[value];
      if (!measured.supports || measured.accessor !== expected || measured.getPropertyValue !== expected) {
        throw new Error(`font-stretch ${value} must resolve to ${expected}: ${JSON.stringify(measured)}`);
      }
    }
  }
  for (const value of ['50%', '62.5%', '75%', '87.5%', '100%', '112.5%', '125%', '150%', '200%']) {
    for (const engine of [aurora, chromium]) {
      const measured = engine.stretch[value];
      if (!measured.supports || measured.accessor !== value || measured.getPropertyValue !== value) {
        throw new Error(`numeric font-stretch ${value} must stay ${value}: ${JSON.stringify(measured)}`);
      }
    }
  }
  const expectedLineHeight = {
    normal: 'normal', unitless: '30px', absoluteLength: '30px', relativeEm: '40px',
    relativeRem: '32px', percentage: '30px', numberCalc: '30px', lengthCalc: '20px',
  };
  for (const [id, expected] of Object.entries(expectedLineHeight)) {
    for (const engine of [aurora, chromium]) {
      const measured = engine.lineHeight[id];
      if (!measured.supports || measured.accessor !== expected || measured.getPropertyValue !== expected) {
        throw new Error(`line-height ${id} must resolve to ${expected}: ${JSON.stringify(measured)}`);
      }
    }
  }
  const expectedInherited = {
    unitless: ['30px', '15px'], absoluteLength: ['30px', '30px'], relativeEm: ['40px', '40px'],
    percentage: ['30px', '30px'], numberCalc: ['30px', '15px'], lengthCalc: ['30px', '30px'],
    normal: ['normal', 'normal'], explicitInherit: ['40px', '40px'], explicitInitial: ['40px', 'normal'],
  };
  for (const [id, [parentExpected, childExpected]] of Object.entries(expectedInherited)) {
    for (const engine of [aurora, chromium]) {
      for (const [where, expected] of [['parent', parentExpected], ['child', childExpected]]) {
        const measured = engine.inheritance[id][where];
        if (measured.accessor !== expected || measured.getPropertyValue !== expected) {
          throw new Error(`${id} ${where} line-height must resolve to ${expected}: ${JSON.stringify(measured)}`);
        }
      }
    }
  }
  for (const [engineName, engine] of [['Aurora', aurora], ['Chromium', chromium]]) {
    const dynamicUnitless = engine.dynamicUnitless;
    const dynamicLength = engine.dynamicLength;
    for (const [sample, expected] of [
      [engine.interactions.shorthandThenLonghand.stretch, '75%'],
      [engine.interactions.afterShorthandRewrite.stretch, '125%'],
      [engine.noRenderedBox.stretch, '75%'],
    ]) {
      if (sample.accessor !== expected || sample.getPropertyValue !== expected) {
        throw new Error(`${engineName} font-stretch expected ${expected}: ${JSON.stringify(sample)}`);
      }
    }
    for (const [sample, expected] of [
      [dynamicUnitless.before, '15px'], [dynamicUnitless.afterChildFontSizeChange, '18px'],
      [dynamicUnitless.afterParentFontSizeChange, '18px'], [dynamicLength.before, '40px'],
      [dynamicLength.afterParentFontSizeChange, '60px'], [dynamicLength.afterChildFontSizeChange, '60px'],
      [engine.interactions.shorthandThenLonghand.lineHeight, '40px'],
      [engine.interactions.afterShorthandRewrite.lineHeight, '25px'],
      [engine.noRenderedBox.lineHeight, '30px'],
    ]) {
      if (sample.accessor !== expected || sample.getPropertyValue !== expected) {
        throw new Error(`${engineName} line-height expected ${expected}: ${JSON.stringify(sample)}`);
      }
    }
  }
  console.log('CSS_FONT_COMPUTED_VALUES=' + JSON.stringify({ aurora, chromium }));
  console.log('PASS CSS font computed/resolved production-path assertions');
  console.log('MEASURED CSS font computed/resolved values: 18 stretch, 8 line-height, 9 inheritance, dynamic changes, shorthand, no-box');
} finally {
  await browser.close();
}
