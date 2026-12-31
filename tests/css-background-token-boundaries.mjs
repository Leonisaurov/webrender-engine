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
      nestedUrl: "background-image: url('data:text/plain,a,(b),var(,c)/d\"e')",
      mixedLayers: "background-image: none, url('data:text/plain,a,(b),var(,c)/d\"e')",
      malformedAfterValid: 'background-size: 20px 30px; background: none center / calc(10px + ) auto',
    };
    const result = {};
    for (const id in declarations) {
      const declaration = declarations[id];
      const element = document.createElement('div');
      element.style.cssText = declaration;
      document.body.appendChild(element);
      const style = getComputedStyle(element);
      const separator = declaration.indexOf(':');
      const property = declaration.slice(0, separator).trim().split(';').pop().trim();
      const value = declaration.slice(separator + 1).trim();
      result[id] = {
        input: declaration,
        specified: element.style.cssText,
        image: style.backgroundImage,
        position: style.backgroundPosition,
        size: style.backgroundSize,
        supports: CSS.supports(property, value),
      };
      element.remove();
    }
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
      if (aurora[key].size !== 'cover' || aurora[key].position !== '50% 50%') failures.push(`slash-equivalence:${key}`);
    }
    if (aurora.calcSize.size !== 'calc(10px + 20px) auto') failures.push('calc-size-token-integrity');
    if (aurora.calcPercent.size !== 'calc(100% / 2) 30px') failures.push('calc-percentage-token-integrity');
    if (aurora.positionThree.position !== 'right 10px top') failures.push('three-component-position');
    if (aurora.positionFour.position !== 'right 10px bottom 20px') failures.push('four-component-position');
    if (aurora.invalidDimension.size !== 'auto') failures.push('invalid-calc-dimension-recovery');
    if (aurora.malformedAfterValid.size !== '20px 30px') failures.push('malformed-calc-declaration-recovery');
    if (aurora.nestedUrl.image !== chromiumResult.nestedUrl.image || aurora.mixedLayers.image !== chromiumResult.mixedLayers.image) failures.push('quoted-url-boundary-preservation');
    if (failures.length) { console.error('CSS_BACKGROUND_BOUNDARY_ASSERTIONS_FAILED=' + JSON.stringify(failures)); process.exitCode = 1; }
    else console.log('PASS CSS background token-boundary production-path assertions');
  }
} finally { await browser.close(); }
