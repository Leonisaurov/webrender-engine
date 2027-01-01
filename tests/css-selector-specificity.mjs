import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${base}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const css = `
      .specificity-target.foo.bar { font-size: 12px; }
      :where(.specificity-target.foo.bar.qux) { font-size: 48px; }
      :where(#specificity-root) .specificity-target { color: red; }
      .specificity-target { color: blue; }
      table.wikitable > * > tr > th { color: red; }
      table.wikitable > * > tr > td { color: green; }
    `;
    const makeFixture = doc => {
      const root = doc.createElement('div'); root.id = 'specificity-root';
      const target = doc.createElement('span'); target.className = 'specificity-target foo bar qux';
      root.appendChild(target); doc.body.appendChild(root);
      const table=doc.createElement('table');table.className='wikitable';
      const body=doc.createElement('tbody'),row=doc.createElement('tr'),header=doc.createElement('th'),cell=doc.createElement('td');
      header.textContent='header';cell.textContent='cell';row.appendChild(header);row.appendChild(cell);body.appendChild(row);table.appendChild(body);doc.body.appendChild(table);
    };
    const engine = window.__ENGINE__;
    makeFixture(engine.document);
    const sheet = window.__auroraParseCSS(css);
    engine.styleSheets.push(sheet);
    makeFixture(document);
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    const engineValues = JSON.parse(engine.scriptRuntime.evalScript(`JSON.stringify({color:getComputedStyle(document.querySelector('.specificity-target')).color,fontSize:getComputedStyle(document.querySelector('.specificity-target')).fontSize,header:getComputedStyle(document.querySelector('table.wikitable th')).color,cell:getComputedStyle(document.querySelector('table.wikitable td')).color})`));
    const chromiumStyle = getComputedStyle(document.querySelector('.specificity-target'));
    const chromiumValues = { color:chromiumStyle.color, fontSize:chromiumStyle.fontSize, header:getComputedStyle(document.querySelector('table.wikitable th')).color, cell:getComputedStyle(document.querySelector('table.wikitable td')).color };
    engine.styleSheets.splice(engine.styleSheets.indexOf(sheet), 1);
    engine.invalidate('style'); engine.computeAllStyles(); engine.layoutDocument();
    return { engineValues, chromiumValues };
  });
  assert.deepEqual(result.engineValues, { color:'rgb(0, 0, 255)', fontSize:'12px', header:'rgb(255, 0, 0)', cell:'rgb(0, 128, 0)' });
  assert.deepEqual(result.engineValues, result.chromiumValues);
  console.log('PASS CSS :where() specificity and table child-combinator application match Chromium');
} finally { await browser.close(); }
