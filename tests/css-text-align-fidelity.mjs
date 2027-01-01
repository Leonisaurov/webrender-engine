import pw from './cdp.mjs';
import assert from 'node:assert/strict';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureTextAlignment() {
  const alignValues = ['start', 'end', 'left', 'right', 'center', 'justify', 'match-parent', 'justify-all'];
  const lastValues = ['auto', 'start', 'end', 'left', 'right', 'center', 'justify', 'match-parent'];
  const read = element => {
    const computed = getComputedStyle(element);
    return {
      declaredAlign: element.style.getPropertyValue('text-align'),
      declaredLast: element.style.getPropertyValue('text-align-last'),
      priorityAlign: element.style.getPropertyPriority('text-align'),
      priorityLast: element.style.getPropertyPriority('text-align-last'),
      cssText: element.style.cssText,
      align: computed.textAlign,
      alignProperty: computed.getPropertyValue('text-align'),
      last: computed.getPropertyValue('text-align-last'),
    };
  };
  const byValue = (property, values) => Object.fromEntries(values.map(value => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    element.style.setProperty(property, value);
    const row = { value, supports: CSS.supports(property, value), ...read(element) };
    element.remove();
    return [value || '<empty>', row];
  }));
  const parentAlignments = [];
  for (const direction of ['ltr', 'rtl']) {
    for (const parentAlign of ['center', 'left', 'right', 'justify', 'start', 'end']) {
      for (const childDirection of ['ltr', 'rtl']) {
        const parent = document.createElement('div');
        parent.style.cssText = `direction:${direction};text-align:${parentAlign};text-align-last:${parentAlign}`;
        const child = document.createElement('div');
        child.style.cssText = `direction:${childDirection};text-align:match-parent;text-align-last:match-parent`;
        parent.appendChild(child);
        document.body.appendChild(parent);
        parentAlignments.push({ direction, parentAlign, childDirection, parent: read(parent), child: read(child) });
        parent.remove();
      }
    }
  }
  const shorthand = {};
  for (const [id, css] of Object.entries({
    justifyAll: 'text-align:justify-all',
    ordinaryReset: 'text-align-last:justify;text-align:left',
    matchParent: 'text-align-last:right;text-align:match-parent',
    longhandAfter: 'text-align:justify-all;text-align-last:left',
    important: 'text-align:left !important;text-align-last:right',
    cssWideInherit: 'text-align:inherit',
    cssWideInitial: 'text-align:initial',
    cssWideUnset: 'text-align:unset',
    cssWideRevert: 'text-align:revert',
    cssWideRevertLayer: 'text-align:revert-layer',
  })) {
    const element = document.createElement('div');
    element.style.cssText = css;
    document.body.appendChild(element);
    shorthand[id] = read(element);
    element.remove();
  }
  const recovery = {};
  for (const [id, property, value] of [
    ['alignUnknown', 'text-align', 'justify-everything'],
    ['alignMultiple', 'text-align', 'center left'],
    ['lastUnknown', 'text-align-last', 'justify-everything'],
    ['lastMultiple', 'text-align-last', 'center left'],
  ]) {
    const element = document.createElement('div');
    element.style.cssText = 'text-align:center;text-align-last:right';
    const supports = CSS.supports(property, value);
    element.style.setProperty(property, value);
    recovery[id] = { property, value, supports, ...read(element) };
    element.style.cssText = `text-align:center;text-align-last:right;${property}:${value}`;
    recovery[id].cssTextRecovery = read(element);
    element.remove();
  }
  const variableParent = document.createElement('div');
  variableParent.style.cssText = 'text-align:center;text-align-last:right';
  const variable = document.createElement('div');
  variable.style.cssText = '--align:justify;--last:center;text-align:var(--align);text-align-last:var(--last)';
  const fallback = document.createElement('div');
  fallback.style.cssText = 'text-align:var(--missing, end);text-align-last:var(--last-missing, center)';
  const invalid = document.createElement('div');
  invalid.style.cssText = '--bad:center left;text-align:var(--bad);--bad-last:center left;text-align-last:var(--bad-last)';
  variableParent.append(variable, fallback, invalid);
  document.body.appendChild(variableParent);
  const variables = {
    valid: { alignSupports: CSS.supports('text-align', 'var(--align)'), lastSupports: CSS.supports('text-align-last', 'var(--last)'), ...read(variable) },
    fallback: { alignSupports: CSS.supports('text-align', 'var(--missing, end)'), lastSupports: CSS.supports('text-align-last', 'var(--last-missing, center)'), ...read(fallback) },
    invalidAtComputed: { alignSupports: CSS.supports('text-align', 'var(--bad)'), lastSupports: CSS.supports('text-align-last', 'var(--bad-last)'), ...read(invalid) },
  };
  variableParent.remove();
  const cssTextElement = document.createElement('div');
  document.body.appendChild(cssTextElement);
  cssTextElement.style.cssText = 'text-align:right;text-align-last:justify';
  const cssom = {
    beforeRemove: read(cssTextElement),
    removed: cssTextElement.style.removeProperty('text-align'),
    afterRemove: read(cssTextElement),
  };
  cssTextElement.remove();
  const stylesheet = {};
  for (const id of ['valid', 'invalidRecovery', 'important']) {
    const element = document.querySelector(`.align-sheet-${id}`);
    stylesheet[id] = element ? read(element) : null;
  }
  const sheetInlineImportant = document.querySelector('.align-sheet-inline-important');
  stylesheet.inlineImportant = sheetInlineImportant ? read(sheetInlineImportant) : null;
  const root = document.documentElement;
  const originalRootStyle = root.getAttribute('style');
  root.style.setProperty('text-align', 'match-parent');
  root.style.setProperty('text-align-last', 'match-parent');
  const rootMatchParent = read(root);
  if (originalRootStyle === null) root.removeAttribute('style');
  else root.setAttribute('style', originalRootStyle);
  return {
    alignValues: byValue('text-align', alignValues),
    lastValues: byValue('text-align-last', lastValues),
    parentAlignments, shorthand, recovery, variables, cssom, stylesheet, rootMatchParent,
    malformedSupports: {
      align: CSS.supports('text-align', 'center left'),
      last: CSS.supports('text-align-last', 'center left'),
      emptyAlign: CSS.supports('text-align', ''),
      emptyLast: CSS.supports('text-align-last', ''),
    },
  };
}

