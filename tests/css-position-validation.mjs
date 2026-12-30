import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const cases = [["perspective-origin","left",true],["perspective-origin","top",true],["perspective-origin","center",true],["perspective-origin","left top",true],["perspective-origin","top left",true],["perspective-origin","center center",true],["perspective-origin","25% 75%",true],["perspective-origin","12px 20px",true],["perspective-origin","right 20%",true],["perspective-origin","20% bottom",true],["perspective-origin","right 10px bottom 20px",true],["perspective-origin","bottom 12px left 30px",true],["perspective-origin","calc(50% + 2px) calc(25% - 1px)",true],["perspective-origin","right calc(10px + 2%) bottom calc(5px + 1px)",true],["perspective-origin","left top 3px",false],["perspective-origin","left top 3px extra",false],["perspective-origin","left top 3px bottom",false],["perspective-origin","left right",false],["perspective-origin","top bottom",false],["perspective-origin","left top center",false],["perspective-origin","center 10px top",false],["perspective-origin","left calc(10px + 2%) top calc(5px) extra",false],["object-position","left top 3px",false],["mask-position","left top 3px",false],["background-position","left top 3px",true],["background-position","left 10px top",true],["background-position","left,,top",false],["mask-position","left,,top",false],
["transform-origin","left top 3px",true],["transform-origin","left top calc(2px + 1px)",true],["transform-origin","left top 3%",false],["transform-origin","left top 3px bottom",false]];
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(cases => {
    const runtime = window.__ENGINE__.scriptRuntime;
    const literal = JSON.stringify(cases.map(([property, value]) => [property, value]));
    const supportsRaw = runtime.evalScript(`JSON.stringify(${literal}.map(([property, value]) => CSS.supports(property, value)))`);
    const inlineRaw = runtime.evalScript(`(() => {
      const cases = ${literal};
      return JSON.stringify(cases.map(([property, value]) => {
        const element = document.createElement('div');
        element.style.setProperty(property, value);
        return element.style.getPropertyValue(property) === value;
      }));
    })()`);
    const css = cases.map(([property, value], index) =>
      `.position-case-${index} { ${property}: ${value}; }`).join(' ');
    const sheet = window.__auroraParseCSS(css);
    return {
      supports: supportsRaw ? JSON.parse(supportsRaw) : null,
      inline: inlineRaw ? JSON.parse(inlineRaw) : null,
      rules: sheet.rules.map(rule => ({
        selector: rule.selectorText,
        declarations: rule.declarations.map(declaration => [declaration.prop, declaration.value]),
      })),
    };
  }, cases);
  const supportFailures = cases.flatMap(([property, value, expected], index) =>
    actual.supports?.[index] === expected ? [] : [{ index, property, value, expected, actual: actual.supports?.[index] }]);
  const inlineFailures = cases.flatMap(([property, value, expected], index) =>
    actual.inline?.[index] === expected ? [] : [{ index, property, value, expected, actual: actual.inline?.[index] }]);
  const parsedByIndex = new Map(actual.rules.map(rule => {
    const index = Number(rule.selector.match(/position-case-(\d+)/)?.[1]);
    return [index, rule.declarations.length > 0];
  }));
  const stylesheetFailures = cases.flatMap(([property, value, expected], index) =>
    (parsedByIndex.get(index) ?? false) === expected ? [] : [{ index, property, value, expected, actual: parsedByIndex.get(index) ?? false }]);
  const pass = supportFailures.length === 0 && inlineFailures.length === 0 && stylesheetFailures.length === 0;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS position validation: generic position grammar, background legacy syntax, and transform-origin Z`);
  console.log(JSON.stringify({ supportFailures, inlineFailures, stylesheetFailures }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
