// Pruebas de las funciones portadas (paridad con el motor anterior).
// Cubre :has(), FormData, URLSearchParams, toggleAttribute, replaceChildren,
// getRootNode/isConnected, insertAdjacentElement, document.write, createEvent,
// reset() de formularios, diálogos y las pseudoclases nuevas.
import pw from './cdp.mjs';
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${BASE}/?vw=1440&vh=900`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(500);

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
};

// CSS feature queries share the same capability checks as stylesheet rules.
{
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    return engine.scriptRuntime.evalScript(`
      JSON.stringify([
        CSS.supports('display', 'grid'),
        CSS.supports('display', 'bogus'),
        CSS.supports('(display: grid) and (not (display: masonry))'),
        CSS.supports('selector(:has(> p))'),
        CSS.supports('selector(::selection)'),
        CSS.supports('selector(:future-aurora)'),
        CSS.supports('width', 'calc(100% - 2rem)'),
        CSS.supports('grid-template-columns', 'repeat(2, minmax(0, 1fr))'),
        CSS.supports('display', 'masonry'),
        CSS.supports('(--custom-color: rebeccapurple)'),
        CSS.supports('margin', '1px 2px 3px 4px'),
        CSS.supports('border', '1px solid red'),
        CSS.supports('position', 'sticky'),
        CSS.supports('word-wrap', 'break-word'),
        CSS.supports('backdrop-filter', 'blur(2px)'),
        CSS.supports('filter', 'blur(2px)'),
        CSS.supports('clip-path', 'circle(50%)'),
        CSS.supports('(display: grid) and ((width: 1px) or (display: masonry))'),
        CSS.supports('(display: grid) and (width: 1px) or (display: block)'),
        CSS.supports('display', ''),
        CSS.supports('(display: grid)', undefined),
        CSS.escape('a b') === 'a' + String.fromCharCode(92) + ' b',
        CSS.supports('color', 'revert-layer'),
        CSS.supports('--custom-color', 'revert-layer'),
        CSS.supports('all', 'revert-layer'),
        CSS.supports('selector(*|rect)'),
        CSS.supports('selector(|rect)'),
        CSS.supports('selector(svg|rect)')
      ]);
    `);
  });
  check('CSS.supports y CSS.escape están disponibles en el runtime',
    actual === '[true,false,true,true,true,false,true,true,false,true,true,true,true,true,true,true,true,true,false,false,false,true,true,true,true,true,true,false]',
    actual);
}

// CSS namespace declarations resolve qualified element and attribute selectors
// in stylesheet scope, including selectors inside conditional and scoped rules.
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const svgURI = 'http://www.w3.org/2000/svg';
    const mathURI = 'http://www.w3.org/1998/Math/MathML';
    const xlinkURI = 'http://www.w3.org/1999/xlink';
    const svg = d.createElementNS(svgURI, 'svg');
    const svgRect = d.createElementNS(svgURI, 'rect');
    const circle = d.createElementNS(svgURI, 'circle');
    const link = d.createElementNS(svgURI, 'a');
    link.setAttributeNS(xlinkURI, 'xlink:href', '#target');
    svg.appendChild(svgRect); svg.appendChild(circle); svg.appendChild(link);
    const htmlRect = d.createElement('rect');
    const noNamespaceRect = d.createElementNS(null, 'rect');
    const math = d.createElementNS(mathURI, 'math');
    const mi = d.createElementNS(mathURI, 'mi');
    math.appendChild(mi);
    d.body.appendChild(svg); d.body.appendChild(htmlRect); d.body.appendChild(noNamespaceRect); d.body.appendChild(math);
    const sheet = window.__auroraParseCSS(`
      @namespace svg url("${svgURI}");
      @namespace math "${mathURI}";
      @namespace xlink url("${xlinkURI}");
      svg|rect { width: 11px; }
      rect { height: 5px; }
      *|rect { min-width: 7px; }
      svg|* { padding-top: 3px; }
      |rect { border-left-width: 4px; }
      |* { outline-offset: 2px; }
      math|mi { width: 12px; }
      missing|rect { max-width: 99px; }
      svg|a[xlink|href] { opacity: .4; }
      svg|a[*|href] { background-color: rgb(0, 128, 0); }
      svg|a[|href] { z-index: 8; }
      @media all { svg|circle { margin-top: 13px; } }
      @supports selector(svg|circle) { svg|circle { padding-left: 14px; } }
      @scope (svg|svg) { svg|circle { border-top-width: 15px; } }
    `);
    const defaultSheet = window.__auroraParseCSS(`
      @namespace url("${svgURI}");
      rect { max-height: 16px; }
      * { outline-width: 6px; }
    `);
    engine.styleSheets.push(sheet, defaultSheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const values = el => Object.fromEntries([
      'width', 'height', 'min-width', 'max-width', 'max-height', 'opacity', 'z-index', 'background-color',
      'margin-top', 'padding-top', 'padding-left', 'border-top-width', 'border-left-width', 'outline-offset', 'outline-width',
    ].map(property => [property, el._computedStyle.get(property)]));
    const beforeMutation = {
      svgRect: values(svgRect), htmlRect: values(htmlRect), noNamespaceRect: values(noNamespaceRect), mathWidth: mi._computedStyle.get('width'),
      circle: values(circle), link: values(link),
      queryWithUnknownPrefix: svg.querySelectorAll('svg|rect').length,
    };
    link.removeAttributeNS(xlinkURI, 'href');
    engine.computeAllStyles();
    const opacityAfterRemoval = link._computedStyle.get('opacity');
    svg.remove(); htmlRect.remove(); noNamespaceRect.remove(); math.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.styleSheets.splice(engine.styleSheets.indexOf(defaultSheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return { beforeMutation, opacityAfterRemoval };
  });
  const b = result.beforeMutation;
  check('CSS @namespace resuelve elementos, atributos y contextos anidados por hoja',
    b.svgRect.width === '11px' && b.svgRect.height === '5px' && b.svgRect['min-width'] === '7px' && b.svgRect['max-height'] === '16px' &&
    b.htmlRect.width === 'auto' && b.htmlRect.height === '5px' && b.htmlRect['max-height'] === 'none' &&
    b.svgRect['padding-top'] === '3px' && b.svgRect['outline-width'] === '6px' &&
    b.noNamespaceRect['border-left-width'] === '4px' && b.noNamespaceRect['outline-offset'] === '2px' &&
    result.beforeMutation.mathWidth === '12px' && b.svgRect['max-width'] === 'none' &&
    b.circle['margin-top'] === '13px' && b.circle['padding-left'] === '14px' && b.circle['border-top-width'] === '15px' &&
    b.link.opacity === '.4' && b.link['background-color'] === 'rgb(0, 128, 0)' &&
    b.link['z-index'] === 'auto' && b.queryWithUnknownPrefix === 0 &&
    result.opacityAfterRemoval === '1', JSON.stringify(result));
}

{
  const support = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify([
    CSS.supports('grid-template-areas', '"head head head" "nav main main"'),
    CSS.supports('grid-template-areas', '"nav nav" "main main"'),
    CSS.supports('grid-template-areas', '"nav main" "nav"'),
    CSS.supports('grid-template-areas', '"auto ."'),
    CSS.supports('grid-template', '"head head head" 30px "nav main main" 50px / 100px 2fr 1fr'),
    CSS.supports('grid', '"head head" 30px "nav main" 50px / 100px 1fr'),
    CSS.supports('grid', 'auto-flow dense 24px / 1fr'),
    CSS.supports('grid-area', 'main')
  ])`));
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const grid = d.createElement('div');
    grid.className = 'named-grid-probe';
    const autoGrid = d.createElement('div'); autoGrid.className = 'auto-grid-probe';
    const columnGrid = d.createElement('div'); columnGrid.className = 'column-flow-probe';
    const columnItems = Array.from({ length: 4 }, (_, index) => {
      const item = d.createElement('div'); item.className = `column-flow-item-${index}`; return item;
    });
    columnItems.forEach(item => columnGrid.appendChild(item));
    const header = d.createElement('div'); header.className = 'named-grid-header';
    const nav = d.createElement('div'); nav.className = 'named-grid-nav';
    const main = d.createElement('div'); main.className = 'named-grid-main';
    header.textContent = 'header'; nav.textContent = 'nav'; main.textContent = 'main';
    grid.appendChild(header); grid.appendChild(nav); grid.appendChild(main);
    d.body.appendChild(grid); d.body.appendChild(autoGrid); d.body.appendChild(columnGrid);
    const sheet = window.__auroraParseCSS(`
      .named-grid-probe {
        display: grid; margin-top: 100px; width: 400px; height: 80px;
        grid: "head head head" 30px "nav main main" 50px / 100px 2fr 1fr;
        gap: 0;
      }
      .named-grid-header { grid-area: head; }
      .named-grid-nav { grid-row-start: nav-start; grid-column-start: nav-start; grid-row-end: nav-end; grid-column-end: nav-end; }
      .named-grid-main { grid-area: main; }
      .auto-grid-probe { display:none; grid:auto-flow dense 24px / 1fr; }
      .column-flow-probe { display:grid; width:60px; height:40px; grid:20px 20px / AUTO-FLOW DENSE 30px; gap:0; }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const box = grid._primaryBox;
    const rect = el => ({
      x: Math.round((el._primaryBox.x - box.contentX) * 100) / 100,
      y: Math.round((el._primaryBox.y - box.contentY) * 100) / 100,
      width: Math.round(el._primaryBox.width * 100) / 100,
      height: Math.round(el._primaryBox.height * 100) / 100,
    });
    const actual = {
      areas: [rect(header), rect(nav), rect(main)],
      template: grid._computedStyle.get('grid-template-areas'),
      autoFlow: [autoGrid._computedStyle.get('grid-auto-flow'), autoGrid._computedStyle.get('grid-auto-rows'), autoGrid._computedStyle.get('grid-template-columns')],
      columnFlow: [columnGrid._computedStyle.get('grid-auto-flow'), columnGrid._computedStyle.get('grid-auto-columns'),
        ...columnItems.map(item => [
          Math.round((item._primaryBox.x - columnGrid._primaryBox.contentX) * 100) / 100,
          Math.round((item._primaryBox.y - columnGrid._primaryBox.contentY) * 100) / 100,
        ])],
    };
    grid.remove(); autoGrid.remove(); columnGrid.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('Grid ubica áreas nombradas y resuelve líneas name-start/name-end',
    support === '[true,true,false,false,true,true,true,true]' && JSON.stringify(result.areas) ===
      '[{"x":0,"y":0,"width":400,"height":30},{"x":0,"y":30,"width":100,"height":50},{"x":100,"y":30,"width":300,"height":50}]' &&
      JSON.stringify(result.autoFlow) === '["row dense","24px","1fr"]' &&
      JSON.stringify(result.columnFlow) === '["column dense","30px",[0,0],[0,20],[30,0],[30,20]]',
    JSON.stringify({ support, ...result }));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const grid = d.createElement('div'); grid.className = 'explicit-line-grid';
    const item = d.createElement('div'); item.className = 'explicit-line-item';
    const autoGrid = d.createElement('div'); autoGrid.className = 'auto-line-grid';
    const autoItem = d.createElement('div'); autoItem.className = 'auto-line-item';
    grid.appendChild(item); autoGrid.appendChild(autoItem); d.body.appendChild(grid); d.body.appendChild(autoGrid);
    const sheet = window.__auroraParseCSS(`
      .explicit-line-grid { display:grid; width:130px; height:20px; grid-template-columns:repeat(2, [track] 20px) [end] 90px; grid-template-rows:20px; }
      .explicit-line-item { grid-column-start:track 2; grid-column-end:end; grid-row:1; }
      .auto-line-grid { display:grid; width:230px; height:20px; grid-template-columns:repeat(auto-fill, [auto-col] 100px); grid-template-rows:20px; column-gap:10px; }
      .auto-line-item { grid-column-start:auto-col 2; grid-row:1; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const box = grid._primaryBox, child = item._primaryBox;
    const actual = [
      Math.round((child.x - box.contentX) * 100) / 100,
      Math.round((child.y - box.contentY) * 100) / 100,
      Math.round(child.width * 100) / 100,
      Math.round(child.height * 100) / 100,
      [
        Math.round((autoItem._primaryBox.x - autoGrid._primaryBox.contentX) * 100) / 100,
        Math.round(autoItem._primaryBox.width * 100) / 100,
      ],
      JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('grid-template-columns', 'repeat(2, [track] 20px) [end] 1fr'),
        CSS.supports('grid-column-start', 'track 2'),
        CSS.supports('grid-column-start', '0'),
        CSS.supports('grid-template-columns', '[auto] 20px'),
        CSS.supports('grid-template-columns', 'subgrid'),
        CSS.supports('grid-template-rows', 'subgrid [local-line]'),
        CSS.supports('grid-template-rows', 'subgrid repeat(2, [local-a] [local-b])'),
        CSS.supports('grid-template-columns', 'subgrid 1fr'),
        CSS.supports('grid-template-columns', 'repeat(auto-fill, minmax(100px, 1fr))'),
        CSS.supports('grid-template-columns', 'repeat(auto-fill, 1fr)')
      ])`)),
    ];
    grid.remove(); autoGrid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid resuelve nombres de línea explícitos y sus índices dentro de repeat()',
    JSON.stringify(result) === '[20,0,20,20,[110,100],[true,true,false,false,true,true,true,false,true,false]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'named-span-grid';
    const forward = d.createElement('div'); forward.className = 'named-span-forward';
    const backward = d.createElement('div'); backward.className = 'named-span-backward';
    grid.appendChild(forward); grid.appendChild(backward); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .named-span-grid { display:grid; width:120px; height:40px; grid-template-columns:[col] 30px [col] 40px [end] 50px; grid-template-rows:20px 20px; }
      .named-span-forward { grid-column:col 1 / span col; grid-row:1; }
      .named-span-backward { grid-column:span col / end; grid-row:2; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round((item._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
      Math.round((item._primaryBox.y - grid._primaryBox.contentY) * 100) / 100,
      Math.round(item._primaryBox.width * 100) / 100,
    ];
    const actual = {
      forward: rect(forward), backward: rect(backward),
      support: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('grid-column-start', 'span 2 col'),
        CSS.supports('grid-column-start', 'span col 2'),
        CSS.supports('grid-column-start', 'span 0 col'),
        CSS.supports('grid-template', '[row] 1fr / [col] 2fr'),
        CSS.supports('grid-template', 'subgrid / 1fr'),
        CSS.supports('grid', 'auto-flow 24px / 1fr'),
        CSS.supports('grid', 'auto-flow / auto-flow'),
        CSS.supports('grid-row', '1 / span rowline'),
        CSS.supports('grid-column', 'auto / span 0')
      ])`)),
    };
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid resuelve span con nombres de línea desde ambos bordes',
    JSON.stringify(result) === '{"forward":[0,0,30],"backward":[30,20,40],"support":[true,true,false,true,true,true,false,true,false]}',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const cases = [
      ['min-content min-content', 'min'],
      ['min-content max-content', 'min'],
      ['auto max-content', 'min'],
      ['max-content max-content', 'max'],
      ['auto auto', 'max'],
      ['minmax(0px,max-content) max-content', 'zero'],
    ];
    const grids = cases.map(([tracks], index) => {
      const grid = d.createElement('div'); grid.className = `grid-span-track-${index}`;
      const spanning = d.createElement('div'); spanning.className = 'grid-span-track-item';
      spanning.textContent = 'MMMMMMMM WWWWWWWW';
      const probe = d.createElement('i'); probe.className = 'grid-span-track-probe';
      grid.append(spanning, probe); d.body.appendChild(grid);
      return { grid, spanning, probe };
    });
    const trackRules = cases.map(([tracks], index) => `
      .grid-span-track-${index} { grid-template-columns:${tracks}; }
    `).join('\n');
    const sheet = window.__auroraParseCSS(`
      .grid-span-track-0, .grid-span-track-1, .grid-span-track-2,
      .grid-span-track-3, .grid-span-track-4, .grid-span-track-5 {
        display:grid; width:300px; height:40px; margin:0; grid-template-rows:20px 20px;
        justify-content:start; align-content:start; }
      ${trackRules}
      .grid-span-track-item { grid-column:1/3; grid-row:1; margin:0; font:16px/20px Arial; }
      .grid-span-track-probe { grid-column:2; grid-row:2; width:1px; height:1px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = grids.map(({ grid, spanning, probe }) => [
      Math.round((probe._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
      Math.round(engine.layoutEngine.measureMinContentBorderWidth(spanning) * 100) / 100,
      Math.round(engine.layoutEngine.measureIntrinsicWidth(spanning) * 100) / 100,
    ]);
    const nativeFrame = document.createElement('iframe');
    Object.assign(nativeFrame.style, {
      position: 'fixed', left: '-10000px', top: '0', width: '400px', height: '400px',
      border: '0', visibility: 'hidden',
    });
    document.body.append(nativeFrame);
    const nativeDocument = nativeFrame.contentDocument;
    nativeDocument.documentElement.style.margin = '0';
    nativeDocument.body.style.margin = '0';
    const native = cases.map(([tracks], index) => {
      const grid = nativeDocument.createElement('div');
      Object.assign(grid.style, {
        display: 'grid', position: 'absolute', left: '0', top: `${index * 50}px`,
        width: '300px', height: '40px', gridTemplateColumns: tracks,
        gridTemplateRows: '20px 20px', columnGap: '0', rowGap: '0',
        justifyContent: 'start', alignContent: 'start', boxSizing: 'content-box',
        margin: '0', padding: '0', border: '0', font: '16px/20px Arial', visibility: 'hidden',
      });
      const spanning = nativeDocument.createElement('div');
      Object.assign(spanning.style, { gridColumn: '1 / 3', gridRow: '1', margin: '0' });
      spanning.textContent = 'MMMMMMMM WWWWWWWW';
      const probe = nativeDocument.createElement('i');
      Object.assign(probe.style, { gridColumn: '2', gridRow: '2', width: '1px', height: '1px', margin: '0' });
      grid.append(spanning, probe); nativeDocument.body.append(grid);
      const position = probe.getBoundingClientRect().x - grid.getBoundingClientRect().x;
      grid.remove();
      return Math.round(position * 100) / 100;
    });
    nativeFrame.remove();
    for (const { grid } of grids) grid.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return { actual, native };
  });
  check('Grid spans resuelven mínimo y máximo por separado según sus funciones de pista',
    result.actual.length === result.native.length && result.actual.every(([position], index) =>
      Math.abs(position - result.native[index]) < 2),
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'negative-grid-lines';
    const lastTrack = d.createElement('div'); lastTrack.className = 'negative-grid-last';
    const allTracks = d.createElement('div'); allTracks.className = 'negative-grid-all';
    grid.append(lastTrack, allTracks); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .negative-grid-lines { display:grid; width:120px; height:30px; margin:0;
        grid-template-columns:30px 40px 50px; grid-template-rows:10px 20px; }
      .negative-grid-last { grid-column:-2 / -1; grid-row:-2 / -1; }
      .negative-grid-all { grid-column:1 / -1; grid-row:1 / -1; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = element => [
      Math.round(element._primaryBox.x - grid._primaryBox.contentX),
      Math.round(element._primaryBox.y - grid._primaryBox.contentY),
      Math.round(element._primaryBox.width), Math.round(element._primaryBox.height),
    ];
    const result = [rect(lastTrack), rect(allTracks)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid interpreta líneas negativas desde la última línea explícita en ambos ejes',
    JSON.stringify(result) === '[[70,10,50,20],[0,0,120,30]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-leading-implicit';
    const before = d.createElement('div'); before.className = 'grid-leading-implicit-before';
    const explicit = d.createElement('div'); explicit.className = 'grid-leading-implicit-explicit';
    grid.append(before, explicit); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-leading-implicit { display:grid; width:150px; height:80px; margin:0;
        grid-template-columns:40px 50px; grid-template-rows:20px 30px;
        grid-auto-columns:30px; grid-auto-rows:15px; justify-content:start; align-content:start; }
      .grid-leading-implicit-before { grid-column:-4 / -3; grid-row:-4 / -3;
        width:10px; height:10px; margin:0; justify-self:start; align-self:start; }
      .grid-leading-implicit-explicit { grid-column:1; grid-row:1; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
      Math.round(item._primaryBox.width), Math.round(item._primaryBox.height),
    ];
    const result = [rect(before), rect(explicit)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid crea pistas implícitas antes del grid explícito para líneas negativas fuera de rango',
    JSON.stringify(result) === '[[0,0,10,10],[30,15,40,20]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-auto-span-overflow';
    const spanning = d.createElement('div'); spanning.className = 'grid-auto-span-overflow-item';
    const next = d.createElement('div'); next.className = 'grid-auto-span-overflow-next';
    grid.append(spanning, next); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-auto-span-overflow { display:grid; width:100px; height:60px; margin:0;
        grid-template-columns:50px; grid-template-rows:20px; grid-auto-columns:25px;
        grid-auto-rows:20px; grid-auto-flow:row; justify-content:start; align-content:start; }
      .grid-auto-span-overflow-item { grid-column:span 2; height:10px; margin:0; align-self:start; }
      .grid-auto-span-overflow-next { width:1px; height:10px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const result = [
      Math.round(spanning._primaryBox.width),
      Math.round(next._primaryBox.y - grid._primaryBox.contentY),
    ];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid auto-placement admite spans mayores que la plantilla y continúa en la fila siguiente',
    JSON.stringify(result) === '[75,20]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-end-line-order';
    const automatic = d.createElement('div'); automatic.className = 'grid-end-line-order-auto';
    const endPositioned = d.createElement('div'); endPositioned.className = 'grid-end-line-order-end';
    grid.append(automatic, endPositioned); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-end-line-order { display:grid; width:100px; height:40px; margin:0;
        grid-template-columns:50px 50px; grid-template-rows:20px 20px; grid-auto-flow:row;
        justify-content:start; align-content:start; }
      .grid-end-line-order-auto, .grid-end-line-order-end { width:10px; height:10px;
        margin:0; justify-self:start; align-self:start; }
      .grid-end-line-order-end { grid-column-end:2; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
    ];
    const result = [rect(automatic), rect(endPositioned)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid reserva antes del auto-placement un eje fijado por grid-column-end',
    JSON.stringify(result) === '[[50,0],[0,0]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-row-end-order';
    const automatic = d.createElement('div'); automatic.className = 'grid-row-end-order-auto';
    const endPositioned = d.createElement('div'); endPositioned.className = 'grid-row-end-order-end';
    grid.append(automatic, endPositioned); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-row-end-order { display:grid; width:100px; height:40px; margin:0;
        grid-template-columns:50px 50px; grid-template-rows:20px 20px; grid-auto-flow:row;
        justify-content:start; align-content:start; }
      .grid-row-end-order-auto, .grid-row-end-order-end { width:10px; height:10px;
        margin:0; justify-self:start; align-self:start; }
      .grid-row-end-order-end { grid-row-end:2; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
    ];
    const result = [rect(automatic), rect(endPositioned)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid conserva el orden del documento para filas fijadas y columnas automáticas',
    JSON.stringify(result) === '[[0,0],[50,0]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-order-placement';
    const later = d.createElement('div'); later.className = 'grid-order-placement-later';
    const earlier = d.createElement('div'); earlier.className = 'grid-order-placement-earlier';
    grid.append(later, earlier); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-order-placement { display:grid; width:100px; height:20px; margin:0;
        grid-template-columns:50px 50px; grid-template-rows:20px; grid-auto-flow:row;
        justify-content:start; align-content:start; }
      .grid-order-placement-later, .grid-order-placement-earlier { width:10px; height:10px;
        margin:0; justify-self:start; align-self:start; }
      .grid-order-placement-later { order:1; }
      .grid-order-placement-earlier { order:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
    ];
    const result = [rect(later), rect(earlier)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid auto-placement usa el orden CSS de order antes de asignar celdas',
    JSON.stringify(result) === '[[50,0],[0,0]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-mixed-content-order';
    const middle = d.createElement('div'); middle.id = 'grid-mixed-content-middle';
    grid.appendChild(d.createTextNode('A'));
    grid.appendChild(middle);
    grid.appendChild(d.createTextNode('B'));
    d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-mixed-content-order { display:grid; width:100px; height:60px; margin:0;
        grid-template-columns:100px; grid-template-rows:20px 20px 20px;
        justify-content:start; align-content:start; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = grid._primaryBox.children.map(box => {
      const label = box.element === middle ? 'middle' : box.element.textContent;
      return [label, Math.round(box.x - grid._primaryBox.contentX),
        Math.round(box.y - grid._primaryBox.contentY)];
    });
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid conserva el orden de documento entre items de texto anónimos y elementos',
    JSON.stringify(result) === '[["A",0,0],["middle",0,20],["B",0,40]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const majorGrid = d.createElement('div'); majorGrid.className = 'grid-column-flow-major';
    const majorAuto = d.createElement('div'); majorAuto.className = 'grid-column-flow-major-auto';
    const rowEnd = d.createElement('div'); rowEnd.className = 'grid-column-flow-major-row-end';
    majorGrid.append(majorAuto, rowEnd); d.body.appendChild(majorGrid);

    const minorGrid = d.createElement('div'); minorGrid.className = 'grid-column-flow-minor';
    const minorAuto = d.createElement('div'); minorAuto.className = 'grid-column-flow-minor-auto';
    const columnEnd = d.createElement('div'); columnEnd.className = 'grid-column-flow-minor-column-end';
    minorGrid.append(minorAuto, columnEnd); d.body.appendChild(minorGrid);
    const sheet = window.__auroraParseCSS(`
      .grid-column-flow-major, .grid-column-flow-minor { display:grid; width:100px; height:40px;
        margin:0; grid-template-columns:50px 50px; grid-template-rows:20px 20px;
        grid-auto-flow:column; justify-content:start; align-content:start; }
      .grid-column-flow-major-auto, .grid-column-flow-major-row-end,
      .grid-column-flow-minor-auto, .grid-column-flow-minor-column-end { width:10px; height:10px;
        margin:0; justify-self:start; align-self:start; }
      .grid-column-flow-major-row-end { grid-row-end:2; }
      .grid-column-flow-minor-column-end { grid-column-end:2; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = (item, grid) => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
    ];
    const result = [
      [rect(majorAuto, majorGrid), rect(rowEnd, majorGrid)],
      [rect(minorAuto, minorGrid), rect(columnEnd, minorGrid)],
    ];
    majorGrid.remove(); minorGrid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid column-flow reserva filas definidas y respeta el orden en columnas automáticas',
    JSON.stringify(result) === '[[[0,20],[0,0]],[[0,0],[0,20]]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeGrid = (className, autoFlow) => {
      const grid = d.createElement('div'); grid.className = className;
      const spanning = [0, 1].map(index => {
        const item = d.createElement('div'); item.className = `${className}-span-${index}`; grid.append(item); return item;
      });
      const trailing = d.createElement('div'); trailing.className = `${className}-trailing`; grid.append(trailing);
      d.body.append(grid);
      return { grid, spanning, trailing, autoFlow };
    };
    const normal = makeGrid('grid-dense-normal', 'row');
    const dense = makeGrid('grid-dense-dense', 'row dense');
    const sheet = window.__auroraParseCSS(`
      .grid-dense-normal, .grid-dense-dense { display:grid; width:150px; height:40px; margin:0;
        grid-template-columns:50px 50px 50px; grid-template-rows:20px 20px;
        grid-auto-flow:row; grid-auto-rows:20px; justify-content:start; align-content:start; }
      .grid-dense-dense { grid-auto-flow:row dense; }
      .grid-dense-normal-span-0, .grid-dense-normal-span-1,
      .grid-dense-dense-span-0, .grid-dense-dense-span-1 { grid-column:span 2; }
      .grid-dense-normal-span-0, .grid-dense-normal-span-1, .grid-dense-normal-trailing,
      .grid-dense-dense-span-0, .grid-dense-dense-span-1, .grid-dense-dense-trailing {
        width:10px; height:10px; margin:0; justify-self:start; align-self:start;
      }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const top = (item, grid) => Math.round(item._primaryBox.y - grid._primaryBox.contentY);
    const result = [top(normal.trailing, normal.grid), top(dense.trailing, dense.grid)];
    normal.grid.remove(); dense.grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid dense vuelve a buscar huecos anteriores que el flujo normal deja vacíos',
    JSON.stringify(result) === '[20,0]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-margin-sizing';
    const automatic = d.createElement('div'); automatic.className = 'grid-margin-sizing-auto';
    const percentage = d.createElement('div'); percentage.className = 'grid-margin-sizing-percent';
    grid.append(automatic, percentage); d.body.append(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-margin-sizing { display:grid; width:200px; height:20px; margin:0;
        grid-template-columns:100px 100px; grid-template-rows:20px; justify-content:start; align-content:start; }
      .grid-margin-sizing-auto, .grid-margin-sizing-percent { height:10px; margin:0 20px 0 10px; }
      .grid-margin-sizing-percent { grid-column:2; width:50%; justify-self:start; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.width),
    ];
    const result = [rect(automatic), rect(percentage)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid resta márgenes una vez y resuelve porcentajes contra el área completa de la celda',
    JSON.stringify(result) === '[[10,70],[110,50]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-stretch-box-sizing';
    const contentBox = d.createElement('div'); contentBox.className = 'grid-stretch-box-sizing-content';
    const borderBox = d.createElement('div'); borderBox.className = 'grid-stretch-box-sizing-border';
    grid.append(contentBox, borderBox); d.body.append(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-stretch-box-sizing { display:grid; width:100px; height:100px; margin:0;
        grid-template-columns:100px; grid-template-rows:50px 50px; justify-content:start; align-content:start; }
      .grid-stretch-box-sizing-content, .grid-stretch-box-sizing-border { width:10px; margin:3px 0 7px;
        padding:5px; border:2px solid red; align-self:stretch; }
      .grid-stretch-box-sizing-border { grid-row:2; box-sizing:border-box; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
      Math.round(item._primaryBox.height),
    ];
    const result = [rect(contentBox), rect(borderBox)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid stretch ajusta padding y borde según box-sizing y conserva los márgenes',
    JSON.stringify(result) === '[[3,40],[53,40]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-aspect-ratio-transfer';
    const fromHeight = d.createElement('div'); fromHeight.className = 'grid-aspect-ratio-from-height';
    const fromWidth = d.createElement('div'); fromWidth.className = 'grid-aspect-ratio-from-width';
    const intrinsic = d.createElement('img'); intrinsic.className = 'grid-aspect-ratio-intrinsic';
    intrinsic._loadedImage = { naturalWidth: 60, naturalHeight: 20 };
    grid.append(fromHeight, fromWidth, intrinsic); d.body.append(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-aspect-ratio-transfer { display:grid; width:200px; height:100px; margin:0;
        grid-template-columns:100px 100px; grid-template-rows:50px 50px; justify-content:start; align-content:start; }
      .grid-aspect-ratio-from-height, .grid-aspect-ratio-from-width { margin:0; aspect-ratio:2 / 1; }
      .grid-aspect-ratio-from-height { height:20px; }
      .grid-aspect-ratio-from-width { grid-column:2; width:40px; }
      .grid-aspect-ratio-intrinsic { grid-row:2; width:auto; height:20px; aspect-ratio:auto 1 / 1; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = item => [
      Math.round(item._primaryBox.x - grid._primaryBox.contentX),
      Math.round(item._primaryBox.y - grid._primaryBox.contentY),
      Math.round(item._primaryBox.width), Math.round(item._primaryBox.height),
    ];
    const result = [rect(fromHeight), rect(fromWidth), rect(intrinsic)];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid transfiere aspect-ratio desde una altura definida y evita estirar el item',
    JSON.stringify(result) === '[[0,0,40,20],[100,0,40,20],[0,50,60,20]]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-spanning-contribution';
    const spanning = d.createElement('div'); spanning.className = 'grid-spanning-contribution-item';
    const probe = d.createElement('div'); probe.className = 'grid-spanning-contribution-probe';
    grid.append(spanning, probe); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .grid-spanning-contribution { display:grid; width:100px; height:30px; margin:0;
        grid-template-columns:80px auto; grid-template-rows:20px 10px; grid-auto-columns:auto;
        justify-content:start; }
      .grid-spanning-contribution-item { grid-column:1 / 3; grid-row:1; width:100px; margin:0; }
      .grid-spanning-contribution-probe { grid-column:3; grid-row:2; width:1px; height:1px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const x = Math.round(probe._primaryBox.x - grid._primaryBox.contentX);
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return x;
  });
  check('Grid resta las pistas fijas antes de repartir aportes de items que abarcan varias pistas',
    result === 100, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeGrid = name => {
      const grid = d.createElement('div'); grid.className = name;
      const item = d.createElement('div'); item.className = `${name}-item`; item.textContent = 'alpha beta';
      grid.appendChild(item); d.body.appendChild(grid);
      return { grid, item };
    };
    const min = makeGrid('grid-min-content-track');
    const max = makeGrid('grid-max-content-track');
    const sheet = window.__auroraParseCSS(`
      .grid-min-content-track, .grid-max-content-track { display:grid; position:fixed; top:500px;
        width:200px; height:20px; grid-template-rows:20px; justify-content:start; font:16px/20px Arial; }
      .grid-min-content-track { left:500px; grid-template-columns:min-content; }
      .grid-max-content-track { left:800px; grid-template-columns:max-content; }
      .grid-min-content-track-item, .grid-max-content-track-item { grid-row:1; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const result = [Math.round(min.item._primaryBox.width), Math.round(max.item._primaryBox.width)];
    min.grid.remove(); max.grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid separa el aporte min-content del ancho max-content en pistas intrínsecas',
    result[0] > 0 && result[0] < result[1], JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeGrid = name => {
      const grid = d.createElement('div'); grid.className = name;
      const item = d.createElement('div'); item.className = `${name}-item`; item.textContent = 'WWWWWWWW';
      const probe = d.createElement('div'); probe.className = `${name}-probe`;
      grid.append(item, probe); d.body.append(grid);
      return { grid, probe };
    };
    const withMargins = makeGrid('grid-min-content-margins');
    const withoutMargins = makeGrid('grid-min-content-baseline');
    const sheet = window.__auroraParseCSS(`
      .grid-min-content-margins, .grid-min-content-baseline { display:grid; width:300px; height:20px; margin:0;
        grid-template-columns:min-content min-content; grid-template-rows:20px;
        justify-content:start; align-content:start; font:16px/20px Arial; }
      .grid-min-content-margins-item, .grid-min-content-baseline-item { grid-column:1; grid-row:1;
        justify-self:start; align-self:start; }
      .grid-min-content-margins-item { margin:0 10px; }
      .grid-min-content-baseline-item { margin:0; }
      .grid-min-content-margins-probe, .grid-min-content-baseline-probe { grid-column:2; grid-row:1;
        width:1px; height:1px; margin:0; justify-self:start; align-self:start; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const position = (probe, grid) => Math.round(probe._primaryBox.x - grid._primaryBox.contentX);
    const result = [position(withMargins.probe, withMargins.grid), position(withoutMargins.probe, withoutMargins.grid)];
    withMargins.grid.remove(); withoutMargins.grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid incluye los márgenes del item en el aporte min-content de la pista',
    result[0] - result[1] === 20, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const outer = d.createElement('div'); outer.className = 'subgrid-parent';
    const nested = d.createElement('div'); nested.className = 'subgrid-child';
    const probe = d.createElement('div'); probe.className = 'subgrid-probe';
    const first = d.createElement('div'); first.className = 'subgrid-first';
    const named = d.createElement('div'); named.className = 'subgrid-named';
    nested.append(first, named); outer.append(nested, probe); d.body.appendChild(outer);
    const sheet = window.__auroraParseCSS(`
      .subgrid-parent { display:grid; width:280px; height:90px; margin:20px;
        grid-template-columns:[outer] 60px [sub-start] 80px [middle] 100px [end];
        grid-template-rows:[top] 30px [middle-row] 50px [bottom]; gap:10px; }
      .subgrid-probe { grid-column:1; grid-row:1; height:1px; margin:0; }
      .subgrid-child { display:grid; margin:0; grid-column:sub-start / end; grid-row:top / bottom;
        grid-template-columns:subgrid [inner-start]; grid-template-rows:subgrid; }
      .subgrid-first { grid-column:inner-start / middle; grid-row:1; height:10px; margin:0; }
      .subgrid-named { grid-column:middle / end; grid-row:middle-row / bottom; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = el => [el._primaryBox.x - outer._primaryBox.contentX, el._primaryBox.y - outer._primaryBox.contentY,
      el._primaryBox.width, el._primaryBox.height].map(value => Math.round(value * 100) / 100);
    const actual = { nested: rect(nested), first: rect(first), named: rect(named), probe: rect(probe),
      support: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('grid-template-columns','subgrid [local]'),
        CSS.supports('grid-template-rows','subgrid repeat(2, [local])'),
        CSS.supports('grid-template-columns','subgrid 1fr'),
        CSS.supports('grid-template-columns','subgrid repeat(0, [local])')
      ])`)) };
    outer.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid subgrid hereda tamaño de pistas, gaps y nombres de línea en ambos ejes',
    JSON.stringify(result) === '{"nested":[70,0,190,90],"first":[70,0,80,10],"named":[160,40,100,50],"probe":[0,0,60,1],"support":[true,true,false,false]}',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const parent = d.createElement('div'); parent.className = 'subgrid-intrinsic-parent';
    const nested = d.createElement('div'); nested.className = 'subgrid-intrinsic-child';
    const narrow = d.createElement('div'); narrow.className = 'subgrid-intrinsic-narrow';
    const wide = d.createElement('div'); wide.className = 'subgrid-intrinsic-wide';
    nested.append(narrow, wide); parent.appendChild(nested); d.body.appendChild(parent);
    const frParent = d.createElement('div'); frParent.className = 'subgrid-fr-parent';
    const frNested = d.createElement('div'); frNested.className = 'subgrid-fr-child';
    const frNarrow = d.createElement('div'); frNarrow.className = 'subgrid-fr-narrow';
    const frWide = d.createElement('div'); frWide.className = 'subgrid-fr-wide';
    frNested.append(frNarrow, frWide); frParent.appendChild(frNested); d.body.appendChild(frParent);
    const sheet = window.__auroraParseCSS(`
      .subgrid-intrinsic-parent { display:grid; position:fixed; left:900px; top:400px; width:100px;
        height:30px; grid-template-columns:auto auto; grid-template-rows:30px; justify-content:start; }
      .subgrid-intrinsic-child { display:grid; margin:0; grid-column:1 / 3; grid-row:1; grid-template-columns:subgrid; }
      .subgrid-intrinsic-narrow { grid-column:1; width:50px; height:10px; margin:0; }
      .subgrid-intrinsic-wide { grid-column:2; width:120px; height:10px; margin:0; }
      .subgrid-fr-parent { display:grid; position:fixed; left:900px; top:450px; width:100px;
        height:30px; grid-template-columns:1fr 1fr; grid-template-rows:30px; }
      .subgrid-fr-child { display:grid; margin:0; grid-column:1 / 3; grid-row:1; grid-template-columns:subgrid; }
      .subgrid-fr-narrow { grid-column:1; width:80px; height:10px; margin:0; }
      .subgrid-fr-wide { grid-column:2; width:20px; height:10px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = [
      Math.round(nested._primaryBox.width),
      Math.round(narrow._primaryBox.x - nested._primaryBox.contentX),
      Math.round(narrow._primaryBox.width),
      Math.round(wide._primaryBox.x - nested._primaryBox.contentX),
      Math.round(wide._primaryBox.width),
      Math.round(frNarrow._primaryBox.width),
      Math.round(frWide._primaryBox.x - frNested._primaryBox.contentX),
      Math.round(frWide._primaryBox.width),
    ];
    parent.remove(); frParent.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid subgrid aporta tamaños intrínsecos distintos a cada pista del padre',
    JSON.stringify(result) === '[170,0,50,50,120,80,80,20]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const subgridParent = d.createElement('div'); subgridParent.className = 'subgrid-text-parent';
    const nested = d.createElement('div'); nested.className = 'subgrid-text-nested'; nested.textContent = 'WWWWWWWW';
    const subgridProbe = d.createElement('div'); subgridProbe.className = 'subgrid-text-probe';
    subgridParent.append(nested, subgridProbe); d.body.append(subgridParent);

    const baselineParent = d.createElement('div'); baselineParent.className = 'subgrid-text-parent';
    const baselineItem = d.createElement('div'); baselineItem.className = 'subgrid-text-baseline-item'; baselineItem.textContent = 'WWWWWWWW';
    const baselineProbe = d.createElement('div'); baselineProbe.className = 'subgrid-text-probe';
    baselineParent.append(baselineItem, baselineProbe); d.body.append(baselineParent);
    const sheet = window.__auroraParseCSS(`
      .subgrid-text-parent { display:grid; width:300px; height:30px; margin:0;
        grid-template-columns:auto auto; grid-template-rows:30px; justify-content:start; align-content:start; }
      .subgrid-text-nested { display:grid; margin:0; grid-column:1/3; grid-row:1;
        grid-template-columns:subgrid; font:16px/20px Arial; }
      .subgrid-text-baseline-item { grid-column:1; grid-row:1; margin:0; font:16px/20px Arial; }
      .subgrid-text-probe { grid-column:2; grid-row:1; width:1px; height:1px; margin:0; justify-self:start; align-self:start; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const offset = (probe, parent) => Math.round(probe._primaryBox.x - parent._primaryBox.contentX);
    const result = [offset(subgridProbe, subgridParent), offset(baselineProbe, baselineParent)];
    subgridParent.remove(); baselineParent.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid subgrid asigna texto anónimo a su primera pista y conserva el aporte intrínseco',
    result[0] > 0 && result[0] === result[1], JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const nestedParent = d.createElement('div'); nestedParent.className = 'subgrid-mixed-parent';
    const nested = d.createElement('div'); nested.className = 'subgrid-mixed-child';
    nested.appendChild(d.createTextNode('WWWWWWWW'));
    const nestedCell = d.createElement('div'); nestedCell.className = 'subgrid-mixed-cell'; nested.appendChild(nestedCell);
    const nestedProbe = d.createElement('div'); nestedProbe.className = 'subgrid-mixed-probe';
    nestedParent.append(nested, nestedProbe); d.body.append(nestedParent);

    const baselineParent = d.createElement('div'); baselineParent.className = 'subgrid-mixed-parent';
    const baselineText = d.createElement('div'); baselineText.className = 'subgrid-mixed-text';
    baselineText.textContent = 'WWWWWWWW';
    const baselineCell = d.createElement('div'); baselineCell.className = 'subgrid-mixed-cell';
    const baselineProbe = d.createElement('div'); baselineProbe.className = 'subgrid-mixed-probe';
    baselineParent.append(baselineText, baselineCell, baselineProbe); d.body.append(baselineParent);

    const sheet = window.__auroraParseCSS(`
      .subgrid-mixed-parent { display:grid; width:400px; height:30px; margin:0;
        grid-template-columns:auto auto auto; grid-template-rows:30px; justify-content:start; align-content:start; }
      .subgrid-mixed-child { display:grid; margin:0; grid-column:1/3; grid-row:1;
        grid-template-columns:subgrid; font:16px/20px Arial; }
      .subgrid-mixed-text { grid-column:1; grid-row:1; margin:0; font:16px/20px Arial; }
      .subgrid-mixed-cell { grid-column:2; grid-row:1; width:60px; height:10px; margin:0; }
      .subgrid-mixed-probe { grid-column:3; grid-row:1; width:1px; height:1px; margin:0; justify-self:start; align-self:start; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const offset = (probe, parent) => Math.round(probe._primaryBox.x - parent._primaryBox.contentX);
    const actual = [offset(nestedProbe, nestedParent), offset(baselineProbe, baselineParent)];
    nestedParent.remove(); baselineParent.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid subgrid mezcla texto anónimo y elementos sin perder aportes por pista',
    result[0] > 0 && result[0] === result[1], JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const parent = d.createElement('div'); parent.className = 'row-subgrid-parent';
    const nested = d.createElement('div'); nested.className = 'row-subgrid-child';
    const first = d.createElement('div'); first.className = 'row-subgrid-first';
    const second = d.createElement('div'); second.className = 'row-subgrid-second';
    nested.append(first, second); parent.appendChild(nested); d.body.appendChild(parent);
    const sheet = window.__auroraParseCSS(`
      .row-subgrid-parent { display:grid; width:120px; margin:0; grid-template-columns:120px;
        grid-template-rows:auto auto; row-gap:10px; }
      .row-subgrid-child { display:grid; margin:0; grid-column:1; grid-row:1 / 3;
        grid-template-columns:subgrid; grid-template-rows:subgrid; row-gap:0; }
      .row-subgrid-first { grid-column:1; grid-row:1; height:30px; margin:0; }
      .row-subgrid-second { grid-column:1; grid-row:2; height:60px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const result = [
      Math.round(parent._primaryBox.height), Math.round(nested._primaryBox.height),
      Math.round(first._primaryBox.y - parent._primaryBox.contentY), Math.round(first._primaryBox.height),
      Math.round(second._primaryBox.y - parent._primaryBox.contentY), Math.round(second._primaryBox.height),
    ];
    parent.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid subgrid transmite aportes de altura por pista y hereda el row-gap del padre',
    JSON.stringify(result) === '[100,100,0,30,40,60]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const nestedParent = d.createElement('div'); nestedParent.className = 'row-subgrid-mixed-parent';
    const nested = d.createElement('div'); nested.className = 'row-subgrid-mixed-child';
    nested.appendChild(d.createTextNode('A'));
    const nestedCell = d.createElement('div'); nestedCell.className = 'row-subgrid-mixed-cell'; nested.appendChild(nestedCell);
    const nestedProbe = d.createElement('div'); nestedProbe.className = 'row-subgrid-mixed-probe';
    nestedParent.append(nested, nestedProbe); d.body.append(nestedParent);

    const baselineParent = d.createElement('div'); baselineParent.className = 'row-subgrid-mixed-parent';
    const baselineText = d.createElement('div'); baselineText.className = 'row-subgrid-mixed-text'; baselineText.textContent = 'A';
    const baselineCell = d.createElement('div'); baselineCell.className = 'row-subgrid-mixed-cell';
    const baselineProbe = d.createElement('div'); baselineProbe.className = 'row-subgrid-mixed-probe';
    baselineParent.append(baselineText, baselineCell, baselineProbe); d.body.append(baselineParent);

    const sheet = window.__auroraParseCSS(`
      .row-subgrid-mixed-parent { display:grid; width:100px; margin:0; grid-template-columns:100px;
        grid-template-rows:auto auto auto; row-gap:5px; align-content:start; }
      .row-subgrid-mixed-child { display:grid; margin:0; grid-column:1; grid-row:1/3;
        grid-template-columns:subgrid; grid-template-rows:subgrid; font:16px/24px Arial; }
      .row-subgrid-mixed-text { grid-column:1; grid-row:1; margin:0; font:16px/24px Arial; }
      .row-subgrid-mixed-cell { grid-column:1; grid-row:2; width:100px; height:40px; margin:0; }
      .row-subgrid-mixed-probe { grid-column:1; grid-row:3; width:1px; height:1px; margin:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const y = (el, parent) => Math.round(el._primaryBox.y - parent._primaryBox.contentY);
    const actual = [y(nestedCell, nestedParent), y(baselineCell, baselineParent),
      y(nestedProbe, nestedParent), y(baselineProbe, baselineParent)];
    nestedParent.remove(); baselineParent.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid row-subgrid conserva la altura del texto anónimo junto a elementos',
    JSON.stringify(result) === '[29,29,74,74]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'grid-row-span-contribution';
    const spanning = d.createElement('div'); spanning.className = 'grid-row-span-item';
    const secondRow = d.createElement('div'); secondRow.className = 'grid-row-span-probe';
    grid.append(spanning, secondRow); d.body.appendChild(grid);
    const fixedGrid = d.createElement('div'); fixedGrid.className = 'grid-row-span-fixed';
    const fixedSpan = d.createElement('div'); fixedSpan.className = 'grid-row-span-fixed-item';
    const fixedProbe = d.createElement('div'); fixedProbe.className = 'grid-row-span-fixed-probe';
    fixedGrid.append(fixedSpan, fixedProbe); d.body.appendChild(fixedGrid);
    const sheet = window.__auroraParseCSS(`
      .grid-row-span-contribution { display:grid; width:100px; margin:0;
        grid-template-columns:100px; grid-template-rows:auto auto; row-gap:0; }
      .grid-row-span-item { grid-column:1; grid-row:1 / 3; width:100px; height:100px; margin:0; align-self:start; }
      .grid-row-span-probe { grid-column:1; grid-row:2; width:1px; height:20px; margin:0; align-self:start; }
      .grid-row-span-fixed { display:grid; width:100px; margin:0;
        grid-template-columns:100px; grid-template-rows:20px auto; row-gap:0; }
      .grid-row-span-fixed-item { grid-column:1; grid-row:1 / 3; width:100px; height:100px; margin:0; align-self:start; }
      .grid-row-span-fixed-probe { grid-column:1; grid-row:2; width:1px; height:1px; margin:0; align-self:start; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const result = [
      Math.round(grid._primaryBox.height), Math.round(spanning._primaryBox.height),
      Math.round(secondRow._primaryBox.y - grid._primaryBox.contentY), Math.round(secondRow._primaryBox.height),
      Math.round(fixedGrid._primaryBox.height),
      Math.round(fixedProbe._primaryBox.y - fixedGrid._primaryBox.contentY),
    ];
    grid.remove(); fixedGrid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid distribuye el déficit de un item que abarca filas entre pistas auto',
    JSON.stringify(result) === '[100,100,40,20,100,20]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'auto-fit-grid';
    const items = Array.from({ length: 2 }, () => d.createElement('div'));
    items.forEach(item => grid.appendChild(item)); d.body.appendChild(grid);
    const minGrid = d.createElement('div'); minGrid.className = 'minmax-floor-grid';
    const minItem = d.createElement('div'); minGrid.appendChild(minItem); d.body.appendChild(minGrid);
    const minRowGrid = d.createElement('div'); minRowGrid.className = 'minmax-floor-row-grid';
    const minRowItem = d.createElement('div'); minRowGrid.appendChild(minRowItem); d.body.appendChild(minRowGrid);
    const percentRowGrid = d.createElement('div'); percentRowGrid.className = 'percent-row-grid';
    const percentRowItem = d.createElement('div'); percentRowGrid.appendChild(percentRowItem); d.body.appendChild(percentRowGrid);
    const sheet = window.__auroraParseCSS(`
      .auto-fit-grid { display:grid; width:300px; height:20px; grid-template-columns:repeat(auto-fit, minmax(80px, 1fr)); grid-template-rows:20px; column-gap:10px; }
      .minmax-floor-grid { display:grid; width:60px; grid-template-columns:minmax(80px, 1fr); }
      .minmax-floor-row-grid { display:grid; width:20px; height:60px; grid-template-columns:20px; grid-template-rows:minmax(80px, 1fr); }
      .percent-row-grid { display:grid; width:20px; height:100px; grid-template-columns:20px; grid-template-rows:50%; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = [
      ...items.map(item => [
        Math.round((item._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
        Math.round(item._primaryBox.width * 100) / 100,
      ]),
      Math.round(minItem._primaryBox.width * 100) / 100,
      Math.round(minRowItem._primaryBox.height * 100) / 100,
      Math.round(percentRowItem._primaryBox.height * 100) / 100,
    ];
    for (const el of [grid, minGrid, minRowGrid, percentRowGrid]) el.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid colapsa auto-fit y dimensiona minmax() y porcentajes en ambos ejes',
    JSON.stringify(result) === '[[0,145],[155,145],80,80,50]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const fill = d.createElement('div'); fill.className = 'auto-fill-rows-grid';
    const fillItems = Array.from({ length: 3 }, () => d.createElement('div'));
    fillItems.forEach(item => fill.appendChild(item)); d.body.appendChild(fill);
    const fit = d.createElement('div'); fit.className = 'auto-fit-rows-grid';
    const fitItem = d.createElement('div'); fit.appendChild(fitItem); d.body.appendChild(fit);
    const sheet = window.__auroraParseCSS(`
      .auto-fill-rows-grid { display:grid; width:20px; height:100px; grid-template-columns:20px; grid-template-rows:repeat(auto-fill, 20px); row-gap:10px; }
      .auto-fit-rows-grid { display:grid; width:20px; height:100px; grid-template-columns:20px; grid-template-rows:repeat(auto-fit, minmax(20px, 1fr)); row-gap:10px; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = [
      ...fillItems.map(item => Math.round((item._primaryBox.y - fill._primaryBox.contentY) * 100) / 100),
      Math.round(fitItem._primaryBox.height * 100) / 100,
    ];
    for (const el of [fill, fit]) el.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid calcula auto-fill y colapsa auto-fit de filas con altura definida',
    JSON.stringify(result) === '[0,30,60,100]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const grid = d.createElement('div'); grid.className = 'explicit-first-grid';
    const automatic = d.createElement('div');
    const explicit = d.createElement('div'); explicit.className = 'explicit-first-item';
    grid.appendChild(automatic); grid.appendChild(explicit); d.body.appendChild(grid);
    const sheet = window.__auroraParseCSS(`
      .explicit-first-grid { display:grid; width:100px; height:20px; grid-template-columns:50px 50px; grid-template-rows:20px; }
      .explicit-first-item { grid-column:1; grid-row:1; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = [
      Math.round((automatic._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
      Math.round((explicit._primaryBox.x - grid._primaryBox.contentX) * 100) / 100,
    ];
    grid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid reserva colocaciones explícitas antes del auto-placement',
    JSON.stringify(result) === '[50,0]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const rowGrid = d.createElement('div'); rowGrid.className = 'implicit-row-grid';
    const rowItems = [20, 50, 10, 10].map(height => {
      const item = d.createElement('div'); item.style.setProperty('height', `${height}px`); rowGrid.appendChild(item); return item;
    });
    const columnGrid = d.createElement('div'); columnGrid.className = 'implicit-column-grid';
    const columnItems = [0, 1, 2, 3].map(index => {
      const item = d.createElement('div'); item.className = `implicit-column-item-${index}`; columnGrid.appendChild(item); return item;
    });
    d.body.appendChild(rowGrid); d.body.appendChild(columnGrid);
    const sheet = window.__auroraParseCSS(`
      .implicit-row-grid { display:grid; width:50px; grid-template-columns:50px; grid-auto-rows:minmax(30px, auto) 50px; }
      .implicit-column-grid { display:grid; width:100px; height:20px; grid-template-rows:20px; grid-auto-flow:column; grid-auto-columns:minmax(40px, auto) 60px; }
      .implicit-column-item-0, .implicit-column-item-1, .implicit-column-item-2, .implicit-column-item-3 { width:70px; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = {
      rows: rowItems.map(item => [
        Math.round((item._primaryBox.y - rowGrid._primaryBox.contentY) * 100) / 100,
        Math.round(item._primaryBox.height * 100) / 100,
      ]),
      columns: columnItems.map(item => [
        Math.round((item._primaryBox.x - columnGrid._primaryBox.contentX) * 100) / 100,
        Math.round(item._primaryBox.width * 100) / 100,
      ]),
      supports: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('grid-auto-rows', 'minmax(30px, auto)'),
        CSS.supports('grid-auto-rows', 'minmax(30px, auto) 50px'),
        CSS.supports('grid-auto-rows', '30px nope'),
        CSS.supports('grid-auto-columns', 'repeat(2, 20px)'),
        CSS.supports('grid-auto-columns', 'minmax(40px, auto) 60px'),
        CSS.supports('grid-auto-flow', 'row dense'),
        CSS.supports('grid-auto-flow', 'row column')
      ])`)),
    };
    rowGrid.remove(); columnGrid.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('Grid dimensiona pistas implícitas con minmax() y valida grid-auto-*',
    JSON.stringify(result) === '{"rows":[[0,20],[30,50],[80,10],[110,10]],"columns":[[0,70],[70,70],[130,70],[200,70]],"supports":[true,true,false,false,true,true,false]}',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeGrid = (name, count = 2) => {
      const grid = d.createElement('div'); grid.className = name;
      const items = Array.from({ length: count }, () => d.createElement('div'));
      items.forEach(item => grid.appendChild(item)); d.body.appendChild(grid);
      return { grid, items };
    };
    const stretched = makeGrid('grid-normal-content');
    const centered = makeGrid('grid-centered-content');
    const spaced = makeGrid('grid-spaced-content');
    const rowSpaced = makeGrid('grid-row-spaced-content');
    const unsafeCenter = makeGrid('grid-unsafe-center');
    const safeCenter = makeGrid('grid-safe-center');
    const rowSpacedTarget = rowSpaced.items[1]; rowSpacedTarget.className = 'grid-row-spaced-target';
    const sheet = window.__auroraParseCSS(`
      .grid-normal-content { display:grid; width:100px; grid-template-columns:auto auto; }
      .grid-centered-content { display:grid; width:100px; grid-template-columns:20px 20px; justify-content:center; }
      .grid-spaced-content { display:grid; width:100px; grid-template-columns:20px 20px; justify-content:space-between; }
      .grid-row-spaced-content { display:grid; width:20px; height:100px; grid-template-columns:20px; grid-template-rows:20px 20px; align-content:space-between; }
      .grid-unsafe-center { display:grid; width:60px; grid-template-columns:40px 40px; justify-content:center; }
      .grid-safe-center { display:grid; width:60px; grid-template-columns:40px 40px; justify-content:safe center; }
      .grid-row-spaced-target { grid-row:2; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const x = (item, grid) => Math.round((item._primaryBox.x - grid._primaryBox.contentX) * 100) / 100;
    const y = (item, grid) => Math.round((item._primaryBox.y - grid._primaryBox.contentY) * 100) / 100;
    const result = {
      stretch: stretched.items.map(item => [x(item, stretched.grid), Math.round(item._primaryBox.width * 100) / 100]),
      center: centered.items.map(item => x(item, centered.grid)),
      between: spaced.items.map(item => x(item, spaced.grid)),
      rows: rowSpaced.items.map(item => y(item, rowSpaced.grid)),
      overflow: [x(unsafeCenter.items[0], unsafeCenter.grid), x(safeCenter.items[0], safeCenter.grid)],
      initial: stretched.grid._computedStyle.get('justify-content'),
      supports: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('justify-content','space-between'), CSS.supports('align-content','normal'),
        CSS.supports('justify-content','safe center'), CSS.supports('justify-content','future')
      ])`)),
    };
    for (const { grid } of [stretched, centered, spaced, rowSpaced, unsafeCenter, safeCenter]) grid.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return result;
  });
  check('Grid estira pistas auto y distribuye tracks con justify/align-content',
    JSON.stringify(result) === '{"stretch":[[0,50],[50,50]],"center":[30,50],"between":[0,80],"rows":[0,80],"overflow":[-10,0],"initial":"normal","supports":[true,true,true,false]}',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const block = d.createElement('div'); block.className = 'contents-block';
    const blockContents = d.createElement('div'); blockContents.className = 'contents-wrapper';
    const blockChild = d.createElement('div'); blockChild.className = 'contents-block-child';
    blockContents.appendChild(blockChild); block.appendChild(blockContents); d.body.appendChild(block);

    const flex = d.createElement('div'); flex.className = 'contents-flex';
    const flexContents = d.createElement('div'); flexContents.className = 'contents-wrapper';
    const flexA = d.createElement('div'); flexA.className = 'contents-flex-a';
    const flexB = d.createElement('div'); flexB.className = 'contents-flex-b';
    flexContents.appendChild(flexA); flexContents.appendChild(flexB); flex.appendChild(flexContents); d.body.appendChild(flex);

    const grid = d.createElement('div'); grid.className = 'contents-grid';
    const gridContents = d.createElement('div'); gridContents.className = 'contents-wrapper';
    const gridChild = d.createElement('div'); gridChild.className = 'contents-grid-child';
    gridContents.appendChild(gridChild); grid.appendChild(gridContents); d.body.appendChild(grid);

    const table = d.createElement('table'); table.className = 'contents-table';
    const tableContents = d.createElement('tbody'); tableContents.className = 'contents-wrapper';
    const row = d.createElement('tr'), cell = d.createElement('td'); cell.textContent = 'cell';
    row.appendChild(cell); tableContents.appendChild(row); table.appendChild(tableContents); d.body.appendChild(table);

    const sheet = window.__auroraParseCSS(`
      .contents-wrapper { display:contents; }
      .contents-block { width:80px; }
      .contents-block-child { display:block; width:40px; height:10px; }
      .contents-flex { display:flex; width:100px; height:20px; gap:5px; }
      .contents-flex-a { width:20px; height:10px; }
      .contents-flex-b { width:30px; height:10px; }
      .contents-grid { display:grid; width:50px; height:20px; grid-template-columns:20px 30px; grid-template-rows:20px; }
      .contents-grid-child { grid-column:2; grid-row:1; }
      .contents-table { width:40px; border-spacing:0; }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rect = (parent, child) => [
      Math.round((child._primaryBox.x - parent._primaryBox.contentX) * 100) / 100,
      Math.round((child._primaryBox.y - parent._primaryBox.contentY) * 100) / 100,
      Math.round(child._primaryBox.width * 100) / 100,
      Math.round(child._primaryBox.height * 100) / 100,
    ];
    const actual = {
      block: rect(block, blockChild),
      flex: [rect(flex, flexA), rect(flex, flexB)],
      grid: rect(grid, gridChild),
      tableCell: !!cell._primaryBox,
      wrapperBoxes: [blockContents, flexContents, gridContents, tableContents].map(el => !!el._primaryBox),
      supports: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('display', 'contents'), CSS.supports('display', 'future-box')
      ])`)),
    };
    for (const el of [block, flex, grid, table]) el.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('display:contents aplana hijos en bloques, flex, grid y tablas',
    JSON.stringify(result) === '{"block":[0,0,40,10],"flex":[[0,0,20,10],[25,0,30,10]],"grid":[20,0,30,20],"tableCell":true,"wrapperBoxes":[false,false,false,false],"supports":[true,false]}',
    JSON.stringify(result));
}

{
  const result = JSON.parse(await page.evaluate(() =>
    window.__ENGINE__.scriptRuntime.evalScript(`
      (() => {
        const style = getComputedStyle(document.body);
        const unsupported = [];
        for (let i = 0; i < style.length; i++) {
          const property = style.item(i);
          const value = style.getPropertyValue(property);
          if (value && !CSS.supports(property, value)) unsupported.push([property, value]);
        }
        return JSON.stringify({ count: style.length, unsupported });
      })()
    `)));
  check('CSS.supports cubre todas las propiedades CSS expuestas por computed style',
    result.count >= 119 && result.unsupported.length === 0,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const vertical = d.createElement('div');
    vertical.style.cssText = 'position:fixed;left:1320px;top:560px;width:40px;height:120px;background:white;color:black;' +
      'font-family:Arial;font-size:20px;line-height:20px;writing-mode:vertical-rl;text-orientation:mixed';
    vertical.textContent = 'A中B文';
    const upright = d.createElement('div');
    upright.style.cssText = 'position:fixed;left:1260px;top:560px;width:40px;height:120px;background:white;color:black;' +
      'font-family:Arial;font-size:20px;line-height:20px;writing-mode:vertical-lr;text-orientation:upright';
    upright.textContent = 'AB';
    d.body.append(vertical, upright);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const ink = (x, y, w, h) => {
      const image = engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), Math.ceil(w * dpr), Math.ceil(h * dpr)).data;
      let count = 0;
      for (let i = 0; i < image.length; i += 4) if (image[i] < 100 && image[i + 1] < 100 && image[i + 2] < 100) count++;
      return count;
    };
    const actual = {
      vertical: [vertical._primaryBox.width, vertical._primaryBox.height, vertical._primaryBox.lineInfos.map(line => [line.x, line.y]),
        vertical._primaryBox.fragments.map(fragment => fragment.verticalOrientation), ink(1315, 555, 35, 130)],
      upright: [upright._primaryBox.lineInfos.map(line => line.x), upright._primaryBox.fragments.map(fragment => fragment.verticalOrientation)],
      support: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('writing-mode','vertical-rl'), CSS.supports('writing-mode','vertical-lr'),
        CSS.supports('writing-mode','future'), CSS.supports('text-orientation','upright'),
        CSS.supports('text-orientation','future')
      ])`)),
    };
    vertical.remove(); upright.remove(); engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('writing-mode vertical fluye por columnas y respeta text-orientation mixed/upright',
    result.vertical[0] === 40 && result.vertical[1] === 120 && result.vertical[2].length === 1 &&
      JSON.stringify(result.vertical[3]) === '["sideways","upright","sideways","upright"]' && result.vertical[4] > 0 &&
      result.upright[0].length === 1 && JSON.stringify(result.upright[1]) === '["upright","upright"]' &&
      JSON.stringify(result.support) === '[true,true,false,true,false]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const textColumns = d.createElement('div');
    textColumns.style.cssText = 'position:fixed;left:20px;top:560px;width:220px;font:16px/20px Arial;' +
      'column-count:2;column-gap:20px;column-rule:4px solid red';
    textColumns.textContent = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega.';
    const paragraphColumns = d.createElement('div');
    paragraphColumns.style.cssText = 'position:fixed;left:1240px;top:560px;width:220px;height:40px;font:16px/20px Arial;column-count:2;column-gap:20px;column-fill:auto';
    const paragraph = d.createElement('p');
    paragraph.style.cssText = 'margin:0;font:16px/20px Arial;white-space:pre-line';
    paragraph.textContent = 'Alpha\nBravo\nCharlie\nDelta';
    paragraphColumns.appendChild(paragraph);
    const overflowColumns = d.createElement('div');
    overflowColumns.style.cssText = 'position:fixed;left:1240px;top:740px;width:220px;height:40px;font:16px/20px Arial;white-space:pre-line;column-count:2;column-gap:20px;column-fill:auto';
    overflowColumns.textContent = 'One\nTwo\nThree\nFour\nFive\nSix';
    const blocks = d.createElement('div');
    blocks.style.cssText = 'position:fixed;left:300px;top:560px;width:240px;height:auto;column-count:2;column-gap:20px';
    const makeBlock = (name, color, extra = '') => {
      const child = d.createElement('div');
      child.className = name;
      child.style.cssText = `height:40px;margin:0;background:${color};${extra}`;
      blocks.appendChild(child);
      return child;
    };
    const first = makeBlock('column-a', 'blue');
    const second = makeBlock('column-b', 'green');
    const span = makeBlock('column-span', 'yellow', 'column-span:all;height:30px');
    const afterSpan = makeBlock('column-c', 'magenta');
    const widthColumns = d.createElement('div');
    widthColumns.style.cssText = 'position:fixed;left:600px;top:560px;width:340px;height:160px;column-width:100px;column-gap:10px;column-fill:auto';
    widthColumns.textContent = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty';
    const breakColumns = d.createElement('div');
    breakColumns.style.cssText = 'position:fixed;left:1000px;top:560px;width:220px;height:100px;column-count:2;column-gap:20px;column-fill:auto';
    const breakFirst = d.createElement('div');
    breakFirst.style.cssText = 'height:20px;margin:0;background:red';
    const breakSecond = d.createElement('div');
    breakSecond.style.cssText = 'height:20px;margin:0;background:blue;break-before:column';
    breakColumns.append(breakFirst, breakSecond);
    const shorthandColumns = d.createElement('div');
    shorthandColumns.style.cssText = 'position:fixed;left:1000px;top:700px;width:250px;columns:2 100px;column-gap:10px';
    shorthandColumns.textContent = 'short shorthand content fills columns';
    d.body.append(textColumns, paragraphColumns, overflowColumns, blocks, widthColumns, breakColumns, shorthandColumns);
    engine.flushLayout();
    engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
    const textBox = textColumns._primaryBox;
    const blockBox = blocks._primaryBox;
    const colXs = [...new Set(textBox.lineInfos.map(line => Math.round(line.x)))].sort((a, b) => a - b);
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('column-count','2'), CSS.supports('column-width','120px'),
      CSS.supports('columns','100px 3'), CSS.supports('columns','2 100px'),
      CSS.supports('column-gap','normal'), CSS.supports('column-rule','4px dashed red'),
      CSS.supports('column-span','all'), CSS.supports('column-fill','auto'),
      CSS.supports('break-before','column'), CSS.supports('break-inside','avoid-column'),
      CSS.supports('columns','0'), CSS.supports('column-count','1.5'),
      CSS.supports('columns','2 3'), CSS.supports('column-rule','red blue')
    ])`));
    const actual = {
      columns: textBox.columns,
      lineColumns: colXs,
      paragraphLineColumns: [...new Set(paragraph._primaryBox.lineInfos.map(line => Math.round(line.x)))].sort((a, b) => a - b),
      overflowLineColumns: [...new Set(overflowColumns._primaryBox.lineInfos.map(line => Math.round(line.x)))].sort((a, b) => a - b),
      overflowActualCount: overflowColumns._primaryBox.columns?.count,
      rule: pixel(130, 570),
      blockPositions: [first, second, span, afterSpan].map(el => [
        Math.round(el._primaryBox.x), Math.round(el._primaryBox.y),
        Math.round(el._primaryBox.width), Math.round(el._primaryBox.height),
      ]),
      spanColumnWidth: blockBox.columns?.width,
      widthColumns: widthColumns._primaryBox.columns,
      forcedBreak: [breakFirst._primaryBox.x, breakSecond._primaryBox.x],
      shorthand: [shorthandColumns._computedStyle.get('column-count'), shorthandColumns._primaryBox.columns],
      support,
    };
    textColumns.remove(); paragraphColumns.remove(); overflowColumns.remove(); blocks.remove(); widthColumns.remove(); breakColumns.remove(); shorthandColumns.remove();
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  const [leftColX, rightColX] = result.lineColumns;
  const [first, second, span, afterSpan] = result.blockPositions;
  check('multicol distribuye líneas y bloques, aplica span, columnas por ancho y reglas CSS',
    result.columns?.count === 2 && result.lineColumns.length === 2 && rightColX - leftColX === 120 &&
      result.paragraphLineColumns.length === 2 && result.paragraphLineColumns[1] - result.paragraphLineColumns[0] === 120 &&
      JSON.stringify(result.overflowLineColumns) === '[1240,1360,1480]' && result.overflowActualCount === 3 &&
      result.rule[0] > 240 && result.rule[1] < 20 && second[0] - first[0] === 130 &&
      span[2] === 240 && span[1] >= first[1] + first[3] && afterSpan[1] >= span[1] + span[3] &&
      result.widthColumns?.count === 3 && result.forcedBreak[1] - result.forcedBreak[0] === 120 &&
      result.shorthand[0] === '2' && result.shorthand[1]?.count === 2 &&
      JSON.stringify(result.support) === '[true,true,true,true,true,true,true,true,true,true,false,false,false,false]',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40">' +
      '<rect width="50" height="40" fill="white"/><rect x="50" width="50" height="40" fill="black"/></svg>';
    const image = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
    const underlay = engine.document.createElement('div');
    underlay.style.cssText = 'position:fixed;left:20px;top:140px;width:100px;height:40px;z-index:2147483646;background:rgb(10,36,44)';
    engine.document.body.appendChild(underlay);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const baseline = pixel(100, 160);
    const luminance = engine.document.createElement('div');
    luminance.style.cssText = `position:fixed;left:20px;top:140px;width:100px;height:40px;z-index:2147483647;` +
      `background:red;mask-image:url("${image}");mask-mode:luminance;mask-size:100% 100%;mask-repeat:no-repeat`;
    const alpha = engine.document.createElement('div');
    alpha.style.cssText = `position:fixed;left:140px;top:140px;width:100px;height:40px;z-index:2147483647;` +
      `background:red;mask-image:url("${image}");mask-mode:alpha;mask-size:100% 100%;mask-repeat:no-repeat`;
    engine.document.body.append(luminance, alpha);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
    engine.invalidate('paint'); engine.paint();
    const samples = [pixel(40, 160), pixel(100, 160), pixel(160, 160), pixel(220, 160)];
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('mask-image', 'url(mask.svg)'), CSS.supports('mask-mode', 'luminance'),
      CSS.supports('mask-size', 'cover'), CSS.supports('mask-repeat', 'no-repeat'),
      CSS.supports('mask-mode', 'lightness'), CSS.supports('mask-mode', 'alpha, luminance'),
      CSS.supports('mask-image', 'url(one.svg), url(two.svg)')
    ])`));
    luminance.remove(); alpha.remove(); underlay.remove();
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { samples, baseline, supports };
  });
  const [whiteVisible, blackHidden, blackAlphaVisible, whiteAlphaVisible] = result.samples;
  check('mask-image URL SVG aplica luminance y alpha, con CSS.supports consistente',
    whiteVisible[0] > 240 && whiteVisible[1] < 10 && blackHidden.every((channel, i) => Math.abs(channel - result.baseline[i]) <= 4) &&
      blackAlphaVisible[0] > 240 && blackAlphaVisible[1] < 10 && whiteAlphaVisible[0] > 240 && whiteAlphaVisible[1] < 10 &&
      JSON.stringify(result.supports) === '[true,true,true,true,false,true,true]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden';
    const defs = d.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const clip = d.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
    clip.setAttribute('id', 'css-svg-clip-half');
    clip.setAttribute('clipPathUnits', 'objectBoundingBox');
    const rect = d.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '0'); rect.setAttribute('y', '0');
    rect.setAttribute('width', '.5'); rect.setAttribute('height', '1'); rect.setAttribute('fill', 'none');
    clip.appendChild(rect); defs.appendChild(clip); svg.appendChild(defs);
    const underlay = d.createElement('div');
    underlay.style.cssText = 'position:fixed;left:100px;top:140px;width:100px;height:50px;z-index:2147483646;background:rgb(10,36,44)';
    const target = d.createElement('div');
    target.style.cssText = 'position:fixed;left:100px;top:140px;width:100px;height:50px;z-index:2147483647;background:red;clip-path:url(#css-svg-clip-half)';
    const child = d.createElement('div');
    child.style.cssText = 'position:absolute;left:20px;top:0;width:30px;height:50px;background:blue';
    target.appendChild(child); d.body.append(svg, underlay, target);
    const pathUnderlay = d.createElement('div');
    pathUnderlay.style.cssText = 'position:fixed;left:220px;top:140px;width:100px;height:50px;z-index:2147483646;background:rgb(10,36,44)';
    const pathTarget = d.createElement('div');
    pathTarget.style.cssText = 'position:fixed;left:220px;top:140px;width:100px;height:50px;z-index:2147483647;background:green;clip-path:path(evenodd, "M0 0 H50 V50 H0 Z M10 10 H40 V40 H10 Z")';
    const boxUnderlay = d.createElement('div');
    boxUnderlay.style.cssText = 'position:fixed;left:340px;top:140px;width:100px;height:50px;z-index:2147483646;background:rgb(10,36,44)';
    const contentClipTarget = d.createElement('div');
    contentClipTarget.style.cssText = 'position:fixed;left:340px;top:140px;box-sizing:border-box;width:100px;height:50px;border:5px solid red;padding:10px;z-index:2147483647;background:purple;clip-path:inset(0) content-box';
    d.body.append(pathUnderlay, pathTarget, boxUnderlay, contentClipTarget);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
    const insideHit = engine.input.hit({ clientX: 110, clientY: 150, docX: 110 + engine.rootScroll.x, docY: 150 + engine.rootScroll.y })?.element === target;
    const childHit = engine.input.hit({ clientX: 125, clientY: 150, docX: 125 + engine.rootScroll.x, docY: 150 + engine.rootScroll.y })?.element === child;
    const outsideHit = engine.input.hit({ clientX: 180, clientY: 150, docX: 180 + engine.rootScroll.x, docY: 150 + engine.rootScroll.y })?.element === underlay;
    const pathInsideHit = engine.input.hit({ clientX: 225, clientY: 145, docX: 225 + engine.rootScroll.x, docY: 145 + engine.rootScroll.y })?.element === pathTarget;
    const pathHoleHit = engine.input.hit({ clientX: 240, clientY: 160, docX: 240 + engine.rootScroll.x, docY: 160 + engine.rootScroll.y })?.element === pathUnderlay;
    const pathOutsideHit = engine.input.hit({ clientX: 280, clientY: 150, docX: 280 + engine.rootScroll.x, docY: 150 + engine.rootScroll.y })?.element === pathUnderlay;
    const contentInsideHit = engine.input.hit({ clientX: 360, clientY: 160, docX: 360 + engine.rootScroll.x, docY: 160 + engine.rootScroll.y })?.element === contentClipTarget;
    const contentOutsideHit = engine.input.hit({ clientX: 350, clientY: 160, docX: 350 + engine.rootScroll.x, docY: 160 + engine.rootScroll.y })?.element === boxUnderlay;
    const supports = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('clip-path', 'url(#css-svg-clip-half)'),
      CSS.supports('clip-path', 'url(shape.svg#clip)'),
      CSS.supports('clip-path', 'path("M0 0")'),
      CSS.supports('clip-path', 'circle(50%)'),
      CSS.supports('clip-path', 'circle(50%) content-box'),
      CSS.supports('clip-path', 'circle(50%) margin-box')
    ])`);
    const samples = [pixel(110, 150), pixel(125, 150), pixel(180, 150), pixel(225, 145), pixel(240, 160), pixel(280, 150), pixel(360, 160), pixel(350, 160)];
    underlay.remove(); target.remove(); pathUnderlay.remove(); pathTarget.remove(); boxUnderlay.remove(); contentClipTarget.remove(); svg.remove();
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { samples, insideHit, childHit, outsideHit, pathInsideHit, pathHoleHit, pathOutsideHit,
      contentInsideHit, contentOutsideHit, supports };
  });
  check('clip-path url(#id) pinta la geometría SVG sobre el subárbol y filtra el hit-test',
    result.samples[0][0] > 240 && result.samples[0][1] < 10 && result.samples[1][2] > 240 &&
      JSON.stringify(result.samples[2]) === '[10,36,44,255]' && result.insideHit && result.childHit && result.outsideHit &&
      result.samples[3][1] > 90 && result.samples[3][0] < 10 && JSON.stringify(result.samples[4]) === '[10,36,44,255]' &&
      result.samples[5][0] === 10 && result.pathInsideHit && result.pathHoleHit && result.pathOutsideHit &&
      result.samples[6][0] > 90 && result.samples[6][2] > 90 && JSON.stringify(result.samples[7]) === '[10,36,44,255]' &&
      result.contentInsideHit && result.contentOutsideHit && result.supports === '[true,false,true,true,true,true]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden';
    const defs = d.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const whiteMask = d.createElementNS('http://www.w3.org/2000/svg', 'mask');
    whiteMask.setAttribute('id', 'css-svg-mask-alpha');
    whiteMask.setAttribute('maskContentUnits', 'objectBoundingBox');
    whiteMask.setAttribute('style', 'mask-type:alpha');
    const circle = d.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '.5'); circle.setAttribute('cy', '.5');
    circle.setAttribute('r', '.5'); circle.setAttribute('fill', 'white');
    whiteMask.appendChild(circle);
    const blackMask = d.createElementNS('http://www.w3.org/2000/svg', 'mask');
    blackMask.setAttribute('id', 'css-svg-mask-default-luminance');
    blackMask.setAttribute('maskContentUnits', 'objectBoundingBox');
    const blackRect = d.createElementNS('http://www.w3.org/2000/svg', 'rect');
    blackRect.setAttribute('width', '1'); blackRect.setAttribute('height', '1');
    blackRect.setAttribute('fill', 'black');
    blackMask.appendChild(blackRect);
    defs.append(whiteMask, blackMask); svg.appendChild(defs); d.body.appendChild(svg);

    const underlay = d.createElement('div');
    underlay.style.cssText = 'position:fixed;left:20px;top:140px;width:220px;height:40px;z-index:2147483646;background:rgb(10,36,44)';
    const alphaTarget = d.createElement('div');
    alphaTarget.style.cssText = 'position:fixed;left:20px;top:140px;width:100px;height:40px;z-index:2147483647;background:red;mask-image:url(#css-svg-mask-alpha);mask-mode:alpha';
    const luminanceTarget = d.createElement('div');
    luminanceTarget.style.cssText = 'position:fixed;left:140px;top:140px;width:100px;height:40px;z-index:2147483647;background:red;mask-image:url(#css-svg-mask-default-luminance)';
    d.body.append(underlay, alphaTarget, luminanceTarget);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
    const samples = [pixel(70, 160), pixel(21, 141), pixel(190, 160)];
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('mask-image','url(#css-svg-mask-alpha)'),
      CSS.supports('mask-image','url(#missing-svg-mask)'),
      CSS.supports('mask-type','alpha'), CSS.supports('mask-type','match-source')
    ])`));
    [svg, underlay, alphaTarget, luminanceTarget].forEach(element => element.remove());
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { samples, supports };
  });
  check('mask-image url(#id) rasteriza referencias SVG, objectBoundingBox y match-source luminance',
    result.samples[0][0] > 240 && result.samples[0][1] < 10 &&
      result.samples[1][0] === 10 && result.samples[1][1] === 36 && result.samples[1][2] === 44 &&
      result.samples[2][0] === 10 && result.samples[2][1] === 36 && result.samples[2][2] === 44 &&
      JSON.stringify(result.supports) === '[true,true,true,false]', JSON.stringify(result));
}

{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const left = '<rect width="30" height="20" fill="white"/>';
    const overlap = '<rect x="30" width="40" height="20" fill="white" opacity=".5"/>';
    const right = '<rect x="70" width="30" height="20" fill="white"/>';
    const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20">${body}</svg>`;
    const imageA = `data:image/svg+xml,${encodeURIComponent(svg(left + overlap))}`;
    const imageB = `data:image/svg+xml,${encodeURIComponent(svg(overlap + right))}`;
    const modes = ['add', 'subtract', 'intersect', 'exclude', 'subtract'];
    const hosts = modes.map((mode, i) => {
      const host = engine.document.createElement('div');
      host.style.cssText = `position:fixed;left:${10 + i * 115}px;top:200px;width:100px;height:20px;background:black;z-index:2147483647`;
      const child = engine.document.createElement('div');
      const images = i === 4 ? `none,url("${imageB}")` : `url("${imageA}"),url("${imageB}")`;
      child.style.cssText = `width:100px;height:20px;background:red;mask-image:${images};` +
        `mask-mode:alpha,alpha;mask-size:100% 100%;mask-repeat:no-repeat, no-repeat;mask-composite:${mode}`;
      host.appendChild(child); engine.document.body.appendChild(host);
      return host;
    });
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    await engine.resources.loadDocumentImages(engine.document, engine.baseUrl || '/');
    engine.invalidate('paint'); engine.paint();
    const dpr = engine.dpr ?? 1;
    const red = (x, y) => engine.ctx2d.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data[0];
    const samples = modes.map((_, i) => [red(25 + i * 115, 210), red(60 + i * 115, 210), red(95 + i * 115, 210)]);
    const supports = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('mask-image','url(a.svg),linear-gradient(white,transparent)'),
      CSS.supports('mask-mode','alpha,luminance'), CSS.supports('mask-composite','add,subtract,intersect,exclude'),
      CSS.supports('mask-repeat','repeat-x,no-repeat'), CSS.supports('mask-size','cover,50% auto'),
      CSS.supports('mask-image','none,url(a.svg)'), CSS.supports('mask-image','url(a.svg),')
    ])`));
    hosts.forEach(host => host.remove());
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { samples, supports };
  });
  const expected = [[255, 191, 255], [255, 64, 0], [0, 64, 0], [255, 128, 255], [0, 0, 0]];
  const pixelsMatch = result.samples.every((row, i) => row.every((value, j) => Math.abs(value - expected[i][j]) <= 5));
  check('mask-image compone capas con add, subtract, intersect y exclude',
    pixelsMatch && JSON.stringify(result.supports) === '[true,true,true,true,true,true,false]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:580px;top:300px;width:100px;height:80px;background:blue;z-index:2147483646';
    const box = engine.document.createElement('div');
    box.style.cssText = 'width:32px;height:32px;background:white;overflow:hidden;outline:4px solid red;outline-offset:3px';
    host.appendChild(box); engine.document.body.appendChild(host);
    const invertHost = engine.document.createElement('div');
    invertHost.style.cssText = 'position:fixed;left:640px;top:300px;width:80px;height:60px;background:white;z-index:2147483646';
    const invertBox = engine.document.createElement('div');
    invertBox.style.cssText = 'width:32px;height:32px;background:white;outline:4px solid invert';
    invertHost.appendChild(invertBox); engine.document.body.appendChild(invertHost);
    const bevelHost = engine.document.createElement('div');
    bevelHost.style.cssText = 'position:fixed;left:740px;top:300px;width:80px;height:80px;background:#808080;z-index:2147483646';
    const bevelBox = engine.document.createElement('div');
    bevelBox.style.cssText = 'width:32px;height:32px;background:white;outline:8px ridge blue';
    bevelHost.appendChild(bevelBox); engine.document.body.appendChild(bevelHost);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const outside = sample(576, 316), inside = sample(590, 316), inverted = sample(638, 316);
    const bevelTop = sample(750, 293), bevelBottom = sample(764, 337);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('outline-color','invert'),
      CSS.supports('outline-offset','-3px'),
      CSS.supports('outline-offset','5%'),
      CSS.supports('outline-style','ridge')
    ])`);
    const computedOffset = box._computedStyle.get('outline-offset');
    host.remove(); invertHost.remove(); bevelHost.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { outside, inside, inverted, bevelTop, bevelBottom, support, computedOffset };
  });
  check('outline se pinta fuera de overflow con ancho, offset y valores CSS válidos',
    result.support === '[true,true,false,true]' && result.computedOffset === '3px' &&
      result.outside[0] > 220 && result.outside[1] < 40 && result.outside[2] < 40 &&
      result.inside[0] > 240 && result.inside[1] > 240 && result.inside[2] > 240 &&
      result.inverted[0] > 220 && result.inverted[1] > 220 && result.inverted[2] < 40 &&
      result.bevelTop[0] > result.bevelBottom[0] && result.bevelTop[2] > result.bevelBottom[2],
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('filter', 'blur(2px) brightness(120%) grayscale(100%)'),
      CSS.supports('filter', 'drop-shadow(2px 4px 2px red)'),
      CSS.supports('filter', 'url(#svg-filter)'),
      CSS.supports('filter', 'blur(-2px)')
    ])`);
    const element = engine.document.createElement('div');
    element.className = 'css-filter-probe';
    engine.document.body.appendChild(element);
    const sheet = window.__auroraParseCSS(`
      .css-filter-probe {
        position: fixed; z-index: 2147483647; left: 12px; top: 12px;
        width: 32px; height: 32px; pointer-events: none;
        background: red; filter: grayscale(100%);
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    engine.paint();
    const box = element._primaryBox;
    const canvas = engine.canvas;
    const ctx = canvas.getContext('2d');
    const scaleX = canvas.width / engine.viewport.width;
    const scaleY = canvas.height / engine.viewport.height;
    const pixel = ctx.getImageData(Math.floor((box.x + 16) * scaleX), Math.floor((box.y + 16) * scaleY), 1, 1).data;
    const actual = {
      support,
      computed: element._computedStyle.get('filter'),
      pixel: [pixel[0], pixel[1], pixel[2], pixel[3]],
      stackingContext: element._computedStyle.createsStackingContext,
    };
    engine.styleSheets.pop();
    element.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('filter acepta funciones CSS, crea contexto de apilado y altera la pintura',
    result.support === '[true,true,true,false]' && result.computed === 'grayscale(100%)' &&
      result.pixel[0] >= 45 && result.pixel[0] <= 65 && result.pixel[1] === result.pixel[0] &&
      result.pixel[2] === result.pixel[0] && result.stackingContext, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:700px;top:190px;width:100px;height:60px;z-index:2147483646';
    const underlay = engine.document.createElement('div');
    underlay.style.cssText = 'width:100px;height:60px;background:red';
    const glass = engine.document.createElement('div');
    glass.style.cssText = 'position:absolute;left:0;top:0;width:100px;height:60px;backdrop-filter:blur(4px)';
    host.append(underlay, glass); engine.document.body.appendChild(host);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = () => Array.from(engine.ctx2d.getImageData(Math.round(730 * dpr), Math.round(220 * dpr), 1, 1).data);
    const before = sample();
    underlay.setAttribute('style', 'width:100px;height:60px;background:blue');
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    const after = sample();
    const computed = underlay._computedStyle && underlay._computedStyle.get('background-color');
    host.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { before, after, computed };
  });
  check('backdrop-filter reutiliza el blur estático e invalida la caché al cambiar el contenido',
    result.before[0] > 200 && result.before[2] < 50 && result.after[2] > 200 && result.after[0] < 50,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:820px;top:190px;width:100px;height:60px;z-index:2147483646';
    const underlay = engine.document.createElement('div');
    underlay.style.cssText = 'width:100px;height:60px;background:red';
    const glass = engine.document.createElement('div');
    glass.style.cssText = 'position:absolute;inset:0;backdrop-filter:brightness(50%) grayscale(100%)';
    host.append(underlay, glass); engine.document.body.appendChild(host);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = Array.from(engine.ctx2d.getImageData(Math.round(850 * dpr), Math.round(220 * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('backdrop-filter','brightness(50%) grayscale(100%)'),
      CSS.supports('backdrop-filter','drop-shadow(2px 3px 4px blue)'),
      CSS.supports('backdrop-filter','url(#filter)')
    ])`);
    const computed = glass._computedStyle.get('backdrop-filter');
    host.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { pixel, support, computed };
  });
  check('backdrop-filter compone filtros de color y valida la lista completa',
    result.support === '[true,true,true]' && result.computed === 'brightness(50%) grayscale(100%)' &&
      result.pixel[0] > 15 && result.pixel[0] < 70 && result.pixel[0] === result.pixel[1] &&
      result.pixel[1] === result.pixel[2], JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const doc = engine.document;
    const host = doc.createElement('div');
    host.id = 'overflow-clip-probe';
    host.style.cssText = 'position:fixed;left:200px;top:200px;width:80px;height:80px;background:#0000ff;z-index:2147483646';
    const clipper = doc.createElement('div');
    clipper.style.cssText = 'width:40px;height:40px;overflow:clip;background:#00ff00';
    const child = doc.createElement('div');
    child.style.cssText = 'width:80px;height:80px;background:#ff0000';
    clipper.appendChild(child); host.appendChild(clipper); doc.body.appendChild(host);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const inside = sample(210, 210), outside = sample(250, 210);
    const api = engine.scriptRuntime.evalScript(`(() => {
      const el = document.getElementById('overflow-clip-probe').firstChild;
      const supported = CSS.supports('overflow', 'clip');
      const before = el.scrollTop;
      el.scrollTop = 20;
      return JSON.stringify([supported, before, el.scrollTop, el.scrollHeight, el.clientHeight]);
    })()`);
    host.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { inside, outside, api };
  });
  const api = JSON.parse(result.api);
  check('overflow:clip recorta pintura, no crea scroll programático y se anuncia en CSS.supports',
    api[0] && api[1] === 0 && api[2] === 0 && api[3] > api[4] &&
      result.inside[0] > 220 && result.inside[1] < 40 && result.outside[2] > 220,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:300px;top:190px;width:100px;height:80px;background:blue;z-index:2147483646';
    const clipper = engine.document.createElement('div');
    clipper.style.cssText = 'width:40px;height:40px;padding:2px;border:4px solid yellow;overflow:clip;overflow-clip-margin:padding-box 10px;background:green';
    const child = engine.document.createElement('div');
    child.style.cssText = 'width:80px;height:80px;background:red';
    clipper.appendChild(child); host.appendChild(clipper); engine.document.body.appendChild(host);
    const contentClipper = engine.document.createElement('div');
    contentClipper.style.cssText = 'width:40px;height:40px;padding:2px;border:4px solid yellow;overflow:clip;overflow-clip-margin:5px content-box;background:green';
    const contentChild = engine.document.createElement('div');
    contentChild.style.cssText = 'width:80px;height:80px;background:red';
    contentClipper.appendChild(contentChild); host.appendChild(contentClipper);
    const ellipseHost = engine.document.createElement('div');
    ellipseHost.style.cssText = 'position:fixed;left:450px;top:190px;width:100px;height:80px;background:blue;z-index:2147483646';
    const ellipseClipper = engine.document.createElement('div');
    ellipseClipper.style.cssText = 'width:40px;height:40px;padding:2px;border:4px solid transparent;border-radius:20px 10px 15px 5px / 10px 20px 5px 12px;overflow:clip;overflow-clip-margin:padding-box 5px;background:transparent';
    const ellipseChild = engine.document.createElement('div');
    ellipseChild.style.cssText = 'position:relative;left:-6px;top:-6px;width:80px;height:80px;background:red';
    ellipseClipper.appendChild(ellipseChild); ellipseHost.appendChild(ellipseClipper); engine.document.body.appendChild(ellipseHost);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const insideMargin = sample(344, 220), outsideMargin = sample(350, 220);
    const contentInside = sample(337, 250), contentOutside = sample(340, 250);
    const ellipseCornerOutside = sample(452, 192), ellipseInside = sample(454, 194);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('overflow-clip-margin','10px'),
      CSS.supports('overflow-clip-margin','border-box 10px'),
      CSS.supports('overflow-clip-margin','10px content-box'),
      CSS.supports('overflow-clip-margin','-1px'),
      CSS.supports('overflow-clip-margin','10%'),
      CSS.supports('overflow-clip-margin','padding-box content-box')
    ])`);
    const computed = clipper._computedStyle.get('overflow-clip-margin');
    host.remove(); ellipseHost.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { insideMargin, outsideMargin, contentInside, contentOutside, ellipseCornerOutside, ellipseInside, support, computed };
  });
  check('overflow-clip-margin expande e inseta el clip y valida los valores CSS',
    result.support === '[true,true,true,true,false,false]' && result.computed === 'padding-box 10px' &&
      result.insideMargin[0] > 220 && result.insideMargin[1] < 40 && result.outsideMargin[2] > 220 &&
      result.contentInside[0] > 220 && result.contentInside[1] < 40 && result.contentOutside[2] > 220 &&
      result.ellipseCornerOutside[2] > 220 && result.ellipseInside[0] > 220,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:600px;top:190px;width:80px;height:80px;background:blue;z-index:2147483646';
    const box = engine.document.createElement('div');
    box.style.cssText = 'width:40px;height:40px;border:4px solid yellow;border-radius:20px 10px 15px 5px / 10px 20px 5px 12px;background:red';
    host.appendChild(box); engine.document.body.appendChild(host);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const cornerOutside = sample(600, 190), ellipseBorder = sample(605, 195), ellipseInside = sample(612, 202);
    host.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { cornerOutside, ellipseBorder, ellipseInside };
  });
  check('border-radius dibuja radios elípticos independientes en el fondo y los bordes',
    result.cornerOutside[2] > 220 && result.ellipseBorder[0] > 220 && result.ellipseBorder[1] > 50 &&
      result.ellipseBorder[1] < 200 && result.ellipseBorder[2] < 40 && result.ellipseInside[0] > 220 && result.ellipseInside[2] < 40,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:300px;top:190px;width:80px;height:80px;z-index:2147483646';
    const box = engine.document.createElement('div');
    box.style.cssText = 'width:40px;height:40px;background:white;box-shadow:inset 0 0 0 6px red';
    const blurred = engine.document.createElement('div');
    blurred.style.cssText = 'width:40px;height:40px;background:white;box-shadow:inset 0 0 8px blue';
    host.append(box, blurred); engine.document.body.appendChild(host);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const edge = sample(302, 210), center = sample(320, 210);
    const blurEdge = sample(302, 250), blurCenter = sample(320, 250);
    const parsed = [box, blurred].flatMap(el => el._computedStyle.boxShadowList.map(shadow => shadow.inset));
    engine.paint();
    const cachedEdge = sample(302, 250);
    host.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { edge, center, blurEdge, blurCenter, cachedEdge, parsed };
  });
  check('box-shadow inset pinta la sombra dentro del padding edge y conserva el centro',
    result.parsed.every(Boolean) && result.edge[0] > 230 && result.edge[1] < 40 &&
      result.center[0] > 240 && result.center[1] > 240 && result.center[2] > 240 &&
      result.blurEdge[2] > result.blurEdge[0] + 20 && result.blurCenter.every(channel => channel > 240) &&
      result.cachedEdge.join(',') === result.blurEdge.join(','),
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.style.cssText = 'position:fixed;left:220px;top:180px;width:320px;height:260px;z-index:2147483646';
    const borderBox = engine.document.createElement('div');
    borderBox.style.cssText = 'width:180px;aspect-ratio:3 / 2;box-sizing:border-box;padding:10px;border:4px solid red';
    const autoRatio = engine.document.createElement('div');
    autoRatio.style.cssText = 'width:120px;aspect-ratio:auto 4 / 3';
    const inlineRatio = engine.document.createElement('span');
    inlineRatio.style.cssText = 'display:inline-block;width:80px;aspect-ratio:2/1';
    const svg = engine.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 50');
    svg.style.cssText = 'width:100px;aspect-ratio:1 / 1';
    host.append(borderBox, autoRatio, inlineRatio, svg); engine.document.body.appendChild(host);
    engine.flushLayout();
    const dimensions = [
      borderBox._primaryBox && [borderBox._primaryBox.width, borderBox._primaryBox.height,
        borderBox._primaryBox.contentW, borderBox._primaryBox.contentH],
      autoRatio._primaryBox && [autoRatio._primaryBox.width, autoRatio._primaryBox.height],
      inlineRatio._primaryBox && [inlineRatio._primaryBox.width, inlineRatio._primaryBox.height],
      svg._primaryBox && [svg._primaryBox.width, svg._primaryBox.height],
    ];
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('aspect-ratio','3 / 2'),
      CSS.supports('aspect-ratio','auto 4 / 3'),
      CSS.supports('aspect-ratio','0 / 3'),
      CSS.supports('aspect-ratio','2 / 0')
    ])`);
    host.remove(); engine.invalidate('dom'); engine.flushLayout();
    return { dimensions, support };
  });
  const [borderBox, autoRatio, inlineRatio, svg] = result.dimensions;
  check('aspect-ratio calcula dimensiones automáticas y conserva la proporción de border-box',
    result.support === '[true,true,false,false]' &&
      borderBox && Math.abs(borderBox[0] - 180) < 0.01 && Math.abs(borderBox[1] - 120) < 0.01 &&
      Math.abs(borderBox[0] / borderBox[1] - 3 / 2) < 0.01 &&
      autoRatio && Math.abs(autoRatio[0] / autoRatio[1] - 4 / 3) < 0.01 &&
      inlineRatio && Math.abs(inlineRatio[0] / inlineRatio[1] - 2) < 0.01 &&
      svg && Math.abs(svg[0] - 100) < 0.01 && Math.abs(svg[1] - 100) < 0.01,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('background-image', 'repeating-linear-gradient(90deg, red 0px, blue 20px)'),
      CSS.supports('background-image', 'repeating-radial-gradient(circle, red, blue)'),
      CSS.supports('background-image', 'repeating-conic-gradient(red, blue)')
    ])`);
    const linear = engine.document.createElement('div');
    const radial = engine.document.createElement('div');
    const conic = engine.document.createElement('div');
    linear.className = 'repeating-gradient-linear';
    radial.className = 'repeating-gradient-radial';
    conic.className = 'repeating-gradient-conic';
    engine.document.body.append(linear, radial, conic);
    const sheet = window.__auroraParseCSS(`
      .repeating-gradient-linear {
        position: fixed; z-index: 2147483647; left: 12px; top: 12px;
        width: 80px; height: 12px;
        background-image: repeating-linear-gradient(90deg, red 0px, red 10px, blue 10px, blue 20px);
      }
      .repeating-gradient-radial {
        position: fixed; z-index: 2147483647; left: 12px; top: 40px;
        width: 80px; height: 80px;
        background-image: repeating-radial-gradient(circle, red 0px, red 10px, blue 10px, blue 20px);
      }
      .repeating-gradient-conic {
        position: fixed; z-index: 2147483647; left: 120px; top: 40px;
        width: 80px; height: 80px;
        background-image: repeating-conic-gradient(red 0deg, red 30deg, blue 30deg, blue 60deg);
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    engine.paint();
    const canvas = engine.canvas;
    const ctx = canvas.getContext('2d');
    const sx = canvas.width / engine.viewport.width;
    const sy = canvas.height / engine.viewport.height;
    const sample = (box, dx, dy) => {
      const pixel = ctx.getImageData(Math.floor((box.x + dx) * sx), Math.floor((box.y + dy) * sy), 1, 1).data;
      return [pixel[0], pixel[1], pixel[2]];
    };
    const actual = {
      support,
      parsed: [linear, radial, conic].map(el => el._computedStyle.backgroundImages[0]?.repeating),
      linear: [sample(linear._primaryBox, 4, 5), sample(linear._primaryBox, 14, 5), sample(linear._primaryBox, 24, 5)],
      radial: [sample(radial._primaryBox, 40, 40), sample(radial._primaryBox, 55, 40), sample(radial._primaryBox, 65, 40)],
      conic: [sample(conic._primaryBox, 40, 20), sample(conic._primaryBox, 54, 26), sample(conic._primaryBox, 60, 35)],
    };
    engine.styleSheets.pop();
    linear.remove(); radial.remove(); conic.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  const isRed = c => c[0] > 230 && c[1] < 30 && c[2] < 30;
  const isBlue = c => c[2] > 230 && c[0] < 30 && c[1] < 30;
  check('repeating gradients linear, radial y cónico repiten los color stops al pintar',
    result.support === '[true,true,true]' && JSON.stringify(result.parsed) === '[true,true,true]' &&
      isRed(result.linear[0]) && isBlue(result.linear[1]) && isRed(result.linear[2]) &&
      isRed(result.radial[0]) && isBlue(result.radial[1]) && isRed(result.radial[2]) &&
      isRed(result.conic[0]) && isBlue(result.conic[1]) && isRed(result.conic[2]), JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const box = engine.document.createElement('div');
    const layered = engine.document.createElement('div');
    const calcPosition = engine.document.createElement('div');
    box.setAttribute('style', `position:fixed;left:24px;top:430px;width:100px;height:80px;border:4px solid black;padding:6px;z-index:2147483647;
      background:linear-gradient(90deg,red,blue) right 5px bottom 3px / 20px 20px no-repeat padding-box content-box;
      background-color:lime`);
    layered.setAttribute('style', `position:fixed;left:220px;top:430px;width:70px;height:60px;border:4px solid black;padding:6px;z-index:2147483647;
      background-image:linear-gradient(red,red),linear-gradient(blue,blue);background-size:30px 30px,30px 30px;
      background-repeat:no-repeat,no-repeat;background-position:left top,left top;
      background-origin:border-box,border-box;background-clip:content-box,border-box`);
    calcPosition.setAttribute('style', `position:fixed;left:320px;top:430px;width:100px;height:80px;border:4px solid black;padding:6px;z-index:2147483647;
      background-image:linear-gradient(90deg,red,blue);background-size:20px 20px;background-repeat:no-repeat;
      background-position:calc(100% - 5px) 50%;background-origin:content-box`);
    engine.document.body.append(box, layered, calcPosition);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('background-origin','padding-box'),
      CSS.supports('background-clip','content-box'),
      CSS.supports('background-position','right 5px bottom 3px'),
      CSS.supports('background-position','calc(100% - 5px) 50%'),
      CSS.supports('background-size','20px 20px')
    ])`);
    const computed = [
      box._computedStyle.get('background-origin'), box._computedStyle.get('background-clip'),
      box._computedStyle.get('background-position'), box._computedStyle.get('background-size'),
    ];
    const samples = {
      tileStart: pixel(96, 490),
      tileEnd: pixel(111, 490),
      beforeTile: pixel(92, 490),
      clippedPadding: pixel(117, 490),
      firstLayerClipped: pixel(225, 445),
      firstLayerVisible: pixel(232, 445),
      calcPositionStart: pixel(386, 470),
      calcPositionEnd: pixel(401, 470),
    };
    box.remove(); layered.remove(); calcPosition.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { support, computed, samples };
  });
  const red = c => c[0] > 200 && c[1] < 80 && c[2] < 80;
  const blue = c => c[2] > 200 && c[0] < 80 && c[1] < 80;
  const green = c => c[1] > 180 && c[0] < 80 && c[2] < 80;
  check('background-position usa offsets de ambos bordes y background-origin/clip separan las cajas',
    result.support === '[true,true,true,true,true]' &&
      JSON.stringify(result.computed) === '["padding-box","content-box","right 5px bottom 3px","20px 20px"]' &&
      red(result.samples.tileStart) && blue(result.samples.tileEnd) && green(result.samples.beforeTile) &&
      !green(result.samples.clippedPadding) && blue(result.samples.firstLayerClipped) &&
      red(result.samples.firstLayerVisible) && red(result.samples.calcPositionStart) &&
      blue(result.samples.calcPositionEnd), JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const round = engine.document.createElement('div');
    const space = engine.document.createElement('div');
    round.setAttribute('style', `position:fixed;left:420px;top:430px;width:100px;height:60px;z-index:2147483647;
      background-image:linear-gradient(90deg,red 50%,blue 50%);background-size:30px 20px;
      background-repeat:round no-repeat;background-position:left top`);
    space.setAttribute('style', `position:fixed;left:540px;top:430px;width:100px;height:60px;z-index:2147483647;
      background-image:linear-gradient(90deg,red 50%,blue 50%);background-size:30px 20px;
      background-repeat:space no-repeat;background-position:right bottom`);
    engine.document.body.append(round, space);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('background-repeat','round no-repeat'),
      CSS.supports('background-repeat','space no-repeat'),
      CSS.supports('background-size','30px 20px')
    ])`);
    const result = {
      support,
      round: [pixel(422, 440), pixel(440, 440), pixel(455, 440), pixel(480, 440), pixel(492, 440)],
      space: [pixel(542, 480), pixel(562, 480), pixel(577, 480), pixel(597, 480), pixel(612, 480)],
    };
    round.remove(); space.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return result;
  });
  const red = c => c[0] > 220 && c[1] < 40 && c[2] < 40;
  const blue = c => c[2] > 220 && c[0] < 40 && c[1] < 40;
  check('background-repeat round reajusta los mosaicos y space distribuye los huecos',
    result.support === '[true,true,true]' &&
      red(result.round[0]) && blue(result.round[1]) && red(result.round[2]) &&
      blue(result.round[3]) && red(result.round[4]) &&
      red(result.space[0]) && blue(result.space[1]) && red(result.space[2]) &&
      blue(result.space[3]) && red(result.space[4]), JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const cached = engine.document.createElement('div');
    const direct = engine.document.createElement('div');
    cached.setAttribute('id', 'background-blend-cssom-probe');
    const base = 'position:fixed;top:430px;width:80px;height:60px;z-index:2147483647;background-color:blue;background-image:linear-gradient(red,red);background-blend-mode:multiply';
    cached.setAttribute('style', `left:660px;${base}`);
    direct.setAttribute('style', `left:760px;${base};background-attachment:local`);
    engine.document.body.append(cached, direct); engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = x => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(460 * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('background-blend-mode','multiply'),
      CSS.supports('background-blend-mode','multiply, screen'),
      CSS.supports('background-blend-mode','multiply, unknown')
    ])`);
    const blended = pixel(700), directPixel = pixel(800);
    const cssom = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
      const element = document.getElementById('background-blend-cssom-probe');
      const before = element.style.backgroundBlendMode;
      const computed = getComputedStyle(element).backgroundBlendMode;
      element.style.backgroundBlendMode = 'normal';
      return JSON.stringify([before, computed, element.style.backgroundBlendMode]);
    })()`));
    engine.flushLayout(); engine.paint();
    const cachedAfterChange = pixel(700);
    const result = { support, cssom, cached: blended, direct: directPixel, cachedAfterChange,
      computed: cached._computedStyle.get('background-blend-mode') };
    cached.remove(); direct.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return result;
  });
  check('background-blend-mode compone capas y actualiza la caché al cambiar el modo',
    result.support === '[true,true,false]' && JSON.stringify(result.cssom) === '["multiply","multiply","normal"]' && result.computed === 'normal' &&
      result.cached[0] < 15 && result.cached[1] < 15 && result.cached[2] < 15 &&
      result.direct[0] < 15 && result.direct[1] < 15 && result.direct[2] < 15 &&
      result.cachedAfterChange[0] > 220 && result.cachedAfterChange[1] < 40 && result.cachedAfterChange[2] < 40, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    const underlayMultiply = doc.createElement('div');
    const multiply = doc.createElement('div');
    const underlayScreen = doc.createElement('div');
    const screen = doc.createElement('div');
    const underlayIsolated = doc.createElement('div');
    const isolated = doc.createElement('div');
    const isolatedChild = doc.createElement('div');
    const underlayStyle = (left) => `position:fixed;left:${left}px;top:220px;width:40px;height:40px;z-index:2147483645;background-color:blue`;
    underlayMultiply.style.cssText = underlayStyle(20);
    multiply.style.cssText = 'position:fixed;left:20px;top:220px;width:40px;height:40px;z-index:2147483646;background-color:red;mix-blend-mode:multiply';
    underlayScreen.style.cssText = underlayStyle(80);
    screen.style.cssText = 'position:fixed;left:80px;top:220px;width:40px;height:40px;z-index:2147483646;background-color:red;mix-blend-mode:screen';
    underlayIsolated.style.cssText = underlayStyle(140);
    isolated.style.cssText = 'position:fixed;left:140px;top:220px;width:40px;height:40px;z-index:2147483646;isolation:isolate';
    isolatedChild.style.cssText = 'position:absolute;inset:0;background-color:red;mix-blend-mode:multiply';
    isolated.appendChild(isolatedChild);
    doc.body.append(underlayMultiply, multiply, underlayScreen, screen, underlayIsolated, isolated);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(240 * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('mix-blend-mode', 'multiply'), CSS.supports('mix-blend-mode', 'plus-lighter'),
      CSS.supports('mix-blend-mode', 'unknown'), CSS.supports('isolation', 'isolate')
    ])`);
    const actual = {
      support,
      modes: [multiply._computedStyle.get('mix-blend-mode'), screen._computedStyle.get('mix-blend-mode')],
      contexts: [multiply._computedStyle.createsStackingContext, screen._computedStyle.createsStackingContext],
      isolation: [isolated._computedStyle.get('isolation'), isolated._computedStyle.createsStackingContext],
      multiply: pixel(40), screen: pixel(100), isolated: pixel(160),
    };
    underlayMultiply.remove(); multiply.remove(); underlayScreen.remove(); screen.remove(); underlayIsolated.remove(); isolated.remove();
    engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return actual;
  });
  check('mix-blend-mode valida, crea contexto y compone multiply y screen con el backdrop',
    result.support === '[true,true,false,true]' && JSON.stringify(result.modes) === '["multiply","screen"]' &&
      JSON.stringify(result.contexts) === '[true,true]' &&
      JSON.stringify(result.isolation) === '["isolate",true]' &&
      JSON.stringify(result.multiply) === '[0,0,0,255]' &&
      JSON.stringify(result.screen) === '[255,0,255,255]' &&
      JSON.stringify(result.isolated) === '[255,0,0,255]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.setRootScroll(0, 0);
    const host = engine.document.createElement('div');
    host.setAttribute('style', 'position:relative;margin:0;padding:0;width:0;height:0;z-index:2147483646');
    const fixed = engine.document.createElement('div');
    fixed.setAttribute('style', `position:absolute;left:500px;top:0;width:100px;height:600px;z-index:2147483647;
      background-image:linear-gradient(180deg,red,blue);background-size:100% 900px;background-repeat:no-repeat;background-attachment:fixed`);
    const scrolling = engine.document.createElement('div');
    scrolling.setAttribute('style', `position:absolute;left:700px;top:0;width:100px;height:600px;z-index:2147483647;
      background-image:linear-gradient(180deg,red,blue);background-size:100% 600px;background-repeat:no-repeat;background-attachment:scroll`);
    const local = engine.document.createElement('div');
    local.id = 'background-local-probe';
    local.setAttribute('style', `position:fixed;left:900px;top:200px;width:100px;height:80px;overflow:auto;z-index:2147483647;
      background:linear-gradient(180deg,red,blue) local 0% 0% / 100% 80px no-repeat padding-box content-box`);
    const content = engine.document.createElement('div');
    content.style.cssText = 'width:1px;height:160px';
    local.appendChild(content);
    host.append(fixed, scrolling);
    engine.document.body.insertBefore(host, engine.document.body.firstChild);
    engine.document.body.appendChild(local);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const fixedBefore = pixel(550, 100), scrollBefore = pixel(750, 100), localBefore = pixel(950, 230);
    engine.setRootScroll(0, 100); engine.paint();
    const rootScrollY = engine.rootScroll.y;
    const fixedAfter = pixel(550, 100), scrollAfter = pixel(750, 100);
    engine.scriptRuntime.evalScript(`document.getElementById('background-local-probe').scrollTop = 20`);
    engine.paint();
    const localAfter = pixel(950, 230);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('background-attachment','scroll'), CSS.supports('background-attachment','fixed, local'),
      CSS.supports('background-attachment','bogus'),
      CSS.supports('background','linear-gradient(red,blue) local')
    ])`);
    const computed = local._computedStyle?.get('background-attachment');
    const attachments = [fixed, scrolling].map(box => box._computedStyle?.get('background-attachment'));
    const boxes = [fixed, scrolling].map(box => [box._primaryBox?.y, box._primaryBox?.height]);
    engine.setRootScroll(0, 0);
    host.remove(); local.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { fixedBefore, fixedAfter, scrollBefore, scrollAfter, localBefore, localAfter, support, computed,
      rootScrollY, attachments, boxes };
  });
  const delta = (a, b) => a.slice(0, 3).reduce((sum, channel, i) => sum + Math.abs(channel - b[i]), 0);
  check('background-attachment fixed queda anclado al viewport y local acompaña el scroll del contenedor',
    result.support === '[true,true,false,true]' && result.computed === 'local' &&
      delta(result.fixedBefore, result.fixedAfter) < 4 && delta(result.scrollBefore, result.scrollAfter) > 25 &&
      delta(result.localBefore, result.localAfter) > 25, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const root = engine.document.documentElement;
    const previousRootStyle = root.getAttribute('style');
    root.setAttribute('style', 'width:3000px;margin:0');
    const host = engine.document.createElement('div');
    host.setAttribute('style', 'position:relative;display:flex;justify-content:space-between;width:3000px;height:80px;margin:0;padding:0');
    const left = engine.document.createElement('div');
    left.setAttribute('style', 'position:sticky;left:10px;top:0;width:50px;height:20px;margin:0 0 0 5px;background:red');
    const right = engine.document.createElement('div');
    right.setAttribute('style', 'position:sticky;right:10px;top:30px;width:50px;height:20px;margin:0 7px 0 0;background:blue');
    host.append(left, right);
    engine.document.body.insertBefore(host, engine.document.body.firstChild);
    engine.flushLayout(); engine.paint();
    const atStart = [left._primaryBox?.x, right._primaryBox?.x];
    engine.setRootScroll(100, 0); engine.paint();
    const atScroll = [engine.rootScroll.x, left._primaryBox?.x - engine.rootScroll.x,
      right._primaryBox?.x - engine.rootScroll.x];
    engine.setRootScroll(0, 0); engine.paint();
    const restored = [left._primaryBox?.x, right._primaryBox?.x];
    host.remove();
    if (previousRootStyle === null) root.removeAttribute('style');
    else root.setAttribute('style', previousRootStyle);
    engine.setRootScroll(0, 0);
    engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { atStart, atScroll, restored };
  });
  check('position:sticky fija left/right desde el layout inicial y recalcula el scroll horizontal',
    JSON.stringify(result.atStart) === '[15,1373]' && JSON.stringify(result.atScroll) === '[100,15,1373]' &&
      JSON.stringify(result.restored) === '[15,1373]', JSON.stringify(result));
}

{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    engine.setRootScroll(0, 0);
    const scrollport = engine.document.createElement('div');
    scrollport.id = 'nested-sticky-scrollport';
    scrollport.setAttribute('style', 'position:relative;width:200px;height:100px;margin:0;padding:0;overflow:auto');
    const content = engine.document.createElement('div');
    content.setAttribute('style', 'position:relative;width:600px;height:400px;margin:0;padding:0');
    const sticky = engine.document.createElement('div');
    sticky.id = 'nested-sticky-probe';
    sticky.setAttribute('style', 'position:sticky;left:5px;top:5px;width:40px;height:20px;margin:4px 0 0 3px');
    content.appendChild(sticky);
    scrollport.appendChild(content);
    engine.document.body.insertBefore(scrollport, engine.document.body.firstChild);
    engine.flushLayout();
    const scrollValues = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
      const scrollport = document.getElementById('nested-sticky-scrollport');
      scrollport.scrollLeft = 60; scrollport.scrollTop = 40;
      const initial = [scrollport.scrollLeft, scrollport.scrollTop];
      scrollport.scrollTo(0, 0);
      const reset = [scrollport.scrollLeft, scrollport.scrollTop];
      scrollport.scrollBy(60, 40);
      return JSON.stringify([initial, reset, scrollport.scrollLeft, scrollport.scrollTop]);
    })()`));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const scrollBox = scrollport._primaryBox;
    const stickyBox = sticky._primaryBox;
    const localPosition = [
      stickyBox.x - scrollBox.paddingBoxX - scrollBox.scroll.x,
      stickyBox.y - scrollBox.paddingBoxY - scrollBox.scroll.y,
    ];
    scrollport.remove(); engine.invalidate('dom'); engine.flushLayout();
    engine.setRootScroll(0, 0); engine.paint();
    return { scrollValues, localPosition };
  });
  check('position:sticky sigue left/top del scrollport anidado después de scrollLeft/scrollTop',
    JSON.stringify(result.scrollValues) === '[[60,40],[0,0],60,40]' && JSON.stringify(result.localPosition) === '[8,9]',
    JSON.stringify(result));
}

