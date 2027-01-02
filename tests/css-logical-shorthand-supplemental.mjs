import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureSupplemental(selected) {
  const measure = id => {
    const make = cssText => {
      const element = document.createElement('div'); element.style.cssText = cssText;
      document.body.appendChild(element); return element;
    };
    const read = element => {
      const computed = getComputedStyle(element);
      return {
        cssText: element.style.cssText,
        inlineStart: element.style.getPropertyValue('margin-inline-start'),
        inlineEnd: element.style.getPropertyValue('margin-inline-end'),
        inlinePriority: element.style.getPropertyPriority('margin-inline-start'),
        marginInline: element.style.getPropertyValue('margin-inline'),
        marginLeft: computed.getPropertyValue('margin-left'),
        marginRight: computed.getPropertyValue('margin-right'),
        marginTop: computed.getPropertyValue('margin-top'),
        paddingStart: computed.getPropertyValue('padding-inline-start'),
        paddingEnd: computed.getPropertyValue('padding-inline-end'),
        color: element.style.getPropertyValue('color'),
      };
    };
    if (id === 'reverseLtr') {
      const el = make('writing-mode:horizontal-tb;direction:ltr;margin-inline-start:7px;margin-left:3px;color:red');
      const value = read(el); el.remove(); return value;
    }
    if (id === 'reverseRtl') {
      const el = make('writing-mode:horizontal-tb;direction:rtl;margin-inline-start:7px;margin-right:3px;color:red');
      const value = read(el); el.remove(); return value;
    }
    if (id === 'importantOrder') {
      const el = make('writing-mode:horizontal-tb;direction:ltr;margin-left:3px!important;margin-inline-start:7px');
      const value = read(el); el.remove(); return value;
    }
    if (id === 'mixedPriorityRemoval') {
      const el = make('color:red');
      el.style.setProperty('margin-inline-start','4px','important');
      el.style.setProperty('margin-inline-end','8px');
      const before = read(el), removed = el.style.removeProperty('margin-inline-start'), after = read(el);
      el.remove(); return { before, removed, after };
    }
    if (id === 'removeShorthand') {
      const el = make('color:red'); el.style.setProperty('margin-inline','4px 8px');
      const before = read(el), returned = el.style.removeProperty('margin-inline'), after = read(el);
      el.remove(); return { before, returned, after };
    }
    if (id === 'removeConstituent') {
      const el = make('color:red'); el.style.setProperty('margin-inline','4px 8px');
      const before = read(el), returned = el.style.removeProperty('margin-inline-start'), after = read(el);
      el.remove(); return { before, returned, after };
    }
    if (id === 'borderInlineStartWide') {
      const el = make('border-inline-start:revert-layer;color:red');
      const computed = getComputedStyle(el);
      const value = {
        cssText: el.style.cssText,
        declared: ['border-inline-start-width','border-inline-start-style','border-inline-start-color']
          .map(name => [name,el.style.getPropertyValue(name)]),
        computed: ['border-inline-start-width','border-inline-start-style','border-inline-start-color']
          .map(name => [name,computed.getPropertyValue(name)]),
        unrelated: el.style.getPropertyValue('color'),
      };
      el.remove(); return value;
    }
    if (id === 'percentageGeometry') {
      const parent = make('width:400px;height:300px;position:relative');
      const el = document.createElement('div'); el.style.cssText = 'padding-inline:5% 10%;margin-inline:2% 3%';
      parent.appendChild(el); const computed = getComputedStyle(el);
      const value = Object.fromEntries(['padding-inline-start','padding-inline-end','margin-inline-start','margin-inline-end']
        .map(name => [name,computed.getPropertyValue(name)]));
      parent.remove(); return value;
    }
    if (id === 'supportsConditionText') return {
      validPair: [CSS.supports('margin-block','7px'), CSS.supports('margin-block: 7px'), CSS.supports('(margin-block: 7px)')],
      invalidThree: [CSS.supports('margin-block','1px 2px 3px'), CSS.supports('margin-block: 1px 2px 3px'), CSS.supports('(margin-block: 1px 2px 3px)')],
      invalidSyntax: [CSS.supports('not-a-condition'), CSS.supports('(not-a-condition)')],
    };
    throw new Error(`Unknown supplemental probe ${id}`);
  };
  return Object.fromEntries(selected.map(id => [id, measure(id)]));
}

