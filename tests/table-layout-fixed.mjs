import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeRow = (cells) => {
      const row = d.createElement('tr');
      for (const { text = '', style = '' } of cells) {
        const cell = d.createElement('td');
        cell.textContent = text;
        if (style) cell.style.cssText = style;
        row.appendChild(cell);
      }
      return row;
    };
    const makeTable = (style) => {
      const table = d.createElement('table');
      table.style.cssText = `position:fixed;left:0;top:0;width:300px;border-spacing:0;${style}`;
      const body = d.createElement('tbody');
      table.appendChild(body);
      d.body.appendChild(table);
      return { table, body };
    };

    const withCols = makeTable('table-layout:fixed');
    const group = d.createElement('colgroup');
    const col = d.createElement('col');
    col.style.cssText = 'width:60px';
    group.appendChild(col);
    withCols.table.insertBefore(group, withCols.body);
    withCols.body.appendChild(makeRow([{ text: 'first row width ignored', style: 'width:100px' }, { text: 'second' }]));
    withCols.body.appendChild(makeRow([{ text: 'a very long later-row value that must not resize the first track', style: 'width:280px' }, { text: 'later' }]));

    const withFirstRow = makeTable('table-layout:fixed');
    withFirstRow.body.appendChild(makeRow([{ text: 'first', style: 'width:100px' }, { text: 'auto' }]));
    withFirstRow.body.appendChild(makeRow([{ text: 'long later content', style: 'width:280px' }, { text: 'later' }]));

    const autoTable = makeTable('table-layout:fixed;width:auto');
    autoTable.body.appendChild(makeRow([{ text: 'auto width' }]));

    const emptyTable = makeTable('table-layout:fixed;empty-cells:hide');
    emptyTable.body.appendChild(makeRow([{ text: '' }, { text: 'visible' }]));
    const collapsedTable = makeTable('table-layout:fixed;empty-cells:hide;border-collapse:collapse');
    collapsedTable.body.appendChild(makeRow([{ text: '' }, { text: 'visible' }]));
    engine.invalidate('style');
    engine.flushLayout();

    const widths = table => table.table._primaryBox._tableCells.slice(0, 2).map(cell => Math.round(cell.width));
    const emptyFlags = emptyTable.table._primaryBox._tableCells.map(cell => !!cell.box._hideEmptyCellPaint);
    const supports = engine.scriptRuntime.evalScript(`JSON.stringify([
      CSS.supports('table-layout','fixed'), CSS.supports('table-layout','auto'), CSS.supports('table-layout','balanced'),
      CSS.supports('border-collapse','collapse'), CSS.supports('border-collapse','grid'),
      CSS.supports('border-spacing','2px 4px'), CSS.supports('border-spacing','-1px'), CSS.supports('border-spacing','10%'),
      CSS.supports('empty-cells','hide'), CSS.supports('empty-cells','collapse')
    ])`);
    const result = {
      columns: widths(withCols),
      firstRow: widths(withFirstRow),
      autoWidthUsesAutomaticMode: autoTable.table._primaryBox.tableLayoutFixed === false,
      emptyFlags,
      collapsedEmptyFlags: collapsedTable.table._primaryBox._tableCells.map(cell => !!cell.box._hideEmptyCellPaint),
      supports,
    };
    for (const item of [withCols, withFirstRow, autoTable, emptyTable, collapsedTable]) item.table.remove();
    engine.invalidate('style'); engine.flushLayout();
    return result;
  });

  const ok = JSON.stringify(actual.columns) === '[60,240]' &&
    JSON.stringify(actual.firstRow) === '[100,200]' &&
    actual.autoWidthUsesAutomaticMode && JSON.stringify(actual.emptyFlags) === '[true,false]' &&
    JSON.stringify(actual.collapsedEmptyFlags) === '[false,false]' &&
    actual.supports === '[true,true,false,true,false,true,false,false,true,false]';
  console.log(`${ok ? 'PASS' : 'FAIL'} table-layout fixed, empty-cells y validación de propiedades`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
