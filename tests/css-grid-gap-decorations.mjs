import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 390, height: 530 };
const items = '<div class="item"></div>'.repeat(4);
const markup = `<!doctype html><style>
  body { margin: 0 }
  .grid { position: absolute; display: grid; grid-template: repeat(2, 50px) / repeat(2, 50px);
    width: 110px; height: 110px; grid-gap: 10px; row-rule: 10px solid green; column-rule: 10px solid pink }
  .item { background: skyblue }
  #plain { rule-overlap: column-over-row }
  #horizontal-spanner { left: 130px }
  #vertical-spanner { left: 260px }
  #vertical-writing { top: 130px; writing-mode: vertical-rl; direction: rtl }
  #intersection { left: 130px; top: 130px; rule-break: intersection; rule-break: invalid }
  #continuous { left: 260px; top: 130px; column-rule-break: none }
  #pattern { top: 260px; width: 230px; grid-template-columns: repeat(4, 50px);
    column-rule: repeat(calc(2 - 1), 2px solid red, 6px solid blue); column-rule: red, invalid;
    column-rule-style: none, solid, solid; column-rule-style: solid, }
  #collapsed { left: 270px; top: 260px; width: 100px; height: 140px;
    grid-template: repeat(auto-fit, 20px) / 100px; row-rule-color: red, blue }
  #around, #between { top: 410px }
  #around { rule-visibility-items: around; rule-visibility-items: invalid }
  #between { left: 130px; rule-visibility-items: between }
</style>
<div class="grid" id="plain">${items}</div>
<div class="grid" id="horizontal-spanner"><div id="cover" style="grid-column: span 2"></div><div class="item"></div><div class="item"></div></div>
<div class="grid" id="vertical-spanner"><div style="grid-row: span 2"></div><div class="item"></div><div class="item"></div></div>
<div class="grid" id="vertical-writing">${items}</div>
<div class="grid" id="intersection">${items}</div>
<div class="grid" id="continuous"><div style="grid-column: span 2"></div><div class="item"></div><div class="item"></div></div>
<div class="grid" id="pattern">${items}</div>
<div class="grid" id="collapsed"><div class="item" style="grid-row:1"></div>
<div class="item" style="grid-row:4"></div></div>
<div class="grid" id="around"><div class="item"></div></div>
<div class="grid" id="between"><div class="item"></div><div class="item"></div></div>`;

const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport });
  const doc = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
  await page.goto(`${base}/?doc=${encodeURIComponent(doc)}&vw=${viewport.width}&vh=${viewport.height}`);
  await page.waitForFunction(() => window.__ENGINE__?.ready === true);
  await page.evaluate(() => window.__ENGINE__.ensureScriptRuntime());
  const { image, hit, geometry, rules, aliases } = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.paint();
    return {
      image: engine.canvas.toDataURL().split(',')[1],
      hit: engine.scriptRuntime.evalScript('document.elementFromPoint(185, 20).id'),
      geometry: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify((() => {
        const rect = document.getElementById('cover').getBoundingClientRect();
        return [rect.x, rect.y, rect.width, rect.height];
      })())`)),
      rules: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify((() => {
        const style = getComputedStyle(document.getElementById('pattern'));
        return ['column-rule-width', 'column-rule-style', 'column-rule-color'].map(name => style.getPropertyValue(name));
      })())`)),
      aliases: JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify((() => {
        const style = document.createElement('div').style;
        style.cssText = 'grid-gap: 7px 12px !important; row-gap: 99px';
        style.gridColumnGap = '12px';
        const computed = getComputedStyle(document.getElementById('plain'));
        return [CSS.supports('grid-gap', 'calc(3px + 7px) normal'), CSS.supports('grid-row-gap', '10px 20px'),
          style.getPropertyValue('grid-row-gap'), style.getPropertyPriority('row-gap'), style.columnGap,
          style.getPropertyValue('grid-gap'), computed.gap, computed.getPropertyValue('grid-gap'),
          getComputedStyle(document.getElementById('around')).ruleVisibilityItems,
          CSS.supports('rule-visibility-items', 'all'), CSS.supports('rule-visibility-items', 'all around')];
      })())`)),
    };
  });
  const png = PNG.sync.read(Buffer.from(image, 'base64'));
  const colors = {
    blue: [135, 206, 235], white: [255, 255, 255], pink: [255, 192, 203], green: [0, 128, 0],
    ruleBlue: [0, 0, 255], red: [255, 0, 0],
  };
  const samples = [
    [20, 20, 'blue'], [55, 20, 'pink'], [20, 55, 'green'], [55, 55, 'pink'],
    [185, 20, 'white'], [185, 90, 'pink'], [150, 55, 'green'],
    [280, 55, 'white'], [315, 55, 'pink'], [350, 55, 'green'],
    [55, 150, 'green'], [20, 185, 'pink'], [55, 185, 'green'],
    [185, 150, 'pink'], [150, 185, 'green'], [185, 185, 'white'], [315, 150, 'pink'],
    [55, 280, 'white'], [113, 280, 'ruleBlue'], [174, 280, 'red'], [173, 280, 'white'],
    [290, 285, 'red'], [290, 295, 'blue'],
    [55, 430, 'pink'], [55, 500, 'white'], [20, 465, 'green'], [90, 465, 'white'],
    [185, 430, 'pink'], [185, 500, 'white'], [150, 465, 'white'], [220, 465, 'white'],
  ];
  const failures = samples.flatMap(([x, y, color]) => {
    const start = 4 * (y * png.width + x);
    const actual = Array.from(png.data.subarray(start, start + 3));
    return actual.every((channel, index) => channel === colors[color][index]) ? [] : [{ x, y, color, actual }];
  });
  if (failures.length) {
    console.error(JSON.stringify(failures));
    process.exitCode = 1;
  }
  if (hit !== 'cover' || geometry.join(',') !== '130,0,110,50') {
    console.error(JSON.stringify({ hit, geometry }));
    process.exitCode = 1;
  }
  if (rules.join('|') !== 'repeat(1, 2px, 6px)|none, solid, solid|repeat(1, rgb(255, 0, 0), rgb(0, 0, 255))') {
    console.error(JSON.stringify({ rules }));
    process.exitCode = 1;
  }
  if (aliases.join('|') !== 'true|false|7px|important|12px||10px|10px|around|true|false') {
    console.error(JSON.stringify({ aliases }));
    process.exitCode = 1;
  }
  console.log(`${samples.length - failures.length}/${samples.length} grid gap pixel samples match`);
} finally {
  await browser.close();
}
