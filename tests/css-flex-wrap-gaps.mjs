import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 500, height: 500 };
const markup = `<!doctype html><style>
  * { box-sizing: border-box }
  body { margin: 0 }
  .row { display: flex; flex-wrap: wrap; align-content: start; width: 100px }
  .item { flex: none; width: 60px; height: 20px }
  .absolute-gap { row-gap: 14px }
  .containing-block { height: 120px }
  .cyclic-gap { row-gap: calc(7px + 10%); }
  .definite-gap { height: 80px; row-gap: 10% }
  .reverse { direction: rtl; flex-wrap: wrap-reverse }
  .column { display: flex; flex-direction: column; align-items: start; row-gap: 12px; width: 100px }
  .tail { width: 10px; height: 10px }
  .distributed { row-gap: 10px; height: 110px }
  .space-around { align-content: space-around }
  .space-evenly { align-content: space-evenly }
  .normal { align-content: normal }
  .normal .item { height: auto; min-height: 20px }
</style>
<div class="row absolute-gap" id="absolute-gap"><div class="item"></div><div class="item"></div></div>
<div class="containing-block"><div class="row cyclic-gap" id="cyclic-gap"><div class="item"></div><div class="item"></div></div></div>
<div class="row definite-gap" id="definite-gap"><div class="item"></div><div class="item"></div></div>
<div class="row absolute-gap reverse" id="reverse"><div class="item"></div><div class="item"></div></div>
<div class="column" id="column"><div class="row absolute-gap"><div class="item"></div><div class="item"></div></div><div class="tail"></div></div>
<div class="row distributed space-around" id="around"><div class="item"></div><div class="item"></div></div>
<div class="row distributed space-evenly reverse" id="evenly"><div class="item"></div><div class="item"></div></div>
<div class="row distributed normal" id="normal"><div class="item"></div><div class="item"></div></div>
<div class="containing-block"><div class="row absolute-gap space-around" id="auto-around"><div class="item"></div><div class="item"></div></div></div>`;

function measure() {
  return ['absolute-gap', 'cyclic-gap', 'definite-gap', 'reverse', 'column', 'around', 'evenly', 'normal', 'auto-around'].map(id => {
    const container = document.getElementById(id);
    const bounds = container.getBoundingClientRect();
    const rectangles = [container, ...container.children].map(element => {
      const rect = element.getBoundingClientRect();
      return [rect.x - bounds.x, rect.y - bounds.y, rect.width, rect.height];
    });
    return { id, rectangles };
  });
}

const browser = await pw.chromium.launch();
try {
  const native = await browser.newPage({ viewport });
  await native.goto('about:blank');
  await native.evaluate(markup => { document.open(); document.write(markup); document.close(); }, markup);
  const expected = await native.evaluate(measure);

  const page = await browser.newPage({ viewport });
  const doc = 'data:text/html;charset=utf-8,' + encodeURIComponent(markup);
  await page.goto(`${base}/?doc=${encodeURIComponent(doc)}&vw=${viewport.width}&vh=${viewport.height}`);
  await page.waitForFunction(() => window.__ENGINE__?.ready === true);
  // The owned test explicitly admits its lazy guest runtime before CSSOM/geometry evaluation.
  await page.evaluate(async () => { if (!await window.__ENGINE__.ensureScriptRuntime()) throw new Error('Owned test JS runtime unavailable'); });
  const actual = await page.evaluate(source => JSON.parse(
    window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify((${source})())`)
  ), measure.toString());

  const differences = actual.flatMap(({ id, rectangles }, i) =>
    rectangles.some((rectangle, j) =>
      rectangle.some((value, k) => Math.abs(value - expected[i].rectangles[j][k]) > 0.1)
    ) ? [{ id, actual: rectangles, expected: expected[i].rectangles }] : []);
  if (differences.length) {
    console.error(JSON.stringify(differences, null, 2));
    process.exitCode = 1;
  }
  console.log(`${actual.length - differences.length}/${actual.length} wrapping Flexbox gap cases match Chromium`);
} finally {
  await browser.close();
}