{
  const rules = await page.evaluate(() => window.__auroraParseCSS(`
    @supports (display: masonry) { .excluded { display: block } }
    @supports selector(:has(> p)) { .selector-supported { color: red } }
    @supports selector(::selection) { .selection-supported { color: red } }
    @media (min-width: 600px) {
      @supports (display: grid) {
        @media (max-width: 1200px) { .included { display: grid } }
      }
    }
    .later { display: block }
  `).rules);
  check('@supports respeta orden y condiciones @media anidadas',
    rules.length === 4 && rules[0].selectorText === '.selector-supported' &&
    rules[1].selectorText === '.selection-supported' && rules[2].selectorText === '.included' &&
    rules[2].media?.kind === 'and' && rules[2].media.of.length === 2 &&
    rules[0].order < rules[1].order && rules[1].order < rules[2].order && rules[2].order < rules[3].order,
    JSON.stringify(rules.map(rule => rule.selectorText)));
}

{
  const result = await page.evaluate(() => {
    const sheet = window.__auroraParseCSS(`
      @container card (min-width: 300px) {
        .cq-child { color: green }
        @media (min-width: 600px) { .cq-media-child { display: block } }
      }
      @container (width > 300px) { .cq-range-child { color: blue } }
      @container not (width > 500px) { .cq-negated-child { padding-right: 5px } }
    `);
    const checks = window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('container-type', 'inline-size'),
      CSS.supports('container-name', 'card'),
      CSS.supports('container', 'card / inline-size'),
      CSS.supports('container-type', 'scroll-state'),
      CSS.supports('container', 'card / scroll-state')
    ])`);
    return {
      checks,
      count: sheet.rules.length,
      names: sheet.rules.map(rule => rule.container?.name ?? null),
      queries: sheet.rules.map(rule => rule.container?.query ?? null),
      media: sheet.rules[1]?.media?.kind ?? null,
      order: sheet.rules.map(rule => rule.order),
    };
  });
  check('@container parsea reglas nombradas, range queries y anidación @media',
    result.count === 4 && result.names.join(',') === 'card,card,,' &&
      result.queries[0] === '(min-width: 300px)' && result.queries[2] === '(width > 300px)' &&
      result.queries[3] === 'not (width > 500px)' && result.media === 'feature' &&
      result.order[0] < result.order[1] && result.order[1] < result.order[2] && result.order[2] < result.order[3] &&
      result.checks === '[true,true,true,true,true]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.className = 'cq-parent';
    const child = engine.document.createElement('div');
    child.className = 'cq-child cq-range-child cq-height-child cq-logical-child cq-negated-child';
    parent.appendChild(child);
    engine.document.body.appendChild(parent);
    const sheet = window.__auroraParseCSS(`
      .cq-parent { width: 30vw; height: 100px; container: card / inline-size }
      .cq-child { color: red }
      .cq-range-child { background-color: red }
      .cq-height-child { border-top-width: 1px }
      .cq-negated-child { padding-right: 1px }
      @container card (min-width: 300px) { .cq-child { color: green } }
      @container (width > 300px) { .cq-range-child { background-color: blue } }
      @container (height > 20px) { .cq-height-child { border-top-width: 5px } }
      @container not (width > 500px) { .cq-negated-child { padding-right: 5px } }
      .cq-logical-child { border-left-width: 1px }
      @container (width >= 300px) and not (width > 500px) { .cq-logical-child { border-left-width: 5px } }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    const style = element => element._computedStyle;
    const actual = {
      containerType: style(parent).get('container-type'),
      containerName: style(parent).get('container-name'),
      parentWidth: parent._primaryBox?.contentW,
      namedColor: style(child).get('color'),
      rangeBackground: style(child).get('background-color'),
      heightBorder: style(child).get('border-top-width'),
      negatedPadding: style(child).get('padding-right'),
      logicalBorderBeforeResize: style(child).get('border-left-width'),
    };
    engine.setViewport(800, 900);
    engine.computeAllStyles();
    engine.layoutDocument();
    actual.namedColorAfterResize = style(child).get('color');
    actual.rangeBackgroundAfterResize = style(child).get('background-color');
    actual.logicalBorderAfterResize = style(child).get('border-left-width');
    actual.parentWidthAfterResize = parent._primaryBox?.contentW;
    engine.setViewport(1440, 900);
    engine.styleSheets.pop();
    parent.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('@container evalúa nombre, tamaño tras layout y eje disponible',
    result.containerType === 'inline-size' && result.containerName === 'card' && result.parentWidth === 432 &&
      /0,\s*128,\s*0/.test(result.namedColor) && /0,\s*0,\s*255/.test(result.rangeBackground) &&
      result.heightBorder === '1px' && result.negatedPadding === '5px' && result.logicalBorderBeforeResize === '5px' &&
      result.namedColorAfterResize === 'rgb(255, 0, 0)' &&
      result.rangeBackgroundAfterResize === 'rgb(255, 0, 0)' &&
      result.logicalBorderAfterResize === '1px', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const auto = engine.document.createElement('div');
    auto.className = 'cq-size-auto';
    const autoChild = engine.document.createElement('div');
    autoChild.className = 'cq-auto-query-child cq-size-content';
    auto.appendChild(autoChild);
    const fixed = engine.document.createElement('div');
    fixed.className = 'cq-size-fixed';
    const fixedChild = engine.document.createElement('div');
    fixedChild.className = 'cq-fixed-query-child';
    fixed.appendChild(fixedChild);
    engine.document.body.append(auto, fixed);
    const sheet = window.__auroraParseCSS(`
      .cq-size-auto, .cq-size-fixed { width: 200px; container-type: size }
      .cq-size-fixed { height: 100px }
      .cq-size-content { height: 50px }
      .cq-auto-query-child, .cq-fixed-query-child { color: red }
      @container (height > 20px) {
        .cq-auto-query-child, .cq-fixed-query-child { color: green }
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    const actual = {
      autoContainerHeight: auto._primaryBox?.contentH,
      overflowingChildHeight: autoChild._primaryBox?.height,
      fixedContainerHeight: fixed._primaryBox?.contentH,
      fixedContainerType: fixed._computedStyle.get('container-type'),
      autoChildColor: autoChild._computedStyle.get('color'),
      fixedChildColor: fixedChild._computedStyle.get('color'),
    };
    engine.styleSheets.pop();
    auto.remove();
    fixed.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('container-type:size contiene altura intrínseca y conserva dimensiones explícitas',
    result.autoContainerHeight === 0 && result.overflowingChildHeight === 50 &&
      result.fixedContainerHeight === 100 && result.autoChildColor === 'rgb(255, 0, 0)' &&
      result.fixedContainerType === 'size' && result.fixedChildColor === 'rgb(0, 128, 0)', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('contain-intrinsic-size', 'auto 120px 60px'),
      CSS.supports('contain-intrinsic-width', 'auto 120px'),
      CSS.supports('contain-intrinsic-block-size', '45px'),
      CSS.supports('contain-intrinsic-size', 'auto')
    ])`);
    const inline = engine.document.createElement('div');
    inline.className = 'contain-intrinsic-inline';
    const child = engine.document.createElement('div');
    child.className = 'contain-intrinsic-content';
    inline.appendChild(child);
    const vertical = engine.document.createElement('div');
    vertical.className = 'contain-intrinsic-vertical';
    vertical.appendChild(engine.document.createTextNode('content exceeding the fallback size'));
    engine.document.body.append(inline, vertical);
    const sheet = window.__auroraParseCSS(`
      .contain-intrinsic-inline {
        display: inline-block; container-type: size;
        contain-intrinsic-size: auto 120px 60px;
      }
      .contain-intrinsic-content { height: 100px }
      .contain-intrinsic-vertical {
        display: inline-block; container-type: size; writing-mode: vertical-rl;
        contain-intrinsic-block-size: 45px;
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    const actual = {
      support,
      physical: [inline._primaryBox?.contentW, inline._primaryBox?.contentH],
      expanded: [inline._computedStyle.get('contain-intrinsic-width'), inline._computedStyle.get('contain-intrinsic-height')],
      verticalInline: vertical._primaryBox?.contentW,
      verticalLogical: vertical._computedStyle.get('contain-intrinsic-block-size'),
    };
    engine.styleSheets.pop();
    inline.remove();
    vertical.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('contain-intrinsic-size expande shorthand y aporta tamaños en contención física y lógica',
    result.support === '[true,true,true,false]' && JSON.stringify(result.physical) === '[120,60]' &&
      JSON.stringify(result.expanded) === '["auto 120px","60px"]' && result.verticalInline === 45 &&
      result.verticalLogical === '45px', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.className = 'cq-sheet-parent';
    const child = engine.document.createElement('div');
    child.className = 'cq-sheet-child';
    parent.appendChild(child);
    engine.document.body.appendChild(parent);
    const base = window.__auroraParseCSS(`
      .cq-sheet-parent { width: 400px; container: cross / inline-size }
      .cq-sheet-child { height: 10px }
    `);
    const later = window.__auroraParseCSS(`
      @container cross (min-width: 300px) { .cq-sheet-child { height: 20px } }
    `);
    engine.styleSheets.push(base, later);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    const actual = {
      height: child._computedStyle.get('height'),
      sourceOrders: [base.rules[0].cascadeOrder, later.rules[0].cascadeOrder],
    };
    engine.styleSheets.pop();
    engine.styleSheets.pop();
    parent.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('@container conserva el orden de cascada entre hojas de estilo',
    result.height === '20px' && result.sourceOrders[0] < result.sourceOrders[1], JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const css = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('width', '10cqw'), CSS.supports('height', 'calc(10cqh + 2px)'),
      CSS.supports('padding', '2cqi'), CSS.supports('font-size', '5cqmin')
    ])`);
    const root = engine.document.createElement('div');
    root.className = 'cq-unit-root';
    const child = engine.document.createElement('div');
    child.className = 'cq-unit-child cq-unit-query';
    const inner = engine.document.createElement('div');
    inner.className = 'cq-unit-inner';
    const near = engine.document.createElement('div');
    near.className = 'cq-unit-near';
    inner.appendChild(near);
    const fallback = engine.document.createElement('div');
    fallback.className = 'cq-unit-fallback';
    const inline = engine.document.createElement('div');
    inline.className = 'cq-unit-inline';
    const inlineChild = engine.document.createElement('div');
    inlineChild.className = 'cq-unit-inline-child';
    inline.appendChild(inlineChild);
    root.append(child, inner, inline);
    engine.document.body.appendChild(root);
    engine.document.body.appendChild(fallback);
    const sheet = window.__auroraParseCSS(`
      .cq-unit-root { width: 50vw; height: 200px; container-type: size }
      .cq-unit-child {
        width: 50cqw; height: 50cqh; padding-left: 5cqi; margin-top: 10cqb;
        font-size: 5cqmin; --cq-gap: 5cqi; padding-right: var(--cq-gap);
        outline-width: 2cqmax;
        transform: translateX(10cqi); box-shadow: 2cqi 0 1cqi 0 red;
        background-image: linear-gradient(90deg, red 0cqi, blue 100cqi)
      }
      .cq-unit-inner { width: 100px; height: 50px; container-type: size }
      .cq-unit-near { width: 100cqi; height: 100cqb }
      .cq-unit-fallback { width: 10cqw; height: 10cqh }
      .cq-unit-inline { width: 200px; height: 100px; container-type: inline-size }
      .cq-unit-inline-child { width: 10cqw; height: 10cqh; padding-left: 5cqi; margin-top: 10cqb }
      .cq-unit-query { border-top-width: 0 }
      @container (width > 50cqw) { .cq-unit-query { border-top-width: 3px } }
    `);
    engine.styleSheets.push(sheet);
    engine.setViewport(800, 900);
    engine.computeAllStyles();
    engine.layoutDocument();
    const shadow = child._computedStyle.boxShadowList[0];
    const gradientStopUnit = child._computedStyle.backgroundImages[0]?.stops?.[1]?.lengthUnit;
    const initial = {
      supports: css,
      rootWidth: root._primaryBox?.contentW,
      childWidth: child._primaryBox?.contentW,
      childHeight: child._primaryBox?.contentH,
      childPadding: child._computedStyle.get('padding-left'),
      childMarginTop: child._computedStyle.get('margin-top'),
      childFontSize: child._computedStyle.get('font-size'),
      childOutline: child._computedStyle.get('outline-width'),
      variablePadding: child._computedStyle.get('padding-right'),
      transformX: child._computedStyle.transformMatrix.e,
      shadow: shadow ? [shadow.x, shadow.blur] : null,
      gradientStopUnit,
      nearContainer: [near._primaryBox?.contentW, near._primaryBox?.contentH],
      fallback: [fallback._primaryBox?.contentW, fallback._primaryBox?.contentH],
      inlineContainer: [inlineChild._primaryBox?.contentW, inlineChild._primaryBox?.contentH],
      inlinePadding: inlineChild._computedStyle.get('padding-left'),
      inlineBlockMargin: inlineChild._computedStyle.get('margin-top'),
      queryBorder: child._computedStyle.get('border-top-width'),
    };
    engine.setViewport(600, 900);
    engine.computeAllStyles();
    engine.layoutDocument();
    const resized = {
      rootWidth: root._primaryBox?.contentW,
      childWidth: child._primaryBox?.contentW,
      queryBorder: child._computedStyle.get('border-top-width'),
    };
    engine.styleSheets.pop();
    root.remove();
    fallback.remove();
    engine.setViewport(1440, 900);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return { initial, resized };
  });
  const initial = result.initial;
  check('@container resuelve cq* en layout, herencia, efectos, fallback y resize',
    initial.supports === '[true,true,true,true]' && initial.rootWidth === 400 &&
      initial.childWidth === 160 && initial.childHeight === 100 && initial.childPadding === '20px' &&
      initial.childMarginTop === '20px' && initial.childFontSize === '10px' &&
      initial.childOutline === '8px' &&
      initial.variablePadding === '20px' && initial.transformX === 40 &&
      JSON.stringify(initial.shadow) === '[8,4]' && initial.gradientStopUnit === 'cqi' &&
      JSON.stringify(initial.nearContainer) === '[100,50]' && JSON.stringify(initial.fallback) === '[80,90]' &&
      JSON.stringify(initial.inlineContainer) === '[10,20]' && initial.inlinePadding === '10px' &&
      initial.inlineBlockMargin === '20px' && initial.queryBorder === '3px' &&
      result.resized.rootWidth === 300 && result.resized.childWidth === 120 && result.resized.queryBorder === '3px',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.className = 'cq-style-parent';
    const target = engine.document.createElement('div');
    target.className = 'cq-style-target';
    parent.appendChild(target);
    const outside = engine.document.createElement('div');
    outside.className = 'cq-style-target';
    engine.document.body.append(parent, outside);
    const sheet = window.__auroraParseCSS(`
      .cq-style-parent { --mode: dark; container-name: theme }
      .cq-style-target { color: red; padding-bottom: 0 }
      @container theme style(--mode: dark) { .cq-style-target { color: green } }
      @container style(--mode: dark) and not style(--mode: light) {
        .cq-style-target { padding-bottom: 6px }
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    const actual = {
      namedColor: target._computedStyle.get('color'),
      booleanPadding: target._computedStyle.get('padding-bottom'),
      outsideColor: outside._computedStyle.get('color'),
      selectedAncestorName: parent._computedStyle.get('container-name'),
    };
    parent.style.setProperty('--mode', 'light');
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    actual.afterMutation = [target._computedStyle.get('color'), target._computedStyle.get('padding-bottom')];
    engine.styleSheets.pop();
    parent.remove();
    outside.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('@container style() evalúa propiedades custom, nombre y lógica anidada',
    /0,\s*128,\s*0/.test(result.namedColor) && result.booleanPadding === '6px' &&
      result.outsideColor === 'rgb(255, 0, 0)' && result.selectedAncestorName === 'theme' &&
      result.afterMutation[0] === 'rgb(255, 0, 0)' && parseFloat(result.afterMutation[1]) === 0, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const outside = engine.document.createElement('div');
    outside.className = 'scope-parent';
    const root = engine.document.createElement('section');
    root.className = 'scope-root';
    const direct = engine.document.createElement('div');
    direct.className = 'scope-direct scope-child scope-proximity scope-escape-probe';
    const nestedRoot = engine.document.createElement('section');
    nestedRoot.className = 'scope-inner';
    const nestedTarget = engine.document.createElement('div');
    nestedTarget.className = 'scope-child scope-proximity scope-nested-probe';
    nestedRoot.appendChild(nestedTarget);
    const stop = engine.document.createElement('div');
    stop.className = 'scope-stop';
    const stoppedTarget = engine.document.createElement('div');
    stoppedTarget.className = 'scope-child';
    stop.appendChild(stoppedTarget);
    const boundaryTarget = engine.document.createElement('div');
    boundaryTarget.className = 'scope-boundary-child';
    root.append(direct, nestedRoot, stop, boundaryTarget);
    outside.appendChild(root);
    engine.document.body.appendChild(outside);
    const sheet = window.__auroraParseCSS(`
      @scope (.scope-inner) { .scope-proximity { color: green } }
      @scope (.scope-root) to (.scope-stop) {
        :scope > .scope-direct { border-top-width: 3px }
        .scope-child { padding-left: 4px }
        .scope-proximity { color: blue }
        .scope-parent .scope-boundary-child { background-color: red }
        @scope (.scope-inner) { .scope-nested-probe { background-color: green } }
        @scope (.scope-parent) { .scope-escape-probe { background-color: red } }
      }
      .scope-proximity { color: red }
      @scope { .scope-global { letter-spacing: 2px } }
      @media (min-width: 600px) {
        @scope to (.scope-stop) { .scope-child { word-spacing: 7px } }
      }
    `);
    const global = engine.document.createElement('div');
    global.className = 'scope-global';
    engine.document.body.appendChild(global);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    const style = element => element._computedStyle;
    const actual = {
      parsedRuleCount: sheet.rules.length,
      scopedRules: sheet.rules.filter(rule => rule.scopes?.length).length,
      directBorder: style(direct).get('border-top-width'),
      directPadding: style(direct).get('padding-left'),
      nestedPadding: style(nestedTarget).get('padding-left'),
      stoppedPadding: style(stoppedTarget).get('padding-left'),
      stoppedTargetUnmatched: style(stoppedTarget).get('padding-left') !== '4px',
      boundaryBackground: style(boundaryTarget).get('background-color'),
      nestedScopeBackground: style(nestedTarget).get('background-color'),
      escapedNestedScopeBackground: style(direct).get('background-color'),
      outerProximity: style(direct).get('color'),
      innerProximity: style(nestedTarget).get('color'),
      globalRule: style(global).get('letter-spacing'),
      implicitRootMediaRule: sheet.rules.find(rule => rule.declarations.some(d => d.prop === 'word-spacing'))?.scopes?.[0]?.start === null &&
        sheet.rules.find(rule => rule.declarations.some(d => d.prop === 'word-spacing'))?.media?.kind === 'feature',
      implicitRootWordSpacing: style(direct).get('word-spacing'),
      implicitRootLimitStops: style(stoppedTarget).get('word-spacing') !== '7px',
    };
    engine.styleSheets.pop();
    outside.remove();
    global.remove();
    engine.invalidate('style');
    engine.computeAllStyles();
    engine.layoutDocument();
    return actual;
  });
  check('@scope aplica raíz, :scope, límite, frontera y proximidad de cascada',
    result.parsedRuleCount === 10 && result.scopedRules === 9 &&
      result.directBorder === '3px' && result.directPadding === '4px' &&
      result.nestedPadding === '4px' && result.stoppedTargetUnmatched &&
      result.boundaryBackground !== 'rgb(255, 0, 0)' &&
      result.nestedScopeBackground === 'rgb(0, 128, 0)' &&
      result.escapedNestedScopeBackground !== 'rgb(255, 0, 0)' &&
      /0,\s*0,\s*255/.test(result.outerProximity) && /0,\s*128,\s*0/.test(result.innerProximity) &&
      result.globalRule === '2px' && result.implicitRootMediaRule &&
      result.implicitRootWordSpacing === '7px' && result.implicitRootLimitStops, JSON.stringify(result));
}

{
  const supported = await page.evaluate(() => window.__auroraParseCSS(`
    @layer properties {
      @supports (((-webkit-hyphens: none)) and (not (margin-trim: inline))) or
                ((-moz-orient: inline) and (not (color: rgb(from red r g b)))) {
        * { --tw-translate-x: 0 }
      }
    }
  `).rules.map(rule => rule.selectorText));
  check('Tailwind 4 @supports excluye su fallback cuando Chromium lo excluye',
    supported.length === 0, JSON.stringify(supported));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const element = engine.document.createElement('div');
    element.className = 'layer-probe';
    engine.document.body.appendChild(element);
    const sheet = window.__auroraParseCSS(`
      @layer early, late;
      @layer early { div.layer-probe { color: red; border-top-width: 1px; padding-left: 1px !important } }
      .layer-probe { color: green; padding-left: 3px !important }
    `);
    const laterSheet = window.__auroraParseCSS(`
      @layer late { .layer-probe { color: blue; border-top-width: 2px; padding-left: 2px !important } }
    `);
    engine.styleSheets.push(sheet, laterSheet);
    const style = engine.styleEngine.computeStyle(element, engine.document.body._computedStyle);
    const firstAnonymous = window.__auroraParseCSS('@layer { .anonymous-probe { color: red } }');
    const secondAnonymous = window.__auroraParseCSS('@layer { .anonymous-probe { color: blue } }');
    const actual = {
      layers: sheet.layerOrder,
      ruleLayers: [...sheet.rules, ...laterSheet.rules].map(rule => rule.layerName ?? 'unlayered'),
      anonymousLayersAreDistinct: firstAnonymous.rules[0].layerName !== secondAnonymous.rules[0].layerName,
      normal: style.get('color'),
      layeredNormal: style.get('border-top-width'),
      important: style.get('padding-left'),
    };
    engine.styleSheets.pop();
    engine.styleSheets.pop();
    element.remove();
    return actual;
  });
  check('@layer ordena reglas normales e invierte el orden de !important',
    result.layers.join(',') === 'early,late' &&
      result.ruleLayers.join(',') === 'early,unlayered,late' &&
      result.anonymousLayersAreDistinct &&
      /0,\s*128,\s*0/.test(result.normal) && result.layeredNormal === '2px' && result.important === '1px',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.style.cssText = 'color:rgb(0,128,0);--inherited-token:parent';
    const child = engine.document.createElement('div');
    child.className = 'cascade-rollback';
    parent.appendChild(child);
    const allReset = engine.document.createElement('div');
    allReset.className = 'cascade-all-reset';
    const uaProbe = engine.document.createElement('div');
    uaProbe.className = 'cascade-ua-probe';
    engine.document.body.append(parent, allReset, uaProbe);
    const sheet = window.__auroraParseCSS(`
      @layer base, rollback;
      @layer base {
        .cascade-rollback { color: red; margin-top: 8px; --token: base; --inherited-token: local; background-color: red }
        .cascade-all-reset { display: block; color: red; margin-top: 7px }
      }
      @layer rollback {
        .cascade-rollback { color: blue; color: revert-layer; margin: 20px; margin: revert-layer; --token: later; --token: revert-layer }
      }
      .cascade-rollback { color: black; color: revert-layer; background-color: blue; background-color: revert; --inherited-token: revert }
      .cascade-all-reset { all: initial }
    `);
    engine.styleSheets.push(sheet);
    const parentStyle = engine.styleEngine.computeStyle(parent, engine.document.body._computedStyle);
    const childStyle = engine.styleEngine.computeStyle(child, parentStyle);
    const resetStyle = engine.styleEngine.computeStyle(allReset, engine.document.body._computedStyle);
    const styleEngine = engine.styleEngine;
    const originalUaSheet = styleEngine.uaSheet;
    styleEngine.uaSheet = window.__auroraParseCSS('.cascade-ua-probe { color: rgb(0,128,0); background-color: rgb(0,128,0) !important }');
    const authorSheet = window.__auroraParseCSS('.cascade-ua-probe { color: red !important; color: revert !important; background-color: red !important }');
    engine.styleSheets.push(authorSheet);
    const uaStyle = styleEngine.computeStyle(uaProbe, engine.document.body._computedStyle);
    engine.styleSheets.pop();
    styleEngine.uaSheet = originalUaSheet;
    const actual = {
      layeredColor: childStyle.get('color'),
      layeredMargin: childStyle.get('margin-top'),
      customProperty: childStyle.customProps.get('--token'),
      revertedInheritedCustom: childStyle.customProps.get('--inherited-token'),
      revertToInitialBackground: childStyle.get('background-color'),
      allDisplay: resetStyle.get('display'),
      allColor: resetStyle.get('color'),
      allMargin: resetStyle.get('margin-top'),
      allPreservesDirection: resetStyle.get('direction'),
      revertOriginColor: uaStyle.get('color'),
      importantOriginBackground: uaStyle.get('background-color'),
    };
    engine.styleSheets.pop();
    parent.remove();
    allReset.remove();
    uaProbe.remove();
    return actual;
  });
  check('revert y revert-layer restauran origen, capa, shorthand y custom properties',
    /255, 0, 0/.test(result.layeredColor) && result.layeredMargin === '8px' &&
      result.customProperty === 'base' && result.revertedInheritedCustom === 'parent' &&
      /0, 0, 0, 0/.test(result.revertToInitialBackground), JSON.stringify(result));
  check('all: initial reinicia propiedades incluidas y conserva direction',
    result.allDisplay === 'inline' && (result.allColor === '#000000' || /0, 0, 0/.test(result.allColor)) &&
      result.allMargin === '0px' && result.allPreservesDirection === 'ltr', JSON.stringify(result));
  check('!important invierte precedencia de origen y revert vuelve al origen UA',
    /0, 128, 0/.test(result.revertOriginColor) && /0, 128, 0/.test(result.importantOriginBackground), JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.style.cssText = 'font-size:20px;color:rgb(0,128,0)';
    const child = engine.document.createElement('span');
    child.style.setProperty('text-shadow', '1em 2px 3px red, -2px 4px blue, 0 5px currentColor');
    child.textContent = 'sombra';
    parent.appendChild(child);
    engine.document.body.appendChild(parent);
    const parentStyle = engine.styleEngine.computeStyle(parent, engine.document.body._computedStyle);
    const childStyle = engine.styleEngine.computeStyle(child, parentStyle);
    const actual = childStyle.textShadowList.map(shadow => ({
      x: shadow.x, y: shadow.y, blur: shadow.blur,
      color: [shadow.color.r, shadow.color.g, shadow.color.b, shadow.color.a],
    }));
    parent.remove();
    return actual;
  });
  check('text-shadow conserva la lista, resuelve em y acepta colores con nombre',
    result.length === 3 && result[0].x === 20 && result[0].y === 2 && result[0].blur === 3 &&
      result[0].color[0] === 255 && result[0].color[1] === 0 &&
      result[1].x === -2 && result[1].y === 4 && result[1].color[2] === 255 &&
      result[2].y === 5 && result[2].color[1] === 128,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const probe = engine.document.createElement('div');
    probe.textContent = 'M';
    probe.style.cssText = 'position:fixed;left:160px;top:160px;display:inline-block;font:48px Arial;color:rgb(10,10,10);text-shadow:none';
    engine.document.body.appendChild(probe);
    const paint = () => { engine.flushLayout(); engine.paint(); };
    paint();
    const context = engine.canvas.getContext('2d');
    const before = context.getImageData(0, 0, engine.canvas.width, engine.canvas.height).data;
    probe.style.setProperty('text-shadow', '16px 0 0 red, -16px 0 0 blue');
    engine.invalidate('style');
    paint();
    const after = context.getImageData(0, 0, engine.canvas.width, engine.canvas.height).data;
    const box = probe._primaryBox;
    const rect = engine.canvas.getBoundingClientRect();
    const sx = engine.canvas.width / Math.max(1, rect.width);
    const sy = engine.canvas.height / Math.max(1, rect.height);
    const left = Math.max(0, Math.floor((box.x - 24) * sx));
    const right = Math.min(engine.canvas.width, Math.ceil((box.x + box.width + 24) * sx));
    const top = Math.max(0, Math.floor((box.y - 12) * sy));
    const bottom = Math.min(engine.canvas.height, Math.ceil((box.y + box.height + 12) * sy));
    let red = 0, blue = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const i = (y * engine.canvas.width + x) * 4;
        const dr = after[i] - before[i], dg = after[i + 1] - before[i + 1], db = after[i + 2] - before[i + 2];
        if (dr > 30 && dr > dg + 20 && dr > db + 20) red++;
        if (db > 30 && db > dr + 20 && db > dg + 20) blue++;
      }
    }
    probe.remove();
    return { red, blue, box: box ? [box.x, box.y, box.width, box.height] : null };
  });
  check('text-shadow pinta todos los colores de la lista en el canvas',
    result.red > 0 && result.blue > 0, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const doc = engine.document;
    const parent = doc.createElement('div');
    parent.className = 'decoration-parent-probe';
    parent.innerHTML = 'PARENT <span>CHILD</span>';
    const wave = doc.createElement('div');
    wave.className = 'decoration-wave-probe'; wave.textContent = 'WAVE';
    const double = doc.createElement('div');
    double.className = 'decoration-double-probe'; double.textContent = 'DOUBLE';
    doc.body.append(parent, wave, double);
    const sheet = window.__auroraParseCSS(`
      .decoration-parent-probe { position:fixed; left:160px; top:300px; width:400px; height:50px; font-family:Arial; font-size:32px; color:red; text-decoration:underline solid red 3px }
      .decoration-parent-probe span { color:blue }
      .decoration-wave-probe { position:fixed; left:160px; top:390px; width:300px; height:50px; font-family:Arial; font-size:32px; color:black; text-decoration:overline wavy blue 2px }
      .decoration-double-probe { position:fixed; left:160px; top:470px; width:300px; height:50px; font-family:Arial; font-size:32px; color:black; text-decoration:underline double green 4px; text-underline-offset:6px }
    `);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * engine.dpr), Math.round(y * engine.dpr), 1, 1).data);
    const parentStyle = parent._computedStyle;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-decoration','underline overline dotted rebeccapurple 3px'),
      CSS.supports('text-decoration-line','underline overline'),
      CSS.supports('text-decoration-style','wavy'),
      CSS.supports('text-decoration-thickness','-2px'),
      CSS.supports('text-underline-offset','-2px')
    ])`);
    const childFrag = parent._primaryBox.fragments.find(fragment => fragment.text.includes('CHILD'));
    const waveFrag = wave._primaryBox.fragments[0];
    const doubleFrag = double._primaryBox.fragments[0];
    let inheritedRedRows = 0, waveBluePixels = 0, doubleGreenRows = 0;
    if (childFrag) {
      const x = childFrag.x + childFrag.width * 0.55;
      for (let dy = 1; dy <= 13; dy++) { const p = pixel(x, childFrag.y + dy); if (p[0] > 150 && p[1] < 100 && p[2] < 100) inheritedRedRows++; }
    }
    if (waveFrag) {
      for (let dy = -30; dy <= -12; dy++) {
        for (let dx = 2; dx < waveFrag.width - 2; dx += 2) {
          const p = pixel(waveFrag.x + dx, waveFrag.y + dy);
          if (p[2] > 140 && p[0] < 100 && p[1] < 130) waveBluePixels++;
        }
      }
    }
    if (doubleFrag) {
      const x = doubleFrag.x + doubleFrag.width * 0.6;
      for (let dy = 1; dy <= 18; dy++) { const p = pixel(x, doubleFrag.y + dy); if (p[1] > 90 && p[0] < 100 && p[2] < 100) doubleGreenRows++; }
    }
    const computed = [parentStyle.get('text-decoration-line'), parentStyle.get('text-decoration-color'),
      parentStyle.get('text-decoration-style'), parentStyle.get('text-decoration-thickness')];
    const computedOffset = double._computedStyle.get('text-underline-offset');
    engine.styleSheets.pop(); parent.remove(); wave.remove(); double.remove();
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { support, computed, computedOffset, inheritedRedRows, waveBluePixels, doubleGreenRows, childTextColor: childFrag?.style.color };
  });
  check('text-decoration propaga color de origen y pinta overline wavy y underline double',
    result.support === '[true,true,true,false,true]' && JSON.stringify(result.computed) ===
      JSON.stringify(['underline', 'rgb(255, 0, 0)', 'solid', '3px']) && result.computedOffset === '6px' &&
      result.inheritedRedRows > 0 && result.waveBluePixels > 0 && result.doubleGreenRows >= 2,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.style.cssText = '--local-size:5px;--inherited-token:parent;--typed-size:6px;--dependent-size:red';
    const child = engine.document.createElement('div');
    child.className = 'registered-custom-probe';
    child.style.setProperty('--typed-size', 'not-a-length');
    parent.appendChild(child);
    engine.document.body.appendChild(parent);
    const sheet = window.__auroraParseCSS(`
      @property --local-size { syntax: "<length>"; inherits: false; initial-value: 2px }
      @property --inherited-token { syntax: "*"; inherits: true; initial-value: seed }
      @property --typed-size { syntax: "<length>"; inherits: false; initial-value: 3px }
      @property --rank { syntax: "*"; inherits: false }
      @property --dependent-size { syntax: "<length>"; inherits: false; initial-value: 1em }
      .registered-custom-probe { --rank: low }
      div.registered-custom-probe { --rank: high }
    `);
    engine.styleSheets.push(sheet);
    const parentStyle = engine.styleEngine.computeStyle(parent, engine.document.body._computedStyle);
    const childStyle = engine.styleEngine.computeStyle(child, parentStyle);
    const actual = {
      registrations: sheet.rules.filter(rule => rule.type === 'property').length,
      local: childStyle.customProps.get('--local-size'),
      inherited: childStyle.customProps.get('--inherited-token'),
      invalidTyped: childStyle.customProps.get('--typed-size'),
      dependentInitialIgnored: childStyle.customProps.get('--dependent-size'),
      cascade: childStyle.customProps.get('--rank'),
    };
    engine.styleSheets.pop();
    parent.remove();
    return actual;
  });
  check('@property aplica tipo, valor inicial, herencia y cascada de custom properties',
    result.registrations === 5 && result.local === '2px' && result.inherited === 'parent' &&
      result.invalidTyped === '3px' && result.dependentInitialIgnored === 'red' && result.cascade === 'high', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const registration = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
      const available = typeof CSS.registerProperty === 'function';
      if (!available) return JSON.stringify({ available });
      let returnType = '', listReturnType = '', percentReturnType = '', transformReturnType = '';
      let duplicateError = '', syntaxError = '', dependentInitialError = '';
      try {
        returnType = typeof CSS.registerProperty({ name: '--api-registered-length', syntax: '<length>', inherits: false, initialValue: '2px' });
      } catch (error) { returnType = 'threw:' + error.name; }
      try {
        listReturnType = typeof CSS.registerProperty({ name: '--api-color-list', syntax: '<color>#', inherits: true, initialValue: 'red, blue' });
      } catch (error) { listReturnType = 'threw:' + error.name; }
      try {
        percentReturnType = typeof CSS.registerProperty({ name: '--api-progress', syntax: '<percentage>', inherits: false, initialValue: '25%' });
      } catch (error) { percentReturnType = 'threw:' + error.name; }
      try {
        transformReturnType = typeof CSS.registerProperty({ name: '--api-transform-function', syntax: '<transform-function>', inherits: false, initialValue: 'translateX(1px)' });
      } catch (error) { transformReturnType = 'threw:' + error.name; }
      try { CSS.registerProperty({ name: '--api-registered-length', syntax: '<length>', inherits: false, initialValue: '1px' }); }
      catch (error) { duplicateError = error.name; }
      try { CSS.registerProperty({ name: '--api-invalid-syntax', syntax: '<future-type>', inherits: false, initialValue: '1px' }); }
      catch (error) { syntaxError = error.name; }
      try { CSS.registerProperty({ name: '--api-dependent-initial', syntax: '<length>', inherits: false, initialValue: '1em' }); }
      catch (error) { dependentInitialError = error.name; }
      return JSON.stringify({ available, returnType, listReturnType, percentReturnType, transformReturnType,
        duplicateError, syntaxError, dependentInitialError });
    })()`));
    const parent = engine.document.createElement('div');
    parent.style.setProperty('--api-registered-length', '8px');
    parent.style.setProperty('--api-color-list', 'green, blue');
    parent.style.setProperty('--api-progress', '40%');
    const child = engine.document.createElement('span');
    child.style.setProperty('--api-registered-length', 'invalid');
    child.style.setProperty('--api-transform-function', 'translateX(2px) rotate(5deg)');
    parent.appendChild(child);
    const parentStyle = engine.styleEngine.computeStyle(parent, engine.document.body._computedStyle);
    const childStyle = engine.styleEngine.computeStyle(child, parentStyle);
    return { ...registration, parentValue: parentStyle.customProps.get('--api-registered-length'),
      childValue: childStyle.customProps.get('--api-registered-length'),
      inheritedList: childStyle.customProps.get('--api-color-list'),
      progressFallback: childStyle.customProps.get('--api-progress'),
      transformFallback: childStyle.customProps.get('--api-transform-function') };
  });
  check('CSS.registerProperty registra sintaxis tipada, rechaza duplicados y aplica el fallback inicial',
    result.available && result.returnType === 'undefined' && result.listReturnType === 'undefined' &&
      result.percentReturnType === 'undefined' && result.duplicateError === 'InvalidModificationError' &&
      result.transformReturnType === 'undefined' &&
      result.syntaxError === 'SyntaxError' && result.dependentInitialError === 'SyntaxError' &&
      result.parentValue === '8px' && result.childValue === '2px' && result.inheritedList === 'green, blue' &&
      result.progressFallback === '25%' && result.transformFallback === 'translateX(1px)', JSON.stringify(result));
}

{
  await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const normal = d.createElement('div');
    normal.style.cssText = 'width:90px;font:16px "Times New Roman";word-wrap:break-word';
    normal.textContent = 'Prefix Technologies';
    const emergency = d.createElement('div');
    emergency.style.cssText = 'width:50px;font:16px "Times New Roman";overflow-wrap:break-word';
    emergency.textContent = 'Supercalifragilistic';
    d.body.appendChild(normal);
    d.body.appendChild(emergency);
  });
  await page.waitForTimeout(100);
  const wrap = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const normal = Array.from(d.querySelectorAll('div')).find(el => el.textContent === 'Prefix Technologies');
    const emergency = Array.from(d.querySelectorAll('div')).find(el => el.textContent === 'Supercalifragilistic');
    const result = {
      normal: normal._primaryBox.lines.map(line => line.items.map(item => item.fragment?.text ?? '').join('')),
      emergency: emergency._primaryBox.lines.map(line => line.items.map(item => item.fragment?.text ?? '').join('')),
    };
    normal.remove();
    emergency.remove();
    return result;
  });
  check('word-wrap:break-word conserva palabras que caben en la línea nueva',
    wrap.normal.join('|') === 'Prefix|Technologies', JSON.stringify(wrap.normal));
  check('overflow-wrap:break-word aún parte palabras más anchas que el renglón',
    wrap.emergency.length > 1 && wrap.emergency.join('') === 'Supercalifragilistic',
    JSON.stringify(wrap.emergency));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const make = (id, align, last) => {
      const el = d.createElement('div');
      el.id = id;
      el.style.cssText = `width:190px;font:16px Arial;line-height:22px;text-align:${align};text-align-last:${last};`;
      el.textContent = 'A quick brown fox jumps over the lazy dog and then rests now.';
      d.body.appendChild(el);
      return el;
    };
    const left = make('justify-left-control', 'left', 'auto');
    const right = make('justify-last-right', 'justify', 'right');
    const justifyLast = make('justify-last-justify', 'justify', 'justify');
    engine.flushLayout();
    const read = el => {
      const lines = el._primaryBox.lines;
      return lines.map(line => ({
        left: line.items[0]?.x ?? 0,
        right: line.items.length ? line.items.at(-1).x + line.items.at(-1).width : 0,
        text: line.items.map(item => item.fragment?.text ?? '').join(''),
        gaps: line.items.slice(1).map((item, i) => item.x - (line.items[i].x + line.items[i].width)),
      }));
    };
    const actual = {
      left: read(left), right: read(right), justifyLast: read(justifyLast),
      box: { x: right._primaryBox.x, width: right._primaryBox.width },
    };
    left.remove(); right.remove(); justifyLast.remove();
    return actual;
  });
  const controlLines = result.left;
  const rightLines = result.right;
  const justifyLines = result.justifyLast;
  const maxRightEdge = result.box.x + result.box.width;
  check('text-align:justify expande los espacios de líneas intermedias',
    rightLines.length > 1 && rightLines.slice(0, -1).every(line => Math.abs(line.right - maxRightEdge) < 0.01) &&
      rightLines[0].gaps.some((gap, index) => gap > controlLines[0].gaps[index] + 0.1),
    JSON.stringify({ control: controlLines, justified: rightLines, maxRightEdge }));
  check('text-align-last controla la última línea con right y justify',
    rightLines.at(-1).left > controlLines.at(-1).left &&
      justifyLines.at(-1).gaps.length > 0 && Math.abs(justifyLines.at(-1).right - maxRightEdge) < 0.01,
    JSON.stringify({ right: rightLines.at(-1), justify: justifyLines.at(-1) }));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parsed = window.__auroraParse('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="100" height="50" fill="red"/><rect x="100" width="100" height="50" fill="lime"/><rect y="50" width="100" height="50" fill="yellow"/><rect x="100" y="50" width="100" height="50" fill="blue"/></svg>');
    const svg = parsed.body.querySelector('svg');
    if (!svg) return { ok: false, reason: 'no se creó el SVG de control' };
    const image = engine.document.createElement('img');
    image._svgDocument = svg;
    image.setAttribute('style', 'position:fixed;left:24px;top:24px;width:100px;height:100px;object-fit:cover;object-position:right 20px bottom 10px');
    engine.document.body.appendChild(image);
    const reversed = engine.document.createElement('img');
    reversed._svgDocument = svg;
    reversed.setAttribute('style', 'position:fixed;left:24px;top:140px;width:100px;height:100px;object-fit:cover;object-position:bottom 10px right 20px');
    engine.document.body.appendChild(reversed);
    const threeValue = engine.document.createElement('img');
    threeValue._svgDocument = svg;
    threeValue.setAttribute('style', 'position:fixed;left:140px;top:24px;width:100px;height:100px;object-fit:cover;object-position:right 20px bottom');
    engine.document.body.appendChild(threeValue);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = Array.from(engine.ctx2d.getImageData(Math.round(34 * dpr), Math.round(34 * dpr), 1, 1).data);
    const reversedPixel = Array.from(engine.ctx2d.getImageData(Math.round(34 * dpr), Math.round(150 * dpr), 1, 1).data);
    const threeValuePixel = Array.from(engine.ctx2d.getImageData(Math.round(150 * dpr), Math.round(34 * dpr), 1, 1).data);
    const box = image._primaryBox;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('object-position','right 20px bottom 10px'),
      CSS.supports('object-position','bottom 10px right 20px'),
      CSS.supports('object-position','right 20px bottom'),
      CSS.supports('object-position','right nope bottom 10px')
    ])`);
    image.remove(); reversed.remove(); threeValue.remove(); engine.invalidate('dom'); engine.flushLayout(); engine.paint();
    return { pixel, reversedPixel, threeValuePixel, support, box: box && [box.contentX, box.contentY, box.contentW, box.contentH] };
  });
  check('object-position acepta offsets desde ambos bordes y cambia el recorte',
    result.support === '[true,true,true,false]' && [result.pixel, result.reversedPixel, result.threeValuePixel].every(pixel =>
      pixel[1] > 180 && pixel[0] < 80 && pixel[2] < 80 && pixel[3] > 240),
    JSON.stringify(result));
}

