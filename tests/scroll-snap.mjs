import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const scroller = d.createElement('div');
    scroller.id = 'snap-scroller';
    scroller.className = 'snap-scroller';
    const content = d.createElement('div');
    content.className = 'snap-content';
    const items = [];
    for (let i = 0; i < 4; i++) {
      const item = d.createElement('section');
      item.className = `snap-item${i === 1 || i === 2 ? ' snap-stop-always' : ''}`;
      item.id = `snap-item-${i}`;
      const child = d.createElement('span');
      child.className = 'snap-child';
      item.appendChild(child);
      content.appendChild(item);
      items.push({ item, child });
    }
    scroller.appendChild(content);
    d.body.appendChild(scroller);
    const oversizedScroller = d.createElement('div');
    oversizedScroller.id = 'snap-oversized-scroller';
    oversizedScroller.className = 'snap-oversized-scroller';
    const oversizedTarget = d.createElement('div');
    oversizedTarget.className = 'snap-oversized-target';
    oversizedScroller.appendChild(oversizedTarget);
    d.body.appendChild(oversizedScroller);
    const sheet = window.__auroraParseCSS(`
      .snap-scroller {
        width: 120px; height: 100px; overflow: auto;
        scroll-snap-type: y mandatory; scroll-padding-top: 10px;
      }
      .snap-content { width: 120px; height: 400px; }
      .snap-item {
        width: 120px; height: 100px; scroll-snap-align: start;
        scroll-margin-top: 5px; container-name: snap; container-type: scroll-state;
      }
      .snap-stop-always { scroll-snap-stop: always; }
      .snap-oversized-scroller { width: 120px; height: 100px; overflow: auto; scroll-snap-type: y mandatory; }
      .snap-oversized-target { height: 250px; scroll-snap-align: start; }
      .snap-child { color: red; background-color: red; }
      @container snap scroll-state(snapped: y) {
        .snap-child { color: green; }
      }
      @container snap scroll-state(snapped: none) {
        .snap-child { background-color: blue; }
      }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.flushLayout();
    // Programmatic offsets snap to the nearest point; stop:always governs input gestures.
    engine.scriptRuntime.evalScript(`document.getElementById('snap-scroller').scrollTop = 250`);
    // The established target stays selected and is re-aligned if preceding content moves.
    items[0].item.style.setProperty('height', '140px');
    engine.invalidate('style');
    engine.flushLayout();
    const programmaticSnapTop = engine.scriptRuntime.evalScript(`document.getElementById('snap-scroller').scrollTop`);
    const programmaticTargetAxes = [...((items[3].item)._snappedAxes ?? [])];
    engine.scriptRuntime.evalScript(`document.getElementById('snap-scroller').scrollTop = 0`);
    const rootBeforeInput = Math.max(0, scroller._primaryBox.y - 50);
    engine.setRootScroll(engine.rootScroll.x, rootBeforeInput);
    const inputRootStart = engine.rootScroll.y;
    const inputClientY = scroller._primaryBox.y - engine.rootScroll.y + 5;
    const inputChain = engine.input.findScrollableChainAt(scroller._primaryBox.x + 5, inputClientY)
      .map(box => box.element.getAttribute('id'));
    engine.scrollAt(scroller._primaryBox.x + 5, inputClientY, 0, 250);
    engine.flushLayout();
    engine.scriptRuntime.evalScript(`document.getElementById('snap-oversized-scroller').scrollTop = 125`);
    const oversizedOffset = engine.scriptRuntime.evalScript(`document.getElementById('snap-oversized-scroller').scrollTop`);
    const supports = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('scroll-snap-type', 'y mandatory'),
      CSS.supports('scroll-snap-type', 'both proximity'),
      CSS.supports('scroll-snap-type', 'diagonal'),
      CSS.supports('scroll-snap-align', 'start center'),
      CSS.supports('scroll-snap-align', 'none center'),
      CSS.supports('scroll-snap-stop', 'always'),
      CSS.supports('scroll-padding', '10px 20%'),
      CSS.supports('scroll-padding', '-1px'),
      CSS.supports('scroll-margin', '-3px'),
      CSS.supports('scroll-margin', '10%'),
      CSS.supports('scroll-padding-block', '10px 20%'),
      CSS.supports('scroll-margin-inline', '-3px 4px'),
      CSS.supports('scroll-margin', 'calc(1px + 2%)')
    ])`);
    const styles = items.map(({ child }) => [child._computedStyle.get('color'), child._computedStyle.get('background-color')]);
    const result = {
      supports,
      scrollTop: engine.scriptRuntime.evalScript(`document.getElementById('snap-scroller').scrollTop`),
      programmaticSnapTop,
      programmaticTargetAxes,
      inputRootStart,
      inputRootEnd: engine.rootScroll.y,
      inputChain,
      oversizedOffset,
      oversizedSnapAxes: [...(oversizedTarget._snappedAxes ?? [])],
      snappedAxes: [...((items[1].item)._snappedAxes ?? [])],
      styles,
    };
    engine.styleSheets.pop();
    scroller.remove();
    oversizedScroller.remove();
    engine.invalidate('style'); engine.flushLayout();
    return result;
  });

  const ok = actual.supports === '[true,true,false,true,false,true,true,false,true,false,true,true,false]' &&
    actual.scrollTop === 125 && JSON.stringify(actual.snappedAxes) === '["y"]' &&
    actual.programmaticSnapTop === 325 && JSON.stringify(actual.programmaticTargetAxes) === '["y"]' &&
    actual.oversizedOffset === 125 && JSON.stringify(actual.oversizedSnapAxes) === '["y"]' &&
    actual.inputChain.includes('snap-scroller') &&
    actual.inputRootStart === actual.inputRootEnd &&
    actual.styles[1][0] === 'rgb(0, 128, 0)' && actual.styles[1][1] === 'rgb(255, 0, 0)' &&
    actual.styles[2][1] === 'rgb(0, 0, 255)' && actual.styles[0][1] === 'rgb(0, 0, 255)';
  console.log(`${ok ? 'PASS' : 'FAIL'} CSS Scroll Snap aligns programmatic scrolling and exposes snapped state`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
