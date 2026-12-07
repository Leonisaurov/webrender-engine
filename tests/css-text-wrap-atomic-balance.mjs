import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const tokens = ['This', 'is', 'a', 'balanced', 'line', 'breaking', 'example', 'with', 'several', 'words', 'and', 'unequal', 'lengths', 'to', 'make', 'the', 'final', 'line', 'short'];
const paragraph = tokens.join(' ');
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });

try {
  const page = await browser.newPage({ viewport: { width: 600, height: 500 } });
  await page.goto(`${base}/?vw=600&vh=500`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(tokens => {
    const engine = window.__ENGINE__, d = engine.document;
    const paragraph = tokens.join(' ');
    const make = (id, style, atomic = true) => {
      const parent = d.createElement('div');
      parent.setAttribute('data-balance-case', id);
      parent.style.cssText = `position:fixed;left:8px;top:${id === 'auto' ? 8 : 220}px;width:215px;margin:0;padding:0;border:0;font:16px/20px Arial,sans-serif;${style}`;
      if (atomic) {
        for (const [index, token] of tokens.entries()) {
          const item = d.createElement('span');
          item.setAttribute('data-balance-item', '');
          item.style.cssText = 'display:inline-block;margin:0;padding:0;border:0';
          item.textContent = token;
          parent.appendChild(item);
          if (index + 1 < tokens.length) parent.appendChild(d.createTextNode(' '));
        }
      } else {
        parent.textContent = paragraph;
      }
      d.body.appendChild(parent);
      return parent;
    };
    const auto = make('auto', 'text-wrap:wrap');
    const balanced = make('balanced', 'text-wrap:balance');
    const plainAuto = make('plain-auto', 'text-wrap:wrap', false);
    const plainBalanced = make('plain-balanced', 'text-wrap:balance', false);
    engine.flushLayout(); engine.paint();
    const read = parent => {
      const rows = new Map();
      for (const item of parent.querySelectorAll('[data-balance-item]')) {
        const box = item._primaryBox;
        const top = Math.round(box.y * 10) / 10;
        const row = rows.get(top) ?? { left: box.x, right: box.x + box.width, words: [] };
        row.left = Math.min(row.left, box.x);
        row.right = Math.max(row.right, box.x + box.width);
        row.words.push(item.textContent);
        rows.set(top, row);
      }
      return [...rows.values()].map(row => ({ width: row.right - row.left, words: row.words }));
    };
    const readPlain = parent => parent._primaryBox.lines.map(line => {
      const left = Math.min(...line.items.map(item => item.x));
      const right = Math.max(...line.items.map(item => item.x + item.width));
      return { width: right - left, text: line.items.map(item => item.fragment?.text ?? '').join('') };
    });
    const result = { auto: read(auto), balanced: read(balanced), plainAuto: readPlain(plainAuto), plainBalanced: readPlain(plainBalanced) };
    auto.remove(); balanced.remove(); plainAuto.remove(); plainBalanced.remove();
    return result;
  }, tokens);

  const reference = await browser.newPage({ viewport: { width: 600, height: 500 } });
  await reference.goto('about:blank');
  await reference.evaluate(tokens => {
    document.open();
    document.write(`<!doctype html><style>html,body{margin:0}</style>${['auto', 'balanced'].map((id, index) =>
      `<div data-balance-case="${id}" style="position:fixed;left:8px;top:${index ? 220 : 8}px;width:215px;margin:0;padding:0;border:0;font:16px/20px Arial,sans-serif;text-wrap:${index ? 'balance' : 'wrap'}">${tokens.map(token => `<span data-balance-item style="display:inline-block;margin:0;padding:0;border:0">${token}</span>`).join(' ')}</div>`).join('')}`);
    document.close();
  }, tokens);
  const expected = await reference.evaluate(() => {
    const rowsFor = parent => {
      const rows = new Map();
      for (const item of parent.querySelectorAll('[data-balance-item]')) {
        const box = item.getBoundingClientRect();
        const top = Math.round(box.top * 10) / 10;
        const row = rows.get(top) ?? { left: box.left, right: box.right, words: [] };
        row.left = Math.min(row.left, box.left);
        row.right = Math.max(row.right, box.right);
        row.words.push(item.textContent);
        rows.set(top, row);
      }
      return [...rows.values()].map(row => ({ width: row.right - row.left, words: row.words }));
    };
    return Object.fromEntries([...document.querySelectorAll('[data-balance-case]')].map(parent =>
      [parent.getAttribute('data-balance-case'), rowsFor(parent)]));
  });

  const score = rows => {
    const mean = rows.reduce((sum, row) => sum + row.width, 0) / rows.length;
    return rows.reduce((sum, row) => sum + (row.width - mean) ** 2, 0);
  };
  const sameBreaks = (left, right) => JSON.stringify(left.map(row => row.words)) ===
    JSON.stringify(right.map(row => row.words));
  const widthsMatch = (left, right) => left.length === right.length && left.every((row, index) =>
    Math.abs(row.width - right[index].width) < 1);
  const pass = sameBreaks(actual.auto, expected.auto) && sameBreaks(actual.balanced, expected.balanced) &&
    widthsMatch(actual.auto, expected.auto) && widthsMatch(actual.balanced, expected.balanced) &&
    actual.balanced.length === expected.balanced.length &&
    actual.balanced.length === actual.auto.length && score(actual.balanced) < score(actual.auto) &&
    score(expected.balanced) < score(expected.auto) &&
    actual.plainBalanced.length === actual.plainAuto.length && score(actual.plainBalanced) < score(actual.plainAuto);
  console.log(`${pass ? 'PASS' : 'FAIL'} text-wrap:balance plans lines with inline atomic content`);
  console.log(JSON.stringify({ actual, chromium: expected }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