{
  await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const breakWord = d.createElement('div');
    breakWord.style.cssText = 'font:16px Arial;word-wrap:break-word';
    breakWord.textContent = 'Supercalifragilistic';
    breakWord.id = 'min-content-break-word';
    const anywhere = d.createElement('div');
    anywhere.style.cssText = 'font:16px Arial;overflow-wrap:anywhere';
    anywhere.textContent = 'Supercalifragilistic';
    anywhere.id = 'min-content-anywhere';
    d.body.appendChild(breakWord);
    d.body.appendChild(anywhere);
  });
  await page.waitForTimeout(100);
  const widths = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const breakWord = d.querySelector('#min-content-break-word');
    const anywhere = d.querySelector('#min-content-anywhere');
    const result = {
      breakWord: engine.layoutEngine.measureMinContentWidth(breakWord),
      anywhere: engine.layoutEngine.measureMinContentWidth(anywhere),
    };
    breakWord.remove();
    anywhere.remove();
    return result;
  });
  check('overflow-wrap:anywhere cambia min-content y break-word conserva la palabra',
    widths.breakWord > widths.anywhere * 3, JSON.stringify(widths));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const text = 'This is a balanced line breaking example with several words and unequal lengths to make the final line short.';
    const make = (value) => {
      const el = d.createElement('div');
      el.style.cssText = `position:fixed;left:8px;top:8px;width:215px;font:16px Arial;line-height:20px;${value}`;
      el.textContent = text;
      d.body.appendChild(el);
      return el;
    };
    const greedy = make('text-wrap:auto');
    const balanced = make('text-wrap:balance');
    const stable = make('text-wrap:stable');
    const nowrap = make('text-wrap:nowrap');
    const flex = make('display:flex;text-wrap:nowrap;font-variant-caps:small-caps;text-rendering:geometricPrecision');
    engine.flushLayout();
    const read = el => el._primaryBox.lines.map(line => {
      const left = Math.min(...line.items.map(item => item.x));
      const right = Math.max(...line.items.map(item => item.x + item.width));
      return { width: right - left, text: line.items.map(item => item.fragment?.text ?? '').join('') };
    });
    const supports = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-wrap','balance'), CSS.supports('text-wrap','wrap balance'),
      CSS.supports('text-wrap','wrap nowrap'), CSS.supports('text-wrap-style','balance'),
      CSS.supports('text-wrap-style','pretty'), CSS.supports('text-wrap-style','stable'),
      CSS.supports('text-wrap','stable'), CSS.supports('text-wrap-style','avoid-short-last-line'),
      CSS.supports('text-wrap','wrap avoid-short-last-line')
    ])`);
    const actual = {
      supports,
      greedy: read(greedy), balanced: read(balanced), stable: read(stable), nowrap: read(nowrap),
      balancedStyle: [balanced._computedStyle.get('text-wrap-mode'), balanced._computedStyle.get('text-wrap-style')],
      stableStyle: [stable._computedStyle.get('text-wrap-mode'), stable._computedStyle.get('text-wrap-style')],
      nowrapStyle: [nowrap._computedStyle.get('text-wrap-mode'), nowrap._computedStyle.get('text-wrap-style')],
      anonymousStyle: (() => {
        const item = flex._primaryBox.children[0];
        return item ? ['text-wrap-mode', 'text-wrap-style', 'font-variant-caps', 'text-rendering'].map(name => item.element._computedStyle.get(name)) : [];
      })(),
    };
    greedy.remove(); balanced.remove(); stable.remove(); nowrap.remove(); flex.remove();
    return actual;
  });
  const score = lines => {
    const widths = lines.map(line => line.width);
    const mean = widths.reduce((sum, width) => sum + width, 0) / widths.length;
    return widths.reduce((sum, width) => sum + (width - mean) ** 2, 0);
  };
  check('text-wrap:balance redistribuye cortes y reduce la variación de ancho',
    result.supports === '[true,true,false,true,true,true,true,true,true]' && result.balanced.length === result.greedy.length &&
      score(result.balanced) < score(result.greedy) && result.balancedStyle.join('/') === 'wrap/balance',
    JSON.stringify(result));
  check('text-wrap:stable conserva los cortes de auto y avoid-short-last-line se anuncia como estilo válido',
    JSON.stringify(result.stable.map(line => line.text)) === JSON.stringify(result.greedy.map(line => line.text)) &&
      result.stableStyle.join('/') === 'wrap/stable', JSON.stringify(result));
  check('text-wrap:nowrap cambia el modo y evita cortes automáticos',
    result.nowrap.length === 1 && result.nowrapStyle.join('/') === 'nowrap/auto' &&
      result.anonymousStyle.join('/') === 'nowrap/auto/small-caps/geometricPrecision', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const element = d.createElement('div');
    element.style.cssText = 'position:fixed;left:8px;top:8px;width:180px;font:16px Arial;line-height:20px;text-wrap:avoid-short-last-line';
    element.textContent = 'This is a balanced line breaking example with several words and unequal lengths to make the final line short.';
    d.body.appendChild(element); engine.flushLayout();
    const lines = element._primaryBox.lines.map(line => line.items.map(item => item.fragment?.text ?? '').join(' '));
    const supports = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-wrap-style','pretty'), CSS.supports('text-wrap','pretty'),
      CSS.supports('text-wrap','wrap pretty'), CSS.supports('text-wrap-style','stable'),
      CSS.supports('text-wrap-style','avoid-short-last-line'), CSS.supports('text-wrap','wrap avoid-short-last-line')
    ])`);
    const actual = { lines, style: element._computedStyle.get('text-wrap-style'), supports };
    element.remove(); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return actual;
  });
  check('text-wrap:avoid-short-last-line evita una última línea huérfana en texto simple',
    result.supports === '[true,true,true,true,true,true]' && result.style === 'avoid-short-last-line' &&
      result.lines.at(-1)?.split(' ').length >= 2,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const make = (tag, top, style) => {
      const list = d.createElement(tag);
      list.style.cssText = `position:fixed;left:14px;top:${top}px;width:180px;font:16px Arial;${style}`;
      d.body.appendChild(list);
      return list;
    };
    const add = (list, value, text = 'item') => {
      const li = d.createElement('li');
      if (value !== null) li.setAttribute('value', String(value));
      li.textContent = text;
      list.appendChild(li);
      return li;
    };
    const roman = make('ol', 20, 'list-style-type:upper-roman');
    add(roman, null); add(roman, 12); add(roman, null);
    roman.setAttribute('start', '4');
    const reversed = make('ol', 100, 'list-style:decimal outside');
    reversed.setAttribute('reversed', '');
    add(reversed, null); add(reversed, 8); add(reversed, null);
    const alphabetic = make('ol', 180, 'list-style-type:lower-alpha');
    alphabetic.setAttribute('start', '27');
    add(alphabetic, null); add(alphabetic, null);
    const leadingZero = make('ol', 260, 'list-style-type:decimal-leading-zero');
    leadingZero.setAttribute('start', '3'); add(leadingZero, null);
    const custom = make('ul', 340, 'list-style:"※ " inside');
    const customItem = add(custom, null, 'custom marker text that wraps after the marker');
    const armenian = make('ol', 420, 'list-style-type:armenian');
    armenian.setAttribute('start', '1999'); add(armenian, null);
    engine.flushLayout();
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('list-style-type','upper-roman'), CSS.supports('list-style-type','lower-greek'),
      CSS.supports('list-style-type','"※ "'), CSS.supports('list-style-type','armenian'),
      CSS.supports('list-style','lower-alpha inside'), CSS.supports('list-style','lower-alpha disc')
    ])`);
    const markerText = list => list.children.map(li => li._primaryBox.listMarker?.text ?? null);
    const customBox = customItem._primaryBox;
    const actual = {
      support,
      roman: markerText(roman), reversed: markerText(reversed),
      alphabetic: markerText(alphabetic), leadingZero: markerText(leadingZero),
      armenian: markerText(armenian),
      custom: customBox.listMarker?.text,
      insideGap: customBox.fragments[0]?.x - (customBox.listMarker?.x ?? 0) - (customBox.listMarker?.width ?? 0),
      shorthand: [reversed._computedStyle.get('list-style-type'), reversed._computedStyle.get('list-style-position')],
    };
    roman.remove(); reversed.remove(); alphabetic.remove(); leadingZero.remove(); custom.remove(); armenian.remove();
    return actual;
  });
  check('list-style-type pinta estilos romano, alfabético, cero inicial y cadenas CSS',
    result.support === '[true,true,true,true,true,false]' &&
      JSON.stringify(result.roman) === '["IV.","XII.","XIII."]' &&
      JSON.stringify(result.reversed) === '["3.","8.","7."]' &&
      JSON.stringify(result.alphabetic) === '["aa.","ab."]' &&
      JSON.stringify(result.leadingZero) === '["03."]' &&
      JSON.stringify(result.armenian) === '["ՌՋՂԹ."]' && result.custom === '※ ', JSON.stringify(result));
  check('list-style-position:inside reserva el ancho del marcador en el primer renglón',
    result.shorthand.join('/') === 'decimal/outside' && result.insideGap >= 3, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const styles = [
      ['arabic-indic', '١'], ['bengali', '১'], ['cambodian', '១'], ['devanagari', '१'],
      ['gujarati', '૧'], ['gurmukhi', '੧'], ['kannada', '೧'], ['khmer', '១'],
      ['lao', '໑'], ['malayalam', '൧'], ['mongolian', '᠑'], ['myanmar', '၁'],
      ['oriya', '୧'], ['persian', '۱'], ['telugu', '౧'], ['thai', '๑'],
      ['tibetan', '༡'], ['cjk-decimal', '一'], ['cjk-earthly-branch', '子'],
      ['cjk-heavenly-stem', '甲'],
    ];
    const list = d.createElement('ol');
    list.style.cssText = 'position:fixed;left:20px;top:30px;width:240px;font:16px Arial';
    const items = styles.map(([type]) => {
      const item = d.createElement('li');
      item.setAttribute('value', '1');
      item.style.setProperty('list-style-type', type);
      item.textContent = type;
      list.appendChild(item);
      return item;
    });
    const counterList = d.createElement('ol');
    counterList.setAttribute('start', '12');
    const counterItem = d.createElement('li');
    counterItem.className = 'localized-counter-probe';
    counterItem.textContent = 'localized counter';
    counterList.appendChild(counterItem);
    d.body.append(list, counterList);
    const sheet = window.__auroraParseCSS(
      '.localized-counter-probe::marker { content: counter(list-item, bengali) ". "; }');
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const actual = items.map(item => item._primaryBox.listMarker?.text ?? null);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      ${styles.map(([type]) => `CSS.supports('list-style-type','${type}')`).join(',')},
      CSS.supports('list-style','cjk-decimal inside')
    ])`);
    const counter = counterItem._primaryBox.listMarker?.text;
    list.remove(); counterList.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('dom'); engine.computeAllStyles(); engine.layoutDocument();
    return {
      actual,
      expected: styles.map(([type, glyph]) => `${glyph}${type === 'cjk-earthly-branch' || type === 'cjk-heavenly-stem' ? '、' : '.'}`),
      support,
      counter,
    };
  });
  check('20 estilos CSS de contador nuevos pintan sus sistemas de numeración y counter()',
    JSON.stringify(result.actual) === JSON.stringify(result.expected) &&
      JSON.stringify(JSON.parse(result.support)) === JSON.stringify([...Array(20).fill(true), true]) &&
      result.counter === '১২. ', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const list = d.createElement('ul');
    list.style.cssText = 'position:fixed;left:150px;top:30px;width:180px;font:16px Arial;list-style-type:disc';
    const item = d.createElement('li');
    item.className = 'marker-pseudo-probe';
    item.textContent = 'styled marker';
    list.appendChild(item); d.body.appendChild(list);
    const sheet = window.__auroraParseCSS(`
      .marker-pseudo-probe::marker {
        content: "◆"; color: rgb(255, 0, 0); font-size: 20px;
        font-weight: 700; letter-spacing: 2px;
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const marker = item._primaryBox.listMarker;
    const style = item._pseudoMarkerStyle;
    const dpr = engine.dpr ?? 1;
    const left = Math.max(0, Math.floor(marker.x * dpr));
    const top = Math.max(0, Math.floor((marker.y - 24) * dpr));
    const width = Math.max(1, Math.ceil((marker.width + 5) * dpr));
    const height = Math.max(1, Math.ceil(26 * dpr));
    const pixels = engine.ctx2d.getImageData(left, top, width, height).data;
    let redPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 160 && pixels[i + 1] < 90 && pixels[i + 2] < 90 && pixels[i + 3] > 0) redPixels++;
    }
    const selectorSupport = engine.scriptRuntime.evalScript("CSS.supports('selector(::marker)')");
    const actual = {
      selectorSupport,
      markerText: marker.text,
      markerWidth: marker.width,
      style: style && [style.get('color'), style.get('font-size'), style.get('font-weight'), style.get('letter-spacing')],
      redPixels,
    };
    item.remove(); list.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('::marker aplica contenido, color y tipografía al marcador dibujado',
    (result.selectorSupport === true || result.selectorSupport === 'true') && result.markerText === '◆' && result.markerWidth > 0 &&
      JSON.stringify(result.style) === '["rgb(255, 0, 0)","20px","700","2px"]' && result.redPixels > 0,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const list = d.createElement('ol');
    list.setAttribute('start', '3');
    const item = d.createElement('li');
    item.className = 'marker-counter-probe';
    item.textContent = 'counter marker';
    list.appendChild(item); d.body.appendChild(list);
    const hidden = d.createElement('li');
    hidden.className = 'marker-hidden-probe';
    hidden.textContent = 'hidden marker';
    list.appendChild(hidden);
    const sheet = window.__auroraParseCSS(`
      .marker-counter-probe::marker { content: counter(list-item, upper-roman) ". "; }
      .marker-hidden-probe::marker { content: none; }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const actual = {
      counter: item._primaryBox.listMarker?.text,
      hidden: !hidden._primaryBox.listMarker,
    };
    list.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('::marker resuelve counter(list-item) integrado y content:none',
    result.counter === 'III. ' && result.hidden, JSON.stringify(result));
}

{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const url = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%228%22 height=%228%22%3E%3Crect width=%228%22 height=%228%22 fill=%22red%22/%3E%3C/svg%3E';
    const list = d.createElement('ul');
    list.style.cssText = 'position:fixed;left:180px;top:80px;width:180px;font:16px Arial';
    const item = d.createElement('li');
    item.className = 'marker-image-probe';
    item.textContent = 'image marker';
    list.appendChild(item); d.body.appendChild(list);
    const sheet = window.__auroraParseCSS(`.marker-image-probe { list-style: url("${url}") inside none; }`);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    await engine.resources.loadImage(engine.resources.resolveUrl(url, engine.baseUrl || '/'));
    await new Promise(resolve => setTimeout(resolve, 0));
    engine.layoutDocument(); engine.paint();
    const marker = item._primaryBox.listMarker;
    const dpr = engine.dpr ?? 1;
    const px = Math.floor((marker.x + marker.width / 2) * dpr);
    const py = Math.floor((marker.y - marker.height * 0.8 + marker.height / 2) * dpr);
    const pixel = Array.from(engine.ctx2d.getImageData(px, py, 1, 1).data);
    const actual = {
      shorthand: [item._computedStyle.get('list-style-image'), item._computedStyle.get('list-style-position'), item._computedStyle.get('list-style-type')],
      marker: { imageUrl: marker.imageUrl, width: marker.width, height: marker.height, text: marker.text },
      pixel,
      supports: [
        engine.scriptRuntime.evalScript("CSS.supports('list-style-image', 'url(marker.png)')"),
        engine.scriptRuntime.evalScript("CSS.supports('list-style', 'url(marker.png) inside none')"),
        engine.scriptRuntime.evalScript("CSS.supports('list-style-image', 'linear-gradient(red, blue)')"),
      ],
    };
    list.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('list-style-image carga y pinta imágenes con el shorthand y marcador inside',
    result.shorthand[1] === 'inside' && result.shorthand[2] === 'none' &&
      result.marker.width === 8 && result.marker.height === 8 && !!result.marker.imageUrl &&
      result.pixel[0] > 200 && result.pixel[1] < 80 && result.supports.join('/') === 'true/true/false',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const d = engine.document;
    const input = d.createElement('input');
    input.setAttribute('type', 'text');
    input.setAttribute('placeholder', 'Write here');
    input.className = 'placeholder-style-probe';
    input.style.cssText = 'position:fixed;left:150px;top:80px;width:220px;height:38px;font:16px Arial;color:black';
    d.body.appendChild(input);
    const sheet = window.__auroraParseCSS(`
      .placeholder-style-probe::placeholder {
        color: rgb(255, 0, 0); font-size: 20px; font-weight: 700; letter-spacing: 2px;
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const pixels = () => {
      const dpr = engine.dpr ?? 1;
      const rect = input._primaryBox;
      const data = engine.ctx2d.getImageData(
        Math.floor(rect.contentX * dpr), Math.floor(rect.contentY * dpr),
        Math.ceil(rect.contentW * dpr), Math.ceil(rect.contentH * dpr),
      ).data;
      let red = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 160 && data[i + 1] < 90 && data[i + 2] < 90 && data[i + 3] > 0) red++;
      return red;
    };
    const placeholderRed = pixels();
    const style = input._pseudoPlaceholderStyle;
    input.value = 'filled';
    engine.invalidate('layout'); engine.layoutDocument(); engine.paint();
    const filledRed = pixels();
    const actual = {
      selectorSupport: engine.scriptRuntime.evalScript("CSS.supports('selector(::placeholder)')"),
      style: style && [style.get('color'), style.get('font-size'), style.get('font-weight'), style.get('letter-spacing')],
      placeholderRed, filledRed,
    };
    input.remove();
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('::placeholder aplica color y tipografía sin alterar el texto del valor',
    (result.selectorSupport === true || result.selectorSupport === 'true') &&
      JSON.stringify(result.style) === '["rgb(255, 0, 0)","20px","700","2px"]' &&
      result.placeholderRed > 0 && result.filledRed === 0, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    const paragraph = doc.createElement('p');
    paragraph.id = 'selection-paint-probe';
    paragraph.style.cssText = 'position:fixed;left:20px;top:20px;width:300px;margin:0;font:32px Arial;line-height:40px;color:#111';
    paragraph.textContent = 'abcdef'; doc.body.appendChild(paragraph);
    const sheet = window.__auroraParseCSS(`#selection-paint-probe::selection { color:white; background-color:rgb(0,128,0); }`);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const rangeState = engine.scriptRuntime.evalScript(`(() => {
      try {
        var selected = document.querySelector('#selection-paint-probe');
        var range = document.createRange(); range.setStart(selected.firstChild, 1); range.setEnd(selected.firstChild, 4);
        var selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        return JSON.stringify([selection.toString(), document._selectionPaintState.start, document._selectionPaintState.end]);
      } catch (error) { return JSON.stringify({ error: String(error), selected: !!selected }); }
    })()`);
    engine.paint();
    const fragment = paragraph._primaryBox.fragments[0];
    const line = paragraph._primaryBox.lineInfos[fragment.lineIndex];
    const ctx = engine.ctx2d;
    ctx.save(); ctx.font = '32px Arial';
    const prefix = ctx.measureText('a').width;
    const selectedWidth = ctx.measureText('bcd').width;
    ctx.restore();
    const pixel = (x, y) => Array.from(ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data);
    const selectedBackground = pixel(fragment.x + prefix + 2, line.y + 1);
    const data = ctx.getImageData(Math.floor(fragment.x + prefix), Math.floor(line.y), Math.ceil(selectedWidth), Math.ceil(line.height)).data;
    let whiteGlyphPixels = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235 && data[i + 3] > 0) whiteGlyphPixels++;
    const region = ctx.getImageData(Math.max(0, Math.floor(paragraph._primaryBox.x - 8)), Math.max(0, Math.floor(paragraph._primaryBox.y - 8)), 360, 100).data;
    let greenPixels = 0;
    for (let i = 0; i < region.length; i += 4) if (region[i] < 10 && region[i + 1] > 100 && region[i + 1] < 150 && region[i + 2] < 10) greenPixels++;
    const style = paragraph._pseudoSelectionStyle;
    const actual = {
      rangeState: JSON.parse(rangeState),
      style: style && [style.get('color'), style.get('background-color')],
      selectedBackground, whiteGlyphPixels, greenPixels,
      selectorSupport: engine.scriptRuntime.evalScript("CSS.supports('selector(::selection)')"),
    };
    engine.scriptRuntime.evalScript('getSelection().removeAllRanges()');
    paragraph.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('::selection pinta el color y fondo del rango DOM con offsets parciales',
    result.rangeState[0] === 'bcd' && result.rangeState[1] < result.rangeState[2] &&
      JSON.stringify(result.style) === '["rgb(255, 255, 255)","rgb(0, 128, 0)"]' &&
      JSON.stringify(result.selectedBackground) === '[0,128,0,255]' && result.whiteGlyphPixels > 0 && result.greenPixels > 0 &&
      (result.selectorSupport === true || result.selectorSupport === 'true'), JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, doc = engine.document;
    const paragraph = doc.createElement('p');
    paragraph.id = 'selection-source-map-probe';
    paragraph.style.cssText = 'position:fixed;left:20px;top:80px;width:320px;margin:0;font:32px Arial;line-height:40px;text-transform:uppercase;white-space:normal;color:#111';
    paragraph.textContent = 'straße    seven'; doc.body.appendChild(paragraph);
    const sheet = window.__auroraParseCSS(`#selection-source-map-probe::selection { color:white; background-color:rgb(0,128,0); }`);
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    engine.scriptRuntime.evalScript(`
      var selected = document.querySelector('#selection-source-map-probe');
      var range = document.createRange(); range.setStart(selected.firstChild, 6); range.setEnd(selected.firstChild, 10);
      var selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    `);
    engine.paint();
    const fragments = paragraph._primaryBox.fragments;
    const expansion = fragments.find(fragment => fragment.text === 'STRASSE');
    const nextWord = fragments.find(fragment => fragment.text === 'SEVEN');
    const line = paragraph._primaryBox.lineInfos[nextWord.lineIndex];
    const ctx = engine.ctx2d;
    const pixel = Array.from(ctx.getImageData(Math.floor(nextWord.x - nextWord.leadingSpaceWidth / 2), Math.floor(line.y + 1), 1, 1).data);
    const actual = {
      text: fragments.map(fragment => fragment.text),
      expansionOffsets: expansion.sourceMap.flatMap((offset, index) => offset === 4 ? [expansion.sourceMapEnd[index]] : []),
      collapsedSpace: [nextWord.leadingSpaceSourceRange.start, nextWord.leadingSpaceSourceRange.end, nextWord.leadingSpaceWidth],
      selectedSpacePixel: pixel,
    };
    engine.scriptRuntime.evalScript('getSelection().removeAllRanges()');
    paragraph.remove(); engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return actual;
  });
  check('::selection mantiene offsets al transformar texto y resalta el espacio CSS colapsado',
    result.text.includes('STRASSE') && result.text.includes('SEVEN') &&
      JSON.stringify(result.expansionOffsets) === '[5,5]' &&
      JSON.stringify(result.collapsedSpace.slice(0, 2)) === '[6,10]' &&
      JSON.stringify(result.selectedSpacePixel) === '[0,128,0,255]', JSON.stringify(result));
}

