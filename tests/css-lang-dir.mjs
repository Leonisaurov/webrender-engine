import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const fixture = `<div id="css-lang-dir-fixture">
  <p id="lang-en-us" lang="en-US"></p>
  <p id="lang-en-latn-us" lang="en-Latn-US"></p>
  <p id="lang-en-us-extension" lang="en-US-a-foo"></p>
  <section lang="en"><p id="lang-inherited"><span id="lang-inherited-child"></span></p></section>
  <p id="lang-empty" lang=""></p>
  <p id="lang-unset"></p>
  <p id="lang-und" lang="und"></p>
  <p id="lang-invalid" lang="en_US"></p>
  <p id="lang-legacy" lang="iw"></p>
  <p id="lang-extlang" lang="zh-cmn-Hans-CN"></p>
  <p id="lang-grandfathered" lang="i-klingon"></p>
  <p id="lang-private" lang="x-private"></p>
  <p id="lang-invalid-extlang" lang="en-abc"></p>
  <div dir="auto" id="dir-arabic-digits">١٢٣</div>
  <div dir="auto" id="dir-arabic-mark">ًA</div>
  <div dir="auto" id="dir-arabic-punctuation">،A</div>
  <div dir="auto" id="dir-skip-dir"><span dir="rtl">שלום</span>A</div>
  <div dir="auto" id="dir-skip-bdi"><bdi>שלום</bdi>A</div>
  <div dir="auto" id="dir-plain-span"><span>שלום</span>A</div>
  <div dir="auto" id="dir-hebrew-punctuation">־A</div>
  <div dir="auto" id="dir-kharoshthi">𐨀A</div>
  <div dir="auto" id="dir-avestan">𐬀A</div>
  <div dir="auto" id="dir-old-persian">𐎠A</div>
  <div dir="auto" id="dir-adlam">𞤀A</div>
  <div dir="auto" id="dir-unicode-l-symbol">҂A</div>
  <div dir="auto" id="dir-skip-script"><script>שלום</script>A</div>
  <div id="dir-bdi-parent"><bdi id="dir-bdi-auto">שלום</bdi></div>
  <div dir="rtl"><bdi id="dir-bdi-fallback">123</bdi></div>
  <input dir="auto" id="dir-input" value="שלום">
  <textarea dir="auto" id="dir-textarea">שלום</textarea>
</div>`;

const selectors = [
  ['lang-en-us', ':lang(en-US)'],
  ['lang-en-latn-us', ':lang(en-US)'],
  ['lang-en-us', ':lang("en-*-US")'],
  ['lang-en-latn-us', ':lang("en-*-US")'],
  ['lang-en-us-extension', ':lang(en-US-foo)'],
  ['lang-en-us-extension', ':lang(en-US-a-foo)'],
  ['lang-en-latn-us', ':lang("*-Latn")'],
  ['lang-en-us', ':lang("en-US")'],
  ['lang-en-us', ':lang(e\\6e-US)'],
  ['lang-en-latn-us', ':lang(en-\\*-US)'],
  ['lang-en-us', ':lang(\\*-US)'],
  ['lang-inherited-child', ':lang(en)'],
  ['lang-empty', ':lang("")'],
  ['lang-unset', ':lang("")'],
  ['lang-und', ':lang("*")'],
  ['lang-empty', ':lang("*")'],
  ['lang-invalid', ':lang(en)'],
  ['lang-en-us', ':lang("en,US")'],
  ['lang-legacy', ':lang(he)'],
  ['lang-extlang', ':lang(cmn)'],
  ['lang-grandfathered', ':lang(tlh)'],
  ['lang-private', ':lang(x-private)'],
  ['lang-invalid-extlang', ':lang(en)'],
];
const directions = [
  ['dir-arabic-digits', ':dir(ltr)'],
  ['dir-arabic-mark', ':dir(ltr)'],
  ['dir-arabic-punctuation', ':dir(ltr)'],
  ['dir-skip-dir', ':dir(ltr)'],
  ['dir-skip-bdi', ':dir(ltr)'],
  ['dir-plain-span', ':dir(rtl)'],
  ['dir-hebrew-punctuation', ':dir(rtl)'],
  ['dir-kharoshthi', ':dir(rtl)'],
  ['dir-avestan', ':dir(rtl)'],
  ['dir-old-persian', ':dir(ltr)'],
  ['dir-adlam', ':dir(rtl)'],
  ['dir-unicode-l-symbol', ':dir(ltr)'],
  ['dir-skip-script', ':dir(ltr)'],
  ['dir-bdi-auto', ':dir(rtl)'],
  ['dir-bdi-fallback', ':dir(rtl)'],
  ['dir-input', ':dir(rtl)'],
  ['dir-textarea', ':dir(rtl)'],
];

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage();
  await enginePage.goto(`${base}/?vw=420&vh=260`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await enginePage.evaluate(({ fixture, selectors, directions }) => {
    const host = window.__ENGINE__.document.createElement('div');
    host.innerHTML = fixture;
    const check = pairs => pairs.map(([id, selector]) => {
      try { return host.querySelector(`#${id}`).matches(selector); } catch { return false; }
    });
    return {
      languages: check(selectors), directions: check(directions),
      supports: JSON.parse(window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify([
        CSS.supports('selector(:lang(en))'), CSS.supports('selector(:lang("*-Latn"))'),
        CSS.supports('selector(:lang(\\\\*-Latn))'), CSS.supports('selector(:lang(*-Latn))'),
        CSS.supports('selector(:lang(""))'), CSS.supports('selector(:lang(en,,fr))'),
        CSS.supports('selector(:lang(en_US))'), CSS.supports('selector(:lang("en,US"))'),
        CSS.supports('selector(:lang(en-US, fr))')
      ])`)),
    };
  }, { fixture, selectors, directions });

  const referencePage = await browser.newPage();
  await referencePage.goto('about:blank');
  const reference = await referencePage.evaluate(({ fixture, selectors, directions }) => {
    const host = document.createElement('div');
    host.innerHTML = fixture;
    const check = pairs => pairs.map(([id, selector]) => {
      try { return host.querySelector(`#${id}`).matches(selector); } catch { return false; }
    });
    return { languages: check(selectors), directions: check(directions) };
  }, { fixture, selectors, directions });

  const expectedLanguages = [true, true, true, true, false, true, true, true, true, true,
    true, true, true, true, true, false, false, false, true, true, true, true, false];
  const expectedSupports = [true, true, true, false, true, false, false, false, true];
  const languageSpecs = JSON.stringify(engine.languages) === JSON.stringify(expectedLanguages) &&
    JSON.stringify(engine.supports) === JSON.stringify(expectedSupports);
  // Current Chromium supports only basic :lang() matching and rejects quoted ranges;
  // compare the interoperable identifier and inherited-language cases directly.
  const languageBaseline = [0, 11].every(index => engine.languages[index] === reference.languages[index]);
  const directionMatches = JSON.stringify(engine.directions) === JSON.stringify(reference.directions);
  const pass = languageSpecs && languageBaseline && directionMatches;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS :lang() extended ranges and :dir() text direction compared with Chromium`);
  if (!pass) console.error(JSON.stringify({ selectors, directions, engine, reference, expectedLanguages, expectedSupports }, null, 2));
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
