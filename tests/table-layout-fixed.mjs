import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?vw=900&vh=700`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const actual = await page.evaluate(() => {
    const engine = window.__ENGINE__, d = engine.document;
    const makeRow = (cells, style = '') => {
      const row = d.createElement('tr');
      if (style) row.style.cssText = style;
      for (const { text = '', style = '', rowspan = null, colspan = null } of cells) {
        const cell = d.createElement('td');
        cell.textContent = text;
        if (style) cell.style.cssText = style;
        if (rowspan !== null) cell.setAttribute('rowspan', String(rowspan));
        if (colspan !== null) cell.setAttribute('colspan', String(colspan));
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

    const autoColumnTable = makeTable('table-layout:auto;width:auto');
    const autoColumn = d.createElement('col');
    autoColumn.style.cssText = 'width:120px';
    autoColumnTable.table.insertBefore(autoColumn, autoColumnTable.body);
    autoColumnTable.body.appendChild(makeRow([{ text: 'x' }]));

    const autoTable = makeTable('table-layout:fixed;width:auto');
    autoTable.body.appendChild(makeRow([{ text: 'auto width' }]));

    const captionTable = makeTable('table-layout:auto;width:auto');
    const topCaption = d.createElement('caption');
    topCaption.textContent = 'A caption that sets the intrinsic width of its table';
    topCaption.style.cssText = 'caption-side:top;padding:3px 0';
    const bottomCaption = d.createElement('caption');
    bottomCaption.textContent = 'Bottom caption';
    bottomCaption.style.cssText = 'caption-side:bottom;padding:2px 0';
    captionTable.table.insertBefore(topCaption, captionTable.body);
    captionTable.table.appendChild(bottomCaption);
    const captionRow = makeRow([{ text: 'short' }]);
    captionTable.body.appendChild(captionRow);

    const rowspanTable = makeTable('table-layout:fixed;width:200px');
    const tallRow = makeRow([{ text: 'tall spanning cell', style: 'height:80px;width:100px', rowspan: 2 }, { text: 'first row', style: 'width:100px' }]);
    const shortRow = makeRow([{ text: 'second row' }]);
    rowspanTable.body.append(tallRow, shortRow);

    const zeroRowspanTable = makeTable('table-layout:fixed;width:200px');
    const zeroSpanFirst = makeRow([{ text: 'group spanning cell', rowspan: 0 }, { text: 'first row' }]);
    const zeroSpanSecond = makeRow([{ text: 'second row' }]);
    const zeroSpanThird = makeRow([{ text: 'third row' }]);
    zeroRowspanTable.body.append(zeroSpanFirst, zeroSpanSecond, zeroSpanThird);

    const collapsedRowTable = makeTable('table-layout:fixed;width:100px;border-spacing:0');
    const visibleRowBefore = makeRow([{ text: 'before' }]);
    const collapsedRow = makeRow([{ text: 'hidden row' }], 'visibility:collapse;height:100px');
    const visibleRowAfter = makeRow([{ text: 'after' }]);
    collapsedRowTable.body.append(visibleRowBefore, collapsedRow, visibleRowAfter);

    const collapsedBordersTable = makeTable('table-layout:fixed;width:200px;border-collapse:collapse');
    collapsedBordersTable.body.appendChild(makeRow([
      { text: 'left', style: 'width:100px;border-right:4px solid red;border-bottom:6px solid red' },
      { text: 'right', style: 'width:100px;border-left:2px solid blue' },
    ], 'border-bottom:6px solid green'));
    collapsedBordersTable.body.appendChild(makeRow([
      { text: 'next left', style: 'border-top:1px solid blue' },
      { text: 'next right' },
    ]));

    const columnBordersTable = makeTable('table-layout:fixed;width:200px;border-collapse:collapse');
    const columnGroup = d.createElement('colgroup');
    const borderedColumn = d.createElement('col');
    borderedColumn.style.cssText = 'width:100px;border-right:6px solid green';
    const nextColumn = d.createElement('col');
    nextColumn.style.cssText = 'width:100px';
    columnGroup.append(borderedColumn, nextColumn);
    columnBordersTable.table.insertBefore(columnGroup, columnBordersTable.body);
    columnBordersTable.body.appendChild(makeRow([
      { text: 'left', style: 'width:100px;border-right:4px solid red' },
      { text: 'right', style: 'width:100px;border-left:2px solid blue' },
    ]));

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
      CSS.supports('empty-cells','hide'), CSS.supports('empty-cells','collapse'),
      CSS.supports('caption-side','block-start'), CSS.supports('caption-side','inline-start')
    ])`);
    const result = {
      columns: widths(withCols),
      firstRow: widths(withFirstRow),
      autoColumnWidth: Math.round(autoColumnTable.table._primaryBox._tableCells[0].width),
      autoWidthUsesAutomaticMode: autoTable.table._primaryBox.tableLayoutFixed === false,
      captions: {
        topBeforeRows: topCaption._primaryBox.y < captionRow._primaryBox.y,
        bottomAfterRows: bottomCaption._primaryBox.y >= captionRow._primaryBox.y + captionRow._primaryBox.height,
        tableWidth: captionTable.table._primaryBox.width,
        captionWidth: topCaption._primaryBox.width,
      },
      rowspan: {
        firstRowNextCellX: tallRow.children[1]._primaryBox.x,
        secondRowCellX: shortRow.children[0]._primaryBox.x,
        cellHeight: tallRow.children[0]._primaryBox.height,
        rowTrackHeight: tallRow._primaryBox.height + shortRow._primaryBox.height,
      },
      zeroRowspanColumns: [
        zeroSpanFirst.children[1]._primaryBox.x,
        zeroSpanSecond.children[0]._primaryBox.x,
        zeroSpanThird.children[0]._primaryBox.x,
      ],
      collapsedRow: {
        height: collapsedRow._primaryBox.height,
        tableHeight: collapsedRowTable.table._primaryBox.contentH,
        visibleRowsHeight: visibleRowBefore._primaryBox.height + visibleRowAfter._primaryBox.height,
        cellVisibility: collapsedRow.children[0]._primaryBox.style.visibility,
      },
      collapsedBorders: (() => {
        const cells = collapsedBordersTable.table._primaryBox._tableCells.slice(0, 4);
        const read = (placed, side) => {
          const border = placed.box.borders[{ top: 0, right: 1, bottom: 2, left: 3 }[side]];
          return { width: border.width, color: [border.color.r, border.color.g, border.color.b] };
        };
        return {
          vertical: [read(cells[0], 'right'), read(cells[1], 'left')],
          horizontal: [read(cells[0], 'bottom'), read(cells[1], 'bottom'), read(cells[2], 'top'), read(cells[3], 'top')],
        };
      })(),
      columnBorders: columnBordersTable.table._primaryBox._tableCells.slice(0, 2).map((cell, index) => {
        const border = cell.box.borders[index === 0 ? 1 : 3];
        return { width: border.width, color: [border.color.r, border.color.g, border.color.b] };
      }),
      emptyFlags,
      collapsedEmptyFlags: collapsedTable.table._primaryBox._tableCells.map(cell => !!cell.box._hideEmptyCellPaint),
      supports,
    };
    for (const item of [withCols, withFirstRow, autoColumnTable, autoTable, captionTable, rowspanTable, zeroRowspanTable, collapsedRowTable, collapsedBordersTable, columnBordersTable, emptyTable, collapsedTable]) item.table.remove();
    engine.invalidate('style'); engine.flushLayout();
    return result;
  });

  const ok = JSON.stringify(actual.columns) === '[60,240]' &&
    JSON.stringify(actual.firstRow) === '[100,200]' &&
    actual.autoColumnWidth === 120 &&
    actual.autoWidthUsesAutomaticMode && JSON.stringify(actual.emptyFlags) === '[true,false]' &&
    actual.captions.topBeforeRows && actual.captions.bottomAfterRows && actual.captions.tableWidth >= actual.captions.captionWidth &&
    actual.rowspan.firstRowNextCellX === actual.rowspan.secondRowCellX &&
    actual.rowspan.cellHeight >= actual.rowspan.rowTrackHeight - 1 &&
    actual.zeroRowspanColumns[0] === actual.zeroRowspanColumns[1] &&
    actual.zeroRowspanColumns[1] === actual.zeroRowspanColumns[2] &&
    actual.collapsedRow.height === 0 && actual.collapsedRow.tableHeight === actual.collapsedRow.visibleRowsHeight &&
    actual.collapsedRow.cellVisibility === 'collapse' &&
    actual.collapsedBorders.vertical.every(border => border.width === 2 && border.color[0] === 255) &&
    actual.collapsedBorders.horizontal[0].width === 3 && actual.collapsedBorders.horizontal[2].width === 3 &&
    actual.collapsedBorders.horizontal[0].color[0] === 255 && actual.collapsedBorders.horizontal[2].color[0] === 255 &&
    actual.collapsedBorders.horizontal[1].width === 3 && actual.collapsedBorders.horizontal[3].width === 3 &&
    actual.collapsedBorders.horizontal[1].color[1] === 128 && actual.collapsedBorders.horizontal[3].color[1] === 128 &&
    actual.columnBorders.every(border => border.width === 3 && border.color[1] === 128) &&
    JSON.stringify(actual.collapsedEmptyFlags) === '[false,false]' &&
    actual.supports === '[true,true,false,true,false,true,false,false,true,false,true,false]';
  console.log(`${ok ? 'PASS' : 'FAIL'} tablas: layout fijo, rowspan, empty-cells y gramática CSS`);
  if (!ok) {
    console.error(JSON.stringify(actual, null, 2));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
