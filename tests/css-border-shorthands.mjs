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
    const invalidArities = {};
    for (let n = 1; n <= 5; n++) {
      const e = make('border-style:solid;border-width:' + ['1px','2px','3px','4px','5px'].slice(0,n).join(' '));
      const s = getComputedStyle(e);
      widths[n] = {declared:e.style.getPropertyValue('border-width'),sides:['Top','Right','Bottom','Left'].map(side => s['border' + side + 'Width'])};
    }
    for (const [property, values] of [['border-style',['solid','dashed','double','groove','ridge']],['border-color',['red','blue','green','black','white']]]) {
      const e = make('border-style:solid;border-width:8px;' + property + ':' + values.join(' '));
      const suffix = property === 'border-style' ? 'Style' : 'Color';
      invalidArities[property] = {declared:e.style.getPropertyValue(property),sides:['Top','Right','Bottom','Left'].map(side => getComputedStyle(e)['border' + side + suffix])};
    }
    const components = {};
    for (const [property, values] of [['border-width',['1px','2px','3px','4px']],['border-style',['solid','dashed','double','groove']],['border-color',['red','blue','green','black']]]) {
      components[property] = {};
      for (let n = 1; n <= 4; n++) {
        const e = make('border-style:solid;border-width:1px;border-color:red;' + property + ':' + values.slice(0,n).join(' '));
        const s = getComputedStyle(e);
        const suffix = property === 'border-width' ? 'Width' : property === 'border-style' ? 'Style' : 'Color';
        components[property][n] = {declared:e.style.getPropertyValue(property),sides:['Top','Right','Bottom','Left'].map(side => s['border' + side + suffix])};
      }
    }
    const unknown = make('border:7px solid red');
    unknown.style.setProperty('border', '2px definitely-not-a-color');
    const invalidSide = make('border-top:7px solid red');
    invalidSide.style.setProperty('border-top', '3px solid definitely-not-a-color');
    const duplicate = make('border:1px 2px solid dashed red blue');
    const sourceOrder = make('border:1px solid red;border-top:2px dashed blue;border:3px double green');
    const important = make('border:1px solid red;border-top:2px dashed blue !important;border:3px double green');
    const longhandOrder = make('border-style:solid;border-width:1px 2px 3px 4px;border-top-width:6px;border-width:7px');
    const invalidLonghands = make('border-style:solid;border-width:8px');
    invalidLonghands.style.setProperty('border-width', '1px 2px 3px 4px 5px');
    const invalidNegative = make('border-style:solid;border-width:8px');
    invalidNegative.style.setProperty('border-width', '-1px');
    const validCalc = make('border:calc(1px + 2px) solid red');
    const image = make('border-image-source:linear-gradient(red,blue);border-image-slice:25%;border-image-width:2;border-image-outset:3;border-image-repeat:round;border:2px solid red');
    const imageWide = make('border-image-source:linear-gradient(red,blue);border-image-slice:25%;border:initial');
    const imageSide = make('border-image-source:linear-gradient(red,blue);border-top:2px solid red');
    const imageWidth = make('border-image-source:linear-gradient(red,blue);border-image-slice:25%;border-width:2px');
    const imageInvalid = make('border:6px solid red;border-image-source:linear-gradient(red,blue);border-image-slice:25%;border:2px definitely-not-a-color');
    const vars = make('border:4px solid red;--bad:2px solid definitely-not-a-color;border:var(--bad)');
    const validVars = make('--good:blue solid 3px;border:var(--good)');
    const cssText = make('');
    cssText.style.cssText = 'border:1px solid red;border-top-width:4px;border:2px dashed blue';
    const removed = make('border:1px solid red');
    const removedBorderWidth = removed.style.removeProperty('border-width');
    const removedSide = make('border:1px solid red');
    const removedSideValue = removedSide.style.removeProperty('border-top');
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
      validCalc:sides(validCalc),
      validOrder:{value:validOrder.style.getPropertyValue('border'),sides:sides(validOrder)},
      validSide:{value:validSide.style.getPropertyValue('border-top'),sides:sides(validSide)},
      stylesheet:{marginTop:getComputedStyle(stylesheet).marginTop,sides:sides(stylesheet)},
      borderWidthArities:widths,
      invalidComponentArities:invalidArities,
      componentArities:components,
      unknown:{declared:unknown.style.getPropertyValue('border'),sides:sides(unknown)},
      invalidSide:{declared:invalidSide.style.getPropertyValue('border-top'),sides:sides(invalidSide)},
      duplicate:{declared:duplicate.style.getPropertyValue('border'),sides:sides(duplicate)},
      sourceOrder:{cssText:sourceOrder.style.cssText,sides:sides(sourceOrder)},
      important:{cssText:important.style.cssText,sides:sides(important),priority:important.style.getPropertyPriority('border-top')},
      longhandOrder:{cssText:longhandOrder.style.cssText,sides:sides(longhandOrder)},
      invalidLonghands:{declared:invalidLonghands.style.getPropertyValue('border-width'),sides:sides(invalidLonghands)},
      invalidNegative:{declared:invalidNegative.style.getPropertyValue('border-width'),sides:sides(invalidNegative)},
      imageAfterBorder:imageValues(image),imageAfterWide:imageValues(imageWide),imageAfterSide:imageValues(imageSide),imageAfterWidth:imageValues(imageWidth),imageAfterInvalid:imageValues(imageInvalid),
      variables:{declared:vars.style.getPropertyValue('border'),sides:sides(vars)},validVariables:{declared:validVars.style.getPropertyValue('border'),sides:sides(validVars)},
      cssText:{value:cssText.style.cssText,sides:sides(cssText)},
      removal:{returned:removedBorderWidth,cssText:removed.style.cssText,sides:sides(removed)},
      sideRemoval:{returned:removedSideValue,cssText:removedSide.style.cssText,sides:sides(removedSide)},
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
    if (a.borderWidthArities[5]?.declared !== '' || a.borderWidthArities[5]?.sides.some(value => value !== '3px')) failures.push('five-component-border-width-recovery');
    if (a.invalidComponentArities['border-style'].declared !== 'solid' || a.invalidComponentArities['border-color'].declared !== '') failures.push('five-component-border-style-color-recovery');
    if (a.supports.badToken || a.supports.duplicateWidth || a.supports.widthFive || a.supports.negativeWidth || a.supports.percentWidth || a.supports.cssWideMixed) failures.push('supports-invalid-border-values');
    if (a.unknown.declared !== '7px solid red' || a.unknown.sides.top.width !== '7px') failures.push('invalid-border-declaration-recovery');
    if (a.invalidSide.declared !== '7px solid red') failures.push('invalid-side-declaration-recovery');
    if (a.imageAfterBorder.computed.source !== 'none' || a.imageAfterWide.computed.source !== 'none' || !a.imageAfterSide.computed.source.includes('linear-gradient') || !a.imageAfterWidth.computed.source.includes('linear-gradient') || !a.imageAfterInvalid.computed.source.includes('linear-gradient')) failures.push('border-image-reset-semantics');
    if (a.sourceOrder.sides.top.width !== '3px' || a.important.sides.top.width !== '2px' || a.longhandOrder.sides.top.width !== '7px') failures.push('border-cascade-order');
    if (a.variables.sides.top.width !== '0px' || a.validVariables.sides.top.width !== '3px') failures.push('variable-substitution');
    if (a.invalidLonghands.declared !== '8px' || a.invalidLonghands.sides.top.width !== '8px' || a.invalidNegative.declared !== '8px') failures.push('invalid-border-width-recovery');
    if (a.valid.sides.top.width !== '2px' || a.validOrder.sides.top.width !== '12px' || a.validSide.sides.top.width !== '60px' || a.validCalc.top.width !== '3px') failures.push('valid-border-length-grammar');
    if (a.stylesheet.marginTop !== '11px' || a.stylesheet.sides.top.width !== '6px') failures.push('stylesheet-invalid-border-recovery');
    if (a.inlineReads.borderWidth !== '2pt' || a.inlineReads.top !== '2pt solid red' || a.inlineReads.topWidth !== '2pt') failures.push('inline-cssom-synthesized-border-reads');
    if (a.removal.returned !== '' || a.removal.sides.top.width !== '3px' || a.removal.sides.top.style !== 'solid') failures.push('inline-cssom-border-width-removal');
    if (a.sideRemoval.returned !== '' || a.sideRemoval.sides.top.width !== '0px' || a.sideRemoval.sides.top.style !== 'none' || a.sideRemoval.sides.right.width !== '1px') failures.push('inline-cssom-border-side-removal');
    if (parsedSheet[0]?.declarations?.filter(item => item.prop === 'border').length !== 1) failures.push('stylesheet-invalid-border-not-discarded');
    for (const [property, expected] of Object.entries({
      'border-width': [['1px','1px','1px','1px'],['1px','2px','1px','2px'],['1px','2px','3px','2px'],['1px','2px','3px','4px']],
      'border-style': [['solid','solid','solid','solid'],['solid','dashed','solid','dashed'],['solid','dashed','double','dashed'],['solid','dashed','double','groove']],
      'border-color': [['rgb(255, 0, 0)','rgb(255, 0, 0)','rgb(255, 0, 0)','rgb(255, 0, 0)'],['rgb(255, 0, 0)','rgb(0, 0, 255)','rgb(255, 0, 0)','rgb(0, 0, 255)'],['rgb(255, 0, 0)','rgb(0, 0, 255)','rgb(0, 128, 0)','rgb(0, 0, 255)'],['rgb(255, 0, 0)','rgb(0, 0, 255)','rgb(0, 128, 0)','rgb(0, 0, 0)']],
    })) for (let n = 1; n <= 4; n++) if (JSON.stringify(a.componentArities[property][n].sides) !== JSON.stringify(expected[n - 1])) failures.push(`${property}-arity-${n}`);
    if (a.cssText.sides.top.width !== '2px' || a.cssText.sides.top.style !== 'dashed') failures.push('cssText-shorthand-longhand-order');
    if (chromium.valid.sides.top.width !== '2px' || chromium.validOrder.sides.top.width !== '12px' || chromium.validSide.sides.top.width !== '60px') failures.push('chromium-border-length-oracle');
    if (chromium.unknown.declared !== '7px solid red' || chromium.invalidSide.declared !== '7px solid red' || chromium.stylesheet.sides.top.width !== '6px') failures.push('chromium-border-invalid-declaration-oracle');
    if (chromium.imageAfterBorder.computed.source !== 'none' || chromium.imageAfterWide.computed.source !== 'none' || !chromium.imageAfterSide.computed.source.includes('linear-gradient')) failures.push('chromium-border-image-reset-oracle');
    if (failures.length) { console.error('CSS_BORDER_ASSERTIONS_FAILED=' + JSON.stringify(failures)); process.exitCode = 1; }
    else console.log('PASS CSS border shorthand production-path assertions');
  }
} finally { await browser.close(); }
