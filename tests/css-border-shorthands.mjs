import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const parsedSheet = await page.evaluate(() => {
    const sheet = window.__auroraParseCSS('#border-sheet { margin-top: 11px; border: 6px solid green; border: 2px definitely-not-a-color; }');
    window.__ENGINE__.styleSheets.push(sheet);
    return sheet.rules.map(rule => ({ selector: rule.selectorText, declarations: rule.declarations }));
  });
  console.log('CSS_BORDER_STYLESHEET_PARSE=' + JSON.stringify(parsedSheet));
  await page.addStyleTag({ content: '#border-sheet { margin-top: 11px; border: 6px solid green; border: 2px definitely-not-a-color; }' });

  const measure = `(() => {
    document.body.innerHTML = '';
    const make = (css = '', id = '') => {
      const e = document.createElement('div');
      if (id) e.id = id;
      e.style.cssText = 'display:block;position:absolute;width:80px;height:30px;font-size:20px;' + css;
      document.body.appendChild(e);
      return e;
    };
    const sides = e => {
      const s = getComputedStyle(e);
      return Object.fromEntries(['top','right','bottom','left'].map(side => [side, {
        width: s['border' + side[0].toUpperCase() + side.slice(1) + 'Width'],
        style: s['border' + side[0].toUpperCase() + side.slice(1) + 'Style'],
        color: s['border' + side[0].toUpperCase() + side.slice(1) + 'Color'],
      }]));
    };
    const valid = make('border:2pt solid red');
    const validOrder = make('border:blue dashed .125in');
    const validSide = make('border-top:3em dotted blue');
    const stylesheet = make('', 'border-sheet');
    const widths = {};
    for (let n = 1; n <= 5; n++) {
      const e = make('border-style:solid;border-width:' + ['1px','2px','3px','4px','5px'].slice(0,n).join(' '));
      const s = getComputedStyle(e);
      widths[n] = ['Top','Right','Bottom','Left'].map(side => s['border' + side + 'Width']);
    }
    const unknown = make('border:7px solid red');
    unknown.style.setProperty('border', '2px definitely-not-a-color');
    const invalidSide = make('border-top:7px solid red');
    invalidSide.style.setProperty('border-top', '3px solid definitely-not-a-color');
    const duplicate = make('border:1px 2px solid dashed red blue');
    const sourceOrder = make('border:1px solid red;border-top:2px dashed blue;border:3px double green');
    const important = make('border:1px solid red;border-top:2px dashed blue !important;border:3px double green');
    const longhandOrder = make('border-width:1px 2px 3px 4px;border-top-width:6px;border-width:7px');
    const invalidLonghands = make('border-style:solid;border-width:8px');
    invalidLonghands.style.setProperty('border-width', '1px 2px 3px 4px 5px');
    const image = make('border-image-source:linear-gradient(red,blue);border-image-slice:25%;border-image-width:2;border-image-outset:3;border-image-repeat:round;border:2px solid red');
    const imageWide = make('border-image-source:linear-gradient(red,blue);border-image-slice:25%;border:initial');
    const imageSide = make('border-image-source:linear-gradient(red,blue);border-top:2px solid red');
    const vars = make('border:4px solid red;--bad:2px solid definitely-not-a-color;border:var(--bad)');
    const validVars = make('--good:blue solid 3px;border:var(--good)');
    const cssText = make('');
    cssText.style.cssText = 'border:1px solid red;border-top-width:4px;border:2px dashed blue';
    const removed = make('border:1px solid red');
    const removedBorderWidth = removed.style.removeProperty('border-width');
    const supports = {
      validOrder: CSS.supports('border', 'blue dashed .125in'),
      validCalc: CSS.supports('border', 'calc(1px + 2px) solid red'),
      badToken: CSS.supports('border', '2px definitely-not-a-color'),
      duplicateWidth: CSS.supports('border', '1px 2px solid red'),
      widthFive: CSS.supports('border-width', '1px 2px 3px 4px 5px'),
      negativeWidth: CSS.supports('border-width', '-1px'),
      percentWidth: CSS.supports('border-width', '10%'),
      validVar: CSS.supports('border', 'var(--x)'),
      cssWideMixed: CSS.supports('border', 'initial solid'),
    };
    const imageValues = e => {
      const s = getComputedStyle(e);
      return {declared:{source:e.style.getPropertyValue('border-image-source'),slice:e.style.getPropertyValue('border-image-slice'),width:e.style.getPropertyValue('border-image-width'),outset:e.style.getPropertyValue('border-image-outset'),repeat:e.style.getPropertyValue('border-image-repeat')},cssText:e.style.cssText,computed:{source:s.borderImageSource,slice:s.borderImageSlice,width:s.borderImageWidth,outset:s.borderImageOutset,repeat:s.borderImageRepeat}};
    };
    return {
      valid:{value:valid.style.getPropertyValue('border'), sides:sides(valid), rect:[valid.getBoundingClientRect().width,valid.getBoundingClientRect().height]},
      validOrder:{value:validOrder.style.getPropertyValue('border'),sides:sides(validOrder)},
      validSide:{value:validSide.style.getPropertyValue('border-top'),sides:sides(validSide)},
      stylesheet:{marginTop:getComputedStyle(stylesheet).marginTop,sides:sides(stylesheet)},
      borderWidthArities:widths,
      unknown:{declared:unknown.style.getPropertyValue('border'),sides:sides(unknown)},
      invalidSide:{declared:invalidSide.style.getPropertyValue('border-top'),sides:sides(invalidSide)},
      duplicate:{declared:duplicate.style.getPropertyValue('border'),sides:sides(duplicate)},
      sourceOrder:{cssText:sourceOrder.style.cssText,sides:sides(sourceOrder)},
      important:{cssText:important.style.cssText,sides:sides(important),priority:important.style.getPropertyPriority('border-top')},
      longhandOrder:{cssText:longhandOrder.style.cssText,sides:sides(longhandOrder)},
      invalidLonghands:{declared:invalidLonghands.style.getPropertyValue('border-width'),sides:sides(invalidLonghands)},
      imageAfterBorder:imageValues(image),imageAfterWide:imageValues(imageWide),imageAfterSide:imageValues(imageSide),
      variables:{declared:vars.style.getPropertyValue('border'),sides:sides(vars)},validVariables:{declared:validVars.style.getPropertyValue('border'),sides:sides(validVars)},
      cssText:{value:cssText.style.cssText,sides:sides(cssText)},
      removal:{returned:removedBorderWidth,cssText:removed.style.cssText,sides:sides(removed)},
      inlineReads:{border:valid.style.getPropertyValue('border'),borderWidth:valid.style.getPropertyValue('border-width'),top:valid.style.getPropertyValue('border-top'),topWidth:valid.style.getPropertyValue('border-top-width'),camelTopWidth:valid.style.borderTopWidth},
      supports,
    };
  })()`;
  const guest = async source => {
    const result = await page.evaluate(source => {
      const wrapped = `JSON.stringify((()=>{try{return (${source})}catch(error){return {__guestError:String(error)}}})())`;
      return window.__ENGINE__.scriptRuntime.evalScript(wrapped);
    }, source);
    if (typeof result !== 'string') throw new Error(`Aurora guest returned no result: ${String(result)}`);
    const value = JSON.parse(result);
    if (value?.__guestError) throw new Error(`Aurora guest failed: ${value.__guestError}`);
    return value;
  };
  const aurora = await guest(measure);
  const chromium = await page.evaluate(measure);
  console.log('CSS_BORDER_SHORTHANDS=' + JSON.stringify({ aurora, chromium }));

  if (process.env.CSS_BORDER_ASSERT === '1') {
    const failures = [];
    const a = aurora;
    if (a.borderWidthArities[5]?.some(value => value !== '8px')) failures.push('five-component-border-width-recovery');
    if (a.supports.badToken || a.supports.duplicateWidth || a.supports.widthFive || a.supports.negativeWidth || a.supports.percentWidth || a.supports.cssWideMixed) failures.push('supports-invalid-border-values');
    if (a.unknown.declared !== '7px solid red') failures.push('invalid-border-declaration-recovery');
    if (a.invalidSide.declared !== '7px solid red') failures.push('invalid-side-declaration-recovery');
    if (a.imageAfterBorder.source !== 'none' || a.imageAfterWide.source !== 'none' || a.imageAfterSide.source !== 'linear-gradient(red, blue)') failures.push('border-image-reset-semantics');
    if (a.sourceOrder.sides.top.width !== '3px' || a.important.sides.top.width !== '2px' || a.longhandOrder.sides.top.width !== '7px') failures.push('border-cascade-order');
    if (a.variables.sides.top.width !== '0px' || a.validVariables.sides.top.width !== '3px') failures.push('variable-substitution');
    if (failures.length) { console.error('CSS_BORDER_ASSERTIONS_FAILED=' + JSON.stringify(failures)); process.exitCode = 1; }
    else console.log('PASS CSS border shorthand production-path assertions');
  }
} finally { await browser.close(); }