const ids = ['reverseLtr','reverseRtl','importantOrder','mixedPriorityRemoval','removeShorthand',
  'removeConstituent','borderInlineStartWide','percentageGeometry','supportsConditionText'];
const groups = Array.from({length: Math.ceil(ids.length / 2)}, (_, index) => ids.slice(index * 2, index * 2 + 2));
const source = measureSupplemental.toString();
try {
  const auroraPage = await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1});
  await auroraPage.goto(`${base}/?vw=640&vh=480`,{waitUntil:'domcontentloaded',timeout:60000});
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true,null,{timeout:60000});
  const aurora = await auroraPage.evaluate(({groups,source}) => {
    const result = {};
    for (const group of groups) {
      const encoded = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((${source})(${JSON.stringify(group)}))`);
      if (typeof encoded !== 'string') throw new Error(`Aurora guest returned no JSON for ${group.join(',')}`);
      Object.assign(result,JSON.parse(encoded));
    }
    return result;
  },{groups,source});
  const chromiumPage = await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1});
  await chromiumPage.goto('about:blank');
  const chromium = await chromiumPage.evaluate(({groups,source}) => {
    const result = {};
    for (const group of groups) Object.assign(result,(0,eval)(`(${source})(${JSON.stringify(group)})`));
    return result;
  },{groups,source});
  if (Object.keys(aurora).length !== ids.length || Object.keys(chromium).length !== ids.length) throw new Error('Incomplete logical supplemental measurement');
  if (process.env.CSS_LOGICAL_SHORTHAND_ASSERT === '1') {
    const assert = (condition,message) => { if (!condition) throw new Error(`CSS logical supplemental assertion: ${message}`); };
    const supports = aurora.supportsConditionText;
    assert(supports.validPair[0] && supports.validPair[1] && supports.validPair[2], 'CSS.supports must accept declaration conditions with and without parentheses');
    assert(supports.invalidThree.every(value => !value) && supports.invalidSyntax.every(value => !value), 'CSS.supports must reject invalid declaration conditions and malformed condition text');
    assert(aurora.reverseLtr.marginLeft === '3px' && aurora.reverseLtr.inlineStart === '7px' &&
      aurora.reverseRtl.marginRight === '3px' && aurora.reverseRtl.inlineStart === '7px', 'physical and logical declarations must retain the measured source-order mapping in LTR and RTL');
    assert(aurora.importantOrder.marginLeft === '3px' && aurora.importantOrder.inlineStart === '7px', 'physical !important must outrank a later normal logical declaration on their shared side');
    assert(aurora.mixedPriorityRemoval.before.inlinePriority === 'important' &&
      aurora.mixedPriorityRemoval.removed === '4px' && aurora.mixedPriorityRemoval.after.inlineEnd === '8px' &&
      aurora.mixedPriorityRemoval.after.color === 'red', 'mixed priorities and constituent removal must preserve the remaining side and unrelated declaration');
    assert(aurora.removeShorthand.before.marginInline === '4px 8px', 'representable logical constituents must reconstruct the shorthand before removal');
    assert(aurora.removeShorthand.returned === '4px 8px', 'removeProperty must return the serialized shorthand value before removing it');
    assert(aurora.removeShorthand.after.cssText === 'color: red;', 'removing a shorthand must preserve unrelated declarations');
    assert(aurora.removeConstituent.returned === '4px' && aurora.removeConstituent.after.inlineEnd === '8px', 'removing a constituent must return its value and preserve its sibling');
    assert(aurora.borderInlineStartWide.declared.every(([,value]) => value === 'revert-layer'), 'CSS-wide logical border must expose width, style, and color constituents');
    assert(aurora.percentageGeometry['padding-inline-start'] === '5%' && aurora.percentageGeometry['padding-inline-end'] === '10%' &&
      aurora.percentageGeometry['margin-inline-start'] === '2%' && aurora.percentageGeometry['margin-inline-end'] === '3%', 'percentage probes must use the fixed 400px containing block');
    console.log('PASS CSS logical supplemental CSSOM and supports assertions');
  }
  console.log('CSS_LOGICAL_SHORTHAND_SUPPLEMENTAL=' + JSON.stringify({aurora,chromium}));
  console.log(`MEASURED CSS logical supplemental controls: ${ids.length} paired cases`);
} finally { await browser.close(); }
