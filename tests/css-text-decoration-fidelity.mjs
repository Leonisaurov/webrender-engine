import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureTextDecoration(selectedInputs) {
  const inputs = {
    reordered: 'wavy 3px rebeccapurple underline overline',
    combinedLines: 'underline overline line-through',
    duplicateLine: 'underline underline 2px solid red',
    noneWithLine: 'none underline red',
    duplicateStyle: 'underline solid wavy red',
    duplicateColor: 'underline red blue',
    duplicateThickness: 'underline 2px 3px',
    invalidColor: 'underline not-a-color',
    negativeThickness: 'underline -2px',
    invalidLengthDimension: 'underline calc(1deg + 2deg)',
    validThicknessCalc: 'underline calc(1px + 2px)',
    percentageThickness: 'underline 10%',
    cssWide: 'initial',
  };
  const properties = ['text-decoration', 'text-decoration-line', 'text-decoration-style',
    'text-decoration-color', 'text-decoration-thickness', 'text-underline-offset'];
  const accessors = ['textDecoration', 'textDecorationLine', 'textDecorationStyle',
    'textDecorationColor', 'textDecorationThickness', 'textUnderlineOffset'];
  const read = element => {
    const computed = getComputedStyle(element);
    return {
      cssText: element.style.cssText,
      declared: Object.fromEntries(properties.map(property => [property, element.style.getPropertyValue(property)])),
      computedColor: computed.getPropertyValue('color'),
      declaredAccessors: Object.fromEntries(properties.map((property, index) => [property,
        String(element.style[accessors[index]] ?? '')])),
      computed: Object.fromEntries(properties.map(property => [property, computed.getPropertyValue(property)])),
      computedAccessors: Object.fromEntries(properties.map((property, index) => [property,
        String(computed[accessors[index]] ?? '')])),
      supports: Object.fromEntries(properties.slice(0, 5).map(property => [property,
        CSS.supports(property, element.style.getPropertyValue(property) || 'initial')])),
    };
  };
  const direct = {};
  for (const [id, input] of Object.entries(inputs).filter(([id]) => selectedInputs.includes(id))) {
    const element = document.createElement('span');
    element.style.cssText = 'text-decoration-line:overline;text-decoration-style:dotted;text-decoration-color:green;text-decoration-thickness:4px;text-underline-offset:7px';
    document.body.appendChild(element);
    const before = read(element);
    const accepted = element.style.setProperty('text-decoration', input);
    direct[id] = { input, accepted, supportsInput: CSS.supports('text-decoration', input), before, after: read(element) };
    element.remove();
  }

  if (!selectedInputs.includes('__extras')) return { inputs, direct };

  const order = document.createElement('span');
  order.style.cssText = 'text-decoration:underline wavy red 2px;text-decoration-style:double;text-decoration-thickness:5px';
  document.body.appendChild(order);
  const longhandAfter = read(order);
  order.style.cssText = 'text-decoration-style:double;text-decoration-thickness:5px;text-decoration:underline wavy red 2px';
  const shorthandAfter = read(order);
  order.remove();

  const important = document.createElement('span');
  important.style.cssText = 'text-decoration:underline solid red 2px !important;text-decoration:overline wavy blue 3px';
  document.body.appendChild(important);
  const priority = { style: important.style.getPropertyPriority('text-decoration'), read: read(important) };
  const removed = important.style.removeProperty('text-decoration');
  priority.removed = removed;
  priority.afterRemoval = read(important);
  important.remove();

  const parent = document.createElement('span');
  parent.style.cssText = 'color:rgb(1, 2, 3);text-decoration-line:underline;text-decoration-color:currentColor;text-decoration-thickness:2px;text-underline-offset:9px';
  const child = document.createElement('span');
  child.style.cssText = 'text-decoration:overline wavy currentColor 1em';
  parent.appendChild(child);
  document.body.appendChild(parent);
  const inherited = read(child);
  const reset = document.createElement('span');
  reset.style.cssText = 'text-decoration:overline double blue 3px;text-underline-offset:12px;text-decoration:initial';
  parent.appendChild(reset);
  const resetValues = read(reset);
  parent.remove();

  const cssTextRecovery = document.createElement('span');
  cssTextRecovery.style.cssText = 'text-decoration:overline solid green 4px;text-decoration:underline not-a-color';
  document.body.appendChild(cssTextRecovery);
  const cssTextRecoveryResult = read(cssTextRecovery);
  cssTextRecovery.remove();

  const variable = document.createElement('span');
  variable.style.cssText = '--deco:underline wavy purple 2px;text-decoration:var(--deco)';
  document.body.appendChild(variable);
  const variableResult = { supportsInput: CSS.supports('text-decoration', 'var(--deco)'), read: read(variable) };
  variable.style.cssText = 'text-decoration:var(--missing, overline dotted teal 3px)';
  variableResult.fallback = read(variable);
  variable.style.cssText = '--deco:underline not-a-color;text-decoration:underline solid green 4px;text-decoration:var(--deco)';
  variableResult.invalidAtComputedTime = read(variable);
  variable.remove();

  const sheetHost = document.querySelector('.deco-sheet');
  const stylesheet = read(sheetHost);

  const visual = document.createElement('a');
  visual.textContent = 'Decorated link';
  visual.style.cssText = 'display:inline-block;color:rgb(4, 5, 6);text-decoration:underline wavy currentColor 2px';
  document.body.appendChild(visual);
  const linkControl = { computed: read(visual), rect: (() => { const r = visual.getBoundingClientRect(); return { width: r.width, height: r.height }; })() };
  visual.remove();
  return { inputs, direct, order: { longhandAfter, shorthandAfter }, priority, inherited, resetValues,
    variableResult, cssTextRecovery: cssTextRecoveryResult, stylesheet, linkControl };
}

