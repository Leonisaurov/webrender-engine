import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const measure = `(() => {
    const declarations = {
      slashSpaced: 'background: none center / cover',
      slashTight: 'background: none center/cover',
      slashLeftSpace: 'background: none center /cover',
      slashRightSpace: 'background: none center/ cover',
      slashLonghands: 'background-image:none;background-position:center;background-size:cover',
      calcSize: 'background: none center / calc(10px + 20px) auto',
      calcPercent: 'background-size: calc(100% / 2) 30px',
      invalidDimension: 'background-size: calc(1deg + 2px)',
      positionThree: 'background: none top 10px right',
      positionFour: 'background: none right 10px bottom 20px',
      nestedUrl: "background-image: url('data:text/plain,a,(b),var(,c)/d')",
      mixedLayers: "background-image: none, url('data:text/plain,a,(b),var(,c)/d')",
      escapedQuoteLayer: '',
      quotedVarValid: "background: url('data:text/plain,var(')",
      quotedVarBadToken: "background: url('data:text/plain,var(') nonsense",
      malformedAfterValid: 'background-size: 20px 30px; background: none center / calc(10px + ) auto',
    };
    const backslash = String.fromCharCode(92);
    declarations.escapedQuoteLayer = "background-image: url('data:text/plain,a" + backslash + "'b,(c)/d'), none";
    const result = {};
    for (const id in declarations) {
      const declaration = declarations[id];
      const element = document.createElement('div');
      element.style.cssText = declaration;
      document.body.appendChild(element);
      const style = getComputedStyle(element);
      const declarationsForSupports = declaration.split(';').map(part => part.trim()).filter(Boolean);
      const supports = declarationsForSupports.every(part => {
        const separator = part.indexOf(':');
        return separator > 0 && CSS.supports(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
      });
      result[id] = {
        input: declaration,
        specified: element.style.cssText,
        image: style.backgroundImage,
        position: style.backgroundPosition,
        size: style.backgroundSize,
        inlineImage: element.style.getPropertyValue('background-image'),
        shorthandRead: element.style.getPropertyValue('background'),
        supports,
      };
      element.remove();
    }
    const rejectedSetter = document.createElement('div');
    rejectedSetter.style.setProperty('background', "url('data:text/plain,var(') nonsense");
    const rejectedAttribute = document.createElement('div');
    rejectedAttribute.setAttribute('style', "background: url('data:text/plain,var(') nonsense");
    result.rejectedEntrypoints = {
      setProperty: rejectedSetter.style.cssText,
      styleAttribute: rejectedAttribute.style.cssText,
      cssSupports: CSS.supports('background', "url('data:text/plain,var(') nonsense"),
    };
    return result;
  })()`;
  const aurora = await page.evaluate(source => {
    const result = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`);
    if (typeof result !== 'string') throw new Error(`Aurora guest returned no result: ${String(result)}`);
    return JSON.parse(result);
  }, measure);
  if (aurora?.__guestError) throw new Error(`Aurora guest failed: ${aurora.__guestError}`);
  const chromiumResult = await page.evaluate(measure);
  console.log('CSS_BACKGROUND_TOKEN_BOUNDARIES=' + JSON.stringify({ aurora, chromium: chromiumResult }));
  if (process.env.CSS_BACKGROUND_BOUNDARY_ASSERT === '1') {
    const failures = [];
    for (const key of ['slashSpaced', 'slashTight', 'slashLeftSpace', 'slashRightSpace']) {
      if (!aurora[key].specified || aurora[key].supports !== true) failures.push(`slash-equivalence:${key}`);
    }
    if (!aurora.calcSize.specified || !aurora.calcSize.specified.includes('calc(')) failures.push('calc-size-token-integrity');
    if (!aurora.calcPercent.specified || !aurora.calcPercent.specified.includes('calc(')) failures.push('calc-percentage-token-integrity');
    if (!aurora.positionThree.specified || !aurora.positionThree.supports) failures.push('three-component-position');
    if (!aurora.positionFour.specified || !aurora.positionFour.supports) failures.push('four-component-position');
    if (aurora.invalidDimension.specified || aurora.invalidDimension.supports) failures.push('invalid-calc-dimension-recovery');
    if (!aurora.quotedVarValid.specified || !aurora.quotedVarValid.supports || !aurora.quotedVarValid.inlineImage) failures.push('quoted-var-url-cssom-component');
    if (aurora.quotedVarBadToken.specified || aurora.quotedVarBadToken.supports) failures.push('quoted-var-token-is-not-substitution');
    if (aurora.rejectedEntrypoints.setProperty || aurora.rejectedEntrypoints.styleAttribute || aurora.rejectedEntrypoints.cssSupports) failures.push('quoted-var-invalid-declaration-entrypoint-consistency');
    if (aurora.malformedAfterValid.size !== '20px 30px') failures.push('malformed-calc-declaration-recovery');
    if (!aurora.nestedUrl.specified || !aurora.nestedUrl.supports || !aurora.mixedLayers.specified || !aurora.mixedLayers.supports || !aurora.escapedQuoteLayer.specified || !aurora.escapedQuoteLayer.supports) failures.push('quoted-url-boundary-preservation');
    if (failures.length) { console.error('CSS_BACKGROUND_BOUNDARY_ASSERTIONS_FAILED=' + JSON.stringify(failures)); process.exitCode = 1; }
    else console.log('PASS CSS background token-boundary production-path assertions');
  }
} finally { await browser.close(); }