// --- Selectores -----------------------------------------------------------
{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const host = d.createElement('section');
    host.innerHTML = '<p id="scope-empty"><!--comment--></p><p id="scope-space"> </p>';
    d.body.appendChild(host);
    const scoped = host.querySelectorAll(':scope > p').map(el => el.id);
    const rootScope = d.querySelector(':scope') === d.documentElement;
    const empty = host.querySelector('#scope-empty').matches(':empty');
    const spaces = host.querySelector('#scope-space').matches(':empty');
    host.remove();
    return { scoped, rootScope, empty, spaces };
  });
  check(':scope conserva el contexto de querySelector y :empty ignora comentarios, no espacios',
    r.scoped.length === 2 && r.rootScope && r.empty && !r.spaces, JSON.stringify(r));

  const supports = await page.evaluate(() =>
    window.__ENGINE__.scriptRuntime.evalScript("JSON.stringify([CSS.supports('selector(:scope)'), CSS.supports('selector(:empty)'), CSS.supports('selector(::selection)'), CSS.supports('selector(::backdrop)')])"));
  check('selector() anuncia solo pseudoclases y pseudoelementos implementados',
    supports === '[true,true,true,true]', String(supports));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const host = engine.document.createElement('div');
    host.innerHTML = `<section lang="en-US"><p id="lang-inherited"></p><p id="lang-reset" lang=""></p></section>
      <p id="lang-list" lang="fr-CA"></p><div dir="rtl"><span id="dir-inherited"></span><span id="dir-override" dir="ltr"></span></div>
      <div dir="auto" id="dir-auto">שלום hello <span id="dir-auto-child"></span></div>`;
    engine.document.body.appendChild(host);
    const matches = id => host.querySelector(`#${id}`);
    const actual = {
      language: [matches('lang-inherited').matches(':lang(en)'), matches('lang-inherited').matches(':lang(en-US)'),
        matches('lang-reset').matches(':lang(en)'), matches('lang-list').matches(':lang(en, fr)')],
      direction: [matches('dir-inherited').matches(':dir(rtl)'), matches('dir-override').matches(':dir(rtl)'),
        matches('dir-override').matches(':dir(ltr)'), matches('dir-auto-child').matches(':dir(rtl)')],
      support: engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('selector(:lang(en))'), CSS.supports('selector(:lang(en, fr))'),
        CSS.supports('selector(:dir(rtl))'), CSS.supports('selector(:dir(auto))'),
        CSS.supports('selector(:lang(en,,fr))')
      ])`),
    };
    host.remove();
    return actual;
  });
  check(':lang hereda idioma, respeta lang vacío y acepta listas; :dir hereda, sobreescribe y resuelve auto',
    JSON.stringify(result.language) === '[true,true,false,true]' &&
    JSON.stringify(result.direction) === '[true,false,true,true]' && result.support === '[true,true,true,false,false]',
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const doc = engine.document;
    const host = doc.createElement('div');
    host.innerHTML = '<div id="target here" class="class:here" data-key="a,b"></div><div id="preferred"></div><a name="preferred"></a><a name="legacy"></a>';
    doc.body.appendChild(host);
    const originalUrl = engine.currentUrl;
    const baseUrl = originalUrl.split('#')[0];
    engine.currentUrl = baseUrl + '#target%20here';
    const encodedId = host.querySelector('#target\\ here').matches(':target');
    const selectedId = doc.querySelector(':target') === host.querySelector('#target\\ here');
    const escapedClass = host.querySelector('.class\\:here') === host.querySelector('#target\\ here');
    const hexEscapedType = host.querySelector('d\\69 v') === host.querySelector('#target\\ here');
    const escapedAttributeName = host.querySelector('[data\\2d key="a,b"]') === host.querySelector('#target\\ here');
    engine.currentUrl = baseUrl + '#preferred';
    const idWins = host.querySelector('#preferred').matches(':target') && !host.querySelectorAll('a')[0].matches(':target');
    engine.currentUrl = baseUrl + '#legacy';
    const namedAnchor = host.querySelectorAll('a')[1].matches(':target');
    engine.currentUrl = baseUrl;
    const noFragment = !host.querySelector('#target\\ here').matches(':target');
    const support = engine.scriptRuntime.evalScript("JSON.stringify(CSS.supports('selector(:target)'))");
    engine.currentUrl = originalUrl;
    host.remove();
    return { encodedId, selectedId, escapedClass, hexEscapedType, escapedAttributeName, idWins, namedAnchor, noFragment, support };
  });
  check(':target resuelve fragmentos codificados, prioriza id y conserva el destino <a name>',
    result.encodedId && result.selectedId && result.escapedClass && result.hexEscapedType && result.escapedAttributeName &&
      result.idWins && result.namedAnchor && result.noFragment && result.support === 'true',
    JSON.stringify(result));
}

{
  const r = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const doc = engine.document;
    const host = doc.createElement('div');
    host.className = 'nth-of-list';
    host.innerHTML = '<p id="nth-pick-1" class="item pick special"></p><p id="nth-skip" class="item"></p><p id="nth-pick-2" class="item pick"></p><p id="nth-pick-3" class="item pick"></p>';
    doc.body.appendChild(host);
    const first = host.querySelector('#nth-pick-1');
    const secondPick = host.querySelector('#nth-pick-2');
    const thirdPick = host.querySelector('#nth-pick-3');
    const sheet = window.__auroraParseCSS(`
      .nth-of-list > .item:nth-child(1 of .pick) { color: red; }
      .nth-of-list > .item.special { color: blue; }
      .nth-of-list > .pick:nth-child(2n of .pick) { color: green; }
      .nth-of-list > .pick:nth-last-child(odd of .pick) { background-color: yellow; }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style'); engine.computeAllStyles();
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('selector(:nth-child(2n of .pick))'),
      CSS.supports('selector(:nth-last-child(odd of .pick, .chosen))'),
      CSS.supports('selector(:nth-of-type(2n of .pick))'),
      CSS.supports('selector(:nth-child(2n of))')
    ])`);
    const result = {
      forward: [secondPick.matches(':nth-child(2n of .pick)'), thirdPick.matches(':nth-child(2n of .pick)')],
      reverse: [thirdPick.matches(':nth-last-child(odd of .pick)'), secondPick.matches(':nth-last-child(odd of .pick)')],
      scoped: [secondPick.matches(':nth-child(1 of :scope)'), secondPick.matches(':nth-child(2 of :scope)')],
      colors: [first._computedStyle.get('color'), secondPick._computedStyle.get('color')],
      background: thirdPick._computedStyle.get('background-color'),
      support,
    };
    engine.styleSheets.pop(); engine.invalidate('style'); engine.computeAllStyles(); host.remove();
    return result;
  });
  check(':nth-child() y :nth-last-child() filtran hermanos por of <selector-list>, mantienen :scope y calculan especificidad',
    JSON.stringify(r.forward) === '[true,false]' && JSON.stringify(r.reverse) === '[true,false]' &&
    JSON.stringify(r.scoped) === '[true,false]' && JSON.stringify(r.colors) === '["rgb(255, 0, 0)","rgb(0, 128, 0)"]' &&
    r.background === 'rgb(255, 255, 0)' && r.support === '[true,true,false,false]', JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const host = d.createElement('div');
    host.innerHTML = '<section id="h1"><p class="x">a</p></section><section id="h2"><span>b</span></section>';
    d.body.appendChild(host);
    const hasDirect = d.querySelectorAll('#h1:has(> p)').length;
    const hasAny = d.querySelectorAll('#h2:has(span)').length + d.querySelectorAll('#h1:has(span)').length;
    const hasNone = d.querySelectorAll('#h2:has(p)').length;
    const hasList = d.querySelectorAll('#h1:has(> p, > span)').length + d.querySelectorAll('#h2:has(> p, > span)').length;
    const hasSibling = d.querySelectorAll('#h1:has(+ section)').length;
    host.remove();
    return { hasDirect, hasAny, hasNone, hasList, hasSibling };
  });
  check(':has(> p) coincide con el padre directo', r.hasDirect === 1, JSON.stringify(r));
  check(':has(span) encuentra descendientes', r.hasAny === 1, JSON.stringify(r));
  check(':has() no da falsos positivos', r.hasNone === 0);
  check(':has() acepta lista de selectores', r.hasList === 2);
  check(':has(+ section) con hermano adyacente', r.hasSibling === 1);
}

{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const d = e.document;
    const input = d.createElement('input');
    input.id = 'attribute-flag-probe';
    input.setAttribute('type', 'RADIO');
    d.body.appendChild(input);
    const insensitive = d.querySelectorAll('#attribute-flag-probe[type="radio" i]').length;
    const sensitive = d.querySelectorAll('#attribute-flag-probe[type="radio" s]').length;
    input.remove();

    const radio = d.createElement('input');
    radio.type = 'radio';
    d.body.appendChild(radio);
    e.invalidate('style'); e.flushLayout();
    const computed = radio._computedStyle;
    const dimensions = {
      width: computed?.get('width'),
      padding: computed?.get('padding-left'),
      margins: ['top', 'right', 'bottom', 'left'].map(side => computed?.get('margin-' + side)),
    };
    radio.remove();
    const checkbox = d.createElement('input');
    checkbox.type = 'checkbox';
    d.body.appendChild(checkbox);
    e.invalidate('style'); e.flushLayout();
    const checkboxMargins = ['top', 'right', 'bottom', 'left'].map(side => checkbox._computedStyle?.get('margin-' + side));
    checkbox.remove();
    e.invalidate('dom'); e.flushLayout();
    return { insensitive, sensitive, checkboxMargins, ...dimensions };
  });
  check('selectores de atributo respetan los modificadores i y s', r.insensitive === 1 && r.sensitive === 0, JSON.stringify(r));
  check('reglas UA dan tamaño y márgenes nativos al radio',
    r.width === '13px' && r.padding === '0px' && JSON.stringify(r.margins) === JSON.stringify(['3px', '3px', '0', '5px']), JSON.stringify(r));
  check('reglas UA dan márgenes nativos al checkbox',
    JSON.stringify(r.checkboxMargins) === JSON.stringify(['4px', '3px', '3px', '4px']), JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const form = e.document.createElement('form');
    e.document.body.appendChild(form);
    e.invalidate('style'); e.flushLayout();
    const margins = ['top', 'right', 'bottom', 'left']
      .map(side => form._computedStyle?.get('margin-' + side));
    form.remove();
    e.invalidate('dom'); e.flushLayout();
    return margins;
  });
  check('regla UA de form no añade margen inferior en modo estándar',
    JSON.stringify(r) === JSON.stringify(['0px', '0px', '0px', '0px']), JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const nodes = ['img', 'canvas', 'video', 'iframe', 'svg'].map(tag => e.document.createElement(tag));
    nodes.forEach(node => e.document.body.appendChild(node));
    e.invalidate('style'); e.flushLayout();
    const displays = nodes.map(node => node._computedStyle?.get('display'));
    nodes.forEach(node => node.remove());
    e.invalidate('dom'); e.flushLayout();
    return displays;
  });
  check('elementos reemplazados conservan el display inline nativo',
    JSON.stringify(r) === JSON.stringify(['inline-block', 'inline', 'inline', 'inline', 'inline']), JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const host = e.document.createElement('div');
    host.setAttribute('style', 'accent-color: #14b8a6');
    const radio = e.document.createElement('input');
    radio.type = 'radio';
    host.appendChild(radio);
    e.document.body.appendChild(host);
    e.invalidate('style'); e.flushLayout();
    const accent = radio._computedStyle?.get('accent-color');
    host.remove();
    e.invalidate('dom'); e.flushLayout();
    return accent;
  });
  check('accent-color se hereda y queda disponible para pintar controles',
    /^rgb\(20,\s*184,\s*166\)$/.test(r), String(r));
}

{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const link = e.document.querySelector('.nav-link[href="#contact"]');
    if (!link) return null;
    const before = link._pseudoAfter?._computedStyle?.get('transform');
    link.classList.add('is-active');
    e.flushLayout();
    const active = link._pseudoAfter?._computedStyle?.get('transform');
    link.classList.remove('is-active');
    e.flushLayout();
    const restored = link._pseudoAfter?._computedStyle?.get('transform');
    return { before, active, restored };
  });
  check('classList recascada pseudoelementos y restaura su estilo al quitar la clase',
    r?.before === 'scaleX(0)' && r.active === 'scaleX(1)' && r.restored === 'scaleX(0)', JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const d = e.document;
    const row = d.createElement('div');
    row.style.cssText = 'display:flex;width:60px;align-items:flex-start;gap:10px';
    const checkbox = d.createElement('input');
    checkbox.type = 'checkbox';
    const label = d.createElement('span');
    label.textContent = 'texto largo de prueba que envuelve';
    row.append(checkbox, label);
    d.body.appendChild(row);
    e.invalidate('style'); e.flushLayout();
    const width = checkbox._primaryBox?.width;
    row.remove();
    e.invalidate('dom'); e.flushLayout();
    return { width };
  });
  check('min-content de checkbox flex respeta su ancho nativo de 13px', r.width === 13, JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const wrap = d.createElement('div');
    wrap.innerHTML = '<label><input id="fz"><span>t</span></label>';
    d.body.appendChild(wrap);
    const input = d.querySelector('#fz');
    const label = wrap.querySelector('label');
    window.__ENGINE__.requestFocus(input);
    const focused = d.querySelector('label:focus-within');
    window.__ENGINE__.requestFocus(null);
    wrap.remove();
    return { focused: focused ? focused.tagName : null };
  });
  check(':focus-within responde al campo enfocado', r.focused?.toLowerCase() === 'label', 'foco=' + r.focused);
}

{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    return rt.evalScript(`
      var parent = document.createElement('div');
      var text = document.createTextNode('x');
      var comment = document.createComment('y');
      document.body.appendChild(parent);
      parent.appendChild(text); parent.appendChild(comment);
      var result = JSON.stringify([text.parentElement === parent, comment.parentElement === parent]);
      parent.remove(); result;
    `);
  });
  check('parentElement devuelve el padre de nodos de texto y comentario', r === '[true,true]', String(r));
}

// --- Atributos y estructura ----------------------------------------------
{
  const r = await page.evaluate(() => {
    const d = window.__ENGINE__.document;
    const el = d.createElement('div');
    d.body.appendChild(el);
    const a = el.toggleAttribute('open');
    const b = el.toggleAttribute('open');
    const c = el.toggleAttribute('hidden', true);
    const dtrue = el.toggleAttribute('hidden', true);
    // replaceChildren
    el.replaceChildren(d.createTextNode('uno'), '<b>dos</b>');
    const kids = el.childNodes.length;
    const text = el.textContent;
    // insertAdjacentElement
    const sib = d.createElement('em');
    el.insertAdjacentElement('afterbegin', sib);
    const firstIsEm = el.firstChild === sib;
    // getRootNode / isConnected
    const root = el.getRootNode();
    const connected = el.isConnected;
    const detached = d.createElement('i');
    const detachedConnected = detached.isConnected;
    // está en el documento tras quitar
    el.remove();
    const afterRemove = el.isConnected;
    return {
      toggleOn: a, toggleOff: b, forcedOn: c, forcedAgain: dtrue,
      kids, text, firstIsEm,
      rootIsDocument: root === d, connected, detachedConnected, afterRemove,
    };
  });
  check('toggleAttribute alterna y respeta force', r.toggleOn && !r.toggleOff && r.forcedOn && r.forcedAgain, JSON.stringify(r));
  check('replaceChildren sustituye el contenido', r.kids === 2 && r.text.includes('uno') && r.text.includes('dos'));
  check('insertAdjacentElement inserta en la posición', r.firstIsEm);
  check('getRootNode devuelve el documento', r.rootIsDocument);
  check('isConnected distingue nodos sueltos', r.connected && !r.detachedConnected && !r.afterRemove);
}

{
  const r = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`
    var el = document.createElement('div');
    el.className = 'primero segundo';
    var classes = el.classList;
    el.setAttribute('class', 'tercero cuarto');
    var classRead = [classes.value, classes[0], classes.item(1), Array.from(classes).join(',')];
    el.setAttribute('data-antes', '1');
    var data = el.dataset;
    el.setAttribute('data-nuevo-valor', '2');
    data.tercero = 3;
    var dataRead = [data.antes, data.nuevoValor, el.getAttribute('data-tercero'), Object.keys(data).sort().join(',')];
    delete data.antes;
    var removed = !el.hasAttribute('data-antes');
    var check = document.createElement('input');
    check.checked = false;
    check.disabled = 'yes';
    var styled = document.createElement('div');
    styled.style.cssText = 'color: red; width: 20px';
    document.body.appendChild(styled);
    var styleShape = [styled.style.length, styled.style.item(0), styled.style.getPropertyValue('color')];
    styled.style.setProperty('display', 'none', 'important');
    var computed = getComputedStyle(styled);
    var stylePriority = [styled.style.getPropertyPriority('display'), computed.display];
    var computedCollection = [computed.length, computed.item(0), computed.getPropertyPriority('display')];
    var out = JSON.stringify([classRead, dataRead, removed, check.checked, check.disabled, styleShape, stylePriority, computedCollection]);
    el.remove(); check.remove(); styled.remove(); out;
  `));
  let parsed;
  try { parsed = JSON.parse(r); } catch { parsed = null; }
  check('classList y dataset reflejan mutaciones externas y escriben atributos',
    JSON.stringify(parsed?.slice(0, 5)) === JSON.stringify([['tercero cuarto', 'tercero', 'cuarto', 'tercero,cuarto'], ['1', '2', '3', 'antes,nuevoValor,tercero'], true, false, true]), String(r));
  check('CSSStyleDeclaration expone cssText, longitud, item y prioridad',
    JSON.stringify(parsed?.slice(5, 7)) === JSON.stringify([[2, 'color', 'red'], ['important', 'none']]), String(r));
  check('getComputedStyle actualiza propiedades y enumera las soportadas',
    Array.isArray(parsed?.[7]) && parsed[7][0] > 0 && parsed[7][1] === 'display' && parsed[7][2] === '', String(r));
}

// --- MutationObserver ----------------------------------------------------
{
  await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`
    globalThis.__mutationProbe = { batches: [], callbackThis: false };
    var mutationRoot = document.createElement('div');
    var mutationChild = document.createElement('span');
    var mutationText = document.createTextNode('antes');
    mutationChild.appendChild(mutationText);
    document.body.appendChild(mutationRoot);
    var mutationObserver = new MutationObserver((records, self) => {
      __mutationProbe.callbackThis = self === mutationObserver;
      __mutationProbe.batches.push(records.map(record => ({
        type: record.type, oldValue: record.oldValue,
        attributeName: record.attributeName, instance: record instanceof MutationRecord,
        targetIsRoot: record.target === mutationRoot,
        addedChild: record.addedNodes[0] === mutationChild,
        removedChild: record.removedNodes[0] === mutationChild,
        siblingNull: record.previousSibling === null && record.nextSibling === null
      })));
    });
    mutationObserver.observe(mutationRoot, {
      childList: true, attributes: true, characterData: true, subtree: true,
      attributeOldValue: true, characterDataOldValue: true,
      attributeFilter: ['data-state']
    });
    mutationRoot.setAttribute('data-state', 'uno');
    mutationRoot.setAttribute('data-state', 'dos');
    mutationRoot.className = 'filtrado';
    mutationRoot.appendChild(mutationChild);
    mutationText.data = 'después';
    mutationRoot.removeChild(mutationChild);
  `));
  await page.waitForTimeout(20);
  const first = JSON.parse(await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(__mutationProbe)')));
  const styleResult = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`
    try {
    globalThis.__styleMutation = [];
    var styled = document.createElement('div'); document.body.appendChild(styled);
    var styleObserver = new MutationObserver(records => __styleMutation.push(records.map(r => [r.type, r.attributeName, r.oldValue, r instanceof MutationRecord])));
    styleObserver.observe(styled, { attributes: true, attributeFilter: ['style'], attributeOldValue: true });
    styled.style.setProperty('color', 'red');
    JSON.stringify([styled.getAttribute('style')]);
    } catch (error) { JSON.stringify({ error: error.message }); }
  `));
  let style;
  try { style = JSON.parse(styleResult); } catch { style = { error: String(styleResult) }; }
  await page.waitForTimeout(20);
  const styleRecords = JSON.parse(await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(__styleMutation)')));
  const records = first.batches[0] ?? [];
  check('MutationObserver y MutationRecord están disponibles', !!first.callbackThis && records.length === 5 && records.every(x => x.instance), JSON.stringify(first));
  check('MutationObserver agrupa atributos, hijos y texto con oldValue',
    records[0]?.type === 'attributes' && records[0]?.oldValue === null &&
    records[1]?.type === 'attributes' && records[1]?.oldValue === 'uno' &&
    records[2]?.type === 'childList' && records[2]?.addedChild && records[2]?.siblingNull &&
    records[3]?.type === 'characterData' && records[3]?.oldValue === 'antes' &&
    records[4]?.type === 'childList' && records[4]?.removedChild && records[4]?.siblingNull, JSON.stringify(records));
  check('attributeFilter excluye class; el lote conserva mutaciones de hijo',
    records.every(x => x.attributeName !== 'class') && first.batches.length === 1, JSON.stringify(first));
  check('element.style refleja el atributo y notifica cambios CSSOM',
    style[0] === 'color: red;' && styleRecords[0]?.[0]?.join('|') === 'attributes|style||true',
    JSON.stringify({ style, styleRecords }));

  const recordControl = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`
    globalThis.__mutationControl = { calls: 0 };
    var control = document.createElement('div'); document.body.appendChild(control);
    var controlObserver = new MutationObserver(() => __mutationControl.calls++);
    controlObserver.observe(control, { attributes: true });
    control.setAttribute('data-a', '1');
    var taken = controlObserver.takeRecords();
    control.setAttribute('data-a', '2');
    controlObserver.disconnect();
    JSON.stringify([taken.length, taken[0]?.type, controlObserver.takeRecords().length]);
  `));
  await page.waitForTimeout(20);
  const controlCalls = JSON.parse(await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify(__mutationControl.calls)')));
  check('takeRecords vacía la cola y disconnect cancela entregas pendientes',
    JSON.parse(recordControl).join('|') === '1|attributes|0' && controlCalls === 0,
    JSON.stringify({ recordControl, controlCalls }));
}

{
  const r = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`
    var list = document.querySelectorAll('.nav-item');
    var children = document.querySelector('.site-header').children;
    JSON.stringify([list.length, list.item(0) === list[0], list.item(999) === null,
      children.item(0) === children[0], children.item(999) === null]);
  `));
  let parsed;
  try { parsed = JSON.parse(r); } catch { parsed = null; }
  check('NodeList y HTMLCollection exponen item() con null fuera de rango',
    Array.isArray(parsed) && parsed[0] >= 3 && parsed.slice(1).every(Boolean), String(r));
}

// --- TreeWalker y NodeIterator -------------------------------------------
{
  const raw = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`
    (() => {
      const root = document.createElement('div');
      root.innerHTML = '<section class="skip"><span id="nested">SKIP_TEXT</span></section>' +
        '<section id="branch"><em id="leaf">VISIBLE_TEXT</em></section>';
      document.body.appendChild(root);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
        acceptNode(node) {
          return node.classList.contains('skip') ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
        }
      });
      const forward = [];
      let node;
      while ((node = walker.nextNode())) forward.push(node.id || node.tagName.toLowerCase());
      const backward = [];
      while ((node = walker.previousNode())) backward.push(node.id || node.tagName.toLowerCase());

      const rejector = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
        acceptNode(node) {
          return node.classList.contains('skip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        }
      });
      const rejected = [];
      while ((node = rejector.nextNode())) rejected.push(node.id || node.tagName.toLowerCase());

      const iterator = document.createNodeIterator(root, NodeFilter.SHOW_TEXT, {
        acceptNode(text) {
          return text.data.startsWith('SKIP') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        }
      });
      const firstText = iterator.nextNode();
      const secondNext = iterator.nextNode();
      const previousText = iterator.previousNode();
      const elementIterator = document.createNodeIterator(root, NodeFilter.SHOW_ELEMENT);
      const elementOrder = [];
      while ((node = elementIterator.nextNode())) elementOrder.push(node.id || node.tagName.toLowerCase());
      const elementPrevious = elementIterator.previousNode();
      const elementNextAfterReverse = elementIterator.nextNode();
      const rootRejectingIterator = document.createNodeIterator(root, NodeFilter.SHOW_ELEMENT, {
        acceptNode(candidate) {
          return candidate === root ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        }
      });
      const afterRejectedRoot = rootRejectingIterator.nextNode();
      const output = {
        constants: [NodeFilter.SHOW_TEXT, NodeFilter.FILTER_ACCEPT, NodeFilter.FILTER_REJECT, NodeFilter.FILTER_SKIP],
        forward, backward, rejected,
        iteratorText: firstText?.data ?? null,
        iteratorAtEnd: secondNext === null,
        iteratorPrevious: previousText?.data ?? null,
        elementOrder,
        rootIncluded: elementOrder[0] === 'div',
        traversesWhenRootRejected: afterRejectedRoot?.tagName.toLowerCase() === 'section',
        elementRoundTrip: elementPrevious === elementNextAfterReverse && elementNextAfterReverse?.id === 'leaf',
        instances: walker instanceof TreeWalker && iterator instanceof NodeIterator
      };
      root.remove();
      return JSON.stringify(output);
    })()
  `));
  let r;
  try { r = JSON.parse(raw); } catch { r = null; }
  check('TreeWalker implementa FILTER_SKIP y recorrido en ambos sentidos',
    JSON.stringify(r?.forward) === JSON.stringify(['nested', 'branch', 'leaf']) &&
    JSON.stringify(r?.backward) === JSON.stringify(['branch', 'nested']), JSON.stringify(r));
  check('TreeWalker FILTER_REJECT omite también los descendientes',
    JSON.stringify(r?.rejected) === JSON.stringify(['branch', 'leaf']), JSON.stringify(r?.rejected));
  check('NodeIterator aplica whatToShow, filtros y dirección del puntero',
    r?.iteratorText === 'VISIBLE_TEXT' && r.iteratorAtEnd && r.iteratorPrevious === 'VISIBLE_TEXT' &&
    JSON.stringify(r.elementOrder) === JSON.stringify(['div', 'section', 'nested', 'branch', 'leaf']) &&
    r.rootIncluded && r.traversesWhenRootRejected &&
    r.elementRoundTrip, JSON.stringify(r));
  check('NodeFilter expone máscaras y resultados estándar',
    JSON.stringify(r?.constants) === JSON.stringify([4, 1, 2, 3]) && r.instances, JSON.stringify(r));
}

// --- Texto renderizado y relaciones geométricas -------------------------
{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    return JSON.parse(rt.evalScript(`
      var root = document.createElement('div');
      root.innerHTML = '<p>uno <span>dos</span></p><p style="display:none">oculto</p><div>tres<br>cuatro</div><p style="text-transform:uppercase">minúscula</p>';
      document.body.appendChild(root);
      var positioned = document.createElement('section'); positioned.setAttribute('style', 'position:relative');
      var child = document.createElement('div'); child.setAttribute('style', 'width:1px;height:1px');
      var fixed = document.createElement('i'); fixed.setAttribute('style', 'position:fixed');
      positioned.append(child, fixed); document.body.appendChild(positioned);
      var hidden = document.createElement('div'); hidden.setAttribute('style', 'display:none'); document.body.appendChild(hidden);
      var narrow = document.createElement('div'); narrow.setAttribute('style', 'width:28px');
      narrow.innerHTML = '<span>a a a a a a a</span>'; document.body.appendChild(narrow);
      var inline = narrow.querySelector('span');
      var out = { text: root.innerText, offsetFindsPositioned: child.offsetParent === positioned,
        fixedOffsetNull: fixed.offsetParent === null, bodyOffsetNull: document.body.offsetParent === null,
        hiddenRects: hidden.getClientRects().length, visibleRects: root.getClientRects().length,
        inlineRectCount: inline.getClientRects().length, inlineBoundsHeight: inline.getBoundingClientRect().height };
      root.remove(); positioned.remove(); hidden.remove(); narrow.remove(); JSON.stringify(out);
    `));
  });
  check('innerText conserva bloques y saltos y excluye display:none', r.text === 'uno dos\ntres\ncuatro\nMINÚSCULA', JSON.stringify(r));
  check('offsetParent resuelve ancestro posicionado, fixed y body', r.offsetFindsPositioned && r.fixedOffsetNull && r.bodyOffsetNull, JSON.stringify(r));
  check('getClientRects excluye elementos sin caja', r.hiddenRects === 0 && r.visibleRects === 1, JSON.stringify(r));
  check('getClientRects conserva líneas de un inline envuelto', r.inlineRectCount > 1 && r.inlineBoundsHeight >= r.inlineRectCount * 10, JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const root = engine.document.createElement('div');
    root.id = 'innertext-oversized-probe';
    root.textContent = 'x'.repeat(5 * 1024 * 1024 + 1);
    engine.document.body.appendChild(root);
    const originalFlush = engine.flushLayout;
    let flushCalls = 0;
    engine.flushLayout = () => { flushCalls++; };
    let error = '';
    try {
      error = engine.scriptRuntime.evalScript(`
        try {
          document.getElementById('innertext-oversized-probe').innerText;
          'unexpected success';
        } catch (error) {
          String(error.message || error);
        }
      `);
    } finally {
      engine.flushLayout = originalFlush;
      root.remove();
    }
    return { error, flushCalls };
  });
  check('innerText rechaza texto sobredimensionado antes de layout',
    typeof r.error === 'string' && r.error.includes('innerText exceeds') && r.flushCalls === 0,
    JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    let visitedNodes = 0;
    const comment = { childNodes: [], get nodeType() { visitedNodes++; return 8; } };
    const root = engine.document.createElement('div');
    // A direct child list keeps this boundary test from doing 65k mutations.
    root.childNodes = new Array(65_536).fill(comment);
    const originalFlush = engine.flushLayout;
    let flushCalls = 0;
    engine.flushLayout = () => { flushCalls++; };
    let error = '';
    try {
      engine.scriptRuntime.innerTextOf(root);
    } catch (caught) {
      error = String(caught.message || caught);
    } finally {
      engine.flushLayout = originalFlush;
    }
    return { error, flushCalls, visitedNodes };
  });
  check('innerText cuenta la raíz dentro del límite de nodos',
    r.error.includes('65536-node limit') && r.flushCalls === 0 && r.visitedNodes === 65_535,
    JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    return JSON.parse(rt.evalScript(`
      var outer = document.createElement('div');
      outer.style.cssText = 'position:fixed;left:100px;top:120px;width:100px;height:80px;transform:scale(2);transform-origin:top left';
      var inner = document.createElement('div');
      inner.style.cssText = 'position:absolute;left:10px;top:12px;width:20px;height:10px;transform:translateX(-50%)';
      outer.appendChild(inner); document.body.appendChild(outer);
      var rect = inner.getBoundingClientRect();
      var values = [rect.left, rect.top, rect.width, rect.height];
      outer.remove();
      JSON.stringify(values);
    `));
  });
  const expected = [100, 144, 40, 20];
  const ok = Array.isArray(r) && r.every((value, index) => Math.abs(value - expected[index]) < 1);
  check('getBoundingClientRect aplica transform local y de ancestros', ok, JSON.stringify({ actual: r, expected }));
}

{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    return JSON.parse(rt.evalScript(`
      var root = document.createElement('div'); root.textContent = 'abcdef'; document.body.appendChild(root);
      var text = root.firstChild, range = document.createRange();
      range.setStart(text, 1); range.setEnd(text, 4);
      var clone = range.cloneRange(), before = range.toString(), cloneText = clone.toString();
      var selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      var selected = [selection.rangeCount, selection.toString(), selection.getRangeAt(0) === range];
      range.deleteContents();
      var afterDelete = [text.data, range.collapsed];
      range.insertNode(document.createTextNode('X'));
      var afterInsert = root.textContent;
      var whole = document.createRange(); whole.selectNodeContents(root);
      selection.removeAllRanges(); selection.addRange(whole);
      var all = [whole.toString(), selection.containsNode(root.firstChild), whole.commonAncestorContainer === root];
      root.remove();
      JSON.stringify({ before, clone: cloneText, selected, afterDelete, afterInsert, all });
    `));
  });
  check('Range expone límites y clona el rango de texto', r.before === 'bcd' && r.clone === 'bcd', JSON.stringify(r));
  check('Selection agrega y recupera el rango activo', JSON.stringify(r.selected) === JSON.stringify([1, 'bcd', true]), JSON.stringify(r.selected));
  check('Range elimina texto e inserta un nodo en el punto', JSON.stringify(r.afterDelete) === JSON.stringify(['aef', true]) && r.afterInsert === 'aXef', JSON.stringify({ delete: r.afterDelete, insert: r.afterInsert }));
  check('Selection serializa el contenido completo del contenedor', JSON.stringify(r.all) === JSON.stringify(['aXef', true, true]), JSON.stringify(r.all));
}

{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    const raw = rt.evalScript(`
      var root = document.createElement('div'); root.innerHTML = '<b>abcd</b><i>efgh</i>'; document.body.appendChild(root);
      var start = root.firstChild.firstChild, end = root.lastChild.firstChild;
      var range = document.createRange(); range.setStart(start, 2); range.setEnd(end, 2);
      var clone = range.cloneContents();
      var cloned = [clone.childNodes.length, clone.firstChild.tagName, clone.firstChild.textContent,
        clone.lastChild.tagName, clone.lastChild.textContent, range.toString()];
      var extracted = range.extractContents();
      var afterExtract = [extracted.childNodes.length, root.innerHTML, range.collapsed];
      root.remove(); JSON.stringify({ cloned, afterExtract });
    `);
    return raw === undefined ? null : JSON.parse(raw);
  });
  check('Range cloneContents y extractContents conservan wrappers y límites parciales',
    JSON.stringify(r?.cloned) === JSON.stringify([2, 'B', 'cd', 'I', 'ef', 'cdef']) &&
    JSON.stringify(r?.afterExtract) === JSON.stringify([2, '<b>ab</b><i>gh</i>', true]), JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    const raw = rt.evalScript(`
      var root = document.createElement('div'); root.innerHTML = '<p>remove</p><b>keep</b>'; document.body.appendChild(root);
      var range = document.createRange(); range.setStart(root, 0); range.setEnd(root, 1); range.deleteContents();
      var deleted = root.innerHTML;
      var text = root.querySelector('b').firstChild;
      range.setStart(text, 1); range.setEnd(text, 3); range.setStart(text, 4);
      var reset = [range.collapsed, range.startOffset, range.endOffset, range.comparePoint(text, 4)];
      var failedBounds = false; try { range.setEnd(text, 99); } catch { failedBounds = true; }
      var fragment = range.createContextualFragment('<em>part</em>');
      var markup = [fragment.firstChild.tagName, fragment.textContent];
      var sel = getSelection(); sel.setBaseAndExtent(text, 4, text, 1);
      var direction = sel.direction;
      root.remove(); JSON.stringify({ deleted, reset, failedBounds, markup, direction, rangeConstant: range.START_TO_START });
    `);
    return raw === undefined ? null : JSON.parse(raw);
  });
  check('Range borra nodos completos, reajusta límites y valida offsets', r?.deleted === '<b>keep</b>' &&
    JSON.stringify(r?.reset) === JSON.stringify([true, 4, 4, 0]) && r?.failedBounds === true, JSON.stringify(r));
  check('Range crea fragmentos con markup y Selection informa dirección',
    JSON.stringify(r?.markup) === JSON.stringify(['EM', 'part']) && r?.direction === 'backward' && r?.rangeConstant === 0,
    JSON.stringify(r));
}

{
  const r = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    const raw = rt.evalScript(`
      var root = document.createElement('div'); root.textContent = 'hello world'; document.body.appendChild(root);
      var text = root.firstChild, sel = getSelection(), range = document.createRange();
      range.setStart(text, 0); range.collapse(true); sel.removeAllRanges(); sel.addRange(range);
      sel.modify('move', 'forward', 'character'); var character = sel.focusOffset;
      sel.modify('move', 'forward', 'word'); var wordEnd = sel.focusOffset;
      sel.modify('move', 'forward', 'word'); var nextWordEnd = sel.focusOffset;
      sel.modify('move', 'backward', 'word'); var previousWordStart = sel.focusOffset;
      sel.setBaseAndExtent(text, 0, text, 0); sel.modify('extend', 'forward', 'word');
      var extended = [sel.toString(), sel.direction, sel.anchorOffset, sel.focusOffset];
      root.textContent = 'a😀b'; text = root.firstChild; sel.collapse(text, 1);
      sel.modify('move', 'forward', 'character'); var emojiEnd = sel.focusOffset;
      root.remove(); JSON.stringify({ character, wordEnd, nextWordEnd, previousWordStart, extended, emojiEnd });
    `);
    return raw === undefined ? null : JSON.parse(raw);
  });
  check('Selection.modify mueve por carácter/palabra y extiende el ancla',
    r?.character === 1 && r?.wordEnd === 5 && r?.nextWordEnd === 11 &&
    r?.previousWordStart === 6 && JSON.stringify(r?.extended) === JSON.stringify(['hello', 'forward', 0, 5]), JSON.stringify(r));
  check('Selection.modify trata un par sustituto como un carácter', r?.emojiEnd === 3, JSON.stringify(r));
}

// --- document.write / createEvent ----------------------------------------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const marker = 'aurora-write-' + Math.random().toString(36).slice(2, 8);
    e.scriptRuntime.evalScript(`document.write('<div id="${marker}">x</div>')`);
    e.flushLayout?.();
    const found = !!e.document.getElementById(marker);
    const ev = e.scriptRuntime.evalScript('var ev = document.createEvent("Event"); ev.initEvent("custom-probe", true, false); JSON.stringify([ev.type, ev.bubbles, ev.cancelable])');
    const eventData = JSON.parse(ev ?? '[]');
    const ev2 = e.scriptRuntime.evalScript('typeof ev.initEvent');
    e.document.getElementById(marker)?.remove();
    return { found, eventData, ev2 };
  });
  check('document.write inserta marcado', r.found);
  check('createEvent y initEvent configuran tipo y flags', r.eventData.join(',') === 'custom-probe,true,false' && r.ev2 === 'function', JSON.stringify(r));
}

// --- Identidad y fases básicas de EventTarget (runtime QuickJS) ----------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const raw = e.scriptRuntime.evalScript(`(function () {
      const parent = document.createElement('div');
      const child = document.createElement('span');
      parent.appendChild(child); document.body.appendChild(parent);
      const toggleProbe = document.createElement('div');
      const truthyString = toggleProbe.toggleAttribute('truthy', 'false');
      const falseNumber = toggleProbe.toggleAttribute('truthy', 0);
      let calls = 0, thisOk = false, onceCalls = 0;
      function listener(ev) {
        calls++;
        thisOk = this === child && ev.target === child && ev.currentTarget === child;
        ev.preventDefault();
      }
      child.addEventListener('probe', listener);
      child.addEventListener('probe', listener);
      const event = new Event('probe', { bubbles: true, cancelable: true });
      const firstResult = child.dispatchEvent(event);
      child.removeEventListener('probe', function () {});
      child.removeEventListener('probe', listener, true);
      child.dispatchEvent(new Event('probe', { bubbles: true, cancelable: true }));
      const callsAfterWrongRemoval = calls;
      child.removeEventListener('probe', listener);
      const afterRemovalResult = child.dispatchEvent(new Event('probe', { bubbles: true }));
      function onceListener() { onceCalls++; }
      child.addEventListener('once-probe', onceListener, { once: true });
      child.dispatchEvent(new Event('once-probe'));
      child.dispatchEvent(new Event('once-probe'));
      const order = [];
      parent.addEventListener('stop-probe', ev => { order.push('first'); ev.stopPropagation(); });
      parent.addEventListener('stop-probe', () => order.push('second'));
      document.body.addEventListener('stop-probe', () => order.push('body'));
      parent.dispatchEvent(new Event('stop-probe', { bubbles: true }));
      const immediateOrder = [];
      parent.addEventListener('immediate-probe', ev => { immediateOrder.push('first'); ev.stopImmediatePropagation(); });
      parent.addEventListener('immediate-probe', () => immediateOrder.push('second'));
      parent.dispatchEvent(new Event('immediate-probe'));
      const phases = [];
      parent.addEventListener('phase-probe', ev => phases.push(['parent-capture', ev.eventPhase, ev.currentTarget === parent]), true);
      child.addEventListener('phase-probe', ev => phases.push(['target-capture', ev.eventPhase, ev.currentTarget === child, ev.composedPath()[0] === child]), true);
      child.addEventListener('phase-probe', ev => phases.push(['target-bubble', ev.eventPhase, ev.currentTarget === child]));
      parent.addEventListener('phase-probe', ev => phases.push(['parent-bubble', ev.eventPhase, ev.currentTarget === parent]));
      const reusable = new Event('phase-probe', { bubbles: true });
      child.dispatchEvent(reusable); child.dispatchEvent(reusable);
      const phaseReset = reusable.eventPhase === 0 && reusable.currentTarget === null && reusable.target === child;
      const targetStopOrder = [];
      child.addEventListener('target-stop-probe', ev => { targetStopOrder.push('capture'); ev.stopPropagation(); }, true);
      child.addEventListener('target-stop-probe', () => targetStopOrder.push('target-bubble'));
      parent.addEventListener('target-stop-probe', () => targetStopOrder.push('parent'));
      child.dispatchEvent(new Event('target-stop-probe', { bubbles: true }));
      parent.remove();
      return JSON.stringify({ calls, callsAfterWrongRemoval, firstResult, firstPrevented: event.defaultPrevented,
        afterRemovalResult, onceCalls, thisOk, order, immediateOrder, truthyString, falseNumber,
        phases, phaseReset, targetStopOrder });
    })()`);
    return JSON.parse(raw ?? '{}');
  });
  check('EventTarget conserva identidad, capture, once, this y retorno de dispatchEvent',
    r.calls === 2 && r.callsAfterWrongRemoval === 2 && r.firstResult === false && r.firstPrevented &&
    r.afterRemovalResult === true && r.onceCalls === 1 && r.thisOk && r.truthyString && !r.falseNumber, JSON.stringify(r));
  check('stopPropagation mantiene los otros listeners del mismo nodo', r.order?.join(',') === 'first,second', JSON.stringify(r.order));
  check('stopImmediatePropagation interrumpe listeners del mismo nodo', r.immediateOrder?.join(',') === 'first', JSON.stringify(r.immediateOrder));
  const expectedPhases = ['parent-capture:1:true','target-capture:2:true','target-bubble:2:true','parent-bubble:3:true',
    'parent-capture:1:true','target-capture:2:true','target-bubble:2:true','parent-bubble:3:true'];
  check('EventTarget respeta captura, eventPhase, composedPath y redispatch',
    r.phases?.map(p => `${p[0]}:${p[1]}:${p[2]}`).join(',') === expectedPhases.join(',') &&
    r.phases?.[1]?.[3] === true && r.phaseReset, JSON.stringify({ phases: r.phases, reset: r.phaseReset }));
  check('stopPropagation en target conserva listeners del objetivo y detiene ancestros',
    r.targetStopOrder?.join(',') === 'capture,target-bubble', JSON.stringify(r.targetStopOrder));
  const w = await page.evaluate(() => {
    const rt = window.__ENGINE__.scriptRuntime;
    const raw = rt.evalScript(`(() => {
      let calls = 0, thisOk = false;
      function listener(ev) { calls++; thisOk = this === window && ev.target === window && ev.currentTarget === window; ev.preventDefault(); }
      window.addEventListener('window-probe', listener);
      window.addEventListener('window-probe', listener);
      const event = new Event('window-probe', { cancelable: true });
      const result = window.dispatchEvent(event);
      const prevented = event.defaultPrevented, cleared = event.currentTarget === null;
      window.removeEventListener('window-probe', listener);
      window.dispatchEvent(new Event('window-probe'));
      return JSON.stringify({ calls, result, prevented, cleared, thisOk });
    })()`);
    return JSON.parse(raw ?? '{}');
  });
  check('window.dispatchEvent retorna booleano y limpia currentTarget', w.calls === 1 && w.result === false && w.prevented && w.cleared && w.thisOk, JSON.stringify(w));
}

// --- FormData / URLSearchParams (runtime QuickJS) ------------------------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    const rt = e.scriptRuntime;
    const out = {};
    out.appendGet = rt.evalScript(`
      var fd = new FormData();
      fd.append('a', '1');
      fd.append('a', '2');
      fd.append('b', '3');
      JSON.stringify([fd.get('a'), fd.getAll('a'), fd.has('b'), fd.has('z')]);
    `);
    out.set = rt.evalScript(`
      fd.set('a', '9');
      JSON.stringify(fd.getAll('a'));
    `);
    out.entries = rt.evalScript(`JSON.stringify(Array.from(fd.entries()))`);
    out.keys = rt.evalScript(`JSON.stringify(Array.from(fd.keys()))`);
    out.del = rt.evalScript(`fd.delete('b'); JSON.stringify(fd.has('b'))`);
    out.appendLimit = rt.evalScript(`
      var capped = new FormData();
      var message = '';
      try { for (var i = 0; i < 4097; i++) capped.append('n', 'x'); }
      catch (error) { message = String(error); }
      JSON.stringify([message.indexOf('4096-entry') >= 0, capped.getAll('n').length]);
    `);
    out.byteLimit = rt.evalScript(`
      var capped = new FormData();
      var message = '';
      try { capped.append('n', 'x'.repeat(4194305)); }
      catch (error) { message = String(error); }
      JSON.stringify([message.indexOf('4194304-byte') >= 0, capped.has('n')]);
    `);
    out.fromForm = rt.evalScript(`
      var f = document.createElement('form');
      f.id = 'feature-form-owner';
      f.innerHTML = '<input name="n" value="Ada"><input type="checkbox" name="c" value="si" checked><input type="checkbox" name="no" value="no"><input type="submit" name="s" value="enviar">';
      var external = document.createElement('input');
      external.setAttribute('form', 'feature-form-owner');
      external.setAttribute('name', 'outside');
      external.setAttribute('value', 'asociado');
      document.body.appendChild(external);
      document.body.appendChild(f);
      var fd2 = new FormData(f);
      var res = JSON.stringify([fd2.get('n'), fd2.get('c'), fd2.has('no'), fd2.has('s'), fd2.get('outside'), Array.from(fd2.keys())]);
      f.remove();
      external.remove();
      res;
    `);
    out.fromLargeForm = rt.evalScript(`
      var f = document.createElement('form');
      var markup = '';
      for (var i = 0; i < 4097; i++) markup += '<input name="n" value="x">';
      f.innerHTML = markup;
      var message = '';
      try { new FormData(f); } catch (error) { message = String(error); }
      JSON.stringify([message.indexOf('4096-entry') >= 0]);
    `);
    out.usp = rt.evalScript(`var q = new URLSearchParams('a=1&b=hola%20mundo'); JSON.stringify([q.get('b'), q.toString()])`);
    out.url = rt.evalScript(`var u = new URL('../api?x=1#part', 'https://example.com/app/index.html'); u.searchParams.append('q', 'hola world'); var p = new URLSearchParams('a=hello+world'); JSON.stringify([u.href, u.origin, u.pathname, u.searchParams.get('x'), p.get('a')])`);
    return out;
  });
  check('FormData append/get/getAll/has', r.appendGet === '["1",["1","2"],true,false]', r.appendGet);
  check('FormData set reemplaza el valor', r.set === '["9"]', r.set);
  check('FormData entries/keys', r.entries === '[["a","9"],["b","3"]]' && r.keys === '["a","b"]', r.entries + ' / ' + r.keys);
  check('FormData delete', r.del === 'false', r.del);
  check('FormData append limita cantidad sin añadir la entrada excedente', r.appendLimit === '[true,4096]', r.appendLimit);
  check('FormData append limita bytes antes de guardar el valor grande', r.byteLimit === '[true,false]', r.byteLimit);
  check('FormData desde <form> incluye controles externos y omite checkbox/submit no exitosos',
    r.fromForm === '["Ada","si",false,false,"asociado",["outside","n","c"]]', r.fromForm);
  check('FormData desde <form> limita la extracción antes de copiar más de 4096 entradas', r.fromLargeForm === '[true]', r.fromLargeForm);
  check('URLSearchParams codifica espacios como + y lee', r.usp === '["hola mundo","a=1&b=hola+mundo"]', r.usp);
  check('URL resuelve rutas, origen y searchParams', r.url === '["https://example.com/api?x=1&q=hola+world#part","https://example.com","/api","1","hello world"]', r.url);
}

// --- reset() de formulario ------------------------------------------------
{
  const r = await page.evaluate(() => {
    const e = window.__ENGINE__;
    return e.scriptRuntime.evalScript(`
      var container = document.createElement('section');
      var f = document.createElement('form');
      f.id = 'reset-owner';
      f.innerHTML = '<input id="rf" name="q" value="inicial"><input id="rc" type="checkbox" checked><button id="reset-button" type="reset">reset</button>';
      container.appendChild(f);
      var externalInput = document.createElement('input');
      externalInput.setAttribute('form', 'reset-owner');
      externalInput.setAttribute('value', 'outside initial');
      container.appendChild(externalInput);
      var externalResetButton = document.createElement('button');
      externalResetButton.setAttribute('type', 'reset');
      externalResetButton.setAttribute('form', 'reset-owner');
      container.appendChild(externalResetButton);
      var externalSubmitButton = document.createElement('button');
      externalSubmitButton.setAttribute('type', 'submit');
      externalSubmitButton.setAttribute('form', 'reset-owner');
      container.appendChild(externalSubmitButton);
      document.body.appendChild(container);
      var input = document.getElementById('rf');
      input.value = 'cambiado';
      var cb = document.getElementById('rc');
      cb.checked = false;
      externalInput.value = 'outside changed';
      var resetEvents = 0;
      var submitEvents = 0;
      var bubbledEvents = 0;
      var resetEventState = [];
      f.addEventListener('reset', function(event) {
        resetEvents++;
        resetEventState.push([event.bubbles, event.cancelable, input.value, externalInput.value]);
      });
      f.addEventListener('submit', function(event) { submitEvents++; event.preventDefault(); });
      container.addEventListener('reset', function() { bubbledEvents++; });
      f.reset();
      var directReset = [input.value, cb.checked, externalInput.value];

      input.value = 'button changed';
      externalInput.value = 'external button changed';
      document.getElementById('reset-button').click();
      var buttonReset = [input.value, cb.checked, externalInput.value];

      input.value = 'external reset changed';
      externalInput.value = 'external reset changed';
      externalResetButton.click();
      var externalButtonReset = [input.value, cb.checked, externalInput.value];
      externalSubmitButton.click();

      var radioForm = document.createElement('form');
      radioForm.id = 'radio-owner';
      var firstRadio = document.createElement('input');
      firstRadio.setAttribute('type', 'radio');
      firstRadio.setAttribute('name', 'choice');
      firstRadio.checked = true;
      radioForm.appendChild(firstRadio);
      container.appendChild(radioForm);
      var secondRadio = document.createElement('input');
      secondRadio.setAttribute('type', 'radio');
      secondRadio.setAttribute('name', 'choice');
      secondRadio.setAttribute('form', 'radio-owner');
      container.appendChild(secondRadio);
      secondRadio.click();
      var externalRadioGroup = [firstRadio.checked, secondRadio.checked];

      var canceledForm = document.createElement('form');
      var canceledInput = document.createElement('input');
      canceledInput.setAttribute('value', 'initial');
      canceledForm.appendChild(canceledInput);
      container.appendChild(canceledForm);
      canceledForm.addEventListener('reset', function(event) { event.preventDefault(); });
      canceledInput.value = 'preserved';
      canceledForm.reset();
      var canceledValue = canceledInput.value;

      var nestedForm = document.createElement('form');
      container.appendChild(nestedForm);
      var nestedResetCount = 0;
      nestedForm.addEventListener('reset', function() {
        nestedResetCount++;
        nestedForm.reset();
      }, { once: true });
      nestedForm.reset();

      var res = JSON.stringify({ directReset, buttonReset, externalButtonReset, submitEvents, externalRadioGroup, canceledValue, resetEvents, bubbledEvents, resetEventState, nestedResetCount });
      container.remove();
      res;
    `);
  });
  const result = JSON.parse(r);
  check('form.reset() dispatches bubbling cancelable events before restoring controls',
    result.directReset[0] === 'inicial' && result.directReset[1] === true && result.directReset[2] === 'outside initial' &&
    JSON.stringify(result.resetEventState[0]) === JSON.stringify([true, true, 'cambiado', 'outside changed']) && result.bubbledEvents === 6,
    r);
  check('reset button dispatches exactly one reset event and restores controls',
    result.buttonReset[0] === 'inicial' && result.buttonReset[1] === true
      && result.buttonReset[2] === 'outside initial',
    r);
  check('external reset button restores associated controls',
    JSON.stringify(result.externalButtonReset) === JSON.stringify(['inicial', true, 'outside initial'])
      && result.resetEvents === 3 && result.bubbledEvents === 6,
    r);
  check('external submit button dispatches to its associated form', result.submitEvents === 1, r);
  check('external radio joins its associated form radio group',
    JSON.stringify(result.externalRadioGroup) === JSON.stringify([false, true]), r);
  check('preventDefault cancels form reset restoration', result.canceledValue === 'preserved', r);
  check('once reset listener is removed before a nested reset dispatch', result.nestedResetCount === 1, r);
}

// --- Fetch / Headers / Response ------------------------------------------
{
  const r = await page.evaluate(async ({ url, documentUrl }) => {
    const engine = window.__ENGINE__;
    const rt = engine.scriptRuntime;
    const previousUrl = engine.currentUrl;
    engine.currentUrl = documentUrl;
    try {
    rt.evalScript(`
      globalThis.__fetchApiProbe = 'pending';
      const requestHeaders = new Headers({ 'X-Aurora-Probe': 'one' });
      requestHeaders.set('x-aurora-probe', 'two');
      fetch(${JSON.stringify(url)}, { headers: requestHeaders })
        .then(async response => {
          const body = await response.text();
          const clone = new Response('copy').clone();
          return JSON.stringify([response.ok, response.status, !!response.headers.get('content-type'), body.length > 0, await clone.text(), new Headers([['X-Test', 'yes']]).get('x-test')]);
        })
        .then(value => { globalThis.__fetchApiProbe = value; })
        .catch(error => { globalThis.__fetchApiProbe = 'ERROR:' + error.message; });
    `);
    const deadline = Date.now() + 5000;
    let result = 'pending';
    while (Date.now() < deadline && result === 'pending') {
      await new Promise(resolve => setTimeout(resolve, 25));
      result = rt.evalScript('globalThis.__fetchApiProbe');
    }
    return result;
    } finally {
      engine.currentUrl = previousUrl;
    }
  }, { url: '/target/index.html?static=1', documentUrl: `${BASE}/index.html` });
  let parsed;
  try { parsed = JSON.parse(r); } catch { parsed = null; }
  check('fetch devuelve Response y procesa texto y headers', Array.isArray(parsed) && parsed[0] === true && parsed[1] === 200 && parsed[2] === true && parsed[3] === true && parsed[4] === 'copy' && parsed[5] === 'yes', String(r));
}

// --- XMLHttpRequest -------------------------------------------------------
{
  const r = await page.evaluate(async ({ url, documentUrl }) => {
    const engine = window.__ENGINE__;
    const rt = engine.scriptRuntime;
    const previousUrl = engine.currentUrl;
    engine.currentUrl = documentUrl;
    try {
    rt.evalScript(`
      globalThis.__xhrApiProbe = 'pending';
      const xhr = new XMLHttpRequest();
      const states = [];
      xhr.onreadystatechange = () => states.push(xhr.readyState);
      xhr.onload = () => {
        globalThis.__xhrApiProbe = JSON.stringify([
          xhr.status, xhr.readyState, xhr.responseText.length > 0,
          xhr.getResponseHeader('content-type') || '',
          xhr.getAllResponseHeaders().includes('content-type:'), states
        ]);
      };
      xhr.onerror = () => { globalThis.__xhrApiProbe = 'ERROR:network'; };
      xhr.open('GET', ${JSON.stringify(url)}, true);
      xhr.setRequestHeader('X-Aurora-Probe', 'xhr');
      xhr.send();
    `);
    const deadline = Date.now() + 5000;
    let result = 'pending';
    while (Date.now() < deadline && result === 'pending') {
      await new Promise(resolve => setTimeout(resolve, 25));
      result = rt.evalScript('globalThis.__xhrApiProbe');
    }
    return result;
    } finally {
      engine.currentUrl = previousUrl;
    }
  }, { url: `${BASE}/`, documentUrl: `${BASE}/index.html` });
  let parsed;
  try { parsed = JSON.parse(r); } catch { parsed = null; }
  check('XMLHttpRequest recorre estados y expone headers y respuesta',
    Array.isArray(parsed) && parsed[0] === 200 && parsed[1] === 4 && parsed[2] === true &&
    parsed[3].includes('text/html') && parsed[4] && parsed[5].join(',') === '1,2,3,4', String(r));
}

// Network bridges use the emulated document origin, not Aurora's browser origin.
{
  const result = await page.evaluate(async (hostOrigin) => {
    const engine = window.__ENGINE__;
    const runtime = engine.scriptRuntime;
    const previousUrl = engine.currentUrl;
    const originalFetch = globalThis.fetch;
    const calls = [];
    let redirectedBodyReads = 0;
    const response = (url, body, redirected = false) => ({
      ok: true, status: 200, statusText: 'OK', url, redirected, type: 'basic',
      headers: new Headers([['content-type', 'text/plain']]),
      text: async () => { if (redirected) redirectedBodyReads++; return body; },
    });
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, credentials: init?.credentials, redirect: init?.redirect });
      if (url === 'https://virtual.test/redirect') return response('https://evil.test/final', 'secret', true);
      return response(url, url.endsWith('/xhr') ? 'xhr-ok' : 'virtual-ok');
    };
    engine.currentUrl = 'https://virtual.test/page';
    try {
      runtime.evalScript(`
        globalThis.__virtualFetchProbe = 'pending';
        (async () => {
          let hostBlocked = false;
          try { await fetch(${JSON.stringify(`${hostOrigin}/private`)}); }
          catch (error) { hostBlocked = error.message.includes('cross-origin'); }
          const allowedBody = await (await fetch('https://virtual.test/allowed')).text();
          let redirectBlocked = false;
          try { await fetch('https://virtual.test/redirect'); }
          catch { redirectBlocked = true; }
          let oversizedRequestBodyBlocked = false;
          try {
            await fetch('https://virtual.test/large-request', { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) });
          } catch (error) {
            oversizedRequestBodyBlocked = error.message.includes('1 MiB');
          }
          const originalRuntimeFetch = globalThis.fetch;
          globalThis.fetch = () => Promise.resolve(new Response('spoofed'));
          const xhrResult = await new Promise(resolve => {
            const xhr = new XMLHttpRequest();
            xhr.onload = () => resolve([xhr.status, xhr.responseText]);
            xhr.onerror = () => resolve(['error', '']);
            xhr.open('GET', 'https://virtual.test/xhr', true);
            xhr.send();
          });
          globalThis.fetch = originalRuntimeFetch;
          return JSON.stringify([hostBlocked, allowedBody, redirectBlocked, xhrResult, oversizedRequestBodyBlocked]);
        })().then(value => { globalThis.__virtualFetchProbe = value; })
          .catch(error => { globalThis.__virtualFetchProbe = 'ERROR:' + error.message; });
      `);
      const deadline = Date.now() + 5000;
      let probe = 'pending';
      while (Date.now() < deadline && probe === 'pending') {
        await new Promise(resolve => setTimeout(resolve, 10));
        probe = runtime.evalScript('globalThis.__virtualFetchProbe');
      }
      return { probe, calls, redirectedBodyReads };
    } finally {
      engine.currentUrl = previousUrl;
      globalThis.fetch = originalFetch;
    }
  }, new URL(BASE).origin);
  let parsed;
  try { parsed = JSON.parse(result.probe); } catch { parsed = null; }
  check('fetch/XHR usan el origen virtual y bloquean redirects cross-origin',
    Array.isArray(parsed) && parsed[0] === true && parsed[1] === 'virtual-ok' &&
      parsed[2] === true && parsed[3][0] === 200 && parsed[3][1] === 'xhr-ok' &&
      parsed[4] === true && !result.calls.some(call => call.url.endsWith('/large-request')) &&
      result.redirectedBodyReads === 0 && result.calls.every(call => call.credentials === 'omit') &&
      result.calls.every(call => call.redirect === 'error') &&
      !result.calls.some(call => call.url.startsWith(new URL(BASE).origin)),
    JSON.stringify(result));
}

// The JS fetch bridge rejects declared and streamed oversized bodies before exposing text.
{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const runtime = engine.scriptRuntime;
    const previousUrl = engine.currentUrl;
    const originalFetch = globalThis.fetch;
    const maximumBytes = 16 * 1024 * 1024;
    let declaredTextReads = 0;
    let declaredCancelled = false;
    let streamedTextReads = 0;
    let streamedCancelled = false;
    const calls = [];
    globalThis.fetch = async input => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/declared-large')) return {
        ok: true, status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
        headers: new Headers([['content-length', String(maximumBytes + 1)]]),
        body: new ReadableStream({ cancel() { declaredCancelled = true; } }),
        text: async () => { declaredTextReads++; return ''; },
      };
      return {
        ok: true, status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
        headers: new Headers(),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(maximumBytes));
            controller.enqueue(new Uint8Array(1));
          },
          cancel() { streamedCancelled = true; },
        }),
        text: async () => { streamedTextReads++; return ''; },
      };
    };
    engine.currentUrl = 'https://virtual.test/page';
    try {
      runtime.evalScript(`
        globalThis.__fetchSizeProbe = 'pending';
        (async () => {
          const tooLarge = [];
          for (const path of ['/declared-large', '/streamed-large']) {
            try { await fetch('https://virtual.test' + path); tooLarge.push({ limited: false, error: '' }); }
            catch (error) { tooLarge.push({ limited: error.message.includes('16 MiB'), error: error.message }); }
          }
          return JSON.stringify(tooLarge);
        })().then(value => { globalThis.__fetchSizeProbe = value; })
          .catch(error => { globalThis.__fetchSizeProbe = 'ERROR:' + error.message; });
      `);
      const deadline = Date.now() + 5000;
      let probe = 'pending';
      while (Date.now() < deadline && probe === 'pending') {
        await new Promise(resolve => setTimeout(resolve, 10));
        probe = runtime.evalScript('globalThis.__fetchSizeProbe');
      }
      return {
        probe, calls, declaredTextReads, declaredCancelled, streamedTextReads, streamedCancelled,
      };
    } finally {
      engine.currentUrl = previousUrl;
      globalThis.fetch = originalFetch;
    }
  });
  let parsed;
  try { parsed = JSON.parse(result.probe); } catch { parsed = null; }
  check('fetch rechaza Content-Length y streams mayores a 16 MiB antes de exponer texto',
    Array.isArray(parsed) && parsed.length === 2 && parsed.every(item => item.limited) &&
      result.declaredTextReads === 0 && result.declaredCancelled &&
      result.streamedTextReads === 0 && result.streamedCancelled,
    JSON.stringify({ ...result, parsed }));
}

// --- HTMLDialogElement ---------------------------------------------------
{
  await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    engine.scriptRuntime.evalScript(`
    globalThis.__dialogProbe = {};
    var probeDialog = document.createElement('dialog');
    probeDialog.id = 'css-backdrop-probe';
    probeDialog.style.cssText = 'position:static;margin:0;width:80px;height:40px;background-color:rgb(255,0,0)';
    var dialogEvents = [];
    var vetoDialogCancel = true;
    probeDialog.addEventListener('cancel', event => {
      dialogEvents.push('cancel');
      if (vetoDialogCancel) event.preventDefault();
    });
    probeDialog.addEventListener('close', () => dialogEvents.push('close'));
    document.body.appendChild(probeDialog);
    probeDialog.show();
    __dialogProbe.nonModal = [probeDialog.open, probeDialog.matches(':modal'), getComputedStyle(probeDialog).display];
    probeDialog.close();
    `);
    await new Promise(resolve => setTimeout(resolve, 0));
    engine.scriptRuntime.evalScript(`
    dialogEvents.length = 0;
    probeDialog.showModal();
    __dialogProbe.modal = [probeDialog.open, probeDialog.matches(':modal'), getComputedStyle(probeDialog).display];
    var modalOrderProbe = document.createElement('dialog');
    modalOrderProbe.id = 'css-backdrop-order-probe';
    document.body.appendChild(modalOrderProbe);
    modalOrderProbe.showModal();
    `);
  });

  const modalOrderIncreasing = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const first = engine.document.getElementById('css-backdrop-probe');
    const second = engine.document.getElementById('css-backdrop-order-probe');
    const increasing = second?._state.modalOrder > first?._state.modalOrder;
    engine.scriptRuntime.evalScript('modalOrderProbe.close(); modalOrderProbe.remove()');
    return increasing;
  });

  const backdrop = await page.evaluate(() => {
    const engine = window.__ENGINE__, dialog = engine.document.getElementById('css-backdrop-probe');
    const sheet = window.__auroraParseCSS('dialog::backdrop { background-color: rgb(0, 128, 0); }');
    engine.styleSheets.push(sheet); engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = Array.from(engine.ctx2d.getImageData(Math.floor(20 * dpr), Math.floor(20 * dpr), 1, 1).data);
    const rect = dialog._primaryBox;
    const centerX = engine.viewport.width / 2, centerY = engine.viewport.height / 2;
    const dialogPixel = Array.from(engine.ctx2d.getImageData(Math.floor(centerX * dpr), Math.floor(centerY * dpr), 1, 1).data);
    const backdropHit = engine.input.hit({ clientX: 20, clientY: 20,
      docX: 20 + engine.rootScroll.x, docY: 20 + engine.rootScroll.y })?.element === dialog;
    const style = dialog._pseudoBackdropStyle;
    const modal = dialog._state.modal;
    const hasRule = engine.styleEngine.hasPseudoRules(dialog, 'backdrop');
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument(); engine.paint();
    return { pixel, dialogPixel, centered: Math.abs(rect.x - (centerX - rect.width / 2)) < 0.01 &&
      Math.abs(rect.y - (centerY - rect.height / 2)) < 0.01,
      backdropHit, style: style?.get('background-color'), modal, hasRule };
  });

  const sendEscape = () => page.evaluate(async () => {
    const engine = window.__ENGINE__;
    document.querySelector('canvas')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    return engine.scriptRuntime.evalScript(`
      JSON.stringify([probeDialog.open, probeDialog.matches(':modal'), dialogEvents.slice()])
    `);
  });
  const vetoed = JSON.parse(await sendEscape());
  await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('vetoDialogCancel = false'));
  const closed = JSON.parse(await sendEscape());
  const returned = JSON.parse(await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    engine.scriptRuntime.evalScript(`probeDialog.showModal(); probeDialog.close('accepted');`);
    await new Promise(resolve => setTimeout(resolve, 0));
    return engine.scriptRuntime.evalScript(
      `JSON.stringify([probeDialog.returnValue, probeDialog.open, probeDialog.matches(':modal'), dialogEvents.slice()])`
    );
  }));
  const showModes = JSON.parse(await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(
    `JSON.stringify([...__dialogProbe.nonModal, ...__dialogProbe.modal])`
  )));
  check('dialog show() abre sin activar :modal y showModal() sí lo activa',
    JSON.stringify(showModes) === JSON.stringify([true, false, 'block', true, true, 'block']), JSON.stringify(showModes));
  check('showModal ordena los diálogos modales por secuencia de apertura', modalOrderIncreasing);
  check('::backdrop aplica reglas de autor y pinta el viewport detrás del diálogo',
    backdrop.modal && backdrop.hasRule && backdrop.style === 'rgb(0, 128, 0)' &&
      JSON.stringify(backdrop.pixel) === '[0,128,0,255]' && JSON.stringify(backdrop.dialogPixel) === '[255,0,0,255]' &&
      backdrop.centered && backdrop.backdropHit, JSON.stringify(backdrop));
  check('Escape dispara cancel y respeta preventDefault',
    vetoed[0] === true && vetoed[1] === true && vetoed[2].join(',') === 'cancel', JSON.stringify(vetoed));
  check('Escape cierra con close cuando cancel no se cancela',
    closed[0] === false && closed[1] === false && closed[2].join(',') === 'cancel,cancel,close', JSON.stringify(closed));
  check('close(value) refleja returnValue y limpia estado modal',
    returned[0] === 'accepted' && returned[1] === false && returned[2] === false && returned[3].at(-1) === 'close', JSON.stringify(returned));
}

// --- text-overflow --------------------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const probes = ['clip', 'ellipsis', 'clip "!"', '"<" clip', 'ellipsis'];
    const elements = probes.map((overflow, index) => {
      const element = engine.document.createElement('div');
      element.setAttribute('style', `position:fixed;left:40px;top:${610 + index * 46}px;width:190px;height:36px;` +
        `z-index:2147483647;overflow:hidden;white-space:nowrap;font:24px Arial;color:#111;background:#fff;` +
        `text-overflow:${overflow};${index === 4 ? 'direction:rtl;text-align:right' : ''}`);
      if (index === 3) element.id = 'text-overflow-start-probe';
      element.textContent = 'OVERFLOW TEST — abcdefghijklmnopqrstuvwxyz';
      engine.document.body.appendChild(element);
      return element;
    });
    engine.flushLayout();
    engine.scriptRuntime.evalScript('document.getElementById("text-overflow-start-probe").scrollLeft = 100');
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const sample = index => {
      const y = Math.round((610 + index * 46) * dpr);
      const x = Math.round(40 * dpr);
      const w = Math.round(190 * dpr), h = Math.round(36 * dpr);
      return Array.from(engine.ctx2d.getImageData(x, y, w, h).data);
    };
    const diff = (a, b) => {
      let count = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) count++;
      }
      return count;
    };
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('text-overflow', 'ellipsis'),
      CSS.supports('text-overflow', 'clip "x y"'),
      CSS.supports('text-overflow', 'clip ellipsis clip')
    ])`);
    const computed = elements.map(element => element._computedStyle.get('text-overflow'));
    const pixels = elements.map((_, index) => sample(index));
    elements.forEach(element => element.remove());
    engine.flushLayout(); engine.paint();
    return { support, computed, ellipsisDiff: diff(pixels[0], pixels[1]), customDiff: diff(pixels[0], pixels[2]),
      startDiff: diff(pixels[0], pixels[3]), rtlDiff: diff(pixels[0], pixels[4]) };
  });
  check('text-overflow recorta el texto y pinta indicadores estándar, custom, start y RTL',
    result.support === '[true,true,false]' && result.computed[1] === 'ellipsis' &&
      result.ellipsisDiff > 12 && result.customDiff > 6 && result.startDiff > 6 && result.rtlDiff > 12,
    JSON.stringify(result));
}

// --- viewport-relative length units --------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const element = engine.document.createElement('div');
    element.setAttribute('style', 'position:fixed;left:0;top:840px;width:calc(10svw + 10lvw + 10dvw);height:10dvh;' +
      'padding:0;border:0;z-index:2147483647;background:red');
    engine.document.body.appendChild(element);
    engine.flushLayout(); engine.paint();
    const box = element._primaryBox;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('width', '100svw'), CSS.supports('width', '100lvw'),
      CSS.supports('width', '100dvw'), CSS.supports('height', '100dvh'),
      CSS.supports('width', '100dvmin'), CSS.supports('width', '100svmax')
    ])`);
    const actual = [box.contentW, box.contentH];
    const viewport = [engine.viewport.width, engine.viewport.height];
    element.remove(); engine.flushLayout(); engine.paint();
    return { support, actual, viewport };
  });
  check('unidades sv*, lv* y dv* resuelven contra el viewport en longitudes y calc()',
    result.support === '[true,true,true,true,true,true]' &&
      Math.abs(result.actual[0] - result.viewport[0] * 0.3) < 1 &&
      Math.abs(result.actual[1] - result.viewport[1] * 0.1) < 1,
    JSON.stringify(result));
}

