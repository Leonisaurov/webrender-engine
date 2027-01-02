import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureLayoutShorthands(selected) {
  const cases = {
    overflowSingle: ['overflow', 'hidden'],
    overflowPair: ['overflow', 'auto clip'],
    overflowExtra: ['overflow', 'hidden auto scroll'],
    overflowCrossVisibleAuto: ['overflow', 'visible auto'],
    overflowCrossClipHidden: ['overflow', 'clip hidden'],
    overflowXOnly: ['overflow-x', 'scroll'],
    overflowVar: ['overflow', 'var(--ov)'],
    flexOneNumber: ['flex', '2'],
    flexTwoNumbers: ['flex', '2 3'],
    flexBasisOnly: ['flex', '12px'],
    flexGrowBasis: ['flex', '2 12px'],
    flexPercentBasis: ['flex', '1 25%'],
    flexZero: ['flex', '0'],
    flexNegative: ['flex', '-1 1 10px'],
    flexDuplicateBasis: ['flex', '1 2 3px 4px'],
    flexNone: ['flex', 'none'],
    flexAuto: ['flex', 'auto'],
    flexVar: ['flex', 'var(--fx)'],
    flexFlowNormalOrder: ['flex-flow', 'column wrap'],
    flexFlowReordered: ['flex-flow', 'wrap row-reverse'],
    flexFlowDuplicate: ['flex-flow', 'row column wrap'],
    flexFlowInvalid: ['flex-flow', 'row sideways'],
    flexFlowVar: ['flex-flow', 'var(--ff)'],
    columnsPair: ['columns', '2 24px'],
    columnsCountOnly: ['columns', '3'],
    columnsWidthOnly: ['columns', '18px'],
    columnsAuto: ['columns', 'auto'],
    columnsDuplicateCount: ['columns', '2 3'],
    columnsDuplicateWidth: ['columns', '10px 20px'],
    columnsVar: ['columns', 'var(--cols)'],
  };
  const groups = {
    overflow: ['overflow-x', 'overflow-y'],
    flex: ['flex-grow', 'flex-shrink', 'flex-basis'],
    'flex-flow': ['flex-direction', 'flex-wrap'],
    columns: ['column-width', 'column-count', 'column-height', 'column-wrap'],
  };
  const seed = 'overflow-x:scroll;overflow-y:hidden;flex-grow:4;flex-shrink:5;flex-basis:8px;' +
    'flex-direction:row-reverse;flex-wrap:wrap;column-width:44px;column-count:4;' +
    'column-height:120px;column-wrap:nowrap;--ov:visible auto;--fx:3 2 20%;--ff:row wrap;--cols:2 32px';
  const snapshot = (element, constituents, shorthand) => {
    const computed = getComputedStyle(element);
    const declared = Object.fromEntries(constituents.map(name => [name, element.style.getPropertyValue(name)]));
    const resolved = Object.fromEntries(constituents.map(name => [name, computed.getPropertyValue(name)]));
    const accessors = Object.fromEntries(constituents.map(name => {
      const camel = name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      return [name, String(element.style[camel] ?? '')];
    }));
    return { cssText: element.style.cssText, declared, computed: resolved, accessors,
      shorthand: element.style.getPropertyValue(shorthand), priority: element.style.getPropertyPriority(shorthand) };
  };
  const result = {};
  for (const id of selected) {
    if (id.startsWith('__cascade-')) continue;
    const [property, value] = cases[id];
    const constituents = property === 'overflow-x' || property === 'overflow-y'
      ? [property] : groups[property];
    const element = document.createElement('div');
    element.style.cssText = seed;
    document.body.appendChild(element);
    const before = snapshot(element, constituents, property);
    const supports = CSS.supports(property, value);
    element.style.setProperty(property, value);
    const after = snapshot(element, constituents, property);
    const removed = element.style.removeProperty(property);
    const afterRemove = snapshot(element, constituents, property);
    result[id] = { property, value, supports, before, after, removed, afterRemove };
    element.remove();
  }
  if (selected.some(id => id.startsWith('__cascade-'))) {
    const make = cssText => {
      const element = document.createElement('div');
      element.style.cssText = cssText;
      document.body.appendChild(element);
      return element;
    };
    const orders = {};
    if (selected.some(id => id.startsWith('__cascade-order-'))) for (const [index, [id, property, first, second]] of [
      ['overflowLonghandAfter', 'overflow', 'overflow:hidden', 'overflow-x:scroll'],
      ['overflowShorthandAfter', 'overflow', 'overflow-x:scroll', 'overflow:hidden'],
      ['flexLonghandAfter', 'flex', 'flex:2 3 10px', 'flex-basis:25%'],
      ['flexShorthandAfter', 'flex', 'flex-basis:25%', 'flex:2 3 10px'],
      ['columnsLonghandAfter', 'columns', 'columns:2 20px', 'column-height:80px;column-wrap:wrap'],
      ['columnsShorthandAfter', 'columns', 'column-height:80px;column-wrap:wrap', 'columns:2 20px'],
    ].entries()) {
      if (!selected.includes(`__cascade-order-${index}`)) continue;
      const element = make(`${first};${second}`);
      orders[id] = snapshot(element, groups[property === 'overflow' ? 'overflow' : property === 'flex' ? 'flex' : 'columns'], property);
      element.remove();
    }
    if (selected.includes('__cascade-priority')) {
    const important = make('flex:1 2 30px!important;flex:3 4 40px');
    orders.flexPriority = snapshot(important, groups.flex, 'flex');
    important.remove();
    const columnsImportant = make('columns:2 20px!important;columns:3 30px');
    orders.columnsPriority = snapshot(columnsImportant, groups.columns, 'columns');
    columnsImportant.remove();
    }
    if (selected.includes('__cascade-remove')) {
    const priorityWrite = make(seed);
    priorityWrite.style.setProperty('overflow', 'hidden', 'important');
    const importantWrite = snapshot(priorityWrite, groups.overflow, 'overflow');
    priorityWrite.style.setProperty('overflow-x', 'scroll');
    const mixedPriority = snapshot(priorityWrite, groups.overflow, 'overflow');
    const removedLonghand = priorityWrite.style.removeProperty('overflow-x');
    orders.priorityWrite = { importantWrite, mixedPriority, removedLonghand,
      afterRemoval: snapshot(priorityWrite, groups.overflow, 'overflow') };
    priorityWrite.remove();
    }
    if (selected.includes('__cascade-css-text')) {
    const cssTextRecovery = make('');
    cssTextRecovery.style.cssText = 'overflow:clip;overflow:hidden auto scroll;flex:2 3;flex:-1 1 5px';
    orders.cssTextRecovery = {
      overflow: snapshot(cssTextRecovery, groups.overflow, 'overflow'),
      flex: snapshot(cssTextRecovery, groups.flex, 'flex'),
    };
    cssTextRecovery.remove();
    }
    if (selected.includes('__cascade-wide')) {
    const wideKeywords = {};
    for (const [property, keyword] of [['overflow', 'initial'], ['flex', 'unset'],
      ['flex-flow', 'initial'], ['columns', 'initial']]) {
      const element = make(seed);
      element.style.setProperty(property, keyword);
      wideKeywords[property] = { keyword, supports: CSS.supports(property, keyword),
        value: snapshot(element, groups[property], property) };
      element.remove();
    }
    orders.wideKeywords = wideKeywords;
    }
    if (selected.includes('__cascade-invalid-vars')) {
    const invalidVariables = {};
    for (const property of ['overflow', 'flex', 'flex-flow', 'columns']) {
      const element = make(seed);
      const value = 'var(--layout-missing)';
      element.style.setProperty(property, value);
      invalidVariables[property] = { value, supports: CSS.supports(property, value),
        valueAfter: snapshot(element, groups[property], property) };
      element.remove();
    }
    orders.invalidVariables = invalidVariables;
    }
    if (selected.includes('__cascade-stylesheet')) {
      const stylesheetElement = document.querySelector('.layout-shorthand-sheet');
      orders.stylesheet = Object.fromEntries(['overflow', 'flex', 'flex-flow', 'columns'].map(property =>
        [property, snapshot(stylesheetElement, groups[property], property)]));
    }
    result.__cascade = orders;
  }
  return { cases, result };
}

