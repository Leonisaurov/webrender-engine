import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureTextIndent() {
  const values = {
    zero: '0', zeroLength: '0px', positiveLength: '12px', negativeLength: '-12px',
    positivePercentage: '10%', negativePercentage: '-10%', em: '1em', rem: '1.5rem', viewport: '2vw',
    calcLengthPercentage: 'calc(10% + 2px)', calcRelativeLength: 'calc(1em - 2px)',
    calcNumber: 'calc(2 + 3)', calcLengthNumber: 'calc(1px + 1)',
    calcIncompatible: 'calc(10% * 2%)',
    hanging: '12px hanging', eachLine: '12px each-line', both: '12px hanging each-line',
    reorderedBoth: 'each-line 12px hanging', relativeWithFlags: '1em hanging each-line',
    duplicateHanging: '12px hanging hanging', duplicateEachLine: '12px each-line each-line',
    flagsOnly: 'hanging each-line', multipleLengths: '12px 2em', unknownFlag: '12px unknown',
    initial: 'initial', inherit: 'inherit', unset: 'unset', revert: 'revert', revertLayer: 'revert-layer',
  };
  const read = element => {
    const computed = getComputedStyle(element);
    return {
      declared: element.style.getPropertyValue('text-indent'),
      priority: element.style.getPropertyPriority('text-indent'),
      cssText: element.style.cssText,
      accessor: String(computed.textIndent),
      getPropertyValue: computed.getPropertyValue('text-indent'),
      storedSupports: CSS.supports('text-indent', element.style.getPropertyValue('text-indent')),
    };
  };

  const direct = {};
  for (const [id, input] of Object.entries(values)) {
    const parent = document.createElement('div');
    parent.style.cssText = 'font-size:20px;width:200px;text-indent:30px';
    const element = document.createElement('div');
    element.style.cssText = 'font-size:10px;text-indent:7px';
    parent.appendChild(element);
    document.body.appendChild(parent);
    const supportsInput = CSS.supports('text-indent', input);
    element.style.setProperty('text-indent', input);
    direct[id] = { input, supportsInput, ...read(element) };
    parent.remove();
  }

  const recovery = {};
  for (const [id, input] of Object.entries({
    number: 'calc(2 + 3)', dimension: 'calc(1px + 1)', flagsOnly: 'hanging',
    duplicateFlag: '10px hanging hanging', multipleLengths: '10px 20px', unknown: '10px invalid-flag',
  })) {
    const element = document.createElement('div');
    document.body.appendChild(element);
    element.style.setProperty('text-indent', '7px');
    element.style.setProperty('text-indent', input);
    recovery[id] = { input, supportsInput: CSS.supports('text-indent', input), ...read(element) };
    element.style.cssText = 'text-indent:18px;text-indent:' + input;
    recovery[id].cssTextRecovery = read(element);
    element.remove();
  }

  const removal = document.createElement('div');
  document.body.appendChild(removal);
  removal.style.setProperty('text-indent', '2em', 'important');
  const beforeRemove = read(removal);
  const removed = removal.style.removeProperty('text-indent');
  const cssom = {
    beforeRemove, removed,
    afterRemove: read(removal),
  };
  removal.remove();

  const parent = document.createElement('div');
  parent.style.cssText = 'font-size:20px;width:200px;text-indent:1em hanging';
  const inheritedLength = document.createElement('div');
  inheritedLength.style.cssText = 'font-size:10px;text-indent:inherit';
  const inheritedPercentage = document.createElement('div');
  inheritedPercentage.style.cssText = 'font-size:10px;width:100px;text-indent:inherit';
  parent.append(inheritedLength, inheritedPercentage);
  const percentageParent = document.createElement('div');
  percentageParent.style.cssText = 'font-size:20px;width:200px;text-indent:10% each-line';
  const percentageChild = document.createElement('div');
  percentageChild.style.cssText = 'font-size:10px;width:100px;text-indent:inherit';
  percentageParent.appendChild(percentageChild);
  document.body.append(parent, percentageParent);
  const inheritance = {
    relativeParent: read(parent), relativeChild: read(inheritedLength),
    percentageParent: read(percentageParent), percentageChild: read(percentageChild),
    initialChild: (() => {
      const child = document.createElement('div');
      child.style.textIndent = 'initial';
      percentageParent.appendChild(child);
      return read(child);
    })(),
    unsetChild: (() => {
      const child = document.createElement('div');
      child.style.textIndent = 'unset';
      percentageParent.appendChild(child);
      return read(child);
    })(),
  };

  const variableParent = document.createElement('div');
  variableParent.style.cssText = 'font-size:16px;width:200px;text-indent:12px';
  const validVariable = document.createElement('div');
  validVariable.style.cssText = '--indent:calc(10% + 2px);text-indent:var(--indent)';
  const fallbackVariable = document.createElement('div');
  fallbackVariable.style.cssText = 'text-indent:var(--missing, 20%)';
  const invalidVariable = document.createElement('div');
  invalidVariable.style.cssText = '--indent:calc(2 + 3);text-indent:var(--indent)';
  variableParent.append(validVariable, fallbackVariable, invalidVariable);
  document.body.appendChild(variableParent);
  const variables = {
    valid: { supportsInput: CSS.supports('text-indent', 'var(--indent)'), ...read(validVariable) },
    fallback: { supportsInput: CSS.supports('text-indent', 'var(--missing, 20%)'), ...read(fallbackVariable) },
    invalidAtComputedValue: { supportsInput: CSS.supports('text-indent', 'var(--indent)'), ...read(invalidVariable) },
  };

  const sheetValid = document.createElement('div');
  sheetValid.className = 'indent-sheet-valid';
  const sheetInvalid = document.createElement('div');
  sheetInvalid.className = 'indent-sheet-invalid';
  document.body.append(sheetValid, sheetInvalid);
  const stylesheet = { valid: read(sheetValid), invalidRecovery: read(sheetInvalid) };

  const priority = document.createElement('div');
  priority.className = 'indent-priority';
  priority.style.setProperty('text-indent', '2em', 'important');
  document.body.appendChild(priority);
  const priorityResult = read(priority);

  return {
    values, direct, recovery, cssom, inheritance, variables, stylesheet, priority: priorityResult,
  };
}

