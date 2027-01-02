import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 300, height: 440 };
const items = '<div class="item"></div>'.repeat(4);
const markup = `<!doctype html><style>
  html, body { margin: 0 }
  .flex { display: flex; flex-wrap: wrap; width: 110px; height: 110px; gap: 10px;
    rule: 10px solid pink; row-rule-color: green; row-rule-style: invalid }
  .item { background: skyblue; width: 50px; flex: none }
  #flex { rule-overlap: column-over-row; rule-overlap: invalid; row-rule-width: 14px }
  #scroller { position: absolute; left: 150px; top: 0; height: 80px; overflow: auto; align-content: start }
  #scroller .item { height: 50px }
  #vertical { position: absolute; left: 0; top: 125px; writing-mode: vertical-lr; direction: rtl }
  #vertical .item { height: 50px }
  #intersection { position: absolute; left: 150px; top: 125px; rule-break: intersection }
  #sequence { position: absolute; left: 0; top: 260px; width: 170px; height: 170px; direction: rtl;
    column-rule-color: red, repeat(auto, blue, green), red }
</style><div class="flex" id="flex">${items}</div>
<div class="flex" id="scroller">${items}</div><div class="flex" id="vertical">${items}</div>
<div class="flex" id="intersection">${items}</div>
<div class="flex" id="sequence">${items}${'<div class="item"></div>'.repeat(3)}</div><script>void 0</script>`;

const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport });
  const doc = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
  await page.goto(`${base}/?doc=${encodeURIComponent(doc)}&vw=${viewport.width}&vh=${viewport.height}`);
  await page.waitForFunction(() => window.__ENGINE__?.ready === true);
  // The owned test explicitly admits its lazy guest runtime before CSSOM/geometry evaluation.
  await page.evaluate(async () => { if (!await window.__ENGINE__.ensureScriptRuntime()) throw new Error('Owned test JS runtime unavailable'); });

  const { image, cssom } = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    engine.showScrollbars = false;
    engine.scriptRuntime.evalScript("document.getElementById('scroller').scrollTop = 30");
    engine.paint();
    return { image: engine.canvas.toDataURL().split(',')[1], cssom: JSON.parse(engine.scriptRuntime.evalScript(
      `JSON.stringify((() => {
        const box = document.getElementById('flex');
        const style = getComputedStyle(box);
        const declaration = document.createElement('div').style;
        declaration.cssText = 'rule-break: INTERSECTION !IMPORTANT; row-rule-break: none';
        const inline = ['rule-break', 'row-rule-break', 'column-rule-break'].map(name =>
          declaration.getPropertyValue(name));
        inline.push(declaration.getPropertyPriority('rule-break'), declaration.removeProperty('rule-break'),
          declaration.getPropertyValue('row-rule-break'));
        declaration.cssText = 'rule: repeat(auto, 5px solid red) !important; column-rule-width: 12px';
        const shorthand = [declaration.rule, declaration.columnRuleWidth, declaration.getPropertyPriority('rule')];
        declaration.setProperty('row-rule-color', 'red, blue', 'important');
        shorthand.push(declaration.rowRule, declaration.rule, declaration.columnRule);
        return {
          styles: ['row-rule-width', 'row-rule-style', 'row-rule-color'].map(name => style.getPropertyValue(name)),
          supports: [CSS.supports('row-rule', '10px solid green'), CSS.supports('row-rule-style', 'invalid'),
            CSS.supports('row-rule', '10px 5px green')],
          intersection: getComputedStyle(document.getElementById('intersection')).getPropertyValue('rule-break'),
          overlap: [style.getPropertyValue('rule-overlap'), CSS.supports('rule-overlap', 'column-over-row'),
            CSS.supports('rule-overlap', 'invalid')],
          repeat: [CSS.supports('column-rule-style', 'repeat(0, solid)'),
            CSS.supports('column-rule-style', 'repeat(auto, solid), repeat(auto, none)'),
            CSS.supports('column-rule-width', 'repeat(2, 10)'),
            CSS.supports('column-rule-color', 'repeat(1000000000, blue)'),
            getComputedStyle(document.getElementById('sequence')).getPropertyValue('column-rule-color')],
          shorthand: [style.rule, style.ruleStyle, shorthand, getComputedStyle(document.body).rule],
          inline,
          hit: document.elementFromPoint(55, 20).id,
          scrollTop: document.getElementById('scroller').scrollTop,
          geometry: Array.from(box.children).map(item => {
            const rect = item.getBoundingClientRect();
            return [rect.x, rect.y, rect.width, rect.height];
          }),
        };
      })())`
    )) };
  });
  const png = PNG.sync.read(Buffer.from(image, 'base64'));
  const sample = (x, y) => Array.from(png.data.subarray(4 * (y * png.width + x), 4 * (y * png.width + x) + 3));
  const blue = [135, 206, 235], pink = [255, 192, 203], green = [0, 128, 0];
  const pixels = [[20, 20], [55, 20], [20, 55], [55, 55], [55, 90], [55, 49],
    [170, 25], [205, 10], [205, 85], [55, 145], [20, 180], [55, 180],
    [170, 180], [205, 150], [205, 180], [115, 280], [55, 280], [115, 340], [55, 340]].map(([x, y]) => sample(x, y));
  const expectedPixels = [blue, pink, green, green, pink, pink,
    green, pink, [255, 255, 255], green, pink, green, green, pink, [255, 255, 255],
    [255, 0, 0], [0, 0, 255], green, [255, 0, 0]];
  const expectedCssom = {
    styles: ['14px', 'solid', 'rgb(0, 128, 0)'],
    supports: [true, false, false],
    intersection: 'intersection',
    overlap: ['column-over-row', true, false],
    repeat: [false, false, false, true,
      'rgb(255, 0, 0), repeat(auto, rgb(0, 0, 255), rgb(0, 128, 0)), rgb(255, 0, 0)'],
    shorthand: ['', 'solid', ['repeat(auto, 5px solid red)', 'repeat(auto, 5px)', 'important',
      '', '', 'repeat(auto, 5px solid red)'], '3px rgb(0, 0, 0)'],
    inline: ['intersection', 'intersection', 'intersection', 'important', 'intersection', ''],
    hit: 'flex',
    scrollTop: 30,
    geometry: [[0, 0, 50, 50], [60, 0, 50, 50], [0, 60, 50, 50], [60, 60, 50, 50]],
  };
  const ok = JSON.stringify({ pixels, cssom }) === JSON.stringify({ pixels: expectedPixels, cssom: expectedCssom });
  console.log(ok ? 'PASS Flexbox row and column rules paint across gaps' : JSON.stringify({ pixels, cssom }));
  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
