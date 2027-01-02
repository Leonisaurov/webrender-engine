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
    if (id === '__cascade') continue;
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
  if (selected.includes('__cascade')) {
    const make = cssText => {
      const element = document.createElement('div');
      element.style.cssText = cssText;
      document.body.appendChild(element);
      return element;
    };
    const orders = {};
    for (const [id, property, first, second] of [
      ['overflowLonghandAfter', 'overflow', 'overflow:hidden', 'overflow-x:scroll'],
      ['overflowShorthandAfter', 'overflow', 'overflow-x:scroll', 'overflow:hidden'],
      ['flexLonghandAfter', 'flex', 'flex:2 3 10px', 'flex-basis:25%'],
      ['flexShorthandAfter', 'flex', 'flex-basis:25%', 'flex:2 3 10px'],
      ['columnsLonghandAfter', 'columns', 'columns:2 20px', 'column-height:80px;column-wrap:wrap'],
      ['columnsShorthandAfter', 'columns', 'column-height:80px;column-wrap:wrap', 'columns:2 20px'],
    ]) {
      const element = make(`${first};${second}`);
      orders[id] = snapshot(element, groups[property === 'overflow' ? 'overflow' : property === 'flex' ? 'flex' : 'columns'], property);
      element.remove();
    }
    const important = make('flex:1 2 30px!important;flex:3 4 40px');
    orders.flexPriority = snapshot(important, groups.flex, 'flex');
    important.remove();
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
const groups = [...Array.from({ length: Math.ceil(ids.length / 4) }, (_, index) => ids.slice(index * 4, index * 4 + 4)), ['__cascade']];
const measureSource = measureLayoutShorthands.toString();

try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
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
      Object.assign(merged.result, part.result);
    }
    return merged;
  }, { groups, measureSource });
  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  const chromium = await chromiumPage.evaluate(({ groups, measureSource }) => {
    const merged = { cases: {}, result: {} };
    for (const group of groups) {
      const part = (0, eval)(`(${measureSource})(${JSON.stringify(group)})`);
      Object.assign(merged.cases, part.cases);
      Object.assign(merged.result, part.result);
    }
    return merged;
  }, { groups, measureSource });
  if (Object.keys(aurora.cases).length !== ids.length || Object.keys(chromium.cases).length !== ids.length ||
      Object.keys(aurora.result).length !== ids.length + 1 || Object.keys(chromium.result).length !== ids.length + 1) {
    throw new Error(`Incomplete paired CSS layout shorthand baseline: Aurora ${Object.keys(aurora.cases).length}/${Object.keys(aurora.result).length}, Chromium ${Object.keys(chromium.cases).length}/${Object.keys(chromium.result).length}`);
  }
  console.log('CSS_LAYOUT_SHORTHAND_MEASUREMENT=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS layout shorthands: ${ids.length} paired declaration cases plus 7 cascade/CSSOM controls`);
} finally { await browser.close(); }