// --- white-space:break-spaces ---------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const element = engine.document.createElement('div');
    element.setAttribute('style', 'position:fixed;left:700px;top:840px;width:34px;font:16px monospace;' +
      'white-space:break-spaces;line-height:20px;z-index:2147483647;background:#eee');
    element.textContent = 'A     B';
    engine.document.body.appendChild(element);
    engine.flushLayout(); engine.paint();
    const box = element._primaryBox;
    const spaces = box.fragments.filter(fragment => fragment.text === ' ').length;
    const result = { lineCount: box.lines.length, spaces, text: box.fragments.map(fragment => fragment.text).join(''),
      support: engine.scriptRuntime.evalScript(`JSON.stringify([CSS.supports('white-space','break-spaces'),CSS.supports('white-space','future')])`),
      computed: element._computedStyle.get('white-space') };
    element.remove(); engine.flushLayout(); engine.paint();
    return result;
  });
  check('white-space:break-spaces conserva espacios consecutivos y permite cortar en ellos',
    result.support === '[true,false]' && result.computed === 'break-spaces' && result.spaces === 5 &&
      result.lineCount >= 2 && result.text === 'A     B', JSON.stringify(result));
}

// --- logical box properties ----------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const make = (text, lineBreak, top) => {
      const element = d.createElement('div');
      element.style.cssText = `position:fixed;left:760px;top:${top}px;width:24px;font-family:serif;font-size:20px;line-height:20px;line-break:${lineBreak}`;
      element.textContent = text;
      d.body.appendChild(element);
      return element;
    };
    const punctuation = make('中（文', 'normal', 760);
    const normalKana = make('あぁ', 'normal', 800);
    const strictKana = make('あぁ', 'strict', 840);
    engine.flushLayout();
    const lines = element => element._primaryBox.lines.map(line => line.items.map(item => item.fragment?.text ?? '').join(''));
    const result = { punctuation: lines(punctuation), normalKana: lines(normalKana), strictKana: lines(strictKana) };
    punctuation.remove(); normalKana.remove(); strictKana.remove(); engine.flushLayout();
    return result;
  });
  check('line-break impide iniciar renglones con puntuación de apertura y kana pequeños en strict',
    result.punctuation.length === 1 && result.normalKana.length === 2 && result.strictKana.length === 1,
    JSON.stringify(result));
}