const inputIds = ['reordered', 'combinedLines', 'duplicateLine', 'noneWithLine', 'duplicateStyle',
  'duplicateColor', 'duplicateThickness', 'invalidColor', 'negativeThickness',
  'invalidLengthDimension', 'validThicknessCalc', 'percentageThickness', 'cssWide'];
const inputGroups = [inputIds.slice(0, 3), inputIds.slice(3, 6), inputIds.slice(6, 9),
  inputIds.slice(9, 12), [inputIds[12]], ['__extras']];
const propertyNames = ['text-decoration', 'text-decoration-line', 'text-decoration-style',
  'text-decoration-color', 'text-decoration-thickness', 'text-underline-offset'];
const measureSource = measureTextDecoration.toString();
try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await auroraPage.evaluate(() => {
    const engine = window.__ENGINE__;
    const target = engine.document.createElement('div');
    target.className = 'deco-sheet';
    engine.document.body.appendChild(target);
    engine.styleSheets.push(window.__auroraParseCSS('.deco-sheet { text-decoration: underline solid red 2px; text-decoration: underline not-a-color; }'));
    engine.invalidate('style');
    engine.computeAllStyles();
  });
  const aurora = await auroraPage.evaluate(({ groups, measureSource }) => {
    const engine = window.__ENGINE__;
    const merged = { inputs: {}, direct: {} };
    for (const group of groups) {
      const script = `(${measureSource})(${JSON.stringify(group)})`;
      const result = engine.scriptRuntime.evalScript(`JSON.stringify((()=>{try{return ${script}}catch(error){return {__guestError:String(error)}}})())`);
      if (typeof result !== 'string') throw new Error(`Aurora guest returned no JSON for ${group.join(',')}`);
      const part = JSON.parse(result);
      if (part.__guestError) throw new Error(`Aurora guest failed for ${group.join(',')}: ${part.__guestError}`);
      Object.assign(merged.inputs, part.inputs);
      Object.assign(merged.direct, part.direct);
      for (const key of ['order', 'priority', 'inherited', 'resetValues', 'variableResult', 'cssTextRecovery', 'stylesheet', 'linkControl']) {
        if (part[key] !== undefined) merged[key] = part[key];
      }
    }
    return merged;
  }, { groups: inputGroups, measureSource });
  if (aurora?.__guestError) throw new Error(`Aurora guest failed: ${aurora.__guestError}`);
  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  await chromiumPage.evaluate(() => {
    const target = document.createElement('div');
    target.className = 'deco-sheet';
    document.body.appendChild(target);
    const style = document.createElement('style');
    style.textContent = '.deco-sheet { text-decoration: underline solid red 2px; text-decoration: underline not-a-color; }';
    document.head.appendChild(style);
  });
  const chromium = { inputs: {}, direct: {} };
  for (const group of inputGroups) {
    const source = `(${measureSource})(${JSON.stringify(group)})`;
    const part = await chromiumPage.evaluate(source);
    Object.assign(chromium.inputs, part.inputs);
    Object.assign(chromium.direct, part.direct);
    for (const key of ['order', 'priority', 'inherited', 'resetValues', 'variableResult', 'cssTextRecovery', 'stylesheet', 'linkControl']) {
      if (part[key] !== undefined) chromium[key] = part[key];
    }
  }
  if (Object.keys(aurora.direct ?? {}).length !== Object.keys(chromium.direct ?? {}).length) throw new Error('Incomplete paired text-decoration measurements');
  console.log('CSS_TEXT_DECORATION_MEASUREMENT=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS text-decoration: ${Object.keys(aurora.direct).length} paired input cases`);
  if (process.env.CSS_DECORATION_ASSERT === '1') {
    const invalid = ['duplicateLine', 'noneWithLine', 'duplicateStyle', 'duplicateColor', 'duplicateThickness', 'invalidColor', 'invalidLengthDimension'];
    for (const side of [aurora, chromium]) {
      for (const id of invalid) {
        assert.equal(side.direct[id].supportsInput, false, `${id} rejected by CSS.supports`);
        assert.equal(side.direct[id].after.cssText, side.direct[id].before.cssText, `${id} does not replace the prior inline declaration`);
        for (const property of propertyNames.slice(1)) {
          assert.equal(side.direct[id].after.computed[property], side.direct[id].before.computed[property], `${id} preserves ${property}`);
        }
      }
      assert.equal(side.direct.negativeThickness.supportsInput, true, 'signed length-percentage thickness is supported by the pinned grammar');
      assert.equal(side.direct.negativeThickness.after.computed['text-decoration-thickness'], '-2px');
      assert.equal(side.direct.reordered.after.computed['text-decoration-line'], 'underline overline');
      assert.equal(side.direct.reordered.after.declared['text-decoration-line'], 'underline overline');
      assert.equal(side.direct.reordered.after.computed['text-decoration-style'], 'wavy');
      assert.equal(side.direct.reordered.after.computed['text-decoration-thickness'], '3px');
      assert.equal(side.direct.reordered.after.declaredAccessors['text-decoration-line'], 'underline overline');
      assert.equal(side.direct.validThicknessCalc.after.computed['text-decoration-thickness'], '3px');
      assert.equal(side.direct.percentageThickness.after.computed['text-decoration-thickness'], '10%');
      assert.equal(side.direct.cssWide.after.computed['text-decoration-line'], 'none');
      assert.equal(side.direct.cssWide.after.computed['text-decoration-color'], side.direct.cssWide.after.computedColor);
      assert.equal(side.direct.cssWide.after.computed['text-decoration'], 'none');
      assert.equal(side.direct.cssWide.after.computed['text-underline-offset'], '7px');
      assert.equal(side.priority.style, 'important');
      assert.equal(side.priority.read.computed['text-decoration-line'], 'underline');
      assert.equal(side.priority.read.computed['text-decoration-style'], 'solid');
      assert.equal(side.priority.afterRemoval.computed['text-decoration-line'], 'none');
      assert.equal(side.variableResult.read.computed['text-decoration-line'], 'underline');
      assert.equal(side.variableResult.fallback.computed['text-decoration-line'], 'overline');
      assert.equal(side.variableResult.fallback.computed['text-decoration-thickness'], '3px');
      assert.equal(side.variableResult.invalidAtComputedTime.computed['text-decoration-line'], 'none');
      assert.equal(side.variableResult.invalidAtComputedTime.computed['text-decoration-thickness'], 'auto');
      assert.equal(side.cssTextRecovery.computed['text-decoration-line'], 'overline');
      assert.equal(side.cssTextRecovery.computed['text-decoration-thickness'], '4px');
      assert.equal(side.stylesheet.computed['text-decoration-line'], 'underline');
      assert.equal(side.stylesheet.computed['text-decoration-thickness'], '2px');
      assert.equal(side.order.longhandAfter.computed['text-decoration-style'], 'double');
      assert.equal(side.order.longhandAfter.computed['text-decoration-thickness'], '5px');
      assert.equal(side.order.shorthandAfter.computed['text-decoration-style'], 'wavy');
      assert.equal(side.order.shorthandAfter.computed['text-decoration-thickness'], '2px');
      assert.equal(side.inherited.computed['text-decoration-thickness'], '16px');
      assert.equal(side.inherited.computedAccessors['text-decoration-thickness'], '16px');
      assert.equal(side.inherited.computed['text-underline-offset'], '9px');
      assert.equal(side.linkControl.computed.computed['text-decoration-color'], 'rgb(4, 5, 6)');
      assert.ok(side.linkControl.rect.width > 0);
      assert.equal(side.linkControl.computed.computed['text-decoration'], side.linkControl.computed.computedAccessors['text-decoration']);
    }
    console.log('PASS CSS text-decoration grammar, atomic recovery, reset, cascade, variables, and CSSOM assertions');
  }
} finally { await browser.close(); }
