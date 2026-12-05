import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const css = `
      .nest-parent {
        --before: kept;
        --tokens: { color: blue; };
        & > .nest-child { --explicit: matched; }
        --after: kept;
        @media (min-width: 700px) {
          --media-declaration: active;
          --media-tokens: { display: block; };
          .nest-grandchild { --media-descendant: matched; }
        }
        @supports (display: grid) {
          --supports-declaration: active;
          .nest-supported-child { --supports-descendant: matched; }
        }
        .nest-escaped\\,name { --escaped-comma: matched; }
      }
      .nest-list, #nest-specificity {
        & .nest-target { --specificity: nested; }
      }
      .nest-list .nest-target { --specificity: ordinary; }
      .nest-implicit {
        .nest-implicit-child { --implicit: matched; }
      }
    `;
    const engine = window.__ENGINE__;
    const d = engine.document;
    const make = (doc, tag, id, className, parent) => {
      const element = doc.createElement(tag);
      element.id = id;
      element.className = className;
      parent.appendChild(element);
      return element;
    };
    const createFixture = doc => {
      const root = doc.createElement('div');
      root.style.cssText = 'position:fixed;left:-3000px;top:0;visibility:hidden';
      const parent = make(doc, 'div', 'nest-parent', 'nest-parent', root);
      const child = make(doc, 'div', 'nest-child', 'nest-child', parent);
      make(doc, 'div', 'nest-grandchild', 'nest-grandchild', child);
      make(doc, 'div', 'nest-supported-child', 'nest-supported-child', parent);
      make(doc, 'div', 'nest-escaped-child', 'nest-escaped,name', parent);
      const list = make(doc, 'div', 'nest-list', 'nest-list', root);
      make(doc, 'div', 'nest-target', 'nest-target', list);
      const implicit = make(doc, 'div', 'nest-implicit', 'nest-implicit', root);
      make(doc, 'div', 'nest-implicit-child', 'nest-implicit-child', implicit);
      doc.body.appendChild(root);
      return root;
    };
    createFixture(d);
    const engineSheet = window.__auroraParseCSS(css);
    engine.styleSheets.push(engineSheet);
    createFixture(document);
    const hostStyle = document.createElement('style');
    hostStyle.textContent = css;
    document.head.appendChild(hostStyle);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const engineValues = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify([
      getComputedStyle(document.getElementById('nest-parent')).getPropertyValue('--before').trim(),
      getComputedStyle(document.getElementById('nest-parent')).getPropertyValue('--tokens').trim(),
      getComputedStyle(document.getElementById('nest-parent')).getPropertyValue('--after').trim(),
      getComputedStyle(document.getElementById('nest-child')).getPropertyValue('--explicit').trim(),
      getComputedStyle(document.getElementById('nest-parent')).getPropertyValue('--media-declaration').trim(),
      getComputedStyle(document.getElementById('nest-parent')).getPropertyValue('--media-tokens').trim(),
      getComputedStyle(document.getElementById('nest-grandchild')).getPropertyValue('--media-descendant').trim(),
      getComputedStyle(document.getElementById('nest-parent')).getPropertyValue('--supports-declaration').trim(),
      getComputedStyle(document.getElementById('nest-supported-child')).getPropertyValue('--supports-descendant').trim(),
      getComputedStyle(document.getElementById('nest-escaped-child')).getPropertyValue('--escaped-comma').trim(),
      getComputedStyle(document.getElementById('nest-target')).getPropertyValue('--specificity').trim(),
      getComputedStyle(document.getElementById('nest-implicit-child')).getPropertyValue('--implicit').trim()
    ])`));
    const hostValues = [
      getComputedStyle(document.querySelector('#nest-parent')).getPropertyValue('--before').trim(),
      getComputedStyle(document.querySelector('#nest-parent')).getPropertyValue('--tokens').trim(),
      getComputedStyle(document.querySelector('#nest-parent')).getPropertyValue('--after').trim(),
      getComputedStyle(document.querySelector('#nest-child')).getPropertyValue('--explicit').trim(),
      getComputedStyle(document.querySelector('#nest-parent')).getPropertyValue('--media-declaration').trim(),
      getComputedStyle(document.querySelector('#nest-parent')).getPropertyValue('--media-tokens').trim(),
      getComputedStyle(document.querySelector('#nest-grandchild')).getPropertyValue('--media-descendant').trim(),
      getComputedStyle(document.querySelector('#nest-parent')).getPropertyValue('--supports-declaration').trim(),
      getComputedStyle(document.querySelector('#nest-supported-child')).getPropertyValue('--supports-descendant').trim(),
      getComputedStyle(document.querySelector('#nest-escaped-child')).getPropertyValue('--escaped-comma').trim(),
      getComputedStyle(document.querySelector('#nest-target')).getPropertyValue('--specificity').trim(),
      getComputedStyle(document.querySelector('#nest-implicit-child')).getPropertyValue('--implicit').trim(),
    ];
    const count = engineSheet.rules.filter(rule => 'selectorText' in rule).length;
    engine.styleSheets.splice(engine.styleSheets.indexOf(engineSheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return { engineValues, hostValues, count };
  });
  const expected = ['kept', '{ color: blue; }', 'kept', 'matched', 'active', '{ display: block; }', 'matched', 'active', 'matched', 'matched', 'nested', 'matched'];
  const pass = JSON.stringify(result.engineValues) === JSON.stringify(expected) &&
    JSON.stringify(result.engineValues) === JSON.stringify(result.hostValues) && result.count >= 10;
  console.log(`${pass ? 'PASS' : 'FAIL'} CSS Nesting syntax, declaration order, specificity, and nested conditions match Chromium`);
  if (!pass) {
    console.error(JSON.stringify({ expected, ...result }));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
