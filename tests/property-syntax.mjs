import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const sheet = window.__auroraParseCSS(`
      @property --syntax-length { syntax: "<length> | <percentage>"; inherits: false; initial-value: 2px }
      @property --syntax-string { syntax: "<string>"; inherits: false; initial-value: "ready" }
      @property --syntax-unquoted { syntax: <length>; inherits: false; initial-value: 1px }
      @property --syntax-optional { syntax: "<length>?"; inherits: false; initial-value: 1px }
      @property --syntax-unknown { syntax: "<future-type>"; inherits: false; initial-value: 1px }
    `);
    const parsedRules = sheet.rules.filter(rule => rule.type === 'property').map(rule => rule.name);
    const api = JSON.parse(engine.scriptRuntime.evalScript(`(() => {
      const register = (name, syntax, initialValue) => {
        try { CSS.registerProperty({ name, syntax, inherits: false, initialValue }); return 'ok'; }
        catch (error) { return error.name; }
      };
      const unique = suffix => '--property-syntax-' + suffix;
      return JSON.stringify({
        lengthCalc: register(unique('length'), '<length>', 'calc(1px + 2px)'),
        unitlessLength: register(unique('unitless-length'), '<length>', '1'),
        zeroLength: register(unique('zero-length'), '<length>', '0'),
        lengthPercentageCalc: register(unique('length-percentage'), '<length-percentage>', 'calc(10% + 2px)'),
        numberCalc: register(unique('number'), '<number>', 'calc(1 + 2)'),
        wrongNumberCalc: register(unique('wrong-number'), '<number>', 'calc(1px + 2px)'),
        integerCalc: register(unique('integer'), '<integer>', 'calc(2 / 3)'),
        angleCalc: register(unique('angle'), '<angle>', 'calc(1turn / 2)'),
        timeCalc: register(unique('time'), '<time>', 'calc(2s + 1s)'),
        lengthTrig: register(unique('length-trig'), '<length>', 'calc(sin(45deg) * 10px)'),
        invalidLengthTrig: register(unique('invalid-length-trig'), '<length>', 'calc(sin(1px) * 10px)'),
        invalidLengthZeroMath: register(unique('invalid-length-zero-math'), '<length>', 'calc(0 + 1px)'),
        numberSignLength: register(unique('number-sign-length'), '<number>', 'sign(5px)'),
        angleAtan2: register(unique('angle-atan2'), '<angle>', 'calc(atan2(1, 1) + acos(0))'),
        angleAtan2Lengths: register(unique('angle-atan2-lengths'), '<angle>', 'atan2(1px, 1px)'),
        invalidAngleAtan2: register(unique('invalid-angle-atan2'), '<angle>', 'atan2(1px, 1)'),
        invalidAngleSin: register(unique('invalid-angle-sin'), '<angle>', 'sin(30deg)'),
        lengthAsin: register(unique('length-asin'), '<length>', 'calc(asin(0) * 1px)'),
        timeMath: register(unique('time-math'), '<time>', 'calc(mod(5s, 2s) + rem(1s, 2s))'),
        lengthRound: register(unique('length-round'), '<length>', 'round(up, 3px, 2px)'),
        integerRound: register(unique('integer-round'), '<integer>', 'round(up, 3, 2)'),
        resolution: register(unique('resolution'), '<resolution>', '2dppx'),
        string: register(unique('string'), '<string>', '"ready"'),
        transformNone: register(unique('transform'), '<transform-list>', 'none'),
        badMultiplier: register(unique('multiplier'), '<length>?', '2px')
      });
    })()`));

    const target = engine.document.createElement('div');
    target.style.setProperty('--property-syntax-length', 'calc(4px + 2px)');
    target.style.setProperty('--property-syntax-string', '"live"');
    const parentStyle = engine.document.body._computedStyle;
    const computed = engine.styleEngine.computeStyle(target, parentStyle).customProps;
    return {
      parsedRules,
      api,
      computedLength: computed.get('--property-syntax-length'),
      computedString: computed.get('--property-syntax-string'),
    };
  });

  const ok = JSON.stringify(actual.parsedRules) === JSON.stringify(['--syntax-length', '--syntax-string']) &&
    actual.api.lengthCalc === 'ok' && actual.api.unitlessLength === 'SyntaxError' &&
    actual.api.zeroLength === 'ok' && actual.api.lengthPercentageCalc === 'ok' &&
    actual.api.numberCalc === 'ok' && actual.api.wrongNumberCalc === 'SyntaxError' &&
    actual.api.integerCalc === 'ok' && actual.api.angleCalc === 'ok' && actual.api.timeCalc === 'ok' &&
    actual.api.lengthTrig === 'ok' && actual.api.invalidLengthTrig === 'SyntaxError' &&
    actual.api.invalidLengthZeroMath === 'SyntaxError' &&
    actual.api.numberSignLength === 'ok' && actual.api.angleAtan2 === 'ok' &&
    actual.api.angleAtan2Lengths === 'ok' && actual.api.invalidAngleAtan2 === 'SyntaxError' &&
    actual.api.invalidAngleSin === 'SyntaxError' && actual.api.lengthAsin === 'SyntaxError' &&
    actual.api.timeMath === 'ok' && actual.api.lengthRound === 'ok' && actual.api.integerRound === 'ok' &&
    actual.api.resolution === 'ok' && actual.api.string === 'ok' && actual.api.transformNone === 'ok' &&
    actual.api.badMultiplier === 'SyntaxError' &&
    actual.computedLength === 'calc(4px + 2px)' && actual.computedString === '"live"';
  console.log(`${ok ? 'PASS' : 'FAIL'} @property validates quoted syntax and typed calc values`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
