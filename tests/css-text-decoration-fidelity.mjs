import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

function measureTextDecoration(hasPreseededStylesheet = false) {
  const inputs = {
    reordered: 'wavy 3px rebeccapurple underline overline',
    combinedLines: 'underline overline line-through',
    duplicateLine: 'underline underline 2px solid red',
    noneWithLine: 'none underline red',
    duplicateStyle: 'underline solid wavy red',
    duplicateColor: 'underline red blue',
    duplicateThickness: 'underline 2px 3px',
    invalidColor: 'underline not-a-color',
    invalidThickness: 'underline -2px',
    invalidLengthDimension: 'underline calc(1deg + 2deg)',
    validThicknessCalc: 'underline calc(1px + 2px)',
    percentageThickness: 'underline 10%',
    cssWide: 'initial',
  };
  const properties = ['text-decoration', 'text-decoration-line', 'text-decoration-style',
    'text-decoration-color', 'text-decoration-thickness', 'text-underline-offset'];
  const read = element => {
    const computed = getComputedStyle(element);
    return {
      cssText: element.style.cssText,
      declared: Object.fromEntries(properties.map(property => [property, element.style.getPropertyValue(property)])),
      computed: Object.fromEntries(properties.map(property => [property, computed.getPropertyValue(property)])),
      supports: Object.fromEntries(properties.slice(0, 5).map(property => [property,
        CSS.supports(property, element.style.getPropertyValue(property) || 'initial')])),
    };
  };
  const direct = {};
  for (const [id, input] of Object.entries(inputs)) {
    const element = document.createElement('span');
    element.style.cssText = 'text-decoration-line:overline;text-decoration-style:dotted;text-decoration-color:green;text-decoration-thickness:4px;text-underline-offset:7px';
    const before = read(element);
    const accepted = element.style.setProperty('text-decoration', input);
    direct[id] = { input, accepted, supportsInput: CSS.supports('text-decoration', input), before, after: read(element) };
    element.remove();
  }

  const order = document.createElement('span');
  order.style.cssText = 'text-decoration:underline wavy red 2px;text-decoration-style:double;text-decoration-thickness:5px';
  document.body.appendChild(order);
  const longhandAfter = read(order);
  order.style.cssText = 'text-decoration-style:double;text-decoration-thickness:5px;text-decoration:underline wavy red 2px';
  const shorthandAfter = read(order);
  order.remove();

  const important = document.createElement('span');
  important.style.cssText = 'text-decoration:underline solid red 2px !important;text-decoration:overline wavy blue 3px';
  document.body.appendChild(important);
  const priority = { style: important.style.getPropertyPriority('text-decoration'), read: read(important) };
  const removed = important.style.removeProperty('text-decoration');
  priority.removed = removed;
  priority.afterRemoval = read(important);
  important.remove();

  const parent = document.createElement('span');
  parent.style.cssText = 'color:rgb(1, 2, 3);text-decoration-line:underline;text-decoration-color:currentColor;text-decoration-thickness:2px;text-underline-offset:9px';
  const child = document.createElement('span');
  child.style.cssText = 'text-decoration:overline wavy currentColor 1em';
  parent.appendChild(child); document.body.appendChild(parent);
  const inherited = read(child);
  const reset = document.createElement('span');
  reset.style.cssText = 'text-decoration:overline double blue 3px;text-underline-offset:12px;text-decoration:initial';
  parent.appendChild(reset);
  const resetValues = read(reset);
  parent.remove();

  const variable = document.createElement('span');
  variable.style.cssText = '--deco:underline wavy purple 2px;text-decoration:var(--deco)';
  document.body.appendChild(variable);
  const variableResult = { supportsInput: CSS.supports('text-decoration', 'var(--deco)'), read: read(variable) };
  variable.style.cssText = '--deco:underline -2px;text-decoration:underline solid green 4px;text-decoration:var(--deco)';
  variableResult.invalidAtComputedTime = read(variable);
  variable.remove();

  let sheetHost = null;
  let style = null;
  if (hasPreseededStylesheet) {
    sheetHost = document.querySelector('.deco-sheet');
  } else {
    sheetHost = document.createElement('div');
    sheetHost.className = 'deco-sheet'; document.body.appendChild(sheetHost);
    style = document.createElement('style');
    style.textContent = '.deco-sheet { text-decoration: underline solid red 2px; text-decoration: underline -2px; }';
    document.head.appendChild(style);
  }
  const stylesheet = read(sheetHost);
  if (style) style.remove(); sheetHost.remove();

  const visual = document.createElement('a');
  visual.textContent = 'Decorated link';
  visual.style.cssText = 'display:inline-block;color:rgb(4, 5, 6);text-decoration:underline wavy currentColor 2px';
  document.body.appendChild(visual);
  const linkControl = { computed: read(visual), rect: (() => { const r = visual.getBoundingClientRect(); return { width: r.width, height: r.height }; })() };
  visual.remove();
  return { inputs, direct, order: { longhandAfter, shorthandAfter }, priority, inherited, resetValues, variableResult, stylesheet, linkControl };
}

const source = `(${measureTextDecoration.toString()})()`;
try {
  const auroraPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await auroraPage.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  await auroraPage.evaluate(() => {
    const engine = window.__ENGINE__;
    const target = engine.document.createElement('div');
    target.className = 'deco-sheet';
    engine.document.body.appendChild(target);
    engine.styleSheets.push(window.__auroraParseCSS('.deco-sheet { text-decoration: underline solid red 2px; text-decoration: underline -2px; }'));
    engine.invalidate('style');
    engine.computeAllStyles();
  });
  const aurora = await auroraPage.evaluate(script => {
    const result = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((()=>{try{return (${script.replace('})()', '})(true)')})()}catch(error){return {__guestError:String(error)}}})())`);
    if (typeof result !== 'string') throw new Error('Aurora guest returned no JSON');
    return JSON.parse(result);
  }, source);
  if (aurora?.__guestError) throw new Error(`Aurora guest failed: ${aurora.__guestError}`);
  const chromiumPage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await chromiumPage.goto('about:blank');
  const chromium = await chromiumPage.evaluate(source);
  if (Object.keys(aurora.direct ?? {}).length !== Object.keys(chromium.direct ?? {}).length) throw new Error('Incomplete paired text-decoration measurements');
  console.log('CSS_TEXT_DECORATION_MEASUREMENT=' + JSON.stringify({ aurora, chromium }));
  console.log(`MEASURED CSS text-decoration: ${Object.keys(aurora.direct).length} paired input cases`);
} finally { await browser.close(); }
