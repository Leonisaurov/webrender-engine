import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 420, height: 300 };
const markup = `<!doctype html><style>
  html, body { margin: 0 }
  #spacer { height: 600px }
  #first, #anchor { height: 70px }
  #anchor { background: #176c43 }
  #tail { height: 1200px }
  #css-value { overflow-anchor: NONE; overflow-anchor: somewhere }
  #resolved { --setting: somewhere; overflow-anchor: var(--setting) }
</style><div id="spacer"></div><div id="first"></div><section id="anchor">Reading position</section><div id="tail"></div>
<div id="css-value"></div><div id="inline-value" style="overflow-anchor:none;overflow-anchor:somewhere"></div><div id="resolved"></div>`;
const cases = ['insert-before', 'remove-before', 'root-opt-out', 'excluded-sibling', 'suppress-margin-change', 'at-origin'];
const nestedMarkup = `<!doctype html><style>
  html, body { margin: 0 }
  #above { height: 20px }
  #port { overflow: auto; width: 300px; height: 180px; border: 2px solid; padding: 5px }
  #spacer { height: 450px }
  #anchor { height: 90px; background: #176c43 }
  #tail { height: 900px }
</style><div id="above"></div><div id="port"><div id="spacer"></div><section id="anchor">Reading position</section><div id="tail"></div></div>`;
const nestedCases = ['resize-content', 'outside-opt-out', 'inside-opt-out', 'only-move-scrollport', 'move-and-resize'];

function exercise(test) {
  const root = document.documentElement;
  const anchor = document.getElementById('anchor');
  const first = document.getElementById('first');
  root.style.setProperty('overflow-anchor', test === 'root-opt-out' ? 'none' : 'auto');
  first.style.setProperty('overflow-anchor', test === 'excluded-sibling' ? 'none' : 'auto');
  const offset = test === 'at-origin' ? 0 : test === 'excluded-sibling' ? 600 : 670;
  window.scrollTo(0, offset);
  const before = [window.scrollY, anchor.getBoundingClientRect().top];

  if (test === 'remove-before') {
    first.remove();
  } else if (test === 'suppress-margin-change') {
    anchor.style.marginTop = '48px';
  } else {
    const newContent = document.createElement('div');
    newContent.style.height = '48px';
    document.body.insertBefore(newContent, anchor);
  }

  const top = anchor.getBoundingClientRect().top;
  const hit = top >= 0 && top < 295 ? document.elementFromPoint(8, top + 5)?.id : '';
  const inline = document.getElementById('inline-value');
  inline.style.setProperty('overflow-anchor', 'somewhere');
  return {
    before, after: [window.scrollY, top], hit,
    computed: getComputedStyle(root).getPropertyValue('overflow-anchor'),
    childComputed: getComputedStyle(anchor).getPropertyValue('overflow-anchor'),
    declarations: ['css-value', 'inline-value', 'resolved'].map(id =>
      getComputedStyle(document.getElementById(id)).getPropertyValue('overflow-anchor')),
    supports: [CSS.supports('overflow-anchor', 'auto'), CSS.supports('overflow-anchor', 'none'),
      CSS.supports('overflow-anchor', 'somewhere'), CSS.supports('overflow-anchor', 'var(--setting)')],
  };
}

function exerciseNested(test) {
  const port = document.getElementById('port');
  const anchor = document.getElementById('anchor');
  if (test === 'outside-opt-out') document.body.style.overflowAnchor = 'none';
  if (test === 'inside-opt-out') port.style.overflowAnchor = 'none';
  port.scrollTop = 455;
  const anchorOffset = () => anchor.getBoundingClientRect().top - port.getBoundingClientRect().top;
  const before = [port.scrollTop, anchorOffset()];
  if (test === 'only-move-scrollport' || test === 'move-and-resize') {
    document.getElementById('above').style.height = '58px';
  }
  if (test !== 'only-move-scrollport') document.getElementById('spacer').style.height = '497px';

  const after = [port.scrollTop, anchorOffset()];
  const top = anchor.getBoundingClientRect().top;
  return { before, after, top, hit: document.elementFromPoint(10, top + 6)?.id,
    scrollingElement: document.scrollingElement?.tagName };
}

const browser = await pw.chromium.launch();
try {
  const reference = await browser.newPage({ viewport });
  const page = await browser.newPage({ viewport });
  await reference.goto('about:blank');
  const failures = [];
  const comparisons = [
    ...cases.map(test => ({ test, fixture: markup, evaluate: exercise })),
    ...nestedCases.map(test => ({ test, fixture: nestedMarkup, evaluate: exerciseNested })),
  ];
  for (const { test, fixture, evaluate } of comparisons) {
    await reference.send('Page.bringToFront');
    await reference.evaluate(markup => {
      document.open();
      document.write(markup);
      document.close();
    }, fixture);
    const chromium = await reference.evaluate(evaluate, test);

    await page.send('Page.bringToFront');
    const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(fixture);
    await page.goto(`${base}/?doc=${encodeURIComponent(url)}&vw=${viewport.width}&vh=${viewport.height}`,
      { timeout: 15000 });
    await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 15000 });
    const engine = await page.evaluate(({ source, test }) => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(
      `JSON.stringify((${source})(${JSON.stringify(test)}))`
    )), { source: evaluate.toString(), test });

    if (JSON.stringify(engine) !== JSON.stringify(chromium)) failures.push({ test, engine, chromium });
  }

  console.log(`${comparisons.length - failures.length}/${comparisons.length} scroll anchoring cases match Chromium`);
  if (failures.length) {
    console.error(JSON.stringify(failures, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
