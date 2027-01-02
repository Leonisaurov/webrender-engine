import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const stylesheetText = '#background-sheet { background-color: rgb(9, 8, 7); background: linear-gradient(red, blue) nonsense; }';
  await page.evaluate(css => {
    const sheet = window.__auroraParseCSS(css);
    window.__ENGINE__.styleSheets.push(sheet);
  }, stylesheetText);
  await page.addStyleTag({ content: stylesheetText });
  const measure = `(() => {
    document.body.innerHTML = '';
    const make = css => {
      const e = document.createElement('div');
      e.style.cssText = 'display:block;position:absolute;width:80px;height:40px;background-color:rgb(1, 2, 3);' + css;
      document.body.appendChild(e);
      const s = getComputedStyle(e);
      return { specified: e.style.cssText, image: s.backgroundImage, color: s.backgroundColor, backgroundBlendMode: s.backgroundBlendMode,
        position: s.backgroundPosition, size: s.backgroundSize, repeat: s.backgroundRepeat,
        attachment: s.backgroundAttachment, origin: s.backgroundOrigin, clip: s.backgroundClip,
        shorthandRead: e.style.getPropertyValue('background'), rect: [e.getBoundingClientRect().width,e.getBoundingClientRect().height] };
    };
    const layersNoneFirst = make('background: none, linear-gradient(red, blue) no-repeat 10px 20px / 30px 40px;');
    const layersNoneLast = make('background: linear-gradient(red, blue) no-repeat 10px 20px / 30px 40px, none;');
    const twoImages = make('background: linear-gradient(red, blue) no-repeat 10px 20px / 30px 40px, linear-gradient(green, black) repeat-x right bottom / cover;');
    const explicitAuto = make('background: linear-gradient(red, blue) 10px 20px / auto 40px no-repeat;');
    const repeatPair = make('background: linear-gradient(red, blue) space no-repeat;');
    const prior = make('background-color: rgb(9, 8, 7); background: linear-gradient(red, blue) red, none;');
    const unknown = make('background-color: rgb(9, 8, 7); background: linear-gradient(red, blue) nonsense;');
    const duplicateImage = make('background-image: linear-gradient(black, white); background: linear-gradient(red, blue) linear-gradient(green, black);');
    const duplicateRepeat = make('background: linear-gradient(red, blue) repeat no-repeat space;');
    const invalidBoxes = make('background: linear-gradient(red, blue) border-box padding-box content-box;');
    const longhandAfter = make('background: linear-gradient(red, blue);background-color: rgb(4, 5, 6);');
    const shorthandAfter = make('background-color: rgb(4, 5, 6);background: linear-gradient(red, blue);');
    const important = make('background-color: rgb(4, 5, 6) !important;background: linear-gradient(red, blue);');
    const validVariable = make('--lab-bg: none, linear-gradient(red, blue) no-repeat 10px 20px / 30px 40px; background: var(--lab-bg);');
    const invalidVariable = make('background-color: rgb(9, 8, 7); background-image: linear-gradient(black, white); --lab-bg: linear-gradient(red, blue) nonsense; background: var(--lab-bg);');
    const fallbackVariable = make('background: var(--missing-background, linear-gradient(red, blue) no-repeat);');
    const wide = make('background-color:red;background:initial;');
    const unrelated = make('background-blend-mode:multiply;background:linear-gradient(red,blue);');
    const cssTextElement = document.createElement('div');
    cssTextElement.style.cssText = 'background-color:red;background-image:linear-gradient(red,blue);background-position:left top;background-size:20px 30px;background-repeat:no-repeat';
    const shorthandCssom = document.createElement('div');
    shorthandCssom.style.cssText = 'background:linear-gradient(red,blue) no-repeat left top / 20px 30px';
    const shorthandReads = Object.fromEntries(['background','background-image','background-position','background-size','background-repeat','background-origin','background-clip'].map(name => [name, shorthandCssom.style.getPropertyValue(name)]));
    const partialRemoval = document.createElement('div');
    partialRemoval.style.cssText = 'background:linear-gradient(red,blue) no-repeat left top / 20px 30px';
    const beforeRemovedPosition = partialRemoval.style.getPropertyValue('background-position');
    const removedPosition = partialRemoval.style.removeProperty('background-position');
    const partialRemovalResult = { beforeRemovedPosition, removedPosition, image: partialRemoval.style.getPropertyValue('background-image'), position: partialRemoval.style.getPropertyValue('background-position'), cssText: partialRemoval.style.cssText };
    const priority = document.createElement('div');
    priority.style.setProperty('background-repeat','no-repeat','important');
    const priorityResult = { value: priority.style.getPropertyValue('background-repeat'), priority: priority.style.getPropertyPriority('background-repeat') };
    const stylesheetTarget = document.createElement('div');
    stylesheetTarget.id = 'background-sheet';
    document.body.appendChild(stylesheetTarget);
    const stylesheetStyle = getComputedStyle(stylesheetTarget);
    const stylesheetResult = { cssText: stylesheetTarget.style.cssText, image: stylesheetStyle.backgroundImage, color: stylesheetStyle.backgroundColor };
    const supports = {
      noneMixed: CSS.supports('background-image','none, linear-gradient(red, blue)'),
      imageOnlyNone: CSS.supports('background-image','none'),
      validPair: CSS.supports('background','linear-gradient(red, blue) repeat no-repeat'),
      duplicateRepeat: CSS.supports('background','linear-gradient(red, blue) repeat no-repeat space'),
      badToken: CSS.supports('background','linear-gradient(red, blue) nonsense'),
      nonFinalColor: CSS.supports('background','red, linear-gradient(blue, green)'),
    };
    return {layersNoneFirst,layersNoneLast,twoImages,explicitAuto,repeatPair,prior,unknown,duplicateImage,duplicateRepeat,invalidBoxes,longhandAfter,shorthandAfter,important,validVariable,invalidVariable,fallbackVariable,wide,unrelated,stylesheet:stylesheetResult,cssText:{specified:cssTextElement.style.cssText,read:cssTextElement.style.background,position:cssTextElement.style.backgroundPosition,size:cssTextElement.style.backgroundSize,repeat:cssTextElement.style.backgroundRepeat},shorthandReads,partialRemoval:partialRemovalResult,priority:priorityResult,supports};
  })()`;
  const auroraRaw = await page.evaluate(source => {
    const result = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`);
    if (typeof result !== 'string') throw new Error(`Aurora guest returned no result: ${String(result)}`);
    return JSON.parse(result);
  }, measure);
  if (auroraRaw?.__guestError) throw new Error(`Aurora guest failed: ${auroraRaw.__guestError}`);
  const chromium = await page.evaluate(measure);
  const result = { aurora: auroraRaw, chromium };
  console.log('CSS_BACKGROUND_SHORTHAND=' + JSON.stringify(result));
  if (process.env.CSS_BACKGROUND_ASSERT === '1') {
    const failures = [];
    const a = auroraRaw;
    if (!a.layersNoneFirst.image.startsWith('none,')) failures.push('none-layer-image-alignment');
    if (a.layersNoneFirst.position.split(',').length !== 2 || a.layersNoneFirst.size.split(',').length !== 2) failures.push('none-layer-component-alignment');
    if (!a.layersNoneLast.image.startsWith('linear-gradient(') || !a.layersNoneLast.image.endsWith(', none')) failures.push('trailing-none-image-layer');
    if (a.explicitAuto.size !== 'auto 40px') failures.push('explicit-auto-size-component');
    if (a.repeatPair.repeat !== 'space no-repeat') failures.push('two-axis-repeat-component');
    if (a.prior.color !== 'rgb(9, 8, 7)') failures.push('non-final-layer-color-invalid-recovery');
    if (a.unknown.color !== 'rgb(9, 8, 7)') failures.push('unknown-token-invalid-recovery');
    if (a.duplicateImage.image !== 'linear-gradient(black, white)') failures.push('duplicate-image-invalid-recovery');
    if (a.duplicateRepeat.repeat !== 'repeat') failures.push('duplicate-repeat-invalid-recovery');
    if (!a.validVariable.image.startsWith('none,') || a.invalidVariable.image !== 'none' || a.invalidVariable.color !== 'rgba(0, 0, 0, 0)') failures.push('variable-substitution-background-atomicity');
    if (!a.fallbackVariable.image.includes('linear-gradient') || a.wide.image !== 'none' || a.wide.color !== 'rgba(0, 0, 0, 0)' || a.unrelated.backgroundBlendMode !== 'multiply') failures.push('background-fallback-wide-and-unrelated-reset');
    if (a.shorthandReads['background-image'] !== 'linear-gradient(red,blue)' || a.shorthandReads['background-position'] !== 'left top' || a.shorthandReads['background-size'] !== '20px 30px') failures.push('cssom-background-longhand-reads');
    if (a.partialRemoval.beforeRemovedPosition !== 'left top' || a.partialRemoval.removedPosition !== '' || a.partialRemoval.image !== 'linear-gradient(red,blue)' || a.partialRemoval.position !== '') failures.push('cssom-background-longhand-removal');
    if (a.priority.value !== 'no-repeat' || a.priority.priority !== 'important') failures.push('cssom-background-priority');
    if (a.longhandAfter.shorthandRead !== 'linear-gradient(red, blue) rgb(4, 5, 6)' || a.important.shorthandRead !== '') failures.push('cssom-background-shorthand-serialization-compatibility');
    if (a.invalidBoxes.origin !== 'padding-box' || a.invalidBoxes.clip !== 'border-box') failures.push('too-many-visual-boxes-invalid-recovery');
    if (a.longhandAfter.color !== 'rgb(4, 5, 6)' || a.shorthandAfter.color !== 'rgba(0, 0, 0, 0)' || a.important.color !== 'rgb(4, 5, 6)') failures.push('background-cascade-and-important-order');
    if (a.stylesheet.color !== 'rgb(9, 8, 7)' || a.stylesheet.image !== 'none') failures.push('stylesheet-invalid-shorthand-recovery');
    if (a.supports.noneMixed !== true || a.supports.badToken !== false || a.supports.duplicateRepeat !== false || a.supports.nonFinalColor !== false) failures.push('supports-background-consistency');
    if (!chromium.layersNoneFirst.image.startsWith('none, linear-gradient(') || !chromium.layersNoneLast.image.endsWith(', none') || chromium.explicitAuto.size !== 'auto 40px' || chromium.repeatPair.repeat !== 'space no-repeat' || chromium.supports.noneMixed !== true) failures.push('chromium-background-oracle-controls');
    if (chromium.partialRemoval.beforeRemovedPosition !== 'left top' || chromium.partialRemoval.removedPosition !== '') failures.push('chromium-cssom-removal-control');
    if (failures.length) { console.error('CSS_BACKGROUND_ASSERTIONS_FAILED=' + JSON.stringify(failures)); process.exitCode = 1; }
    else console.log('PASS CSS background shorthand production-path assertions');
  }
} finally { await browser.close(); }
