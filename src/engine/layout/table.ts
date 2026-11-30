// Layout de tablas — display:table/row/cell con algoritmo automático
// simplificado: mide el max-content de cada celda, distribuye el ancho
// disponible proporcionalmente, respeta colspan y border-collapse/spacing.

import { Element, ELEMENT_NODE } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { Box } from './box';
import { LayoutEngine, ContainingBlock, INTRINSIC_SENTINEL, applyAutoMargins } from './layout';

export function createTableLayout(engine: LayoutEngine) {
  // cellpadding= en la tabla ancestro: padding por defecto de las celdas
  // (HTML §14.3.2). Pierde frente a un padding CSS explícito en la celda.
  const cellPaddingFromAttr = (cellEl: Element): number | null => {
    let p: Element | null = cellEl.parentElement;
    while (p) {
      if (p.tagName === 'table') {
        const cp = p.getAttribute('cellpadding');
        return cp && NUM_RE.test(cp) ? parseInt(cp, 10) : null;
      }
      p = p.parentElement;
    }
    return null;
  };
  const NUM_RE = /^\d+$/;
  const cellPadsFor = (cellEl: Element, cellStyle: ComputedStyle, containerW: number | undefined): number[] => {
    const attr = cellPaddingFromAttr(cellEl);
    if (attr !== null && !cellStyle.has('padding-top') && !cellStyle.has('padding-left')) {
      return [attr, attr, attr, attr];
    }
    return engine.resolveSideLengths(cellStyle, 'padding', containerW);
  };

  return function layoutTable(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const box = new Box(el, cs);
    box.x = absX;
    box.y = absY;
    box.display = 'table';
    box.positioned = cs.position;
    const containerW = cb.width;

    const margins = engine.readMargins(cs, containerW);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    box.marginTopAuto = margins.topAuto; box.marginRightAuto = margins.rightAuto;
    box.marginBottomAuto = margins.bottomAuto; box.marginLeftAuto = margins.leftAuto;
    const paddings = engine.resolveSideLengths(cs, 'padding', containerW);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = engine.readBorders(cs, containerW);
    box.borderRadius = engine.readRadii(cs, undefined, undefined);

    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;

    const explicitW = engine.resolveLen(cs, cs.get('width'), containerW, undefined, 'x');
    const tableW = explicitW !== null
      ? Math.max(0, cs.boxSizing === 'border-box' ? explicitW - padW - borderW : explicitW)
      : (containerW >= INTRINSIC_SENTINEL - 1 ? INTRINSIC_SENTINEL : Math.max(0, containerW - padW - borderW));

    const collapse = cs.get('border-collapse') === 'collapse';
    const spacingRaw = cs.get('border-spacing');
    const spacing = collapse ? 0 : (parseFloat(spacingRaw) || 0);

    // Recopilar filas: tr directos, secciones (tbody/thead/tfoot), celdas huérfanas
    interface RowDef { cells: Array<{ el: Element; style: ComputedStyle; colspan: number; rowspan: number }>; element: Element | null }
    const rows: RowDef[] = [];
    const collectRows = (container: Element) => {
      for (const child of container.children) {
        const st = child._computedStyle as ComputedStyle | undefined;
        if (!st || st.display === 'none') continue;
        if (child.tagName === 'tr') {
          const cells = collectCells(child);
          rows.push({ cells, element: child });
        } else if (['tbody', 'thead', 'tfoot'].includes(child.tagName)) {
          collectRows(child);
        } else if (['td', 'th'].includes(child.tagName)) {
          // celda huérfana: fila anónima
          const cells = [{ el: child, style: st, colspan: 1, rowspan: 1 }];
          rows.push({ cells, element: null });
        }
      }
    };
    const collectCells = (tr: Element) => {
      const cells: RowDef['cells'] = [];
      for (const cell of tr.children) {
        const st = cell._computedStyle as ComputedStyle | undefined;
        if (!st || st.display === 'none') continue;
        if (!['td', 'th'].includes(cell.tagName)) continue;
        const colspan = Math.max(1, parseInt(cell.getAttribute('colspan') ?? '1', 10) || 1);
        const rowspan = Math.max(1, parseInt(cell.getAttribute('rowspan') ?? '1', 10) || 1);
        cells.push({ el: cell, style: st, colspan, rowspan });
      }
      return cells;
    };
    collectRows(el);

    // Columnas: número total
    let colCount = 0;
    for (const row of rows) {
      let c = 0;
      for (const cell of row.cells) c += cell.colspan;
      colCount = Math.max(colCount, c);
    }
    colCount = Math.max(colCount, 1);

    // Medir max-content por columna
    const colIntrinsic = new Array(colCount).fill(0);
    for (const row of rows) {
      let c = 0;
      for (const cell of row.cells) {
        const cellBorders = engine.readBorders(cell.style, undefined);
        const cellPads = cellPadsFor(cell.el, cell.style, undefined);
        const cellPadW = cellPads[1] + cellPads[3];
        const cellBorderW = cellBorders[1].width + cellBorders[3].width;
        const iw = engine.measureIntrinsicWidth(cell.el) + cellPadW + cellBorderW;
        for (let k = 0; k < cell.colspan; k++) {
          colIntrinsic[c + k] = Math.max(colIntrinsic[c + k], iw / cell.colspan);
        }
        c += cell.colspan;
      }
    }

    // Distribuir ancho
    const totalIntrinsic = colIntrinsic.reduce((a, b) => a + b, 0) + spacing * Math.max(0, colCount - 1);
    const colWidths: number[] = [];
    if (tableW >= INTRINSIC_SENTINEL - 1 || totalIntrinsic >= tableW) {
      // ancho natural (o más grande): usar intrínseco
      for (let i = 0; i < colCount; i++) colWidths.push(colIntrinsic[i]);
    } else {
      // repartir el extra proporcionalmente al intrínseco
      const extra = tableW - totalIntrinsic;
      for (let i = 0; i < colCount; i++) {
        const share = totalIntrinsic > 0 ? colIntrinsic[i] / totalIntrinsic : 1 / colCount;
        colWidths.push(colIntrinsic[i] + extra * share);
      }
    }

    const cellOffsetsX: number[] = [];
    let accX = 0;
    for (let i = 0; i < colCount; i++) {
      cellOffsetsX.push(accX);
      accX += colWidths[i] + spacing;
    }

    // Layout de celdas por fila → medir alturas
    interface PlacedCell { cell: RowDef['cells'][0]; rowIdx: number; x: number; width: number; box: Box }
    const rowHeights: number[] = [];
    const placedCells: PlacedCell[] = [];
    // rowspans afectan alturas: simplificación (rowspan>1 se trata como altura distribuida)
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      let c = 0;
      let maxH = 0;
      for (const cell of row.cells) {
        const cellW = colWidths.slice(c, c + cell.colspan).reduce((a, b) => a + b, 0) + spacing * (cell.colspan - 1);
        const cellX = cellOffsetsX[c] ?? 0;
        const cellStyle = cell.style;
        const cellBorders = engine.readBorders(cellStyle, cellW);
        const cellPads = cellPadsFor(cell.el, cellStyle, cellW);
        const cellPadW = cellPads[1] + cellPads[3];
        const cellBorderW = cellBorders[1].width + cellBorders[3].width;
        const innerW = Math.max(0, cellW - cellPadW - cellBorderW);
        const probe = engine.layoutElement(cell.el, cellStyle, {
          width: innerW, height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0);
        const cellBox = probe;
        // restaurar el box model real de la celda (layoutElement pudo re-calculado con width=innerW)
        cellBox.paddingLeft = cellPads[3]; cellBox.paddingRight = cellPads[1];
        cellBox.paddingTop = cellPads[0]; cellBox.paddingBottom = cellPads[2];
        cellBox.borders = cellBorders;
        cellBox.width = cellW;
        cellBox.contentW = innerW;
        cellBox.x = 0; cellBox.y = 0;
        (cell.el as any)._primaryBox = cellBox;
        placedCells.push({ cell, rowIdx: r, x: cellX, width: cellW, box: cellBox });
        maxH = Math.max(maxH, cellBox.marginBoxH);
        c += cell.colspan;
      }
      rowHeights.push(maxH);
    }

    const cellOffsetsY: number[] = [];
    let accY = 0;
    for (let r = 0; r < rows.length; r++) {
      cellOffsetsY.push(accY);
      accY += rowHeights[r] + spacing;
    }
    const tableH = accY - (rows.length > 0 ? spacing : 0);

    // Colocar celdas
    for (const pc of placedCells) {
      const targetX = box.contentX + pc.x;
      const targetY = box.contentY + cellOffsetsY[pc.rowIdx];
      engine.shiftBox(pc.box, targetX - pc.box.x, targetY - pc.box.y);
      pc.box.cellRow = pc.rowIdx;
      box.children.push(pc.box);
    }

    box.contentW = colWidths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, colCount - 1);
    box.contentH = tableH;
    box.width = box.contentW + padW + borderW;
    box.height = box.contentH + padH + borderH;
    (box as any)._tableRows = rows;
    (box as any)._tableCells = placedCells;
    (box as any)._tableCollapse = collapse;
    (box as any)._tableSpacing = spacing;

    // centrado con márgenes auto
    applyAutoMargins(box, containerW);

    // relative
    {
      const top = engine.resolveLen(cs, cs.get('top'), undefined, engine.viewport.height, 'y');
      const left = engine.resolveLen(cs, cs.get('left'), undefined, engine.viewport.width, 'x');
      const right = engine.resolveLen(cs, cs.get('right'), undefined, engine.viewport.width, 'x');
      const bottom = engine.resolveLen(cs, cs.get('bottom'), undefined, engine.viewport.height, 'y');
      let dx = 0, dy = 0;
      if (left !== null) dx = left; else if (right !== null) dx = -right;
      if (top !== null) dy = top; else if (bottom !== null) dy = -bottom;
      if (dx !== 0 || dy !== 0) engine.shiftBox(box, dx, dy);
    }

    return box;
  };
}

export function isTableSection(tag: string): boolean {
  return ['tbody', 'thead', 'tfoot'].includes(tag);
}

export function isTableRow(tag: string): boolean {
  return tag === 'tr' || tag === ELEMENT_NODE.toString();
}

export function isTableCell(tag: string): boolean {
  return ['td', 'th'].includes(tag);
}
