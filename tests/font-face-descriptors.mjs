import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`${base}/?vw=800&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(async () => {
    const css = `@font-face {
      font-family: "Descriptor Probe";
      src: local("Aurora Descriptor Font Missing"), url("fonts/InterVariable.woff2") format("woff2");
      font-weight: 300 700;
      font-style: normal;
      font-stretch: 75% 125%;
      unicode-range: U+0041-005A;
      font-variant: normal;
      font-feature-settings: "tnum" 1;
      font-variation-settings: "wght" 500;
      ascent-override: 90%;
      descent-override: 22%;
      line-gap-override: 0%;
      size-adjust: 104%;
    }`;
    const rule = window.__auroraParseCSS(css, `${location.origin}/target/styles.css`).rules[0];
    const engine = window.__ENGINE__;
    await engine.resources.loadFontFaces([rule], `${location.origin}/target/styles.css`);
    const face = engine.resources.fontFaces.at(-1);
    return {
      parsed: {
        weight: rule.weight, stretch: rule.stretch, unicodeRange: rule.unicodeRange,
        variant: rule.variant, featureSettings: rule.featureSettings,
        variationSettings: rule.variationSettings, ascentOverride: rule.ascentOverride,
        descentOverride: rule.descentOverride, lineGapOverride: rule.lineGapOverride,
        sizeAdjust: rule.sizeAdjust, sourceBaseUrl: rule.sourceBaseUrl,
      },
      loaded: face?.status === 'loaded',
      face: {
        family: face?.family, weight: face?.weight, stretch: face?.stretch,
        unicodeRange: face?.unicodeRange, featureSettings: face?.featureSettings,
        ascentOverride: face?.ascentOverride, descentOverride: face?.descentOverride,
        lineGapOverride: face?.lineGapOverride,
      },
      fontsCheck: document.fonts.check('500 16px "Descriptor Probe"', 'A'),
    };
  });
  const parsed = result.parsed;
  const face = result.face;
  const pass = result.loaded && result.fontsCheck && parsed.weight === '300 700' &&
    parsed.stretch === '75% 125%' && parsed.unicodeRange === 'U+0041-005A' &&
    parsed.variant === 'normal' && parsed.featureSettings === '"tnum" 1' &&
    parsed.variationSettings === '"wght" 500' && parsed.ascentOverride === '90%' &&
    parsed.descentOverride === '22%' && parsed.lineGapOverride === '0%' && parsed.sizeAdjust === '104%' &&
    face.weight === '300 700' && face.stretch === '75% 125%' && face.unicodeRange === 'U+41-5A' &&
    face.featureSettings.includes('tnum') &&
    face.ascentOverride === '90%' && face.descentOverride === '22%' && face.lineGapOverride === '0%';
  console.log(`${pass ? 'PASS' : 'FAIL'} @font-face descriptors parse and load through FontFace`);
  console.log(JSON.stringify(result));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