// --- logical box properties ----------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const ltr = engine.document.createElement('div');
    ltr.setAttribute('style', 'position:fixed;left:40px;top:790px;width:100px;height:28px;' +
      'margin-inline:10px 20px;padding-inline-start:3px;border-block:2px solid red;' +
      'border-inline-start:1px dashed blue');
    const rtl = engine.document.createElement('div');
    rtl.setAttribute('style', 'position:fixed;left:220px;top:790px;width:100px;height:28px;' +
      'direction:rtl;margin-inline:10px 20px;margin-inline-start:12px;' +
      'border-inline-start:3px dashed blue;inset-inline-start:4px');
    engine.document.body.append(ltr, rtl);
    engine.flushLayout(); engine.paint();
    const value = (element, property) => element._computedStyle.get(property);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('margin-inline-start','4px'), CSS.supports('border-block','2px solid red'),
      CSS.supports('border-inline-start','1px dashed blue'), CSS.supports('border-block-width','2px 3px')
    ])`);
    const result = {
      support,
      ltr: ['margin-inline-start','margin-inline-end','margin-left','margin-right','padding-left',
        'border-top-width','border-bottom-width','border-left-width','border-left-style','border-left-color']
        .map(property => value(ltr, property)),
      rtl: ['margin-inline-start','margin-inline-end','margin-left','margin-right','border-inline-start-width',
        'border-right-width','border-right-style','border-right-color','right']
        .map(property => value(rtl, property)),
    };
    ltr.remove(); rtl.remove(); engine.flushLayout(); engine.paint();
    return result;
  });
  check('logical margin, padding, inset y border mapean a los lados físicos en LTR y RTL',
    result.support === '[true,true,true,true]' &&
      JSON.stringify(result.ltr) === JSON.stringify(['10px','20px','10px','20px','3px','2px','2px','1px','dashed','rgb(0, 0, 255)']) &&
      JSON.stringify(result.rtl) === JSON.stringify(['12px','20px','20px','12px','3px','3px','dashed','rgb(0, 0, 255)','4px']),
    JSON.stringify(result));
}

// --- logical sizing properties ------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const horizontal = d.createElement('div');
    horizontal.style.cssText = 'position:fixed;left:20px;top:650px;width:120px;' +
      'inline-size:80px;min-inline-size:100px;block-size:30px;max-block-size:25px';
    const vertical = d.createElement('div');
    vertical.style.cssText = 'position:fixed;left:200px;top:650px;writing-mode:vertical-rl;direction:rtl;' +
      'inline-size:30px;min-inline-size:40px;block-size:80px;max-block-size:60px;' +
      'margin-block-start:7px;margin-inline-start:5px';
    d.body.append(horizontal, vertical);
    engine.flushLayout();
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('inline-size','2em'), CSS.supports('block-size','calc(100% - 2px)'),
      CSS.supports('min-inline-size','auto'), CSS.supports('max-block-size','none'),
      CSS.supports('inline-size','bogus'), CSS.supports('min-block-size','-1px')
    ])`);
    const result = {
      support,
      horizontal: [horizontal._primaryBox.width, horizontal._primaryBox.height,
        horizontal._computedStyle.get('inline-size'), horizontal._computedStyle.get('block-size')],
      vertical: [vertical._primaryBox.width, vertical._primaryBox.height,
        vertical._computedStyle.get('width'), vertical._computedStyle.get('height'),
        vertical._computedStyle.get('max-width'), vertical._computedStyle.get('min-height'),
        vertical._computedStyle.get('margin-right'), vertical._computedStyle.get('margin-bottom')],
    };
    horizontal.remove(); vertical.remove(); engine.flushLayout();
    return result;
  });
  check('inline-size y block-size aplican límites lógicos y se mapean a width/height en ambos writing-mode',
    result.support === '[true,true,true,true,false,false]' &&
      JSON.stringify(result.horizontal) === JSON.stringify([100,25,'80px','30px']) &&
      JSON.stringify(result.vertical) === JSON.stringify([60,40,'80px','30px','60px','40px','7px','5px']),
    JSON.stringify(result));
}

