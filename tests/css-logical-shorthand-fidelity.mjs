import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureLogical(selected) {
  const cases = {
    marginBlockOne: ['margin-block', '7px'], marginBlockTwo: ['margin-block', '7px 11px'],
    marginInlineCalc: ['margin-inline', 'calc(2px + 3px) calc(4px + 5px)'],
    marginInlineExtra: ['margin-inline', '1px 2px 3px'], marginNegative: ['margin-block', '-3px 4%'],
    paddingBlockOne: ['padding-block', '6px'], paddingInlineCalc: ['padding-inline', 'calc(1px + 2px) 4%'],
    paddingNegative: ['padding-inline', '-1px'], paddingExtra: ['padding-block', '1px 2px 3px'],
    insetBlockAuto: ['inset-block', 'auto 12px'], insetInlineCalc: ['inset-inline', 'calc(1px + 2px) 5%'],
    insetExtra: ['inset-block', '1px 2px 3px'],
    borderBlockOrder: ['border-block', 'red 2px solid'], borderInlineOrder: ['border-inline', 'dashed 3px blue'],
    borderBlockStart: ['border-block-start', '2px dotted red'], borderInlineEnd: ['border-inline-end', 'green solid'],
    borderBlockWidthPair: ['border-block-width', '2px 4px'], borderInlineStylePair: ['border-inline-style', 'solid dashed'],
    borderBlockColorPair: ['border-block-color', 'red blue'], borderWidthInvalid: ['border-inline-width', '2px 3px 4px'],
    borderStyleInvalid: ['border-block-style', 'solid dotted dashed'], borderDuplicate: ['border-inline', 'solid dashed'],
    borderBadColor: ['border-block-start', '2px solid not-a-color-value'],
    borderBadCalc: ['border-inline-width', 'calc(2px + 3%)'], borderCssWide: ['border-block', 'initial'],
    scrollMarginBlock: ['scroll-margin-block', '4px 9px'], scrollPaddingInline: ['scroll-padding-inline', 'auto 5px'],
    scrollMarginCalc: ['scroll-margin-inline', 'calc(1px + 2px) 6%'], scrollPaddingNegative: ['scroll-padding-block', '-2px'],
    marginVarValid: ['margin-inline', 'var(--m)'], paddingVarInvalid: ['padding-block', 'var(--missing)'],
    borderVarValid: ['border-block', 'var(--b)'], insetWide: ['inset-inline', 'unset'],
    logicalBoxRecovery: ['padding-inline', '-3px 5px'], borderColorOne: ['border-inline-color', 'rebeccapurple'],
    borderWidthKeyword: ['border-block-width', 'thin thick'], marginZero: ['margin-inline', '0'],
    paddingPercent: ['padding-block', '2% 3%'], insetNegative: ['inset-inline', '-4px 8px'],
    borderSideWide: ['border-inline-start', 'revert-layer'], borderWidthCalc: ['border-inline-width', 'calc(1px + 2px)'],
    cascadeLtr: ['__cascade','writing-mode:horizontal-tb;direction:ltr;margin-left:3px;margin-inline-start:7px'],
    cascadeRtl: ['__cascade','writing-mode:horizontal-tb;direction:rtl;margin-right:3px;margin-inline-start:7px'],
    cascadeVertical: ['__cascade','writing-mode:vertical-rl;direction:ltr;margin-top:3px;margin-inline-start:7px'],
    cascadeDynamic: ['__cascade','writing-mode:horizontal-tb;direction:ltr;margin-inline-start:7px'],
  };
  const constituents = {
    'margin-block': ['margin-block-start','margin-block-end'], 'margin-inline': ['margin-inline-start','margin-inline-end'],
    'padding-block': ['padding-block-start','padding-block-end'], 'padding-inline': ['padding-inline-start','padding-inline-end'],
    'inset-block': ['inset-block-start','inset-block-end'], 'inset-inline': ['inset-inline-start','inset-inline-end'],
    'border-block': ['border-block-start-width','border-block-start-style','border-block-start-color','border-block-end-width','border-block-end-style','border-block-end-color'],
    'border-inline': ['border-inline-start-width','border-inline-start-style','border-inline-start-color','border-inline-end-width','border-inline-end-style','border-inline-end-color'],
    'border-block-start': ['border-block-start-width','border-block-start-style','border-block-start-color'],
    'border-inline-start': ['border-inline-start-width','border-inline-start-style','border-inline-start-color'],
    'border-inline-end': ['border-inline-end-width','border-inline-end-style','border-inline-end-color'],
    'border-block-width': ['border-block-start-width','border-block-end-width'], 'border-inline-width': ['border-inline-start-width','border-inline-end-width'],
    'border-block-style': ['border-block-start-style','border-block-end-style'], 'border-inline-style': ['border-inline-start-style','border-inline-end-style'],
    'border-block-color': ['border-block-start-color','border-block-end-color'], 'border-inline-color': ['border-inline-start-color','border-inline-end-color'],
    'scroll-margin-block': ['scroll-margin-block-start','scroll-margin-block-end'], 'scroll-padding-inline': ['scroll-padding-inline-start','scroll-padding-inline-end'],
    'scroll-margin-inline': ['scroll-margin-inline-start','scroll-margin-inline-end'], 'scroll-padding-block': ['scroll-padding-block-start','scroll-padding-block-end'],
  };
  const seed = 'margin-block-start:31px;margin-block-end:32px;margin-inline-start:33px;margin-inline-end:34px;' +
    'padding-block-start:21px;padding-block-end:22px;padding-inline-start:23px;padding-inline-end:24px;' +
    'inset-block-start:11px;inset-block-end:12px;inset-inline-start:13px;inset-inline-end:14px;' +
    'border-block-start:1px solid green;border-block-end:2px dashed blue;border-inline-start:3px dotted purple;border-inline-end:4px double orange;' +
    'scroll-margin-block-start:8px;scroll-margin-block-end:9px;scroll-margin-inline-start:10px;scroll-margin-inline-end:11px;' +
    'scroll-padding-block-start:12px;scroll-padding-block-end:13px;scroll-padding-inline-start:14px;scroll-padding-inline-end:15px;' +
    '--m:calc(2px + 3px) 8px;--b:3px solid blue';
  const snapshot = (el, names, shorthand) => {
    const computed = getComputedStyle(el);
    return {
      cssText: el.style.cssText,
      declared: Object.fromEntries(names.map(n => [n, el.style.getPropertyValue(n)])),
      priorities: Object.fromEntries(names.map(n => [n, el.style.getPropertyPriority(n)])),
      computed: Object.fromEntries(names.map(n => [n, computed.getPropertyValue(n)])),
      direct: Object.fromEntries(names.map(n => [n, String(el.style[n.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] ?? '')])),
      shorthand: el.style.getPropertyValue(shorthand), priority: el.style.getPropertyPriority(shorthand),
    };
  };
  const result = {};
  for (const id of selected) {
    const [property, value] = cases[id];
    if (property === '__cascade') {
      const parent = document.createElement('div'); parent.style.cssText = 'width:400px;height:300px'; document.body.appendChild(parent);
      const el = document.createElement('div'); el.style.cssText = value; parent.appendChild(el);
      const read = () => { const computed = getComputedStyle(el); return Object.fromEntries(['margin-left','margin-right','margin-top','margin-inline-start','margin-inline-end'].map(n => [n, computed.getPropertyValue(n)])); };
      const before = read();
      if (id === 'cascadeDynamic') el.style.writingMode = 'vertical-rl';
      result[id] = { cssText: el.style.cssText, before, after: read() }; parent.remove(); continue;
    }
    const names = constituents[property] ?? [property];
    const parent = document.createElement('div'); parent.style.cssText = 'width:400px;height:300px'; document.body.appendChild(parent);
    const el = document.createElement('div'); el.style.cssText = seed; parent.appendChild(el);
    const before = snapshot(el, names, property), supports = CSS.supports(property, value), conditionSupports = CSS.supports(`${property}: ${value}`);
    el.style.setProperty(property, value);
    const after = snapshot(el, names, property), removed = el.style.removeProperty(property);
    result[id] = { property, value, supports, conditionSupports, before, after, removed, afterRemove: snapshot(el, names, property) };
    parent.remove();
  }
  return { cases, result };
}

