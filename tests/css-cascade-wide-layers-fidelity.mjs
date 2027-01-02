import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 640, height: 480 };
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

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
    initialMargin: { css: '#target{margin-top:initial}', html: '<div style="margin-top:17px"><span id="target"></span></div>', read: ['margin-top'] },
    inheritColor: { css: '#target{color:inherit}', html: '<div style="color:rgb(12,34,56)"><span id="target"></span></div>', read: ['color'] },
    inheritMargin: { css: '#target{margin-top:inherit}', html: '<div style="margin-top:17px"><span id="target"></span></div>', read: ['margin-top'] },
    unsetColor: { css: '#target{color:unset}', html: '<div style="color:rgb(12,34,56)"><span id="target"></span></div>', read: ['color'] },
    unsetMargin: { css: '#target{margin-top:unset}', html: '<div style="margin-top:17px"><span id="target"></span></div>', read: ['margin-top'] },
    revertToUa: { css: '#target{color:red;color:revert}', html: '<div id="target"></div>', read: ['color'] },
    revertToHint: { css: '#target{fill:blue;fill:revert;stroke:blue;stroke:revert-layer}', html: '<svg><rect id="target" fill="red" stroke="green" width="10" height="10"></rect></svg>', read: ['fill','stroke'] },
    inlineRevert: { css: '#target{color:red}', html: '<div id="target" style="color:green;color:revert"></div>', read: ['color'] },
    normalRevertLayer: { css: '@layer base,top;@layer base{#target{color:red}}@layer top{#target{color:blue;color:revert-layer}}', html: '<div id="target"></div>', read: ['color'] },
    importantRevertLayer: { css: '@layer base,top;@layer base{#target{color:red!important;color:revert-layer!important}}@layer top{#target{color:blue!important}}', html: '<div id="target"></div>', read: ['color'] },
    unlayeredRevertLayer: { css: '@layer base{#target{color:red}}#target{color:blue;color:revert-layer}', html: '<div id="target"></div>', read: ['color'] },
    inlineRevertLayer: { css: '#target{color:red}', html: '<div id="target" style="color:green;color:revert-layer"></div>', read: ['color'] },
    inlineImportantRevertLayer: { css: '#target{color:red!important}', html: '<div id="target" style="color:green!important;color:revert-layer!important"></div>', read: ['color'] },
    allInitialExclusions: { css: '#target{direction:rtl;unicode-bidi:isolate;--keep:yes;color:red;margin-top:9px;all:initial}', html: '<div id="target"></div>', read: ['direction','unicode-bidi','color','margin-top','--keep'] },
    allUnsetExclusions: { css: '#target{direction:rtl;unicode-bidi:isolate;--keep:yes;color:red;margin-top:9px;all:unset}', html: '<div id="target"></div>', read: ['direction','unicode-bidi','color','margin-top','--keep'] },
    customPropertyRollback: { css: '@layer base,top;@layer base{#target{--token:base}}@layer top{#target{--token:top;--token:revert-layer}}', html: '<div id="target"></div>', read: ['--token'] },
    supportsTrueFalse: { css: '#target{color:black}@supports (display:grid){#target{color:green}}@supports (display:not-a-real-value){#target{color:red}}', html: '<div id="target"></div>', read: ['color'] },
    supportsBoolean: { css: '@supports not (display:not-a-real-value){#target{color:red}}@supports ((display:grid) and (color:blue)){#target{background-color:green}}@supports ((display:not-a-real-value) or (color:blue)){#target{border-top-width:3px}}', html: '<div id="target"></div>', read: ['color','background-color','border-top-width'] },
    supportsInvalidBoolean: { css: '@supports ((display:grid) and or (color:red)){#target{color:red}}@supports not ((display:grid) and or (color:red)){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    supportsSelector: { css: '@supports selector(:has(> i)){#target{color:red}}@supports selector(:definitely-unknown){#target{background-color:blue}}', html: '<div id="target"><i></i></div>', read: ['color','background-color'] },
    mediaViewport: { css: '@media (min-width:800px){#target{color:red}}@media (max-width:700px){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaUnknownType: { css: '@media unknown-screen{#target{color:red}}@media not unknown-screen{#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaUnknownFeature: { css: '@media (unknown-feature:value){#target{color:red}}@media not (unknown-feature:value){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaInvalidNot: { css: '@media not (min-width:){#target{color:red}}@media (min-width:600px) and (max-width:700px) or (orientation:portrait){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    mediaBoolean: { css: '@media (min-width:600px) and (max-width:700px){#target{color:red}}@media (min-width:800px) or (orientation:portrait){#target{background-color:blue}}', html: '<div id="target"></div>', read: ['color','background-color'] },
    conditionalLayerRegistration: { css: '@media (min-width:800px){@layer a{#target{color:red}}}@layer b{#target{color:blue}}@layer a{#target{color:green}}', html: '<div id="target"></div>', read: ['color'] },
    supportsLayerRegistration: { css: '@supports (display:not-a-real-value){@layer a{#target{color:red}}}@layer b{#target{color:blue}}@layer a{#target{color:green}}', html: '<div id="target"></div>', read: ['color'] },
    supportsActiveLayerRegistration: { css: '@supports (display:grid){@layer a{#target{color:red}}}@layer b{#target{color:blue}}@layer a{#target{color:green}}', html: '<div id="target"></div>', read: ['color'] },
};

function readCascade(spec) {
  const element = document.querySelector(spec.target ?? '#target');
  const read = node => {
    const style = getComputedStyle(node);
    return Object.fromEntries(spec.read.map(name => [name, style.getPropertyValue(name)]));
  };
  return { computed: read(element), also: spec.also?.map(selector => ({ selector, computed: read(document.querySelector(selector)) })) };
}

const ids = [
  'normalLayerOrder','importantLayerOrder','unlayeredNormal','unlayeredImportant','inlineImportantRevertLayer',
  'reopenLayerOrder','anonymousIsolation','nestedSiblingsNormal','nestedSiblingsImportant','parentChildNormal','parentChildImportant',
  'sameLayerSpecificity','sameLayerSourceOrder','initialColor','initialMargin','inheritColor','inheritMargin','unsetColor','unsetMargin',
  'revertToUa','revertToHint','inlineRevert','normalRevertLayer','importantRevertLayer','unlayeredRevertLayer','inlineRevertLayer',
  'allInitialExclusions','allUnsetExclusions','customPropertyRollback','supportsTrueFalse','supportsBoolean','supportsInvalidBoolean',
  'supportsSelector','mediaViewport','mediaUnknownType','mediaUnknownFeature','mediaInvalidNot','mediaBoolean','conditionalLayerRegistration','supportsLayerRegistration','supportsActiveLayerRegistration',
];
const groups = Array.from({ length: Math.ceil(ids.length / 2) }, (_, index) => ids.slice(index * 2, index * 2 + 2));
const readSource = readCascade.toString();

async function prepareAurora(page, id) {
  const item = cases[id];
  return page.evaluate(({ html, css }) => {
    const engine = window.__ENGINE__;
    engine.document.body.innerHTML = html;
    const sheet = window.__auroraParseCSS(css);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    return { layers: [...(sheet.layerOrder ?? [])], rules: sheet.rules.map(rule =>
      'selectorText' in rule ? `${rule.selectorText}@${rule.layerName ?? 'unlayered'}` : rule.type) };
  }, item);
}

async function measureAurora(page, id) {
  const metadata = await prepareAurora(page, id);
  const spec = { target: cases[id].target ?? '#target', read: cases[id].read, also: cases[id].also };
  const encoded = await page.evaluate(({ source, spec }) => window.__ENGINE__.scriptRuntime.evalScript(
    `JSON.stringify((${source})(${JSON.stringify(spec)}))`), { source: readSource, spec });
  if (typeof encoded !== 'string') throw new Error(`Aurora guest returned no JSON for ${id}`);
  const measured = JSON.parse(encoded);
  await page.evaluate(() => { window.__ENGINE__.styleSheets.pop(); window.__ENGINE__.invalidate('style'); });
  return { ...measured, ...metadata, declarations: cases[id].css };
}

async function measureChromium(page, id) {
  const item = cases[id];
  const spec = { target: item.target ?? '#target', read: item.read, also: item.also };
  return page.evaluate(({ html, css, source, spec }) => {
    document.body.innerHTML = html;
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    const measured = (0, eval)(`(${source})(${JSON.stringify(spec)})`);
    style.remove();
    return { ...measured, declarations: css };
  }, { html: item.html, css: item.css, source: readSource, spec });
}

try {
  const auroraPage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const chromiumPage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  const aurora = {}, chromium = {};
  for (const group of groups) {
    for (const id of group) {
      aurora[id] = await measureAurora(auroraPage, id);
      chromium[id] = await measureChromium(chromiumPage, id);
    }
  }
  await auroraPage.evaluate(() => window.__ENGINE__.setViewport(800, 480));
  await chromiumPage.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 480, deviceScaleFactor: 1, mobile: false });
  const auroraAfterChange = await measureAurora(auroraPage, 'mediaViewport');
  const chromiumAfterChange = await measureChromium(chromiumPage, 'mediaViewport');
  const auroraLayerAfterChange = await measureAurora(auroraPage, 'conditionalLayerRegistration');
  const chromiumLayerAfterChange = await measureChromium(chromiumPage, 'conditionalLayerRegistration');
  if (Object.keys(aurora).length !== ids.length || Object.keys(chromium).length !== ids.length) throw new Error('Incomplete CSS cascade/layer paired measurement');
  console.log('CSS_CASCADE_1S_MEASUREMENT=' + JSON.stringify({ aurora, chromium, auroraAfterChange, chromiumAfterChange, auroraLayerAfterChange, chromiumLayerAfterChange }));
  console.log(`MEASURED CSS cascade and conditional layers: ${ids.length} paired cases in ${groups.length} two-case batches plus two paired viewport-change controls`);
  if (process.env.CSS_CASCADE_1S_ASSERT === '1') {
    const expected = {
      normalLayerOrder: { color: 'rgb(0, 0, 255)' },
      importantLayerOrder: { color: 'rgb(255, 0, 0)' },
      nestedSiblingsNormal: { color: 'rgb(0, 0, 255)' },
      nestedSiblingsImportant: { color: 'rgb(255, 0, 0)' },
      parentChildNormal: { color: 'rgb(0, 0, 255)' },
      parentChildImportant: { color: 'rgb(255, 0, 0)' },
      initialMargin: { 'margin-top': '0px' },
      inheritMargin: { 'margin-top': '17px' },
      unsetMargin: { 'margin-top': '0px' },
      inlineRevertLayer: { color: 'rgb(255, 0, 0)' },
      inlineImportantRevertLayer: { color: 'rgb(255, 0, 0)' },
      normalRevertLayer: { color: 'rgb(255, 0, 0)' },
      importantRevertLayer: { color: 'rgb(0, 0, 255)' },
      unlayeredRevertLayer: { color: 'rgb(255, 0, 0)' },
      revertToHint: { fill: 'black', stroke: 'green' },
      supportsBoolean: { color: 'rgb(255, 0, 0)', 'background-color': 'rgb(0, 128, 0)' },
      mediaBoolean: { color: 'rgb(255, 0, 0)', 'background-color': 'rgba(0, 0, 0, 0)' },
      mediaUnknownType: { 'background-color': 'rgb(0, 0, 255)' },
      mediaUnknownFeature: { 'background-color': 'rgba(0, 0, 0, 0)' },
      mediaInvalidNot: { color: 'rgb(15, 23, 42)', 'background-color': 'rgba(0, 0, 0, 0)' },
      conditionalLayerRegistration: { color: 'rgb(0, 128, 0)' },
      supportsLayerRegistration: { color: 'rgb(0, 128, 0)' },
      supportsActiveLayerRegistration: { color: 'rgb(0, 0, 255)' },
      allInitialExclusions: { direction: 'rtl', 'unicode-bidi': 'isolate', color: '#000000', 'margin-top': '0px', '--keep': 'yes' },
      allUnsetExclusions: { direction: 'rtl', 'unicode-bidi': 'isolate', color: 'rgb(15, 23, 42)', 'margin-top': '0px', '--keep': 'yes' },
    };
    for (const [id, values] of Object.entries(expected)) {
      for (const [property, value] of Object.entries(values)) {
        assert.equal(aurora[id].computed[property], value, `${id}.${property}`);
      }
    }
    assert.equal(auroraLayerAfterChange.computed.color, 'rgb(0, 0, 255)', 'active media layer registration order');
    console.log(`ASSERTED CSS cascade and conditional layers: ${Object.values(expected).reduce((count, values) => count + Object.keys(values).length, 0) + 1} normative checks`);
  }
} finally { await browser.close(); }