// --- logical float and clear ----------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const parent = engine.document.createElement('div');
    parent.setAttribute('style', 'position:fixed;left:400px;top:650px;width:200px;height:100px;direction:rtl;' +
      'padding:0;border:0;z-index:2147483647');
    const float = engine.document.createElement('div');
    float.setAttribute('style', 'float:inline-start;width:40px;height:30px;background:red');
    const clear = engine.document.createElement('div');
    clear.setAttribute('style', 'clear:inline-start;width:30px;height:10px;background:blue');
    parent.append(float, clear); engine.document.body.appendChild(parent);
    engine.flushLayout(); engine.paint();
    const parentBox = parent._primaryBox, floatBox = float._primaryBox, clearBox = clear._primaryBox;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('float','inline-start'), CSS.supports('clear','inline-end')
    ])`);
    const actual = { support, float: [floatBox.x, floatBox.width, float._computedStyle.get('float')],
      clear: [clearBox.y, clearBox.height, clear._computedStyle.get('clear')], parent: [parentBox.contentX, parentBox.contentW] };
    parent.remove(); engine.flushLayout(); engine.paint();
    return actual;
  });
  check('float/clear inline-start y inline-end operan sobre el lado físico según direction',
    result.support === '[true,true]' && result.float[0] > result.parent[0] + result.parent[1] - result.float[1] - 1 &&
      result.clear[0] >= 680 && result.float[2] === 'inline-start' && result.clear[2] === 'inline-start',
    JSON.stringify(result));
}

// --- overscroll-behavior and scroll chaining -------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const outer = engine.document.createElement('div');
    outer.id = 'overscroll-outer';
    outer.setAttribute('style', 'position:fixed;left:500px;top:150px;width:220px;height:100px;' +
      'overflow:auto;z-index:2147483647');
    const inner = engine.document.createElement('div');
    inner.id = 'overscroll-inner';
    inner.setAttribute('style', 'width:200px;height:40px;overflow-y:auto;overscroll-behavior-y:contain');
    const tall = engine.document.createElement('div');
    tall.setAttribute('style', 'width:100%;height:120px');
    const filler = engine.document.createElement('div');
    filler.setAttribute('style', 'height:160px');
    inner.appendChild(tall); outer.append(inner, filler); engine.document.body.appendChild(outer);
    engine.flushLayout();
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('overscroll-behavior','contain none'),
      CSS.supports('overscroll-behavior-y','contain'),
      CSS.supports('overscroll-behavior','bounce')
    ])`);
    engine.scriptRuntime.evalScript(`
      document.getElementById('overscroll-inner').scrollTop = 999;
      document.getElementById('overscroll-outer').scrollTop = 0;
    `);
    engine.flushLayout(); engine.paint();
    const innerBox = inner._primaryBox, outerBox = outer._primaryBox;
    const maxInner = Math.max(0, innerBox.scroll.contentH - innerBox.contentH);
    engine.scrollAt(520, 165, 0, 25);
    const contained = [innerBox.scroll.y, outerBox.scroll.y];
    engine.scriptRuntime.evalScript("document.getElementById('overscroll-inner').style.overscrollBehaviorY = 'auto'");
    engine.flushLayout();
    engine.scrollAt(520, 165, 0, 25);
    const chained = [inner._primaryBox.scroll.y, outer._primaryBox.scroll.y];
    const computed = [inner._computedStyle.get('overscroll-behavior-y'), outer._computedStyle.get('overscroll-behavior-y')];
    outer.remove(); engine.flushLayout(); engine.paint();
    return { support, maxInner, contained, chained, computed };
  });
  check('overscroll-behavior contiene el encadenamiento y auto lo pasa al scroller externo',
    result.support === '[true,true,false]' && result.contained[0] === result.maxInner && result.contained[1] === 0 &&
      result.chained[0] === result.maxInner && result.chained[1] > 0 &&
      JSON.stringify(result.computed) === JSON.stringify(['auto','auto']), JSON.stringify(result));
}