const source = `(${measureTextIndent.toString()})()`;
const stylesheet = [
  '.indent-sheet-valid { text-indent: 10%; text-indent: calc(10% + 2px) hanging; }',
  '.indent-sheet-invalid { text-indent: 18px; text-indent: calc(1px + 1); }',
  '.indent-priority { text-indent: 20%; }',
].join('\n');

try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await auroraPage.evaluate(css => {
    window.__ENGINE__.styleSheets.push(window.__auroraParseCSS(css));
  }, stylesheet);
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
  await chromiumPage.addStyleTag({ content: stylesheet });
  const chromium = await chromiumPage.evaluate(source);
  const ids = Object.keys(aurora?.direct ?? {});
  if (ids.length !== Object.keys(chromium?.direct ?? {}).length || ids.length !== Object.keys(aurora?.values ?? {}).length) {
    throw new Error('Incomplete paired text-indent measurement set');
  }
  for (const side of [aurora, chromium]) {
    for (const id of ids) {
      const row = side.direct[id];
      if (typeof row?.supportsInput !== 'boolean' || typeof row?.storedSupports !== 'boolean' ||
          typeof row.declared !== 'string' || typeof row.accessor !== 'string' ||
          typeof row.getPropertyValue !== 'string' || typeof row.cssText !== 'string') {
        throw new Error(`Invalid paired text-indent row: ${id}`);
      }
    }
  }
  const failures = [];
  const expectedDirect = {
    zero: ['0px', '0px'], zeroLength: ['0px', '0px'], positiveLength: ['12px', '12px'],
    negativeLength: ['-12px', '-12px'], positivePercentage: ['10%', '10%'], negativePercentage: ['-10%', '-10%'],
    em: ['1em', '10px'], rem: ['1.5rem', '24px'], viewport: ['2vw', '12.8px'],
    calcLengthPercentage: ['calc(10% + 2px)', 'calc(10% + 2px)'], calcRelativeLength: ['calc(1em - 2px)', '8px'],
    hanging: ['12px hanging', '12px hanging'], eachLine: ['12px each-line', '12px each-line'],
    both: ['12px hanging each-line', '12px hanging each-line'],
    reorderedBoth: ['12px hanging each-line', '12px hanging each-line'],
    relativeWithFlags: ['1em hanging each-line', '10px hanging each-line'],
  };
  const invalidDirect = ['calcNumber', 'calcLengthNumber', 'calcIncompatible', 'duplicateHanging',
    'duplicateEachLine', 'flagsOnly', 'multipleLengths', 'unknownFlag'];
  for (const [sideName, side] of [['Aurora', aurora], ['Chromium', chromium]]) {
    for (const [id, [declared, computed]] of Object.entries(expectedDirect)) {
      const row = side.direct[id];
      if (!row.supportsInput || row.declared !== declared || row.accessor !== computed || row.getPropertyValue !== computed) {
        failures.push(`${sideName}:${id}:${JSON.stringify(row)}`);
      }
    }
    for (const id of invalidDirect) {
      const row = side.direct[id];
      if (row.supportsInput || row.declared !== '7px' || row.accessor !== '7px' || row.getPropertyValue !== '7px') {
        failures.push(`${sideName}:atomic:${id}:${JSON.stringify(row)}`);
      }
    }
    for (const id of ['initial', 'inherit', 'unset', 'revert', 'revertLayer']) {
      const expected = id === 'initial' ? '0px' : '30px';
      const row = side.direct[id];
      if (!row.supportsInput || row.accessor !== expected || row.getPropertyValue !== expected) {
        failures.push(`${sideName}:wide:${id}:${JSON.stringify(row)}`);
      }
    }
    for (const row of Object.values(side.recovery)) {
      if (row.supportsInput || row.declared !== '7px' || row.cssTextRecovery.declared !== '18px' ||
          row.accessor !== '7px' || row.cssTextRecovery.accessor !== '18px') {
        failures.push(`${sideName}:recovery:${JSON.stringify(row)}`);
      }
    }
    if (side.inheritance.relativeParent.accessor !== '20px hanging' ||
        side.inheritance.relativeChild.accessor !== '20px hanging' ||
        side.inheritance.percentageParent.accessor !== '10% each-line' ||
        side.inheritance.percentageChild.accessor !== '10% each-line' ||
        side.inheritance.unsetChild.accessor !== '10% each-line') {
      failures.push(`${sideName}:inheritance:${JSON.stringify(side.inheritance)}`);
    }
    if (sideName === 'Aurora' && side.inheritance.initialChild.accessor !== '0px') {
      failures.push(`${sideName}:initial-inheritance:${JSON.stringify(side.inheritance.initialChild)}`);
    }
    if (side.variables.valid.supportsInput !== true || side.variables.valid.accessor !== 'calc(10% + 2px)' ||
        side.variables.fallback.supportsInput !== true || side.variables.fallback.accessor !== '20%' ||
        side.variables.invalidAtComputedValue.supportsInput !== true || side.variables.invalidAtComputedValue.accessor !== '12px') {
      failures.push(`${sideName}:variables:${JSON.stringify(side.variables)}`);
    }
    if (side.stylesheet.valid.accessor !== 'calc(10% + 2px) hanging' ||
        side.stylesheet.invalidRecovery.accessor !== '18px' ||
        side.cssom.beforeRemove.accessor !== '32px' || side.cssom.beforeRemove.priority !== 'important' ||
        side.cssom.removed !== '2em' || side.cssom.afterRemove.accessor !== '0px' ||
        side.priority.accessor !== '32px' || side.priority.priority !== 'important') {
      failures.push(`${sideName}:cssom:${JSON.stringify({ stylesheet: side.stylesheet, cssom: side.cssom, priority: side.priority })}`);
    }
  }
  if (failures.length) throw new Error(`CSS text-indent assertion failures: ${failures.join('\n')}`);
  console.log('CSS_TEXT_INDENT_ASSERTIONS=PASS');
  console.log('CSS_TEXT_INDENT_BASELINE=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS text-indent: ${ids.length} paired values plus recovery, inheritance, variables, stylesheet and CSSOM`);
} finally {
  await browser.close();
}