const ids = Object.keys({
  overflowSingle: 1, overflowPair: 1, overflowExtra: 1, overflowCrossVisibleAuto: 1,
  overflowCrossClipHidden: 1, overflowXOnly: 1, overflowVar: 1, flexOneNumber: 1,
  flexTwoNumbers: 1, flexBasisOnly: 1, flexGrowBasis: 1, flexPercentBasis: 1, flexZero: 1,
  flexNegative: 1, flexDuplicateBasis: 1, flexNone: 1, flexAuto: 1, flexVar: 1,
  flexFlowNormalOrder: 1, flexFlowReordered: 1, flexFlowDuplicate: 1, flexFlowInvalid: 1,
  flexFlowVar: 1, columnsPair: 1, columnsCountOnly: 1, columnsWidthOnly: 1, columnsAuto: 1,
  columnsDuplicateCount: 1, columnsDuplicateWidth: 1, columnsVar: 1,
});
const groups = [...Array.from({ length: Math.ceil(ids.length / 4) }, (_, index) => ids.slice(index * 4, index * 4 + 4)),
  ...Array.from({ length: 6 }, (_, index) => [`__cascade-order-${index}`]),
  ['__cascade-priority'], ['__cascade-remove'], ['__cascade-css-text'], ['__cascade-wide'],
  ['__cascade-invalid-vars'], ['__cascade-stylesheet']];