const measurement = `(${measureTextAlignment.toString()})()`;
try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const stylesheet = [
    '.align-sheet-valid { text-align: center; text-align-last: justify; }',
    '.align-sheet-invalidRecovery { text-align: left; text-align-last: right; text-align: justify-everything; text-align-last: center left; }',
    '.align-sheet-important { text-align: center !important; }',
    '.align-sheet-inline-important { text-align: center !important; }',
  ].join('\n');
  await auroraPage.evaluate(css => window.__ENGINE__.styleSheets.push(window.__auroraParseCSS(css)), stylesheet);
  await auroraPage.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`(()=>{
    for (const name of ['valid', 'invalidRecovery', 'important', 'inline-important']) {
      const element = document.createElement('div');
      element.className = 'align-sheet-' + name;
      document.body.appendChild(element);
      if (name === 'inline-important') element.style.setProperty('text-align', 'right');
    }
  })()`));
  const aurora = await auroraPage.evaluate(source => {
    const result = window.__ENGINE__.scriptRuntime.evalScript(
      `JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`,
    );
    if (typeof result !== 'string') throw new Error('Aurora guest returned no JSON result');
    return JSON.parse(result);
  }, measurement);
  if (aurora?.__guestError) throw new Error(`Aurora guest failed: ${aurora.__guestError}`);

  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('data:text/html,%3C!doctype%20html%3E%3Cbody%3E%3C/body%3E');
  await chromiumPage.addStyleTag({ content: stylesheet });
  await chromiumPage.evaluate(() => {
    for (const name of ['valid', 'invalidRecovery', 'important', 'inline-important']) {
      const element = document.createElement('div');
      element.className = `align-sheet-${name}`;
      document.body.appendChild(element);
      if (name === 'inline-important') element.style.setProperty('text-align', 'right');
    }
  });
  const chromium = await chromiumPage.evaluate(measurement);
  if (!aurora?.parentAlignments?.length || aurora.parentAlignments.length !== chromium?.parentAlignments?.length ||
      Object.keys(aurora.alignValues).length !== 8 || Object.keys(aurora.lastValues).length !== 8) {
    throw new Error('Incomplete paired text-alignment measurement set');
  }
  for (const side of [aurora, chromium]) {
    if (!side.shorthand || !side.recovery || !side.variables || !side.cssom ||
        side.parentAlignments.some(row => typeof row.child.align !== 'string' || typeof row.child.last !== 'string')) {
      throw new Error('Invalid text-alignment measurement shape');
    }
  }
  console.log('CSS_TEXT_ALIGN_MEASUREMENT=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS text alignment: ${aurora.parentAlignments.length} parent/child pairs plus values, resets, recovery, variables and CSSOM`);
  if (process.env.CSS_TEXT_ALIGN_ASSERT === '1') {
    assert.equal(aurora.alignValues['justify-all'].supports, true, 'retain Aurora justify-all support');
    assert.equal(aurora.lastValues['match-parent'].supports, true);
    assert.equal(aurora.shorthand.matchParent.last, 'auto', 'match-parent shorthand resets last via parent computed auto');
    assert.equal(aurora.shorthand.ordinaryReset.last, 'auto');
    assert.equal(aurora.shorthand.justifyAll.last, 'justify');
    assert.equal(aurora.shorthand.important.priorityAlign, 'important');
    assert.equal(aurora.rootMatchParent.align, 'start');
    assert.equal(aurora.rootMatchParent.last, 'start');
    assert.equal(aurora.variables.valid.alignSupports, true);
    assert.equal(aurora.variables.valid.lastSupports, true);
    assert.equal(aurora.variables.valid.align, 'justify');
    assert.equal(aurora.variables.fallback.align, 'end');
    assert.equal(aurora.variables.invalidAtComputed.align, 'center');
    assert.equal(aurora.variables.invalidAtComputed.last, 'right');
    for (const [id, row] of Object.entries(aurora.recovery)) {
      assert.equal(row.supports, false, `${id} support rejection`);
      assert.equal(row.declaredAlign, 'center', `${id} preserves text-align`);
      assert.equal(row.declaredLast, 'right', `${id} preserves text-align-last`);
      assert.equal(row.cssTextRecovery.declaredAlign, 'center', `${id} cssText recovery`);
      assert.equal(row.cssTextRecovery.declaredLast, 'right', `${id} cssText preserves prior declaration`);
    }
    for (const row of aurora.parentAlignments) {
      const expected = row.parentAlign === 'start' ? (row.direction === 'rtl' ? 'right' : 'left')
        : row.parentAlign === 'end' ? (row.direction === 'rtl' ? 'left' : 'right') : row.parentAlign;
      assert.equal(row.child.align, expected, `match-parent ${row.direction}/${row.parentAlign}/${row.childDirection}`);
      assert.equal(row.child.last, expected, `text-align-last match-parent ${row.direction}/${row.parentAlign}/${row.childDirection}`);
    }
    assert.equal(aurora.stylesheet.invalidRecovery?.align, 'left');
    assert.equal(aurora.stylesheet.invalidRecovery?.last, 'right');
    assert.equal(aurora.stylesheet.important?.align, 'center');
    assert.equal(aurora.stylesheet.inlineImportant?.align, 'center');
    assert.equal(aurora.cssom.removed, 'right');
    assert.equal(aurora.cssom.afterRemove.declaredAlign, '');
    console.log('PASS CSS text alignment production-path assertions');
  }
} finally {
  await browser.close();
}
