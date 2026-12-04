import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const document = engine.document;
    const scroller = document.createElement('div');
    scroller.id = 'scroll-state-container';
    scroller.className = 'scroll-state-container';
    const content = document.createElement('div');
    content.className = 'scroll-state-content';
    const target = document.createElement('div');
    target.id = 'scroll-state-target';
    target.className = 'scroll-state-target';
    const sticky = document.createElement('div');
    sticky.className = 'scroll-state-sticky';
    const stickyTarget = document.createElement('div');
    stickyTarget.className = 'scroll-state-sticky-target';
    const mixedSize = document.createElement('div');
    mixedSize.className = 'mixed-size-container';
    const mixedScroller = document.createElement('div');
    mixedScroller.className = 'mixed-scroll-container';
    const mixedContent = document.createElement('div');
    mixedContent.className = 'mixed-scroll-content';
    const mixedTarget = document.createElement('div');
    mixedTarget.className = 'mixed-query-target';
    mixedContent.appendChild(mixedTarget);
    mixedScroller.appendChild(mixedContent);
    mixedSize.appendChild(mixedScroller);
    sticky.appendChild(stickyTarget);
    content.append(sticky, target);
    scroller.appendChild(content);
    document.body.append(scroller, mixedSize);

    const sheet = window.__auroraParseCSS(`
      .scroll-state-container {
        width: 120px; height: 80px; overflow: auto;
        container-name: state; container-type: scroll-state;
      }
      .scroll-state-content { width: 300px; height: 300px; }
      .scroll-state-sticky {
        width: 100px; height: 20px; position: sticky; top: 0;
        container-name: sticky-state; container-type: scroll-state;
      }
      .scroll-state-target {
        color: red; border-top-width: 0; border-left-width: 0; border-right-width: 0;
        padding-left: 0; padding-right: 0;
      }
      .scroll-state-sticky-target { background-color: red; }
      .mixed-size-container { width: 200px; height: 200px; container-type: size; }
      .mixed-scroll-container { width: 100px; height: 60px; overflow: auto; container-type: scroll-state; }
      .mixed-scroll-content { height: 180px; }
      .mixed-query-target { color: red; }
      @container (width > 150px) and scroll-state(scrolled: y) {
        .mixed-query-target { color: green; }
      }
      @container state scroll-state(scrollable: bottom) {
        .scroll-state-target { color: green; }
      }
      @container state scroll-state(scrollable: top) {
        .scroll-state-target { border-top-width: 2px; }
      }
      @container state scroll-state(scrolled: none) {
        .scroll-state-target { padding-left: 1px; }
      }
      @container state scroll-state(scrolled: y) {
        .scroll-state-target { padding-right: 3px; }
      }
      @container state scroll-state(scrollable: left) {
        .scroll-state-target { border-left-width: 2px; }
      }
      @container state scroll-state(scrolled: x) {
        .scroll-state-target { border-right-width: 3px; }
      }
      @container sticky-state scroll-state(stuck: top) {
        .scroll-state-sticky-target { background-color: green; }
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.flushLayout();
    const state = () => ({
      color: target._computedStyle.get('color'),
      borderTop: target._computedStyle.get('border-top-width'),
      borderLeft: target._computedStyle.get('border-left-width'),
      borderRight: target._computedStyle.get('border-right-width'),
      paddingLeft: target._computedStyle.get('padding-left'),
      paddingRight: target._computedStyle.get('padding-right'),
      stickyBackground: stickyTarget._computedStyle.get('background-color'),
      scrollTop: engine.scriptRuntime.evalScript(`document.getElementById('scroll-state-container').scrollTop`),
      maxScroll: ((scroller._primaryBox?.scroll?.contentH ?? 0) - (scroller._primaryBox?.contentH ?? 0)),
    });
    const initial = state();
    const mixedInitial = mixedTarget._computedStyle.get('color');
    engine.scriptRuntime.evalScript(`document.getElementById('scroll-state-container').scrollTop = 30`);
    engine.flushLayout();
    const vertical = state();
    engine.scriptRuntime.evalScript(`document.getElementById('scroll-state-container').scrollLeft = 30`);
    engine.flushLayout();
    const horizontal = state();
    engine.scriptRuntime.evalScript(`document.querySelector('.mixed-scroll-container').scrollTop = 30`);
    engine.flushLayout();
    const mixedAfterScroll = mixedTarget._computedStyle.get('color');

    engine.styleSheets.pop();
    scroller.remove(); mixedSize.remove();
    engine.invalidate('style');
    engine.flushLayout();
    return {
      supports: engine.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('container-type', 'scroll-state'),
        CSS.supports('container', 'state / scroll-state')
      ])`),
      initial,
      vertical,
      horizontal,
      mixedInitial,
      mixedAfterScroll,
    };
  });

  const ok = actual.supports === '[true,true]' &&
    actual.initial.color === 'rgb(0, 128, 0)' && parseFloat(actual.initial.borderTop) === 0 &&
    parseFloat(actual.initial.borderLeft) === 0 && parseFloat(actual.initial.borderRight) === 0 &&
    actual.initial.stickyBackground === 'rgb(255, 0, 0)' &&
    parseFloat(actual.initial.paddingLeft) === 1 && parseFloat(actual.initial.paddingRight) === 0 &&
    actual.initial.scrollTop === 0 && actual.initial.maxScroll > 200 &&
    parseFloat(actual.vertical.borderTop) === 2 && parseFloat(actual.vertical.paddingLeft) === 0 &&
    parseFloat(actual.vertical.paddingRight) === 3 && actual.vertical.scrollTop === 30 &&
    actual.vertical.stickyBackground === 'rgb(0, 128, 0)' &&
    parseFloat(actual.horizontal.borderLeft) === 2 && parseFloat(actual.horizontal.borderRight) === 3 &&
    actual.horizontal.scrollTop === 30 && actual.mixedInitial === 'rgb(255, 0, 0)' &&
    actual.mixedAfterScroll === 'rgb(0, 128, 0)';
  console.log(`${ok ? 'PASS' : 'FAIL'} @container scroll-state tracks x/y scroll, direction and sticky state`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
