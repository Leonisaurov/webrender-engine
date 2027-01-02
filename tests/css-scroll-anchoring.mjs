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
</style><div id="spacer"></div><div id="first"></div><section id="anchor" tabindex="-1"><span id="inline" tabindex="-1">Reading position</span></section><div id="tail"></div>
<div id="css-value"></div><div id="inline-value" style="overflow-anchor:none;overflow-anchor:somewhere"></div><div id="resolved"></div>`;
const cases = ['insert-before', 'remove-before', 'root-opt-out', 'excluded-sibling', 'suppress-margin-change',
  'at-origin', 'focused-element', 'focused-inline', 'focus-excluded', 'focus-noneditable',
  'out-of-flow', 'into-flow', 'still-in-flow', 'still-out-of-flow'];
const nestedMarkup = `<!doctype html><style>
  html, body { margin: 0 }
  #above { height: 20px }
  #port { overflow: auto; width: 300px; height: 180px; border: 2px solid; padding: 5px }
  #spacer { height: 450px }
  #anchor { height: 90px; background: #176c43 }
  #tail { height: 900px }
</style><div id="above"></div><div id="port"><div id="spacer"></div><section id="anchor">Reading position</section><div id="tail"></div></div>`;
const nestedCases = ['resize-content', 'outside-opt-out', 'inside-opt-out', 'only-move-scrollport', 'move-and-resize'];
const snapMarkup = test => nestedMarkup
  .replace('overflow: auto;', `overflow: auto; scroll-snap-type: ${test === 'snap-inline-only' ? 'x' : 'y'} mandatory;`)
  .replace('#tail { height: 900px }', '#card { height: 720px; scroll-snap-align: start } #tail { height: 900px; scroll-snap-align: start }')
  .replace('<div id="spacer">', '<div id="card"><div id="spacer">')
  .replace('</section><div id="tail">', '</section></div><div id="tail">');
const verticalMarkup = test => `<!doctype html><style>
  html, body { margin: 0 }
  ${test === 'vertical-viewport' ? 'html' : '#port'} {
    writing-mode: vertical-lr;
    direction: ${test === 'vertical-scrollport-rtl' ? 'rtl' : 'ltr'};
  }
  #port.nested { overflow: auto; width: 180px; height: 250px; border: 2px solid; padding: 5px }
  #spacer { width: 450px }
  #anchor { width: 90px; background: #176c43 }
  #tail { width: 900px }
</style><div id="port" class="${test === 'vertical-viewport' ? '' : 'nested'}"><div id="spacer"></div><section id="anchor">Reading position</section><div id="tail"></div></div>`;

function exercise(test) {
  const root = document.documentElement;
  const anchor = document.getElementById('anchor');
  const first = document.getElementById('first');
  const focus = test.startsWith('focus');
  root.style.setProperty('overflow-anchor', test === 'root-opt-out' ? 'none' : 'auto');
  first.style.setProperty('overflow-anchor', test === 'excluded-sibling' ? 'none' : 'auto');
  if (test === 'focus-excluded') anchor.style.overflowAnchor = 'none';
  const initiallyAbsolute = test === 'into-flow' || test === 'still-out-of-flow';
  if (initiallyAbsolute) first.style.position = 'absolute';
  const offset = test === 'at-origin' ? 0 : test === 'excluded-sibling' || focus || initiallyAbsolute ? 600 : 670;
  window.scrollTo(0, offset);
  if (focus) {
    const target = test === 'focused-element' ? anchor : document.getElementById('inline');
    if (test !== 'focus-noneditable') target.setAttribute('contenteditable', 'true');
    target.focus({ preventScroll: true });
  }
  const before = [window.scrollY, anchor.getBoundingClientRect().top];

  if (test === 'remove-before') {
    first.remove();
  } else if (test === 'suppress-margin-change') {
    anchor.style.marginTop = '48px';
  } else {
    if (test === 'out-of-flow') first.style.position = 'absolute';
    if (test === 'into-flow' || test === 'still-in-flow') first.style.position = 'relative';
    if (test === 'still-out-of-flow') first.style.position = 'fixed';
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
  if (test !== 'only-move-scrollport') {
    document.getElementById('spacer').style.height = test === 'snap-outside-range' ? '570px' : '497px';
  }

  const after = [port.scrollTop, anchorOffset()];
  const top = anchor.getBoundingClientRect().top;
  return { before, after, top, hit: document.elementFromPoint(10, top + 6)?.id,
    scrollingElement: document.scrollingElement?.tagName };
}

function exerciseVertical(test) {
  const root = test === 'vertical-viewport';
  const port = root ? document.scrollingElement : document.getElementById('port');
  const anchor = document.getElementById('anchor');
  const spacer = document.getElementById('spacer');
  port.scrollLeft = root ? 450 : 455;
  const measure = () => [port.scrollLeft, anchor.getBoundingClientRect().x, anchor.getBoundingClientRect().y];
  const before = measure();
  if (test === 'vertical-inline-growth') spacer.style.height = '340px';
  else spacer.style.width = '497px';
  const after = measure();
  return { before, after, documentWidth: root ? port.scrollWidth : undefined };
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
    ...['snap-inline-only', 'snap-within-range', 'snap-outside-range'].map(test =>
      ({ test, fixture: snapMarkup(test), evaluate: exerciseNested })),
    ...['vertical-viewport', 'vertical-scrollport', 'vertical-scrollport-rtl', 'vertical-inline-growth'].map(test =>
      ({ test, fixture: verticalMarkup(test), evaluate: exerciseVertical })),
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
    // Static pages initialize their isolated guest only for explicit tooling.
    await page.evaluate(async () => {
      if (!await window.__ENGINE__.ensureScriptRuntime()) throw new Error('guest runtime unavailable in test fixture');
    });
    const engine = await page.evaluate(({ source, test }) => JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(
      `JSON.stringify((${source})(${JSON.stringify(test)}))`
    )), { source: evaluate.toString(), test });

    if (test === 'focus-noneditable') {
      // CSS Scroll Anchoring prioritizes any viable focused area. Chromium
      // currently limits this to editable areas.
      if (engine.after.join(',') !== '648,70') {
        failures.push({ test, engine, chromium });
      }
    } else if (test === 'snap-outside-range') {
      // CSS Scroll Anchoring §2 restricts adjustments while snapped to
      // positions reachable by re-snapping to the same target.
      if (engine.before.join(',') !== '455,2' || engine.after.join(',') !== '455,122') {
        failures.push({ test, engine, chromium });
      }
    } else if (JSON.stringify(engine) !== JSON.stringify(chromium)) failures.push({ test, engine, chromium });
  }

  console.log(`${comparisons.length - failures.length}/${comparisons.length} scroll anchoring expectations passed`);
  if (failures.length) {
    console.error(JSON.stringify(failures, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
