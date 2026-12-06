import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 800, height: 600 };
const styles = [
  'position:fixed;left:20px;top:20px;width:120px;height:80px;box-sizing:border-box;transform:translate(12px,7px) rotate(30deg);transform-origin:20% 75%;',
  'position:fixed;left:180px;top:20px;width:120px;height:80px;box-sizing:border-box;transform:perspective(200px) rotateY(30deg) translateZ(4px);translate:10px 20px 5px;transform-origin:right 10px 16px;',
  'position:fixed;left:340px;top:20px;width:120px;height:80px;padding:8px;border:2px solid;box-sizing:border-box;transform-box:content-box;transform:translate(50%,25%) rotate(45deg);transform-origin:right 10px 16px;',
  'position:fixed;left:500px;top:20px;width:120px;height:80px;box-sizing:border-box;perspective:2in;perspective-origin:right 10px bottom 20px;',
  'position:fixed;left:650px;top:20px;width:120px;height:80px;box-sizing:border-box;transform:none;perspective:none;',
  'position:fixed;left:20px;top:150px;width:120px;height:80px;box-sizing:border-box;font-size:20px;translate:25% 3em 5px;rotate:0 1 0 450deg;scale:1.2 2 3;',
  'position:fixed;left:180px;top:150px;width:120px;height:80px;box-sizing:border-box;font-size:20px;translate:calc(1em + 2px) 25% 0;rotate:0 0 -1 1rad;scale:.5;',
];
const properties = ['transform', 'transform-origin', 'perspective', 'perspective-origin', 'translate', 'rotate', 'scale'];
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineRaw = await enginePage.evaluate(({ styles, properties }) => {
    const engine = window.__ENGINE__;
    engine.document.body.innerHTML = styles.map((style, index) => `<div id="transform-${index}" style="${style}"></div>`).join('');
    engine.invalidate('dom'); engine.flushLayout();
    return engine.scriptRuntime.evalScript(`JSON.stringify(${JSON.stringify(styles.map((_style, index) => index))}.map(i => {
      const computed = getComputedStyle(document.getElementById('transform-' + i));
      return ${JSON.stringify(properties)}.map(property => computed.getPropertyValue(property));
    }))`);
  }, { styles, properties });

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const nativeValues = await referencePage.evaluate(({ styles, properties }) => {
    document.open();
    document.write(`<!doctype html><style>*{box-sizing:border-box}</style>${styles.map((style, index) => `<div id="transform-${index}" style="${style}"></div>`).join('')}`);
    document.close();
    return styles.map((_style, index) => {
      const computed = getComputedStyle(document.getElementById(`transform-${index}`));
      return properties.map(property => computed.getPropertyValue(property));
    });
  }, { styles, properties });
  await referencePage.close();

  const engineValues = engineRaw ? JSON.parse(engineRaw) : [];
  const matrixNumbers = value => value.match(/^matrix(3d)?\(([^)]+)\)$/)?.[2].split(',').map(Number) ?? null;
  const parsePx = value => value.trim().split(/\s+/).map(token => token.match(/^([-+\d.eE]+)px$/)?.[1]).filter(value => value !== undefined).map(Number);
  const results = styles.map((_style, index) => {
    const propertyResults = properties.map((_property, propertyIndex) => {
      const engineValue = engineValues[index]?.[propertyIndex] ?? '';
      const nativeValue = nativeValues[index]?.[propertyIndex] ?? '';
      if (engineValue === nativeValue) return { pass: true, delta: 0 };
      const engineMatrix = matrixNumbers(engineValue), nativeMatrix = matrixNumbers(nativeValue);
      if (engineMatrix && nativeMatrix && engineMatrix.length === nativeMatrix.length) {
        const delta = Math.max(...engineMatrix.map((value, matrixIndex) => Math.abs(value - nativeMatrix[matrixIndex])));
        return { pass: delta < 0.00001, delta };
      }
      const engineLengths = parsePx(engineValue), nativeLengths = parsePx(nativeValue);
      if (engineLengths.length && engineLengths.length === nativeLengths.length) {
        const delta = Math.max(...engineLengths.map((value, lengthIndex) => Math.abs(value - nativeLengths[lengthIndex])));
        return { pass: delta < 0.01, delta };
      }
      return { pass: false, engineValue, nativeValue };
    });
    return { case: index, properties: propertyResults };
  });
  const pass = results.every(result => result.properties.every(property => property.pass));
  console.log(`${pass ? 'PASS' : 'FAIL'} computed 2D/3D transform values match Chromium CSSOM`);
  console.log(JSON.stringify({ results, engineValues, nativeValues }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
