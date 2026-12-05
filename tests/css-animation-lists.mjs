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
    const animation = document.createElement('div');
    animation.className = 'animation-list-probe';
    const transition = document.createElement('div');
    transition.className = 'transition-list-probe';
    const discrete = document.createElement('div');
    discrete.className = 'display-transition-probe';
    const discreteDefault = document.createElement('div');
    discreteDefault.className = 'display-normal-probe';
    const startingHidden = document.createElement('div');
    startingHidden.className = 'starting-style-probe';
    document.body.append(animation, transition, discrete, discreteDefault, startingHidden);

    const sheet = window.__auroraParseCSS(`
      @keyframes list-fade { from { opacity: 0 } to { opacity: 1 } }
      @keyframes list-grow { from { width: 0px } to { width: 80px } }
      .animation-list-probe {
        animation: list-fade 1s linear(0, .25 25%, 1 100%) both,
                   list-grow 2s steps(4, end) 250ms 1 normal both;
      }
      .transition-list-probe {
        opacity: 0; width: 10px;
        transition: opacity 1s steps(4, end) -100ms,
                    width 2s linear(0, .25 25%, 1 100%) 200ms;
      }
      .transition-list-probe.active { opacity: 1; width: 110px; }
      .display-transition-probe { display: block; transition: display 200ms linear allow-discrete; }
      .display-transition-probe.hidden { display: none; }
      .display-normal-probe { display: block; transition: display 200ms linear; }
      .display-normal-probe.hidden { display: none; }
      .starting-style-probe {
        display: none; opacity: 1;
        transition: opacity 500ms linear, display 500ms linear allow-discrete;
      }
      .starting-style-probe.visible {
        display: block;
        @starting-style { opacity: 0; }
      }
      .starting-top-probe {
        display: none; opacity: 1;
        transition: opacity 500ms linear, display 500ms linear allow-discrete;
      }
      .starting-top-probe.visible { display: block; }
      @starting-style { .starting-top-probe.visible { opacity: 0; } }
    `);
    engine.styleSheets.push(sheet);
    engine.invalidate('style');
    engine.tick(performance.now());

    const style = animation._computedStyle;
    const animationItems = engine.animationEngine.anims.filter(item => item.el === animation);
    const animationStarted = Math.min(...animationItems.map(item => item.startTime));
    const animationOverrides = engine.animationEngine.applyAt(animationStarted + 500);
    const animatedValues = animationOverrides.get(animation) ?? [];

    transition.classList.add('active');
    engine.tick(performance.now());
    const transitionItems = engine.animationEngine.transitions.filter(item => item.el === transition);
    const opacityTransition = transitionItems.find(item => item.prop === 'opacity');
    if (opacityTransition) engine.tick(opacityTransition.start + 500);
    const opacityAtRetarget = Number(transition._computedStyle.get('opacity'));
    transition.classList.remove('active');
    engine.tick((opacityTransition?.start ?? performance.now()) + 501);
    const retargetedOpacity = engine.animationEngine.transitions.find(item => item.el === transition && item.prop === 'opacity');
    discrete.classList.add('hidden');
    engine.tick(performance.now());
    const displayItems = engine.animationEngine.transitions.filter(item => item.el === discrete && item.prop === 'display');
    const displayBeforeEnd = discrete._computedStyle.get('display');
    discreteDefault.classList.add('hidden');
    engine.tick(performance.now());
    const defaultDisplayTransitions = engine.animationEngine.transitions.filter(item => item.el === discreteDefault && item.prop === 'display');
    const defaultDisplay = discreteDefault._computedStyle.get('display');
    if (displayItems[0]) engine.tick(displayItems[0].start + displayItems[0].duration + 1);
    const support = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('animation', 'list-fade 1s linear, list-grow 2s steps(4, end)'),
      CSS.supports('transition', 'opacity 1s linear, width 2s steps(4, end)'),
      CSS.supports('transition-timing-function', 'linear(0, .25 25%, 1 100%)'),
      CSS.supports('transition-timing-function', 'steps(4, jump-none)'),
      CSS.supports('transition-behavior', 'allow-discrete'),
      CSS.supports('transition-behavior', 'bogus'),
      CSS.supports('transition', 'display 1s allow-discrete')
    ])`));
    const startingHiddenOpacity = startingHidden._computedStyle.get('opacity');
    const startingHiddenBase = Math.max(performance.now(), engine.lastFrameTime) + 1;
    startingHidden.classList.add('visible');
    engine.tick(startingHiddenBase);
    const hiddenStartingTransition = engine.animationEngine.transitions.find(item => item.el === startingHidden && item.prop === 'opacity');
    if (hiddenStartingTransition) engine.tick(hiddenStartingTransition.start + 250);
    const hiddenStartingOpacity = startingHidden._computedStyle.get('opacity');
    const startingInserted = document.createElement('div');
    startingInserted.className = 'starting-top-probe visible';
    document.body.appendChild(startingInserted);
    engine.tick(Math.max(performance.now(), engine.lastFrameTime) + 1);
    const insertedStartingTransition = engine.animationEngine.transitions.find(item => item.el === startingInserted && item.prop === 'opacity');
    if (insertedStartingTransition) engine.tick(insertedStartingTransition.start + 250);
    const insertedStartingOpacity = startingInserted._computedStyle.get('opacity');
    return {
      computed: [
        style.get('animation-name'), style.get('animation-duration'),
        style.get('animation-delay'), style.get('animation-timing-function'),
        style.get('animation-fill-mode'), style.get('animation-play-state'),
      ],
      animationCount: animationItems.length,
      animatedValues,
      transitionCount: transitionItems.length,
      transitions: transitionItems.map(item => [item.prop, item.duration, item.delay, item.easing(0.5)]),
      opacityAtRetarget,
      retargetedFrom: retargetedOpacity?.from,
      retargetedTo: retargetedOpacity?.to,
      displayBeforeEnd,
      displayAfterEnd: discrete._computedStyle.get('display'),
      displayTransitionBehavior: discrete._computedStyle.get('transition-behavior'),
      defaultDisplay,
      defaultDisplayTransitionCount: defaultDisplayTransitions.length,
      startingHiddenOpacity, hiddenStartingOpacity,
      hiddenStartingFrom: hiddenStartingTransition?.from,
      hiddenStartingDisplay: startingHidden._computedStyle.get('display'),
      insertedStartingOpacity,
      insertedStartingFrom: insertedStartingTransition?.from,
      insertedStartingDisplay: startingInserted._computedStyle.get('display'),
      support,
    };
  });

  const values = Object.fromEntries(actual.animatedValues);
  const transitions = Object.fromEntries(actual.transitions.map(([property, duration, delay, easing]) => [
    property, [duration, delay, easing],
  ]));
  const ok = JSON.stringify(actual.computed) === JSON.stringify([
    'list-fade, list-grow', '1s, 2s', '0s, 250ms',
    'linear(0, .25 25%, 1 100%), steps(4, end)', 'both, both', 'running, running',
  ]) && actual.animationCount === 2 && Math.abs(Number(values.opacity) - 0.5) < 0.02 &&
    Math.abs(parseFloat(values.width)) < 0.5 && actual.transitionCount === 2 &&
    JSON.stringify(transitions) === JSON.stringify({
      opacity: [1000, -100, 0.5], width: [2000, 200, 0.5],
    }) && actual.displayBeforeEnd === 'block' && actual.displayAfterEnd === 'none' &&
    Math.abs(actual.opacityAtRetarget - 0.5) < 0.02 && Math.abs(Number(actual.retargetedFrom) - actual.opacityAtRetarget) < 0.02 &&
    actual.retargetedTo === '0' &&
    actual.displayTransitionBehavior === 'allow-discrete' && actual.defaultDisplay === 'none' &&
    actual.defaultDisplayTransitionCount === 0 && actual.startingHiddenOpacity === '1' &&
    actual.hiddenStartingFrom === '0' && Math.abs(Number(actual.hiddenStartingOpacity) - 0.5) < 0.02 &&
    actual.hiddenStartingDisplay === 'block' && actual.insertedStartingFrom === '0' &&
    Math.abs(Number(actual.insertedStartingOpacity) - 0.5) < 0.02 && actual.insertedStartingDisplay === 'block' &&
    JSON.stringify(actual.support) === '[true,true,true,true,true,false,true]';

  console.log(`${ok ? 'PASS' : 'FAIL'} CSS animation lists, discrete transitions, and starting styles`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