// --- scrollbar-width and scrollbar-color ------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const makeScroller = (left, style) => {
      const scroller = engine.document.createElement('div');
      scroller.setAttribute('style', `position:fixed;left:${left}px;top:650px;width:100px;height:80px;` +
        `overflow-y:scroll;z-index:2147483647;background:#ffff00;${style}`);
      const content = engine.document.createElement('div');
      content.setAttribute('style', 'width:100%;height:240px;background:#ffff00');
      scroller.appendChild(content); engine.document.body.appendChild(scroller);
      return scroller;
    };
    const custom = makeScroller(100, 'scrollbar-width:thin;scrollbar-color:#ff0000 #0000ff');
    const hidden = makeScroller(300, 'scrollbar-width:none');
    const automatic = makeScroller(500, 'scrollbar-width:auto');
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const pixel = (x, y) => Array.from(engine.ctx2d.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('scrollbar-width','auto'), CSS.supports('scrollbar-width','thin'),
      CSS.supports('scrollbar-width','none'), CSS.supports('scrollbar-width','wide'),
      CSS.supports('scrollbar-color','red blue'), CSS.supports('scrollbar-color','auto'),
      CSS.supports('scrollbar-color','red'), CSS.supports('scrollbar-color','red blue green')
    ])`);
    const samples = {
      customThumb: pixel(194, 660), customTrack: pixel(194, 700),
      hidden: pixel(394, 660), automaticThumb: pixel(592, 660),
    };
    const computed = [custom, hidden, automatic].map(element => [
      element._computedStyle.get('scrollbar-width'), element._computedStyle.get('scrollbar-color'),
    ]);
    [custom, hidden, automatic].forEach(element => element.remove());
    engine.flushLayout(); engine.paint();
    return { support, samples, computed };
  });
  const { customThumb, customTrack, hidden, automaticThumb } = result.samples;
  check('scrollbar-width y scrollbar-color cambian el pintado y validan sus gramáticas',
    result.support === '[true,true,true,false,true,true,false,false]' &&
      customThumb[0] > 230 && customThumb[1] < 40 && customThumb[2] < 40 &&
      customTrack[2] > 220 && customTrack[0] < 40 && customTrack[1] < 40 &&
      hidden[0] > 220 && hidden[1] > 220 && hidden[2] < 40 &&
      automaticThumb[0] < 245 && automaticThumb[1] < 245 &&
      Math.abs(automaticThumb[0] - automaticThumb[1]) < 3 && automaticThumb[2] < 60 &&
      result.computed[0][0] === 'thin' && result.computed[1][0] === 'none' && result.computed[2][0] === 'auto',
    JSON.stringify(result));
}

// --- image-rendering --------------------------------------------------------
{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = 3; sourceCanvas.height = 1;
    const sourceContext = sourceCanvas.getContext('2d');
    const sourcePixels = sourceContext.createImageData(3, 1);
    sourcePixels.data.set([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
    sourceContext.putImageData(sourcePixels, 0, 0);
    const source = new Image();
    const loaded = new Promise((resolve, reject) => { source.onload = resolve; source.onerror = reject; });
    source.src = sourceCanvas.toDataURL('image/png');
    await loaded;
    const image = engine.document.createElement('img');
    image._loadedImage = source;
    image.setAttribute('style', 'position:fixed;left:20px;top:260px;width:80px;height:20px;image-rendering:smooth;z-index:2147483647');
    engine.document.body.appendChild(image);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('image-rendering','auto'), CSS.supports('image-rendering','smooth'),
      CSS.supports('image-rendering','high-quality'), CSS.supports('image-rendering','crisp-edges'),
      CSS.supports('image-rendering','pixelated'), CSS.supports('image-rendering','nearest-neighbor')
    ])`);
    const strip = left => {
      const data = engine.ctx2d.getImageData(Math.round(left * dpr), Math.round(270 * dpr), Math.round(80 * dpr), 1).data;
      return Array.from({ length: data.length / 4 }, (_, index) => data[index * 4]);
    };
    const smooth = strip(20);
    image.setAttribute('style', 'position:fixed;left:20px;top:260px;width:80px;height:20px;image-rendering:pixelated;z-index:2147483647');
    engine.flushLayout(); engine.paint();
    const pixelated = strip(20);
    const inherited = engine.document.createElement('div');
    const parent = engine.document.createElement('div');
    parent.setAttribute('style', 'image-rendering:smooth'); parent.appendChild(inherited);
    engine.document.body.appendChild(parent);
    engine.flushLayout();
    const computed = [image._computedStyle.get('image-rendering'), inherited._computedStyle.get('image-rendering')];
    const changedPixels = smooth.filter((value, index) => Math.abs(value - pixelated[index]) > 2).length;
    image.remove(); parent.remove(); engine.flushLayout(); engine.paint();
    return { support, changedPixels, computed };
  });
  check('image-rendering acepta los valores estándar, hereda y altera el escalado de imágenes',
    result.support === '[true,true,true,true,true,false]' &&
      result.changedPixels > 0 && JSON.stringify(result.computed) === JSON.stringify(['pixelated', 'smooth']),
    JSON.stringify(result));
}

// --- font-kerning ------------------------------------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const makeText = (left, kerning) => {
      const element = engine.document.createElement('div');
      element.setAttribute('style', `position:fixed;left:${left}px;top:360px;width:280px;height:70px;` +
        `font-family:Arial;font-size:48px;font-weight:400;line-height:58px;white-space:nowrap;` +
        `font-kerning:${kerning};color:#111;z-index:2147483647`);
      element.appendChild(engine.document.createTextNode('AVATAR'));
      engine.document.body.appendChild(element);
      return element;
    };
    const automatic = makeText(60, 'auto');
    const disabled = makeText(420, 'none');
    const inheritedParent = engine.document.createElement('div');
    inheritedParent.setAttribute('style', 'position:fixed;left:0;top:0;font-kerning:none');
    const inheritedChild = engine.document.createElement('span');
    inheritedParent.appendChild(inheritedChild); engine.document.body.appendChild(inheritedParent);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const capture = left => engine.ctx2d.getImageData(
      Math.round(left * dpr), Math.round(360 * dpr), Math.round(280 * dpr), Math.round(70 * dpr),
    ).data;
    const autoPixels = capture(60), nonePixels = capture(420);
    let diffPixels = 0;
    for (let i = 0; i < autoPixels.length; i += 4) {
      if (autoPixels[i] !== nonePixels[i] || autoPixels[i + 1] !== nonePixels[i + 1] || autoPixels[i + 2] !== nonePixels[i + 2]) diffPixels++;
    }
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('font-kerning','auto'), CSS.supports('font-kerning','normal'),
      CSS.supports('font-kerning','none'), CSS.supports('font-kerning','loose')
    ])`);
    const widths = [automatic, disabled].map(element => element._primaryBox.fragments[0]?.width ?? 0);
    const inherited = inheritedChild._computedStyle.get('font-kerning');
    [automatic, disabled, inheritedParent].forEach(element => element.remove());
    engine.flushLayout(); engine.paint();
    return { support, widths, inherited, diffPixels };
  });
  check('font-kerning cambia medición y píxeles, y hereda auto/normal/none',
    result.support === '[true,true,true,false]' && result.widths[1] > result.widths[0] + 5 &&
      result.inherited === 'none' && result.diffPixels > 0,
    JSON.stringify(result));
}

// --- CSS font variants routed through Canvas -------------------------------
{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const makeText = (left, variant) => {
      const element = engine.document.createElement('div');
      element.setAttribute('style', `position:fixed;left:${left}px;top:470px;width:280px;height:70px;` +
        `font-family:Arial;font-size:48px;font-weight:400;line-height:58px;white-space:nowrap;` +
        `${variant};color:#111;z-index:2147483647`);
      element.appendChild(engine.document.createTextNode('Hello hello'));
      engine.document.body.appendChild(element);
      return element;
    };
    const normal = makeText(70, 'font-variant-caps:normal;font-stretch:normal;text-rendering:auto');
    const smallCaps = makeText(430, 'font-variant-caps:all-small-caps;font-stretch:125%;text-rendering:optimizeLegibility');
    const inheritedParent = engine.document.createElement('div');
    inheritedParent.setAttribute('style', 'position:fixed;left:0;top:0;font-stretch:condensed;font-variant-caps:small-caps;text-rendering:geometricPrecision');
    const inheritedChild = engine.document.createElement('span');
    inheritedParent.appendChild(inheritedChild); engine.document.body.appendChild(inheritedParent);
    const shorthand = engine.document.createElement('div');
    shorthand.setAttribute('style', 'font-stretch:expanded;font-variant-caps:all-small-caps;font:condensed 400 16px Arial');
    engine.document.body.appendChild(shorthand);
    engine.flushLayout(); engine.paint();
    const dpr = engine.dpr ?? 1;
    const capture = left => engine.ctx2d.getImageData(
      Math.round(left * dpr), Math.round(470 * dpr), Math.round(280 * dpr), Math.round(70 * dpr),
    ).data;
    const normalPixels = capture(70), capsPixels = capture(430);
    let diffPixels = 0;
    for (let i = 0; i < normalPixels.length; i += 4) {
      if (normalPixels[i] !== capsPixels[i] || normalPixels[i + 1] !== capsPixels[i + 1] || normalPixels[i + 2] !== capsPixels[i + 2]) diffPixels++;
    }
    const support = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('font-stretch','normal'), CSS.supports('font-stretch','50%'),
      CSS.supports('font-stretch','125%'), CSS.supports('font-stretch','201%'),
      CSS.supports('font-variant-caps','all-small-caps'), CSS.supports('font-variant-caps','titling-caps'),
      CSS.supports('font-variant-caps','bogus'), CSS.supports('text-rendering','optimizeLegibility'),
      CSS.supports('text-rendering','geometricPrecision'), CSS.supports('text-rendering','bogus')
    ])`);
    const widths = [normal, smallCaps].map(element => element._primaryBox.fragments[0]?.width ?? 0);
    const inherited = [
      inheritedChild._computedStyle.get('font-stretch'),
      inheritedChild._computedStyle.get('font-variant-caps'),
      inheritedChild._computedStyle.get('text-rendering'),
    ];
    const reset = [shorthand._computedStyle.get('font-stretch'), shorthand._computedStyle.get('font-variant-caps')];
    [normal, smallCaps, inheritedParent, shorthand].forEach(element => element.remove());
    engine.flushLayout(); engine.paint();
    return { support, widths, inherited, reset, diffPixels };
  });
  check('font-stretch, font-variant-caps y text-rendering llegan a Canvas, heredan y se validan',
    result.support === '[true,true,true,false,true,true,false,true,true,false]' &&
      Math.abs(result.widths[0] - result.widths[1]) > 1 && result.diffPixels > 0 &&
      JSON.stringify(result.inherited) === JSON.stringify(['condensed', 'small-caps', 'geometricPrecision']) &&
      JSON.stringify(result.reset) === JSON.stringify(['condensed', 'normal']),
    JSON.stringify(result));
}

{
  const result = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const importedCss = '@layer imported { .imported-only { color: rgb(255, 0, 0); background-color: rgb(0, 128, 0); } .layer-probe { color: rgb(0, 0, 255); } } @media (min-width: 800px) { @keyframes imported-motion { to { opacity: .75; } } }';
    const importedUrl = `data:text/css,${encodeURIComponent(importedCss)}`;
    const linkedCss = `@layer early; @import url("${importedUrl}") layer(theme) supports(display: grid) screen and (min-width: 800px); @layer early { .layer-probe { color: rgb(255, 0, 0); } } .imported-only { color: rgb(0, 0, 255); } .order-before { color: rgb(0, 128, 0); } .order-after { color: rgb(0, 128, 0); }`;
    const linkedUrl = `data:text/css,${encodeURIComponent(linkedCss)}`;
    const html = `<!doctype html><html><head>
      <style>.order-before { color: rgb(255, 0, 0); } .order-after { color: rgb(255, 0, 0); }</style>
      <link rel="stylesheet" href="${linkedUrl}">
      <style>@import "wiki.css"; .order-after { color: rgb(255, 0, 0); }</style>
      </head><body><div class="imported-only"></div><div class="layer-probe"></div><div class="order-before"></div><div class="order-after"></div></body></html>`;
    await engine.loadDocument(html, `${location.origin}/target-sites/wiki.html`);
    const read = selector => engine.document.querySelector(selector)?._computedStyle?.get('color') ?? '';
    const unsupportedImportModifiers = window.__auroraParseCSS(
      '@import "conditional.css" supports(display: bogus);',
    ).rules.length;
    const anonymousImportLayer = window.__auroraParseCSS('@import "anonymous.css" layer;')
      .rules[0]?.layerName?.startsWith('__anonymous_import_') ?? false;
    const misplacedImports = window.__auroraParseCSS(
      '@media screen { @import "nested.css"; } @import "late.css";',
    ).rules.length;
    return {
      imported: read('.imported-only'),
      background: engine.document.querySelector('.imported-only')?._computedStyle?.get('background-color') ?? '',
      layerOrderColor: read('.layer-probe'),
      layerOrder: engine.styleSheets[1]?.layerOrder ?? [],
      before: read('.order-before'),
      after: read('.order-after'),
      bodyColor: engine.document.body?._computedStyle?.get('color') ?? '',
      sheetCount: engine.styleSheets.length,
      importedKeyframe: engine.animationEngine.keyframesLookup.has('imported-motion'),
      importRulesRemaining: engine.styleSheets.some(sheet => sheet.rules.some(rule => 'type' in rule && rule.type === 'import')),
      unsupportedImportModifiers,
      anonymousImportLayer,
      misplacedImports,
    };
  });
  check('@import anidado respeta la cascada de la hoja y el orden DOM entre link y style',
    result.imported === 'rgb(0, 0, 255)' && result.background === 'rgb(0, 128, 0)' &&
      result.layerOrderColor === 'rgb(0, 0, 255)' &&
      JSON.stringify(result.layerOrder) === '["early","theme","theme.imported"]' &&
      result.before === 'rgb(0, 128, 0)' && result.after === 'rgb(255, 0, 0)' &&
      result.bodyColor === 'rgb(32, 33, 34)' && result.sheetCount === 3 &&
      result.importedKeyframe && !result.importRulesRemaining && result.unsupportedImportModifiers === 0 &&
      result.anonymousImportLayer && result.misplacedImports === 0,
    JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const sheetUrl = `${location.origin}/styles/imported/theme.css`;
    const sheet = window.__auroraParseCSS(`
      @media (min-width: 1000px) {
        @keyframes screen-motion { to { opacity: .5; } }
        @font-face { font-family: "Conditional Probe"; src: url("fonts/probe.woff2"); }
        @property --screen-length { syntax: "<length>"; inherits: false; initial-value: 1px; }
      }
      @media print {
        @keyframes print-motion { to { opacity: .25; } }
        @font-face { font-family: "Print Probe"; src: url("fonts/print.woff2"); }
      }
    `, sheetUrl);
    const face = sheet.rules.find(rule => 'family' in rule);
    const printFace = sheet.rules.find(rule => 'family' in rule && rule.family === 'Print Probe');
    const property = sheet.rules.find(rule => 'type' in rule && rule.type === 'property');
    const runtimeSheet = { ...sheet, rules: sheet.rules.filter(rule => !('family' in rule)) };
    const originalWidth = engine.viewport.width;
    engine.viewport.width = 1200;
    engine.styleSheets.push(runtimeSheet);
    engine.invalidate('style'); engine.computeAllStyles();
    const screenKeyframe = engine.animationEngine.keyframesLookup.has('screen-motion');
    const printKeyframe = engine.animationEngine.keyframesLookup.has('print-motion');
    const screenProperty = engine.styleEngine.registeredProperties.has('--screen-length');
    engine.viewport.width = 500;
    engine.invalidate('style'); engine.computeAllStyles();
    const narrowKeyframe = engine.animationEngine.keyframesLookup.has('screen-motion');
    const narrowProperty = engine.styleEngine.registeredProperties.has('--screen-length');
    engine.viewport.width = originalWidth;
    engine.styleSheets.pop(); engine.invalidate('style'); engine.computeAllStyles();
    return {
      ruleTypes: sheet.rules.map(rule => 'family' in rule ? 'font-face' : 'frames' in rule ? 'keyframes' : rule.type),
      faceMedia: face?.media?.kind,
      printFaceMedia: printFace?.media?.kind,
      fontBase: face?.sourceBaseUrl,
      propertyMedia: property?.media?.kind,
      screenKeyframe, printKeyframe, screenProperty, narrowKeyframe, narrowProperty,
    };
  });
  check('@media conserva y activa font-face, keyframes y property con su condición y base CSS',
    JSON.stringify(result.ruleTypes) === '["keyframes","font-face","property","keyframes","font-face"]' &&
      result.faceMedia === 'feature' && result.printFaceMedia === 'mediaType' &&
      typeof result.fontBase === 'string' && result.fontBase.endsWith('/styles/imported/theme.css') && result.propertyMedia === 'feature' &&
      result.screenKeyframe && !result.printKeyframe && result.screenProperty &&
      !result.narrowKeyframe && !result.narrowProperty, JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const probe = engine.document.createElement('div');
    probe.id = 'media-range-probe'; engine.document.body.appendChild(probe);
    const sheet = window.__auroraParseCSS(`
      @media (width >= 1200px) { #media-range-probe { color: red; } }
      @media (400px < width <= 900px) { #media-range-probe { background-color: green; } }
      @media ((width < 500px) or (width > 1300px)) {
        #media-range-probe { border-top: 2px solid blue; }
      }
      @media (aspect-ratio >= 8/5) { #media-range-probe { opacity: .5; } }
    `);
    const originalWidth = engine.viewport.width;
    engine.styleSheets.push(sheet);
    engine.viewport.width = 1440;
    engine.invalidate('style'); engine.computeAllStyles();
    const wide = ['color', 'background-color', 'border-top-color', 'opacity']
      .map(property => probe._computedStyle.get(property));
    engine.viewport.width = 600;
    engine.invalidate('style'); engine.computeAllStyles();
    const narrow = ['color', 'background-color', 'border-top-color', 'opacity']
      .map(property => probe._computedStyle.get(property));
    const matchMedia = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      matchMedia('(width >= 1200px)').matches,
      matchMedia('(400px < width <= 900px)').matches,
      matchMedia('((width < 500px) or (width > 1300px))').matches
    ])`));
    engine.viewport.width = originalWidth;
    engine.styleSheets.pop(); probe.remove();
    engine.invalidate('style'); engine.computeAllStyles();
    return { wide, narrow, matchMedia };
  });
  check('Media Queries 4 evalúa rangos, comparaciones encadenadas y or también en matchMedia',
    result.wide[0] === 'rgb(255, 0, 0)' && result.wide[1] !== 'rgb(0, 128, 0)' &&
      result.wide[2] === 'rgb(0, 0, 255)' && Number(result.wide[3]) === 0.5 &&
      result.narrow[0] !== 'rgb(255, 0, 0)' && result.narrow[1] === 'rgb(0, 128, 0)' &&
      result.narrow[2] !== 'rgb(0, 0, 255)' && Number(result.narrow[3]) === 1 &&
      JSON.stringify(result.matchMedia) === '[false,true,false]', JSON.stringify(result));
}

{
  const result = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const { width, height } = engine.viewport;
    engine.setViewport(600, height);
    engine.scriptRuntime.evalScript(`
      globalThis.__mql = matchMedia('(min-width: 700px)');
      globalThis.__mqlEvents = [];
      globalThis.__mqlLegacyEvents = [];
      globalThis.__mqlOnchangeEvents = [];
      globalThis.__mqlObjectEvents = [];
      globalThis.__mqlOnceCount = 0;
      globalThis.__mqlHandler = event => __mqlEvents.push([
        event.matches, event.media, event.type,
        event.target === __mql, event.currentTarget === __mql,
        event instanceof Event, event instanceof MediaQueryListEvent, event.isTrusted
      ]);
      globalThis.__mqlLegacyHandler = event => __mqlLegacyEvents.push(event.matches);
      globalThis.__mqlObjectListener = {
        handleEvent(event) { __mqlObjectEvents.push([this === __mqlObjectListener, event.matches]); }
      };
      __mql.addEventListener('change', __mqlHandler);
      __mql.addEventListener('change', __mqlHandler);
      __mql.addEventListener('change', () => __mqlOnceCount++, { once: true });
      __mql.addEventListener('change', __mqlObjectListener);
      __mql.addListener(__mqlLegacyHandler);
      __mql.onchange = event => __mqlOnchangeEvents.push(event.matches);
    `);
    const initial = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([__mql.matches, __mql.media])`));
    engine.setViewport(800, height);
    engine.setViewport(850, height);
    engine.setViewport(600, height);
    const transitions = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify({
      modern: __mqlEvents,
      legacy: __mqlLegacyEvents,
      onchange: __mqlOnchangeEvents,
      objectListener: __mqlObjectEvents,
      onceCount: __mqlOnceCount,
      currentMatches: __mql.matches
    })`));
    const manualDispatch = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
      globalThis.__mqlManualEvents = [];
      globalThis.__mqlManualHandler = event => {
        __mqlManualEvents.push([event.type, event.target === __mql, event.currentTarget === __mql,
          event.eventPhase, event.isTrusted]);
        event.preventDefault();
      };
      __mql.addEventListener('manual', __mqlManualHandler);
      globalThis.__mqlManualEvent = new Event('manual', { cancelable: true });
      const allowed = __mql.dispatchEvent(__mqlManualEvent);
      return JSON.stringify({
        allowed, events: __mqlManualEvents, defaultPrevented: __mqlManualEvent.defaultPrevented,
        target: __mqlManualEvent.target === __mql, currentTarget: __mqlManualEvent.currentTarget,
        eventPhase: __mqlManualEvent.eventPhase
      });
    })()`));
    engine.scriptRuntime.evalScript(`
      __mql.removeEventListener('change', __mqlHandler);
      __mql.removeEventListener('change', __mqlObjectListener);
      __mql.removeListener(__mqlLegacyHandler);
      __mql.removeEventListener('manual', __mqlManualHandler);
      __mql.onchange = null;
    `);
    engine.setViewport(800, height);
    const afterRemoval = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      __mqlEvents.length, __mqlLegacyEvents.length, __mqlOnchangeEvents.length
    ])`));
    engine.scriptRuntime.evalScript(`delete globalThis.__mql; delete globalThis.__mqlEvents;
      delete globalThis.__mqlLegacyEvents; delete globalThis.__mqlOnchangeEvents;
      delete globalThis.__mqlObjectEvents; delete globalThis.__mqlObjectListener;
      delete globalThis.__mqlOnceCount; delete globalThis.__mqlHandler;
      delete globalThis.__mqlLegacyHandler; delete globalThis.__mqlManualEvents;
      delete globalThis.__mqlManualHandler; delete globalThis.__mqlManualEvent;`);
    engine.setViewport(width, height);
    return { initial, transitions, manualDispatch, afterRemoval };
  });
  check('matchMedia mantiene matches vivo y dispara change, onchange y aliases al cambiar el viewport',
    result.initial[0] === false && result.initial[1] === '(min-width: 700px)' &&
      JSON.stringify(result.transitions.modern) === JSON.stringify([
        [true, '(min-width: 700px)', 'change', true, true, true, true, true],
        [false, '(min-width: 700px)', 'change', true, true, true, true, true],
      ]) && JSON.stringify(result.transitions.legacy) === '[true,false]' &&
      JSON.stringify(result.transitions.onchange) === '[true,false]' &&
      JSON.stringify(result.transitions.objectListener) === '[[true,true],[true,false]]' &&
      result.transitions.onceCount === 1 && result.transitions.currentMatches === false &&
      JSON.stringify(result.manualDispatch) === JSON.stringify({
        allowed: false, events: [['manual', true, true, 2, false]], defaultPrevented: true,
        target: true, currentTarget: null, eventPhase: 0
      }) &&
      JSON.stringify(result.afterRemoval) === '[2,2,2]', JSON.stringify(result));
}

const closeAfterDispose = await page.evaluate(async () => {
  const engine = window.__ENGINE__;
  const dialog = engine.document.createElement('dialog');
  dialog.id = 'close-dispose-probe';
  engine.document.body.appendChild(dialog);
  let closeEvents = 0;
  dialog.addEventListener('close', () => { closeEvents++; });
  const timersBefore = new Set(engine.timers.keys());
  engine.scriptRuntime.evalScript(`
    (() => {
      const dialog = document.getElementById('close-dispose-probe');
      dialog.show();
      dialog.close();
    })();
  `);
  const closeTimers = [...engine.timers.keys()].filter(id => !timersBefore.has(id));
  engine.scriptRuntime.dispose();
  const timersCancelled = closeTimers.length > 0 && closeTimers.every(id => !engine.timers.has(id));
  await new Promise(resolve => setTimeout(resolve, 0));
  return { timersCancelled, closeEvents };
});
check('dialog close cancela su tarea cuando se dispone el runtime de documento',
  closeAfterDispose.timersCancelled && closeAfterDispose.closeEvents === 0, JSON.stringify(closeAfterDispose));

// --- Resumen --------------------------------------------------------------
const passed = results.filter((r) => r.ok).length;
console.log(`\nFUNCIONES PORTADAS: ${passed}/${results.length} pasan`);
if (errors.length) console.log('errores de página:', errors.slice(0, 3).join(' | '));
writeFileSync('tests/feature-results.json', JSON.stringify({
  fecha: new Date().toISOString(),
  total: results.length,
  passed,
  casos: results,
  erroresPagina: errors,
}, null, 2));

await browser.close();
process.exit(passed === results.length ? 0 : 1);
