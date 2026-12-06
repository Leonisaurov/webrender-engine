import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const imports = [
  '@import "assets/a/*literal*/;and{braces}.css";',
  '@import url(assets/a\\)b.css);',
  '@import url(assets/a\\ b.css) layer(theme.foo) supports(display: grid) screen and (min-width: 640px);',
  '@import"joined.css";',
  '@import/* comment between tokens */"comment.css";',
  '@import "line\\\ncontinued.css";',
];
const invalidImports = ['@import url(foo bar.css);', '@import url("x.css" junk);'];
const quotedCss = '.before { --literal: "};/*text*/;{"; color: red; } .after { color: blue; }';

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport: { width: 420, height: 260 } });
  await enginePage.goto(`${base}/?vw=420&vh=260`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engine = await enginePage.evaluate(({ imports, invalidImports, quotedCss }) => {
    const parseImports = values => values.map(source => {
      const sheet = window.__auroraParseCSS(source);
      const rule = sheet.rules.find(candidate => candidate.type === 'import');
      return rule ? { url: rule.url, layerName: rule.layerName } : null;
    });
    const sheet = window.__auroraParseCSS(quotedCss);
    return {
      imports: parseImports(imports), invalidImports: parseImports(invalidImports),
      quotedRules: sheet.rules.map(rule => ({ selector: rule.selectorText, declarations: rule.declarations })),
    };
  }, { imports, invalidImports, quotedCss });

  const referencePage = await browser.newPage({ viewport: { width: 420, height: 260 } });
  await referencePage.goto('about:blank');
  const reference = await referencePage.evaluate(({ imports, invalidImports, quotedCss }) => {
    const parseImport = source => {
      const style = document.createElement('style');
      document.head.appendChild(style);
      try {
        style.sheet.insertRule(source, 0);
        const rule = style.sheet.cssRules[0];
        return rule instanceof CSSImportRule ? { url: rule.href, layerName: rule.layerName ?? null } : null;
      } catch { return null; }
      finally { style.remove(); }
    };
    const style = document.createElement('style');
    style.textContent = quotedCss; document.head.appendChild(style);
    const quotedRules = Array.from(style.sheet.cssRules, rule => ({
      selector: rule.selectorText,
      declarations: rule.style.cssText,
      literal: rule.style.getPropertyValue('--literal'),
    }));
    style.remove();
    return {
      imports: imports.map(parseImport), invalidImports: invalidImports.map(parseImport), quotedRules,
    };
  }, { imports, invalidImports, quotedCss });

  const importsMatch = engine.imports.every((value, index) =>
    value?.url === reference.imports[index]?.url && value?.layerName === reference.imports[index]?.layerName);
  const invalidMatch = engine.invalidImports.every((value, index) => value === reference.invalidImports[index]);
  const quoted = engine.quotedRules[0]?.declarations ?? [];
  const engineLiteral = quoted.find(declaration => declaration.prop === '--literal')?.value ?? '';
  const nativeLiteral = reference.quotedRules[0]?.literal ?? '';
  const quotedMatches = engine.quotedRules.length === 2 && reference.quotedRules.length === 2 &&
    engine.quotedRules.map(rule => rule.selector).join(',') === reference.quotedRules.map(rule => rule.selector).join(',') &&
    engineLiteral === nativeLiteral;
  const pass = importsMatch && invalidMatch && quotedMatches;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS comments, quoted delimiters and @import URLs/escapes match Chromium`);
  if (!pass) console.error(JSON.stringify({ engine, reference }, null, 2));
  if (!pass) process.exitCode = 1;
  await referencePage.close();
} finally {
  await browser.close();
}