const ids = ['marginBlockOne','marginBlockTwo','marginInlineCalc','marginInlineExtra','marginNegative','paddingBlockOne','paddingInlineCalc','paddingNegative','paddingExtra','insetBlockAuto','insetInlineCalc','insetExtra','borderBlockOrder','borderInlineOrder','borderBlockStart','borderInlineEnd','borderBlockWidthPair','borderInlineStylePair','borderBlockColorPair','borderWidthInvalid','borderStyleInvalid','borderDuplicate','borderBadColor','borderBadCalc','borderCssWide','scrollMarginBlock','scrollPaddingInline','scrollMarginCalc','scrollPaddingNegative','marginVarValid','paddingVarInvalid','borderVarValid','insetWide','logicalBoxRecovery','borderColorOne','borderWidthKeyword','marginZero','paddingPercent','insetNegative','borderSideWide','borderWidthCalc','cascadeLtr','cascadeRtl','cascadeVertical','cascadeDynamic'];
const groups = Array.from({length: Math.ceil(ids.length / 2)}, (_, i) => ids.slice(i * 2, i * 2 + 2));
const source = measureLogical.toString();
try {
  const auroraPage = await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1});
  await auroraPage.goto(`${base}/?vw=640&vh=480`, {waitUntil:'domcontentloaded', timeout:60000});
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, {timeout:60000});
  const aurora = await auroraPage.evaluate(({groups, source}) => {
    const merged = {cases:{}, result:{}};
    for (const group of groups) {
      const encoded = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((()=>{try{return (${source})(${JSON.stringify(group)})}catch(e){return {__guestError:String(e)}}})())`);
      if (typeof encoded !== 'string') throw new Error(`Aurora guest returned no JSON for ${group.join(',')}`);
      const part = JSON.parse(encoded);
      if (part.__guestError) throw new Error(part.__guestError);
      Object.assign(merged.cases, part.cases); Object.assign(merged.result, part.result);
    }
    return merged;
  }, {groups, source});
  const chromiumPage = await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1}); await chromiumPage.goto('about:blank');
  const chromium = await chromiumPage.evaluate(({groups, source}) => {
    const merged = {cases:{}, result:{}};
    for (const group of groups) { const part = (0,eval)(`(${source})(${JSON.stringify(group)})`); Object.assign(merged.cases,part.cases); Object.assign(merged.result,part.result); }
    return merged;
  }, {groups, source});
  if (Object.keys(aurora.result).length !== ids.length || Object.keys(chromium.result).length !== ids.length) throw new Error('Incomplete logical shorthand paired measurement');
  if (process.env.CSS_LOGICAL_SHORTHAND_ASSERT === '1') {
    const assert = (condition, message) => { if (!condition) throw new Error(`CSS logical shorthand assertion: ${message}`); };
    for (const id of ['marginInlineExtra','paddingExtra','insetExtra','paddingNegative','borderWidthInvalid',
      'borderStyleInvalid','borderDuplicate','borderBadColor','borderBadCalc','scrollMarginCalc','scrollPaddingNegative']) {
      const a = aurora.result[id];
      assert(a.supports === false, `${id} should be rejected by CSS.supports`);
      assert(a.after.cssText === a.before.cssText, `${id} must preserve the seeded declaration after invalid setProperty`);
    }
    assert(aurora.result.marginInlineCalc.after.computed['margin-inline-start'] === '5px' &&
      aurora.result.marginInlineCalc.after.computed['margin-inline-end'] === '9px', 'calc() tokens must remain indivisible during margin-inline expansion');
    assert(aurora.result.marginInlineCalc.after.declared['margin-inline-start'] === 'calc(2px + 3px)' &&
      aurora.result.marginInlineCalc.after.declared['margin-inline-end'] === 'calc(4px + 5px)', 'CSSOM longhand reads must reflect the accepted shorthand');
    assert(aurora.result.borderSideWide.after.declared['border-inline-start-width'] === 'revert-layer' &&
      aurora.result.borderSideWide.after.declared['border-inline-start-style'] === 'revert-layer' &&
      aurora.result.borderSideWide.after.declared['border-inline-start-color'] === 'revert-layer', 'CSS-wide border shorthand must expand to all three constituents');
    for (const id of ['cascadeLtr','cascadeRtl','cascadeVertical','cascadeDynamic']) {
      assert(JSON.stringify(aurora.result[id].after) === JSON.stringify(chromium.result[id].after), `${id} logical/physical mapping remains aligned with the measured oracle`);
    }
    console.log('PASS CSS logical shorthand production-path assertions');
  }
  console.log('CSS_LOGICAL_SHORTHAND_MEASUREMENT=' + JSON.stringify({aurora, chromium}));
  console.log(`MEASURED CSS logical shorthands: ${ids.length} paired declaration cases`);
} finally { await browser.close(); }
