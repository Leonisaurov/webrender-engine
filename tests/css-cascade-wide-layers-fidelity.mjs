import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 640, height: 480 };
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureCascade(selected) {
  const cases = {
    normalLayerOrder: { css: '@layer early,late;@layer early{#target{color:red}}@layer late{#target{color:blue}}', html: '<div id="target"></div>', read: ['color'] },
    importantLayerOrder: { css: '@layer early,late;@layer early{#target{color:red!important}}@layer late{#target{color:blue!important}}', html: '<div id="target"></div>', read: ['color'] },
    unlayeredNormal: { css: '@layer named{#target{color:red}#other{color:red}}#other{color:blue}', html: '<div id="target" style="color:green"></div><div id="other"></div>', read: ['color'], also: ['#other'] },
    unlayeredImportant: { css: '@layer named{#target{color:red!important}}#target{color:blue!important}', html: '<div id="target"></div>', read: ['color'] },
    inlineNormal: { css: '@layer named{#target{color:red}}#target{color:blue}', html: '<div id="target" style="color:green"></div>', read: ['color'] },
    inlineVsImportant: { css: '#target{color:red!important}', html: '<div id="target" style="color:green"></div>', read: ['color'] },
    reopenLayerOrder: { css: '@layer first,second;@layer first{#target{color:red}}@layer second{#target{color:blue}}@layer first{#target{background-color:yellow}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    anonymousIsolation: { css: '@layer{#target{color:red}}@layer{#target{color:blue}}', html: '<div id="target"></div>', read: ['color'] },
    nestedSiblingsNormal: { css: '@layer parent{ @layer first{#target{color:red}} @layer second{#target{color:blue}} }', html: '<div id="target"></div>', read: ['color'] },
    nestedSiblingsImportant: { css: '@layer parent{ @layer first{#target{color:red!important}} @layer second{#target{color:blue!important}} }', html: '<div id="target"></div>', read: ['color'] },
    parentChildNormal: { css: '@layer parent{#target{color:blue}@layer child{#target{color:red}}}', html: '<div id="target"></div>', read: ['color'] },
    parentChildImportant: { css: '@layer parent{#target{color:blue!important}@layer child{#target{color:red!important}}}', html: '<div id="target"></div>', read: ['color'] },
    sameLayerSpecificity: { css: '@layer only{#target{color:red}.winner{color:blue}}', html: '<div id="target" class="winner"></div>', read: ['color'] },
    sameLayerSourceOrder: { css: '@layer only{#target{color:red}#target{color:blue}}', html: '<div id="target"></div>', read: ['color'] },
    initialColor: { css: '#target{color:initial}', html: '<div id="target"></div>', read: ['color'] },
    initialMargin: { css: '#target{margin-top:initial}', html: '<div id="target" style="margin-top:17px"></div>', read: ['margin-top'] },
    inheritColor: { css: '#target{color:inherit}', html: '<div style="color:rgb(12,34,56)"><span id="target"></span></div>', read: ['color'] },
    inheritMargin: { css: '#target{margin-top:inherit}', html: '<div style="margin-top:17px"><span id="target"></span></div>', read: ['margin-top'] },
    unsetColor: { css: '#target{color:unset}', html: '<div style="color:rgb(12,34,56)"><span id="target"></span></div>', read: ['color'] },
    unsetMargin: { css: '#target{margin-top:unset}', html: '<div id="target" style="margin-top:17px"></div>', read: ['margin-top'] },
    revertToUa: { css: '#target{color:red;color:revert}', html: '<div id="target"></div>', read: ['color'] },
    revertToHint: { css: '#target{fill:blue;fill:revert}', html: '<svg><rect id="target" fill="red" width="10" height="10"></rect></svg>', read: ['fill'] },
    inlineRevert: { css: '#target{color:red}', html: '<div id="target" style="color:green;color:revert"></div>', read: ['color'] },
    normalRevertLayer: { css: '@layer base,top;@layer base{#target{color:red}}@layer top{#target{color:blue;color:revert-layer}}', html: '<div id="target"></div>', read: ['color'] },
    importantRevertLayer: { css: '@layer base,top;@layer base{#target{color:red!important}}@layer top{#target{color:blue!important;color:revert-layer!important}}', html: '<div id="target"></div>', read: ['color'] },
    unlayeredRevertLayer: { css: '@layer base{#target{color:red!important}}#target{color:blue!important;color:revert-layer!important}', html: '<div id="target"></div>', read: ['color'] },
    inlineRevertLayer: { css: '#target{color:red}', html: '<div id="target" style="color:green;color:revert-layer"></div>', read: ['color'] },
    allInitialExclusions: { css: '#target{all:initial}', html: '<div id="target" style="direction:rtl;unicode-bidi:isolate;--keep:yes;color:red;margin-top:9px"></div>', read: ['direction','unicode-bidi','color','margin-top','--keep'] },
    allUnsetExclusions: { css: '#target{all:unset}', html: '<div id="target" style="direction:rtl;--keep:yes;color:red;margin-top:9px"></div>', read: ['direction','color','margin-top','--keep'] },
    customPropertyRollback: { css: '@layer base,top;@layer base{#target{--token:base}}@layer top{#target{--token:top;--token:revert-layer}}', html: '<div id="target"></div>', read: ['--token'] },
    supportsTrueFalse: { css: '#a{color:black}@supports (display:grid){#a{color:green}}@supports (display:not-a-real-value){#a{color:red}}', html: '<div id="a"></div>', selectors: ['#a'], read: ['color'] },
    supportsBoolean: { css: '@supports not (display:not-a-real-value){#target{color:red}}@supports ((display:grid) and (color:blue)){#target{background-color:green}}@supports ((display:not-a-real-value) or (color:blue)){#target{border-top-width:3px}}', html: '<div id="target"></div>', read: ['color','background-color','border-top-width'] },
    supportsInvalidBoolean: { css: '@supports ((display:grid) and or (color:red)){#target{color:red}}@supports not ((display:grid) and or (color:red)){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    supportsSelector: { css: '@supports selector(:has(> i)){#target{color:red}}@supports selector(:definitely-unknown){#target{background-color:blue}}', html: '<div id="target"><i></i></div>', read: ['color','background-color'] },
    mediaViewport: { css: '@media (min-width:800px){#target{color:red}}@media (max-width:700px){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaUnknownType: { css: '@media unknown-screen{#target{color:red}}@media not unknown-screen{#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaUnknownFeature: { css: '@media (unknown-feature:value){#target{color:red}}@media not (unknown-feature:value){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaInvalidNot: { css: '@media not (min-width:){#target{color:red}}', html: '<div id="target"></div>', read: ['color'] },
    mediaBoolean: { css: '@media (min-width:600px) and (max-width:700px){#target{color:red}}@media (min-width:800px) or (orientation:portrait){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    conditionalLayerRegistration: { css: '@media (min-width:800px){@layer a{#target{color:red}}}@layer b{#target{color:blue}}@layer a{#target{color:green}}', html: '<div id="target"></div>', read: ['color'] },
    supportsLayerRegistration: { css: '@supports (display:not-a-real-value){@layer a{#target{color:red}}}@layer b{#target{color:blue}}@layer a{#target{color:green}}', html: '<div id="target"></div>', read: ['color'] },
    supportsActiveLayerRegistration: { css: '@supports (display:grid){@layer a{#target{color:red}}}@layer b{#target{color:blue}}@layer a{#target{color:green}}', html: '<div id="target"></div>', read: ['color'] },
  };
  const result = {};
  for (const id of selected) {
    const item = cases[id];
    document.body.innerHTML = item.html;
    const element = document.querySelector(item.selectors?.[0] ?? '#target');
    const aurora = typeof window.__auroraParseCSS === 'function';
    const sheet = aurora ? window.__auroraParseCSS(item.css) : null;
    let nativeSheet = null;
    if (aurora) document.styleSheets.push(sheet);
    else {
      nativeSheet = document.createElement('style'); nativeSheet.textContent = item.css; document.head.appendChild(nativeSheet);
    }
    const read = (node = element) => {
      const style = getComputedStyle(node);
      return Object.fromEntries(item.read.map(name => [name, style.getPropertyValue(name)]));
    };
    result[id] = { computed: read(), also: item.also?.map(selector => ({ selector, computed: read(document.querySelector(selector)) })), layers: aurora ? [...(sheet.layerOrder ?? [])] : undefined,
      rules: aurora ? sheet.rules.map(rule => ('selectorText' in rule ? `${rule.selectorText}@${rule.layerName ?? 'unlayered'}` : rule.type)) : undefined,
      declarations: item.css };
    if (aurora) document.styleSheets.pop(); else nativeSheet.remove();
    element.remove();
  }
  return result;
}

const ids = [
  'normalLayerOrder','importantLayerOrder','unlayeredNormal','unlayeredImportant','inlineVsImportant',
  'reopenLayerOrder','anonymousIsolation','nestedSiblingsNormal','nestedSiblingsImportant','parentChildNormal','parentChildImportant',
  'sameLayerSpecificity','sameLayerSourceOrder','initialColor','initialMargin','inheritColor','inheritMargin','unsetColor','unsetMargin',
  'revertToUa','revertToHint','inlineRevert','normalRevertLayer','importantRevertLayer','unlayeredRevertLayer','inlineRevertLayer',
  'allInitialExclusions','customPropertyRollback','supportsTrueFalse','supportsBoolean','supportsInvalidBoolean',
  'supportsSelector','mediaViewport','mediaUnknownType','mediaUnknownFeature','mediaInvalidNot','mediaBoolean','conditionalLayerRegistration','supportsLayerRegistration','supportsActiveLayerRegistration',
];
const groups = Array.from({ length: Math.ceil(ids.length / 2) }, (_, index) => ids.slice(index * 2, index * 2 + 2));
const source = measureCascade.toString();
try {
  const auroraPage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const aurora = await auroraPage.evaluate(({ groups, source }) => {
    const merged = {};
    for (const group of groups) {
      const encoded = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((()=>{try{return (${source})(${JSON.stringify(group)})}catch(e){return {__guestError:String(e)}}})())`);
      if (typeof encoded !== 'string') throw new Error(`Aurora guest returned no JSON for ${group.join(',')}`);
      const part = JSON.parse(encoded);
      if (part.__guestError) throw new Error(part.__guestError);
      Object.assign(merged, part);
    }
    return merged;
  }, { groups, source });
  const chromiumPage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  const chromium = await chromiumPage.evaluate(({ groups, source }) => {
    const merged = {};
    for (const group of groups) Object.assign(merged, (0, eval)(`(${source})(${JSON.stringify(group)})`));
    return merged;
  }, { groups, source });
  await auroraPage.evaluate(() => window.__ENGINE__.setViewport(800, 480));
  await chromiumPage.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 480, deviceScaleFactor: 1, mobile: false });
  const afterChangeGroup = ['mediaViewport'];
  const auroraAfterChange = await auroraPage.evaluate(({ source, selected }) => {
    const encoded = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((${source})(${JSON.stringify(selected)}))`);
    if (typeof encoded !== 'string') throw new Error('Aurora guest returned no JSON after viewport change');
    return JSON.parse(encoded);
  }, { source, selected: afterChangeGroup });
  const chromiumAfterChange = await chromiumPage.evaluate(({ source, selected }) => (0, eval)(`(${source})(${JSON.stringify(selected)})`), { source, selected: afterChangeGroup });
  if (Object.keys(aurora).length !== ids.length || Object.keys(chromium).length !== ids.length) throw new Error('Incomplete CSS cascade/layer paired measurement');
  console.log('CSS_CASCADE_1S_MEASUREMENT=' + JSON.stringify({ aurora, chromium, auroraAfterChange, chromiumAfterChange }));
  console.log(`MEASURED CSS cascade and conditional layers: ${ids.length} paired cases in ${groups.length} two-case guest batches plus a paired viewport-change control`);
} finally { await browser.close(); }
