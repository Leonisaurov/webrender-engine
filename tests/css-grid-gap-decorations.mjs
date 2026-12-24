import { PNG } from 'pngjs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 390, height: 260 };
const items = '<div class="item"></div>'.repeat(4);
const markup = `<!doctype html><style>
  body { margin: 0 }
  .grid { position: absolute; display: grid; grid-template: repeat(2, 50px) / repeat(2, 50px);
    width: 110px; height: 110px; gap: 10px; row-rule: 10px solid green; column-rule: 10px solid pink }
  .item { background: skyblue }
  #plain { rule-overlap: column-over-row }
  #horizontal-spanner { left: 130px }
  #vertical-spanner { left: 260px }
  #vertical-writing { top: 130px; writing-mode: vertical-rl; direction: rtl }
  #intersection { left: 130px; top: 130px; rule-break: intersection; rule-break: invalid }
  #continuous { left: 260px; top: 130px; column-rule-break: none }
</style>
<div class="grid" id="plain">${items}</div>
<div class="grid" id="horizontal-spanner"><div id="cover" style="grid-column: span 2"></div><div class="item"></div><div class="item"></div></div>
<div class="grid" id="vertical-spanner"><div style="grid-row: span 2"></div><div class="item"></div><div class="item"></div></div>
<div class="grid" id="vertical-writing">${items}</div>
<div class="grid" id="intersection">${items}</div>
<div class="grid" id="continuous"><div style="grid-column: span 2"></div><div class="item"></div><div class="item"></div></div>`;

const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport });
  const doc = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
  await page.goto(`${base}/?doc=${encodeURIComponent(doc)}&vw=${viewport.width}&vh=${viewport.height}`);
  await page.waitForFunction(() => window.__ENGINE__?.ready === true);
  const { image, hit, geometry } = await page.evaluate(() => {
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
    };
  });
  const png = PNG.sync.read(Buffer.from(image, 'base64'));
  const colors = {
    blue: [135, 206, 235], white: [255, 255, 255], pink: [255, 192, 203], green: [0, 128, 0],
  };
  const samples = [
    [20, 20, 'blue'], [55, 20, 'pink'], [20, 55, 'green'], [55, 55, 'pink'],
    [185, 20, 'white'], [185, 90, 'pink'], [150, 55, 'green'],
    [280, 55, 'white'], [315, 55, 'pink'], [350, 55, 'green'],
    [55, 150, 'green'], [20, 185, 'pink'], [55, 185, 'green'],
    [185, 150, 'pink'], [150, 185, 'green'], [185, 185, 'white'], [315, 150, 'pink'],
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
  console.log(`${samples.length - failures.length}/${samples.length} grid gap pixel samples match`);
} finally {
  await browser.close();
}