const measureSource = measureLayoutShorthands.toString();

try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await auroraPage.evaluate(() => {
    const engine = window.__ENGINE__;
    const element = engine.document.createElement('div');
    element.className = 'layout-shorthand-sheet';
    engine.document.body.appendChild(element);
    engine.styleSheets.push(window.__auroraParseCSS(
      '.layout-shorthand-sheet { overflow: visible auto; flex: 2 3; flex-flow: wrap column; columns: 2 24px; }',
    ));
    engine.invalidate('style');
    engine.computeAllStyles();
  });
  const aurora = await auroraPage.evaluate(({ groups, measureSource }) => {
    const merged = { cases: {}, result: {} };
    for (const group of groups) {
      const script = `(${measureSource})(${JSON.stringify(group)})`;
      const encoded = window.__ENGINE__.scriptRuntime.evalScript(
        `JSON.stringify((()=>{try{return ${script}}catch(error){return {__guestError:String(error)}}})())`,
      );
      if (typeof encoded !== 'string') throw new Error(`Aurora guest returned no JSON for ${group.join(',')}`);
      const part = JSON.parse(encoded);
      if (part.__guestError) throw new Error(`Aurora guest failed for ${group.join(',')}: ${part.__guestError}`);
      Object.assign(merged.cases, part.cases);
      const cascade = part.result.__cascade ? { ...merged.result.__cascade, ...part.result.__cascade } : merged.result.__cascade;
      Object.assign(merged.result, part.result);
      if (cascade) merged.result.__cascade = cascade;
    }
    return merged;
  }, { groups, measureSource });
  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  await chromiumPage.addStyleTag({ content:
    '.layout-shorthand-sheet { overflow: visible auto; flex: 2 3; flex-flow: wrap column; columns: 2 24px; }',
  });
  await chromiumPage.evaluate(() => {
    const element = document.createElement('div');
    element.className = 'layout-shorthand-sheet';
    document.body.appendChild(element);
  });
  const chromium = await chromiumPage.evaluate(({ groups, measureSource }) => {
    const merged = { cases: {}, result: {} };
    for (const group of groups) {
      const part = (0, eval)(`(${measureSource})(${JSON.stringify(group)})`);
      Object.assign(merged.cases, part.cases);
      const cascade = part.result.__cascade ? { ...merged.result.__cascade, ...part.result.__cascade } : merged.result.__cascade;
      Object.assign(merged.result, part.result);
      if (cascade) merged.result.__cascade = cascade;
    }
    return merged;
  }, { groups, measureSource });
  if (Object.keys(aurora.cases).length !== ids.length || Object.keys(chromium.cases).length !== ids.length ||
      Object.keys(aurora.result).length !== ids.length + 1 || Object.keys(chromium.result).length !== ids.length + 1) {
    throw new Error(`Incomplete paired CSS layout shorthand baseline: Aurora ${Object.keys(aurora.cases).length}/${Object.keys(aurora.result).length}, Chromium ${Object.keys(chromium.cases).length}/${Object.keys(chromium.result).length}`);
  }
  console.log('CSS_LAYOUT_SHORTHAND_MEASUREMENT=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS layout shorthands: ${ids.length} paired declaration cases plus 13 cascade/CSSOM controls`);
  if (process.env.CSS_LAYOUT_SHORTHAND_ASSERT === '1') {
    const invalid = ['overflowExtra', 'flexNegative', 'flexDuplicateBasis', 'flexFlowDuplicate',
      'flexFlowInvalid', 'columnsDuplicateCount', 'columnsDuplicateWidth'];
    for (const [side, baseline] of [[aurora, 'aurora'], [chromium, 'chromium']]) {
      for (const id of invalid) {
        assert.equal(side.result[id].supports, false, `${id} is rejected by CSS.supports`);
        assert.equal(side.result[id].after.cssText, side.result[id].before.cssText, `${id} preserves previous declarations`);
        assert.deepEqual(side.result[id].after.computed, side.result[id].before.computed, `${id} preserves computed constituents`);
      }
      assert.equal(side.result.flexOneNumber.after.computed['flex-basis'], baseline === 'aurora' ? '0px' : '0%');
      assert.equal(side.result.flexTwoNumbers.after.computed['flex-basis'], baseline === 'aurora' ? '0px' : '0%');
      assert.equal(side.result.flexBasisOnly.after.computed['flex-grow'], '1');
      assert.equal(side.result.flexBasisOnly.after.computed['flex-shrink'], '1');
      assert.equal(side.result.flexNone.after.computed['flex-shrink'], '0');
      assert.equal(side.result.flexAuto.after.computed['flex-grow'], '1');
      assert.equal(side.result.overflowCrossVisibleAuto.after.computed['overflow-x'], 'auto');
      assert.equal(side.result.columnsPair.after.computed['column-height'], 'auto');
      assert.equal(side.result.columnsPair.after.computed['column-wrap'], 'auto');
      assert.equal(side.result.columnsVar.supports, true);
      assert.equal(side.result.__cascade.overflowLonghandAfter.shorthand, 'scroll hidden');
      assert.equal(side.result.__cascade.flexLonghandAfter.shorthand, '2 3 25%');
      assert.equal(side.result.__cascade.flexPriority.priority, 'important');
      assert.equal(side.result.__cascade.flexPriority.computed['flex-grow'], '1');
      assert.equal(side.result.__cascade.columnsPriority.priority, 'important');
      assert.equal(side.result.__cascade.columnsPriority.computed['column-count'], '2');
      assert.equal(side.result.__cascade.priorityWrite.importantWrite.priority, 'important');
      assert.equal(side.result.__cascade.priorityWrite.mixedPriority.priority, '');
      assert.equal(side.result.__cascade.priorityWrite.removedLonghand, 'scroll');
      assert.equal(side.result.__cascade.priorityWrite.afterRemoval.computed['overflow-y'], 'hidden');
      assert.equal(side.result.__cascade.cssTextRecovery.overflow.computed['overflow-x'], 'clip');
      assert.equal(side.result.__cascade.cssTextRecovery.flex.computed['flex-grow'], '2');
      assert.equal(side.result.__cascade.cssTextRecovery.flex.computed['flex-basis'], baseline === 'aurora' ? '0px' : '0%');
      assert.equal(side.result.__cascade.columnsShorthandAfter.computed['column-height'], 'auto');
      assert.equal(side.result.__cascade.columnsShorthandAfter.computed['column-wrap'], 'auto');
      for (const property of ['overflow', 'flex', 'flex-flow', 'columns']) {
        assert.equal(side.result.__cascade.wideKeywords[property].supports, true);
        assert.equal(side.result.__cascade.invalidVariables[property].supports, true);
      }
      assert.equal(side.result.__cascade.invalidVariables.overflow.valueAfter.computed['overflow-x'], 'visible');
      assert.equal(side.result.__cascade.invalidVariables.flex.valueAfter.computed['flex-grow'], '0');
      assert.equal(side.result.__cascade.invalidVariables['flex-flow'].valueAfter.computed['flex-direction'], 'row');
      assert.equal(side.result.__cascade.invalidVariables.columns.valueAfter.computed['column-wrap'], 'auto');
      assert.equal(side.result.__cascade.stylesheet.overflow.computed['overflow-x'], 'auto');
      assert.equal(side.result.__cascade.stylesheet.flex.computed['flex-grow'], '2');
      assert.equal(side.result.__cascade.stylesheet['flex-flow'].computed['flex-direction'], 'column');
      assert.equal(side.result.__cascade.stylesheet.columns.computed['column-count'], '2');
    }
    assert.equal(aurora.result.__cascade.columnsLonghandAfter.shorthand, '');
    console.log('PASS CSS overflow, flex, flex-flow, and columns shorthand validation, cascade, reset, variables, and CSSOM assertions');
  }
} finally { await browser.close(); }
