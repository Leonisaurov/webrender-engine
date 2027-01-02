// Layout de tablas — display:table/row/cell con distribución automática de
// anchos, modo fijo de primera fila, colspan y border-collapse/spacing.

import { DomNode, Element, ELEMENT_NODE, TEXT_NODE } from '../dom/nodes';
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
    // ComputedStyle.has() also sees the UA sheet's default `td { padding: 1px }`.
    // HTML cellpadding overrides that default, but an author rule or inline
    // declaration on the cell still wins over the presentational attribute.
    const winners = (cellStyle as any)._winner as Map<string, { origin: string }> | undefined;
    const authorPadding = new Set([...(winners?.entries() ?? [])]
      .filter(([, winner]) => winner.origin === 'author' || winner.origin === 'inline')
      .map(([prop]) => prop));
    const resolved = engine.resolveSideLengths(cellStyle, 'padding', containerW);
    if (attr === null) return resolved;
    const hasShorthand = authorPadding.has('padding');
    const sides = ['top', 'right', 'bottom', 'left'];
    return resolved.map((value, i) => hasShorthand || authorPadding.has(`padding-${sides[i]}`) ? value : attr);
  };
  const withCellPadding = <T>(style: ComputedStyle, pads: number[], layout: (style: ComputedStyle) => T): T => {
    const props = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'];
    const computed = engine.resolveSideLengths(style, 'padding', undefined);
    if (pads.every((value, i) => Math.abs(value - computed[i]) < 0.001)) return layout(style);
    // Never mutate the shared computed style: LayoutEngine memoizes box-model
    // values by style identity, and a temporary override would poison that cache.
    const paddedStyle = new ComputedStyle(style.element, new Map(style.longhands), new Map(style.customProps));
    for (let i = 0; i < props.length; i++) paddedStyle.longhands.set(props[i], `${pads[i]}px`);
    (paddedStyle as any)._winner = (style as any)._winner;
    paddedStyle._rulesUsed = style._rulesUsed;
    paddedStyle._source = style._source;
    paddedStyle._blockified = style._blockified;
    return layout(paddedStyle);
  };
  // CSS2 §17.2.1 and CSS Display 3 require anonymous table boxes to inherit
  // inherited properties from their parent while keeping non-inherited box
  // styling at its initial value. Reuse the computed values so generated
  // wrappers do not run through the cascade or become observable DOM nodes.
  const anonymousInherited = new Set([
    'color', 'color-scheme', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width',
    'flood-color', 'flood-opacity', 'lighting-color', 'color-interpolation-filters',
    'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'clip-rule',
    'paint-order', 'marker-start', 'marker-mid', 'marker-end',
    'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch',
    'font-kerning', 'font-variant-caps', 'font-variant-numeric', 'text-rendering', 'line-height',
    'letter-spacing', 'word-spacing', 'text-align', 'text-align-last', 'text-justify', 'text-transform',
    'text-indent', 'white-space', 'white-space-collapse', 'text-wrap-mode', 'text-wrap-style', 'word-break',
    'overflow-wrap', 'word-wrap', 'line-break', 'quotes', 'visibility', 'pointer-events', 'list-style-type',
    'list-style-position', 'list-style-image', 'cursor', 'direction', 'border-collapse', 'border-spacing',
    'empty-cells', 'caption-side', 'user-select', 'text-decoration-skip-ink', 'accent-color', 'writing-mode',
    'text-orientation', 'image-rendering',
  ]);
  const anonymousStyle = (element: Element, parent: ComputedStyle, display: string): ComputedStyle => {
    const longhands = new Map<string, string>();
    for (const property of anonymousInherited) {
      const value = parent.get(property);
      if (value !== '') longhands.set(property, value);
    }
    longhands.set('display', display);
    const style = new ComputedStyle(element, longhands, new Map(parent.customProps), new Map(parent.registeredCustomProps));
    style._rulesUsed = parent._rulesUsed;
    style._source = parent._source;
    return style;
  };
  const cellHasVisibleContent = (root: Box): boolean => {
    const replacedOrVisibleElement = new Set(['br', 'canvas', 'embed', 'iframe', 'img', 'input', 'object', 'select', 'svg', 'textarea', 'video']);
    const hasPaintedDecoration = (candidate: Box) => {
      const style = candidate.style;
      return style.backgroundColor.a > 0 || (style.backgroundImages?.length ?? 0) > 0 ||
        candidate.borders.some(border => border.width > 0 && border.style !== 'none') ||
        style.boxShadowList.length > 0 || style.get('outline-style') !== 'none';
    };
    const visit = (candidate: Box, isRoot: boolean): boolean => {
      if (!isRoot && candidate.style.visibility === 'hidden') return false;
      if (candidate.fragments.some(fragment => /\S/.test(fragment.text) ||
          fragment.decoration && fragment.decoration !== 'none')) return true;
      if (candidate.listMarker || !isRoot && (replacedOrVisibleElement.has(candidate.element.tagName) || hasPaintedDecoration(candidate))) return true;
      return candidate.children.some(child => visit(child, false));
    };
    return visit(root, true);
  };

  return function layoutTable(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const box = new Box(el, cs);
    box.x = absX;
    box.y = absY;
    box.display = 'table';
    box.positioned = cs.position;
    const containerW = cb.width;

    const percentageBasis = cb.boxModelPercentageBasis ?? containerW;
    const margins = engine.readMargins(cs, percentageBasis);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    box.marginTopAuto = margins.topAuto; box.marginRightAuto = margins.rightAuto;
    box.marginBottomAuto = margins.bottomAuto; box.marginLeftAuto = margins.leftAuto;
    const paddings = engine.resolveSideLengths(cs, 'padding', percentageBasis);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = engine.readBorders(cs, containerW);
    box.borderRadius = engine.readRadii(cs, undefined, undefined);

    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;

    const explicitW = engine.resolveInlineSize(el, cs, cs.get('width'), containerW);
    const autoWidth = explicitW === null;
    const fixedLayout = cs.get('table-layout') === 'fixed' && explicitW !== null;
    box.tableLayoutFixed = fixedLayout;
    let tableW = explicitW !== null
      ? Math.max(0, cs.boxSizing === 'border-box' ? explicitW - padW - borderW : explicitW)
      : INTRINSIC_SENTINEL;

    const collapse = cs.get('border-collapse') === 'collapse';
    const spacingRaw = cs.get('border-spacing');
    const spacing = collapse ? 0 : (parseFloat(spacingRaw) || 0);
    const flattenContents = (container: Element,
      parentStyle: ComputedStyle = container._computedStyle as ComputedStyle | undefined ?? cs): DomNode[] => {
      const nodes: DomNode[] = [];
      for (const child of container.childNodes) {
        // Keep text nodes until the surrounding run is known: whitespace
        // between inline children inside an anonymous cell must participate
        // in normal whitespace collapsing, while a whitespace-only run at a
        // table boundary does not generate an anonymous table box.
        if (child.nodeType === TEXT_NODE) {
          if (!/\S/.test((child as any).data ?? '')) {
            // Keep collapsible whitespace as a text node in the anonymous
            // cell's inline stream. Wrapping it in its own inline owner would
            // make it a leading/trailing inline whitespace run and drop the
            // space between adjacent author inline children.
            nodes.push(child);
            continue;
          }
          // Preserve the inherited values of the actual text parent (which
          // may be display:contents) without moving or wrapping its DOM node.
          const textOwner = new Element('span');
          textOwner.ownerDocument = el.ownerDocument;
          textOwner._engine = engine;
          textOwner.parentNode = container;
          textOwner.childNodes = [child];
          textOwner._elChildren = null;
          textOwner._computedStyle = anonymousStyle(textOwner, parentStyle, 'inline');
          (textOwner as any)._isAnonymousText = true;
          (textOwner as any)._owner = container;
          nodes.push(textOwner);
          continue;
        }
        if (child.nodeType !== ELEMENT_NODE) continue;
        const childElement = child as Element;
        const childStyle = childElement._computedStyle as ComputedStyle | undefined;
        if (!childStyle || childStyle.display === 'none') continue;
        if (childStyle.display === 'contents') nodes.push(...flattenContents(childElement, childStyle));
        else nodes.push(childElement);
      }
      return nodes;
    };
    const tableChildren = flattenContents(el);
    const nodeStyle = (node: DomNode, parent: ComputedStyle): ComputedStyle | null =>
      node.nodeType === ELEMENT_NODE ? (node as Element)._computedStyle as ComputedStyle | undefined ?? null
        : node.nodeType === TEXT_NODE ? parent : null;
    const isWhitespaceOnly = (node: DomNode): boolean => {
      if (node.nodeType === TEXT_NODE) return !/\S/.test((node as any).data ?? '');
      if (node.nodeType !== ELEMENT_NODE || !(node as any)._isAnonymousText) return false;
      return !(node as Element).childNodes.some(child => child.nodeType === TEXT_NODE && /\S/.test((child as any).data ?? ''));
    };
    const role = (node: DomNode, parent: ComputedStyle): string => nodeStyle(node, parent)?.display ?? '';
    const captions = tableChildren.flatMap(child => {
      if (child.nodeType !== ELEMENT_NODE) return [];
      const childElement = child as Element;
      const style = childElement._computedStyle as ComputedStyle | undefined;
      return style?.display === 'table-caption' ? [{ el: childElement, style }] : [];
    });
    const captionMinWidth = captions.reduce((max, caption) => Math.max(max, engine.measureMinContentWidth(caption.el)), 0);

    // Recopilar filas: tr directos, secciones (tbody/thead/tfoot), celdas huérfanas
    interface CellDef { el: Element; style: ComputedStyle; colspan: number; rowspan: number; column: number; row: number; anonymous: boolean }
    interface RowDef {
      cells: CellDef[];
      element: Element | null;
      group: Element | null;
      style: ComputedStyle;
      anonymous: boolean;
    }
    const rows: RowDef[] = [];
    const makeCell = (cell: Element, style: ComputedStyle, anonymous = false): CellDef => {
      const rawColspan = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10);
      const colspan = Number.isFinite(rawColspan) ? Math.min(1000, Math.max(1, rawColspan)) : 1;
      const rawRowspan = Number.parseInt(cell.getAttribute('rowspan') ?? '1', 10);
      const rowspan = Number.isFinite(rawRowspan) && rawRowspan >= 0 ? Math.min(65534, rawRowspan) : 1;
      return { el: cell, style, colspan, rowspan, column: 0, row: 0, anonymous };
    };
    const makeAnonymousCell = (nodes: DomNode[], parent: Element, parentStyle: ComputedStyle): CellDef => {
      const wrapper = new Element('div');
      wrapper.ownerDocument = el.ownerDocument;
      wrapper._engine = engine;
      wrapper.parentNode = parent;
      // Keep the author's nodes in place. This detached, private layout owner
      // only presents the original sequence to the existing block/inline flow.
      wrapper.childNodes = nodes.slice();
      wrapper._elChildren = null;
      const style = anonymousStyle(wrapper, parentStyle, 'table-cell');
      wrapper._computedStyle = style;
      return makeCell(wrapper, style, true);
    };
    const collectCells = (row: Element, rowStyle: ComputedStyle): CellDef[] => {
      const cells: RowDef['cells'] = [];
      const nodes = flattenContents(row);
      for (let index = 0; index < nodes.length;) {
        const child = nodes[index];
        const childStyle = nodeStyle(child, rowStyle);
        if (child.nodeType === ELEMENT_NODE && childStyle?.display === 'table-cell') {
          cells.push(makeCell(child as Element, childStyle));
          index++;
          continue;
        }
        const run: DomNode[] = [];
        while (index < nodes.length) {
          const candidate = nodes[index];
          if (candidate.nodeType === ELEMENT_NODE && role(candidate, rowStyle) === 'table-cell') break;
          run.push(candidate);
          index++;
        }
        if (!run.every(isWhitespaceOnly)) cells.push(makeAnonymousCell(run, row, rowStyle));
      }
      return cells;
    };
    const properTableChild = (node: DomNode): boolean => {
      if (node.nodeType !== ELEMENT_NODE) return false;
      return ['table-row', 'table-row-group', 'table-header-group', 'table-footer-group',
        'table-column', 'table-column-group', 'table-caption'].includes(role(node, cs));
    };
    const collectRows = (container: Element, group: Element | null = null, parentStyle: ComputedStyle = cs,
      inputNodes: DomNode[] = flattenContents(container)) => {
      for (let index = 0; index < inputNodes.length;) {
        const child = inputNodes[index];
        const childStyle = nodeStyle(child, parentStyle);
        const childRole = childStyle?.display ?? '';
        if (child.nodeType === ELEMENT_NODE && ['table-row-group', 'table-header-group', 'table-footer-group'].includes(childRole)) {
          collectRows(child as Element, child as Element, childStyle!);
          index++;
          continue;
        }
        if (child.nodeType === ELEMENT_NODE && childRole === 'table-row') {
          const row = child as Element;
          rows.push({ cells: collectCells(row, childStyle!), element: row, group, style: childStyle!, anonymous: false });
          index++;
          continue;
        }
        if (container === el && properTableChild(child)) { index++; continue; }

        // CSS2 §17.2.1 groups consecutive non-proper table children into one
        // anonymous row. Inside that row, adjacent real cells remain separate
        // columns while ordinary flow content shares one anonymous cell.
        const run: DomNode[] = [];
        while (index < inputNodes.length && !(container === el && properTableChild(inputNodes[index])) &&
               !(inputNodes[index].nodeType === ELEMENT_NODE && role(inputNodes[index], parentStyle) === 'table-row')) {
          run.push(inputNodes[index]);
          index++;
        }
        const cells: CellDef[] = [];
        for (let cursor = 0; cursor < run.length;) {
          const item = run[cursor];
          const itemStyle = nodeStyle(item, parentStyle);
          if (item.nodeType === ELEMENT_NODE && itemStyle?.display === 'table-cell') {
            cells.push(makeCell(item as Element, itemStyle));
            cursor++;
            continue;
          }
          const content: DomNode[] = [];
          while (cursor < run.length && !(run[cursor].nodeType === ELEMENT_NODE && role(run[cursor], parentStyle) === 'table-cell')) {
            content.push(run[cursor]);
            cursor++;
          }
          if (!content.every(isWhitespaceOnly)) cells.push(makeAnonymousCell(content, container, parentStyle));
        }
        if (cells.length === 0) continue;
        const rowStyle = anonymousStyle(container, parentStyle, 'table-row');
        rows.push({ cells, element: null, group, style: rowStyle, anonymous: true });
      }
    };
    collectRows(el, null, cs, tableChildren);

    // Construir la cuadrícula de celdas respetando las columnas ocupadas por
    // rowspans previos. rowspan=0 abarca el resto de su grupo de filas.
    let colCount = 0;
    const occupied: boolean[][] = rows.map(() => []);
    const cellGrid: Array<Array<CellDef | null>> = rows.map(() => []);
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      let groupEnd = rowIndex + 1;
      while (groupEnd < rows.length && rows[groupEnd].group === row.group) groupEnd++;
      for (const cell of row.cells) {
        let column = 0;
        const overlaps = (candidate: number) => {
          for (let c = candidate; c < candidate + cell.colspan; c++) if (occupied[rowIndex][c]) return true;
          return false;
        };
        while (overlaps(column)) column++;
        cell.column = column;
        cell.row = rowIndex;
        const span = cell.rowspan === 0 ? groupEnd - rowIndex : Math.min(cell.rowspan, groupEnd - rowIndex);
        cell.rowspan = Math.max(1, span);
        for (let r = rowIndex; r < rowIndex + cell.rowspan; r++) {
          for (let c = column; c < column + cell.colspan; c++) {
            occupied[r][c] = true;
            cellGrid[r][c] = cell;
          }
        }
        colCount = Math.max(colCount, column + cell.colspan);
      }
    }
    colCount = Math.max(colCount, 1);
    const columnSpan = (column: Element) => Math.min(1000, Math.max(1, Number.parseInt(column.getAttribute('span') ?? '1', 10) || 1));
    const columnOwners: Array<{ element: Element | null; group: Element | null } | null> = [];
    const assignColumnOwners = (start: number, span: number, element: Element | null, group: Element | null) => {
      while (columnOwners.length < start + span) columnOwners.push(null);
      for (let column = start; column < start + span; column++) columnOwners[column] = { element, group };
    };
    let ownerColumn = 0;
    for (const node of tableChildren) {
      if (node.nodeType !== ELEMENT_NODE) continue;
      const child = node as Element;
      const childStyle = child._computedStyle as ComputedStyle | undefined;
      if (childStyle?.display === 'table-column') {
        const span = columnSpan(child);
        assignColumnOwners(ownerColumn, span, child, null);
        ownerColumn += span;
      } else if (childStyle?.display === 'table-column-group') {
        const columns = child.children.filter(column => (column._computedStyle as ComputedStyle | undefined)?.display === 'table-column');
        if (columns.length) {
          for (const column of columns) {
            const span = columnSpan(column);
            assignColumnOwners(ownerColumn, span, column, child);
            ownerColumn += span;
          }
        } else {
          const span = columnSpan(child);
          assignColumnOwners(ownerColumn, span, null, child);
          ownerColumn += span;
        }
      }
    }
    const collapsedRows = rows.map(row => !!row.element &&
      (row.element._computedStyle as ComputedStyle | undefined)?.visibility === 'collapse');
    const collapsedColumns = Array<boolean>(colCount).fill(false);
    for (let column = 0; column < columnOwners.length; column++) {
      const owner = columnOwners[column];
      const columnStyle = owner?.element?._computedStyle as ComputedStyle | undefined;
      const groupStyle = owner?.group?._computedStyle as ComputedStyle | undefined;
      collapsedColumns[column] = columnStyle?.visibility === 'collapse' || groupStyle?.visibility === 'collapse';
    }
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      if (collapsedRows[rowIndex]) continue;
      for (const cell of rows[rowIndex].cells) {
        if (cell.style.visibility !== 'collapse') continue;
        for (let column = cell.column; column < cell.column + cell.colspan; column++) collapsedColumns[column] = true;
      }
    }

    const collapsedCellBorders = new Map<CellDef, [Box['borders'][0], Box['borders'][1], Box['borders'][2], Box['borders'][3]]>();
    if (collapse) {
      type Side = 'top' | 'right' | 'bottom' | 'left';
      interface BorderCandidate { border: Box['borders'][0]; origin: number }
      const sideIndex: Record<Side, number> = { top: 0, right: 1, bottom: 2, left: 3 };
      const candidates = new Map<CellDef, Box['borders']>();
      const shared = new Map<CellDef, Partial<Record<Side, BorderCandidate>>>();
      const rowCandidates = new Map<Element, Box['borders']>();
      const columnCandidates = new Map<Element, Box['borders']>();
      const styleRank: Record<string, number> = {
        none: 0, inset: 1, groove: 2, outset: 3, ridge: 4,
        dotted: 5, dashed: 6, solid: 7, double: 8, hidden: 9,
      };
      const borderWins = (a: BorderCandidate, b: BorderCandidate): BorderCandidate => {
        if (a.border.style === 'hidden' || b.border.style === 'hidden') return a.border.style === 'hidden' ? a : b;
        if (a.border.style === 'none' || a.border.width <= 0) return b;
        if (b.border.style === 'none' || b.border.width <= 0) return a;
        if (Math.abs(a.border.width - b.border.width) > 0.001) return a.border.width > b.border.width ? a : b;
        const styleDifference = (styleRank[a.border.style] ?? 0) - (styleRank[b.border.style] ?? 0);
        if (styleDifference !== 0) return styleDifference > 0 ? a : b;
        return a.origin >= b.origin ? a : b;
      };
      const rowBorder = (rowIndex: number, side: Side) => {
        const element = rows[rowIndex]?.element;
        if (!element) return null;
        let borders = rowCandidates.get(element);
        if (!borders) {
          const style = element._computedStyle as ComputedStyle | undefined;
          if (!style) return null;
          borders = engine.readBorders(style, undefined);
          rowCandidates.set(element, borders);
        }
        return borders[sideIndex[side]];
      };
      const groupBorder = (group: Element | null, side: Side) => {
        if (!group) return null;
        const style = group._computedStyle as ComputedStyle | undefined;
        return style ? engine.readBorders(style, undefined)[sideIndex[side]] : null;
      };
      const columnBorder = (column: Element | null, side: Side) => {
        if (!column) return null;
        let borders = columnCandidates.get(column);
        if (!borders) {
          const style = column._computedStyle as ComputedStyle | undefined;
          if (!style) return null;
          borders = engine.readBorders(style, undefined);
          columnCandidates.set(column, borders);
        }
        return borders[sideIndex[side]];
      };
      const resolvePair = (a: CellDef, sideA: Side, b: CellDef, sideB: Side, extras: BorderCandidate[] = []) => {
        let aBorders = candidates.get(a);
        if (!aBorders) { aBorders = engine.readBorders(a.style, undefined); candidates.set(a, aBorders); }
        let bBorders = candidates.get(b);
        if (!bBorders) { bBorders = engine.readBorders(b.style, undefined); candidates.set(b, bBorders); }
        let winner = borderWins({ border: aBorders[sideIndex[sideA]], origin: 6 },
          { border: bBorders[sideIndex[sideB]], origin: 6 });
        for (const candidate of extras) winner = borderWins(winner, candidate);
        for (const [cell, side] of [[a, sideA], [b, sideB]] as const) {
          let sides = shared.get(cell);
          if (!sides) { sides = {}; shared.set(cell, sides); }
          const previous = sides[side];
          sides[side] = previous ? borderWins(previous, winner) : winner;
        }
      };
      for (let row = 0; row < rows.length; row++) {
        for (let column = 0; column < colCount; column++) {
          const cell = cellGrid[row][column];
          if (!cell) continue;
          const rightColumn = cell.column + cell.colspan;
          if (column === rightColumn - 1) {
            const neighbor = cellGrid[row][rightColumn];
            if (neighbor && neighbor !== cell && neighbor.column === rightColumn) {
              const extras: BorderCandidate[] = [];
              const leftOwner = columnOwners[rightColumn - 1];
              const rightOwner = columnOwners[rightColumn];
              const leftColumnBorder = columnBorder(leftOwner?.element ?? null, 'right');
              const rightColumnBorder = columnBorder(rightOwner?.element ?? null, 'left');
              if (leftColumnBorder) extras.push({ border: leftColumnBorder, origin: 3 });
              if (rightColumnBorder) extras.push({ border: rightColumnBorder, origin: 3 });
              if (leftOwner?.group !== rightOwner?.group) {
                const leftGroupBorder = groupBorder(leftOwner?.group ?? null, 'right');
                const rightGroupBorder = groupBorder(rightOwner?.group ?? null, 'left');
                if (leftGroupBorder) extras.push({ border: leftGroupBorder, origin: 2 });
                if (rightGroupBorder) extras.push({ border: rightGroupBorder, origin: 2 });
              }
              resolvePair(cell, 'right', neighbor, 'left', extras);
            }
          }
          const belowRow = cell.row + cell.rowspan;
          if (row === belowRow - 1) {
            const neighbor = cellGrid[belowRow]?.[column];
            if (neighbor && neighbor !== cell && neighbor.row === belowRow) {
              const extras: BorderCandidate[] = [];
              const aboveRowBorder = rowBorder(cell.row + cell.rowspan - 1, 'bottom');
              const belowRowBorder = rowBorder(neighbor.row, 'top');
              if (aboveRowBorder) extras.push({ border: aboveRowBorder, origin: 5 });
              if (belowRowBorder) extras.push({ border: belowRowBorder, origin: 5 });
              if (rows[cell.row + cell.rowspan - 1]?.group !== rows[neighbor.row]?.group) {
                const aboveGroupBorder = groupBorder(rows[cell.row + cell.rowspan - 1]?.group ?? null, 'bottom');
                const belowGroupBorder = groupBorder(rows[neighbor.row]?.group ?? null, 'top');
                if (aboveGroupBorder) extras.push({ border: aboveGroupBorder, origin: 4 });
                if (belowGroupBorder) extras.push({ border: belowGroupBorder, origin: 4 });
              }
              resolvePair(cell, 'bottom', neighbor, 'top', extras);
            }
          }
        }
      }
      for (const row of rows) for (const cell of row.cells) {
        let borders = candidates.get(cell);
        if (!borders) { borders = engine.readBorders(cell.style, undefined); candidates.set(cell, borders); }
        const effective = borders.map(border => ({ ...border })) as Box['borders'];
        const sides = shared.get(cell);
        if (sides) for (const side of ['top', 'right', 'bottom', 'left'] as const) {
          const winner = sides[side];
          if (winner) effective[sideIndex[side]] = {
            ...winner.border,
            width: winner.border.style === 'hidden' || winner.border.style === 'none' ? 0 : winner.border.width / 2,
          };
        }
        collapsedCellBorders.set(cell, effective);
      }
    }

    // Las declaraciones en <col>/<colgroup> definen límites de ancho para
    // cada pista, incluso cuando la tabla usa el algoritmo automático.
    const columnWidths: Array<number | null> = Array(colCount).fill(null);
    const columnWidth = (column: Element) => {
      const style = column._computedStyle as ComputedStyle | undefined;
      const basis = explicitW !== null ? tableW : containerW;
      return style ? engine.resolveInlineSize(column, style, style.get('width'), basis) : null;
    };
    const assignColumnWidth = (start: number, span: number, width: number, override: boolean) => {
      for (let i = start; i < start + span; i++) {
        if (i >= columnWidths.length) columnWidths.push(...Array(i - columnWidths.length + 1).fill(null));
        columnWidths[i] = override || columnWidths[i] === null ? width : Math.max(columnWidths[i]!, width);
      }
    };
    let declaredColumnCount = 0;
    for (const child of el.children) {
      if (child.tagName === 'col') {
        const span = columnSpan(child);
        const width = columnWidth(child);
        if (width !== null) assignColumnWidth(declaredColumnCount, span, width, true);
        declaredColumnCount += span;
      } else if (child.tagName === 'colgroup') {
        const columns = child.children.filter(column => column.tagName === 'col');
        const groupWidth = columnWidth(child);
        if (columns.length) {
          for (const column of columns) {
            const span = columnSpan(column);
            if (groupWidth !== null) assignColumnWidth(declaredColumnCount, span, groupWidth, false);
            const width = columnWidth(column);
            if (width !== null) assignColumnWidth(declaredColumnCount, span, width, true);
            declaredColumnCount += span;
          }
        } else {
          const span = columnSpan(child);
          if (groupWidth !== null) assignColumnWidth(declaredColumnCount, span, groupWidth, true);
          declaredColumnCount += span;
        }
      }
    }
    colCount = Math.max(colCount, declaredColumnCount, columnWidths.length);
    while (columnWidths.length < colCount) columnWidths.push(null);

    // Medir límites min-content y max-content por columna. Una tabla con
    // width:100% puede desbordarse hasta min-content, pero no debe crecer a
    // max-content solo porque sus celdas tengan palabras que pueden envolver.
    const colIntrinsic = new Array(colCount).fill(0);
    const colMin = new Array(colCount).fill(0);
    const colFixed = new Array(colCount).fill(false);
    for (let column = 0; column < colCount; column++) {
      if (collapsedColumns[column]) continue;
      const width = columnWidths[column];
      if (width === null) continue;
      colIntrinsic[column] = Math.max(colIntrinsic[column], width);
      colMin[column] = Math.max(colMin[column], width);
      colFixed[column] = true;
    }
    if (!fixedLayout) {
      for (const row of rows) {
        for (const cell of row.cells) {
          if (cell.style.visibility === 'collapse' || collapsedRows[cell.row]) continue;
          const c = cell.column;
          const cellBorders = engine.readBorders(cell.style, undefined);
          const cellPads = cellPadsFor(cell.el, cell.style, undefined);
          const cellPadW = cellPads[1] + cellPads[3];
          const cellBorderW = cellBorders[1].width + cellBorders[3].width;
          // measureIntrinsicWidth devuelve ya la caja con padding y bordes;
          // measureMinContentWidth devuelve solo la contribución del contenido.
          const measuredW = engine.measureIntrinsicWidth(cell.el);
          const computedPads = engine.resolveSideLengths(cell.style, 'padding', undefined);
          const specifiedWidth = engine.resolveInlineSize(cell.el, cell.style, cell.style.get('width'), undefined);
          const paddingDelta = specifiedWidth !== null && cell.style.boxSizing === 'border-box'
            ? 0
            : cellPadW - computedPads[1] - computedPads[3];
          const iw = measuredW + paddingDelta;
          const minW = engine.measureMinContentWidth(cell.el) + cellPadW + cellBorderW;
          const fixedWidth = engine.resolveInlineSize(cell.el, cell.style, cell.style.get('width'), undefined) !== null;
          const activeColumns = Array.from({ length: cell.colspan }, (_, k) => c + k).filter(column => !collapsedColumns[column]);
          for (const column of activeColumns) {
            colIntrinsic[column] = Math.max(colIntrinsic[column], iw / Math.max(1, activeColumns.length));
            colMin[column] = Math.max(colMin[column], minW / Math.max(1, activeColumns.length));
            colFixed[column] ||= fixedWidth;
          }
        }
      }
    }

    // Distribuir ancho
    const activeColumnCount = collapsedColumns.filter(collapsed => !collapsed).length;
    const columnSpacing = spacing * Math.max(0, activeColumnCount - 1);
    const activeRowCount = collapsedRows.filter(collapsed => !collapsed).length;
    const rowSpacing = spacing * Math.max(0, activeRowCount - 1);
    const totalIntrinsic = colIntrinsic.reduce((a, b) => a + b, 0) + columnSpacing;
    const totalMin = colMin.reduce((a, b) => a + b, 0) + columnSpacing;
    const constrainedMin = colMin.reduce((sum, width, i) => sum + (colFixed[i] ? colIntrinsic[i] : width), 0) + columnSpacing;
    // An auto-sized table uses the table-specific shrink-to-fit rule: prefer
    // its max-content width, but stop at the available width; if even
    // min-content is wider, let the table overflow instead of compressing it.
    // Treating every auto table as a full-width block stretches nested tables
    // with short labels (for example the Hacker News story list) across their
    // entire containing cell.
    if (autoWidth && containerW < INTRINSIC_SENTINEL - 1) {
      const available = Math.max(0, containerW - margins.left - margins.right - padW - borderW);
      const minWidth = Math.max(totalMin, captionMinWidth);
      // Caption max-content width belongs to its own block inside the table
      // wrapper; it must not inflate the table grid. CAPMIN still constrains
      // the grid through minWidth, matching the table sizing input.
      const maxWidth = totalIntrinsic;
      tableW = Math.max(minWidth, Math.min(maxWidth, available));
    }
    const colWidths: number[] = [];
    if (fixedLayout) {
      const fixed = columnWidths.slice(0, colCount).map((width, column) => collapsedColumns[column] ? 0 : width);
      const firstRow = rows[0];
      if (firstRow && !collapsedRows[0]) {
        for (const cell of firstRow.cells) {
          if (cell.style.visibility === 'collapse') continue;
          const column = cell.column;
          const width = engine.resolveInlineSize(cell.el, cell.style, cell.style.get('width'), tableW);
          if (width !== null) {
            const active = Array.from({ length: cell.colspan }, (_, index) => column + index)
              .filter(index => index < colCount && !collapsedColumns[index]);
            const indices = active.filter(index => fixed[index] === null);
            const known = active.reduce((sum, index) => sum + (fixed[index] ?? 0), 0);
            const share = Math.max(0, width - spacing * Math.max(0, active.length - 1) - known) / Math.max(1, indices.length);
            for (const index of indices) fixed[index] = share;
          }
        }
      }
      const fixedTotal = fixed.reduce<number>((sum, width) => sum + (width ?? 0), 0) + columnSpacing;
      const flexibleCount = fixed.filter((width, column) => width === null && !collapsedColumns[column]).length;
      const remainder = Math.max(0, tableW - fixedTotal);
      const extraPerColumn = flexibleCount > 0 ? remainder / flexibleCount
        : activeColumnCount > 0 ? remainder / activeColumnCount : 0;
      for (let column = 0; column < fixed.length; column++) {
        const width = fixed[column];
        colWidths.push(collapsedColumns[column] ? 0
          : width === null ? extraPerColumn : width + (flexibleCount === 0 ? extraPerColumn : 0));
      }
    } else if (tableW >= INTRINSIC_SENTINEL - 1) {
      // ancho natural: usar max-content
      for (let i = 0; i < colCount; i++) colWidths.push(colIntrinsic[i]);
    } else if (tableW <= constrainedMin) {
      // No cabe el mínimo: la tabla desborda solo hasta min-content.
      for (let i = 0; i < colCount; i++) colWidths.push(colFixed[i] ? colIntrinsic[i] : colMin[i]);
    } else if (tableW < totalIntrinsic) {
      // Repartir el espacio entre los límites intrínsecos de cada columna.
      const available = tableW - constrainedMin;
      const flexible = colIntrinsic.reduce((sum, width, i) => sum + (colFixed[i] ? 0 : Math.max(0, width - colMin[i])), 0);
      for (let i = 0; i < colCount; i++) {
        const range = colFixed[i] ? 0 : Math.max(0, colIntrinsic[i] - colMin[i]);
        const base = colFixed[i] ? colIntrinsic[i] : colMin[i];
        colWidths.push(base + (flexible > 0 ? available * range / flexible : 0));
      }
    } else {
      // El extra de una tabla explícita va a columnas automáticas; una
      // columna con width indicado conserva su tamaño intrínseco.
      const extra = tableW - totalIntrinsic;
      const flexibleIntrinsic = colIntrinsic.reduce((sum, width, i) => sum + (colFixed[i] ? 0 : width), 0);
      const distributableIntrinsic = flexibleIntrinsic > 0 ? flexibleIntrinsic : totalIntrinsic;
      for (let i = 0; i < colCount; i++) {
        if (collapsedColumns[i]) { colWidths.push(0); continue; }
        const share = flexibleIntrinsic > 0 && colFixed[i] ? 0
          : distributableIntrinsic > 0 ? colIntrinsic[i] / distributableIntrinsic : 1 / Math.max(1, activeColumnCount);
        colWidths.push(colIntrinsic[i] + extra * share);
      }
    }

    const cellOffsetsX: number[] = [];
    let accX = 0;
    let activeColumnsRemaining = activeColumnCount;
    for (let i = 0; i < colCount; i++) {
      cellOffsetsX.push(accX);
      if (collapsedColumns[i]) continue;
      accX += colWidths[i];
      activeColumnsRemaining--;
      if (activeColumnsRemaining > 0) accX += spacing;
    }

    // Layout de celdas por fila → medir alturas
    interface PlacedCell { cell: RowDef['cells'][0]; rowIdx: number; x: number; width: number; box: Box }
    const rowHeights: number[] = [];
    const placedCells: PlacedCell[] = [];
    // Las celdas de filas no abarcadas determinan primero sus alturas mínimas.
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rowCollapsed = collapsedRows[r];
      let maxH = 0;
      for (const cell of row.cells) {
        const c = cell.column;
        const activeCellColumns = Array.from({ length: cell.colspan }, (_, k) => c + k).filter(column => !collapsedColumns[column]);
        const cellW = activeCellColumns.reduce((sum, column) => sum + colWidths[column], 0) + spacing * Math.max(0, activeCellColumns.length - 1);
        const cellX = cellOffsetsX[activeCellColumns[0] ?? c] ?? 0;
        const cellStyle = cell.style;
        const cellBorders = collapsedCellBorders.get(cell) ?? engine.readBorders(cellStyle, cellW);
        const cellPads = cellPadsFor(cell.el, cellStyle, cellW);
        const cellPadW = cellPads[1] + cellPads[3];
        const cellBorderW = cellBorders[1].width + cellBorders[3].width;
        const innerW = Math.max(0, cellW - cellPadW - cellBorderW);
        const probe = withCellPadding(cellStyle, cellPads, effectiveStyle => engine.layoutElement(cell.el, effectiveStyle, {
          // El layout del elemento descuenta padding/borde al resolver su
          // content box; pasar innerW aquí los restaba por segunda vez y
          // hacía envolver cada palabra en tablas estrechas. Aplicar aquí
          // cellpadding también evita conservar el padding de la hoja UA
          // dentro de los hijos antes de corregir la caja de la celda.
          width: cellW, height: null, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0));
        const cellBox = probe;
        cellBox.isAnonymous = cell.anonymous;
        // restaurar el box model real de la celda (layoutElement pudo re-calculado con width=innerW)
        const laidOutPaddingH = cellBox.paddingTop + cellBox.paddingBottom;
        const actualPaddingH = cellPads[0] + cellPads[2];
        cellBox.paddingLeft = cellPads[3]; cellBox.paddingRight = cellPads[1];
        cellBox.paddingTop = cellPads[0]; cellBox.paddingBottom = cellPads[2];
        cellBox.height += actualPaddingH - laidOutPaddingH;
        cellBox.borders = cellBorders;
        cellBox.width = cellW;
        cellBox.contentW = innerW;
        cellBox.x = 0; cellBox.y = 0;
        const cellColumnsCollapsed = activeCellColumns.length === 0;
        if (cellColumnsCollapsed) (cellBox as any)._collapseCellPaint = true;
        if (!collapse && cs.get('empty-cells') === 'hide' && !cellHasVisibleContent(cellBox)) {
          (cellBox as any)._hideEmptyCellPaint = true;
        }
        (cell.el as any)._primaryBox = cellBox;
        placedCells.push({ cell, rowIdx: r, x: cellX, width: cellW, box: cellBox });
        if (cell.rowspan === 1 && !rowCollapsed && !cellColumnsCollapsed && cell.style.visibility !== 'collapse') {
          maxH = Math.max(maxH, cellBox.marginBoxH);
        }
      }
      // A row's CSS height is a minimum even when its cells have no content.
      // Empty Hacker News spacer rows rely on this to preserve the 5px gap.
      if (row.element) {
        const rowStyle = row.element._computedStyle as ComputedStyle | undefined;
        const specifiedHeight = rowStyle && rowStyle.visibility !== 'collapse'
          ? engine.resolveLen(rowStyle, rowStyle.get('height'), containerW, undefined, 'y')
          : null;
        if (specifiedHeight !== null) maxH = Math.max(maxH, specifiedHeight);
      }
      rowHeights.push(maxH);
    }

    // Los rowspans no aumentan una única fila: distribuyen su déficit entre
    // todas las filas que abarcan, manteniendo al menos la altura propia de
    // cada fila y el espacio entre pistas de border-spacing.
    for (const placed of placedCells) {
      if (collapsedRows[placed.rowIdx] || (placed.box as any)._collapseCellPaint || placed.cell.style.visibility === 'collapse') continue;
      const span = Math.min(placed.cell.rowspan, rowHeights.length - placed.rowIdx);
      if (span <= 1) continue;
      const visibleRowsInSpan = collapsedRows.slice(placed.rowIdx, placed.rowIdx + span).filter(collapsed => !collapsed).length;
      const current = rowHeights.slice(placed.rowIdx, placed.rowIdx + span).reduce((sum, height) => sum + height, 0) + spacing * Math.max(0, visibleRowsInSpan - 1);
      const deficit = placed.box.marginBoxH - current;
      if (deficit <= 0.01) continue;
      const share = deficit / span;
      for (let row = placed.rowIdx; row < placed.rowIdx + span; row++) rowHeights[row] += share;
    }

    // Todas las celdas de una fila comparten la altura de fila. Mantener solo
    // el máximo para avanzar la tabla dejaba cajas cortas en celdas vecinas,
    // incluso cuando el texto de otra columna envolvía más líneas.
    for (const pc of placedCells) {
      const cellBox = pc.box;
      const span = Math.min(pc.cell.rowspan, rowHeights.length - pc.rowIdx);
      const visibleRowsInSpan = collapsedRows.slice(pc.rowIdx, pc.rowIdx + span).filter(collapsed => !collapsed).length;
      const targetH = rowHeights.slice(pc.rowIdx, pc.rowIdx + span).reduce((sum, height) => sum + height, 0) + spacing * Math.max(0, visibleRowsInSpan - 1);
      const extraH = targetH - cellBox.marginBoxH;
      if (extraH <= 0.01) continue;
      const valign = pc.cell.style.get('vertical-align') || 'middle';
      const contentOffset = valign === 'bottom' ? extraH : valign === 'middle' ? extraH / 2 : 0;
      if (contentOffset > 0) shiftCellContents(cellBox, contentOffset);
      cellBox.height += extraH;
      cellBox.contentH += extraH;
    }

    const cellOffsetsY: number[] = [];
    let accY = 0;
    let visibleRowsRemaining = activeRowCount;
    for (let r = 0; r < rows.length; r++) {
      cellOffsetsY.push(accY);
      if (collapsedRows[r]) continue;
      accY += rowHeights[r];
      visibleRowsRemaining--;
      if (visibleRowsRemaining > 0) accY += spacing;
    }
    const tableH = accY;
    const tableContentW = activeColumnCount === 0 && explicitW !== null
      ? tableW
      : colWidths.reduce((a, b) => a + b, 0) + columnSpacing;

    const topCaptionBoxes: Array<{ element: Element; box: Box }> = [];
    const bottomCaptionBoxes: Array<{ element: Element; box: Box }> = [];
    const captionBoxFor = (caption: typeof captions[number]) => engine.layoutElement(caption.el, caption.style, {
      width: tableContentW, height: null, x: 0, y: 0, box: null, isInitial: false,
    }, 0, 0);
    for (const caption of captions) {
      const captionBox = captionBoxFor(caption);
      (caption.el as any)._primaryBox = captionBox;
      const side = caption.style.get('caption-side');
      (side === 'bottom' || side === 'block-end' ? bottomCaptionBoxes : topCaptionBoxes).push({ element: caption.el, box: captionBox });
    }
    const topCaptionH = topCaptionBoxes.reduce((sum, caption) => sum + caption.box.marginBoxH, 0);
    const bottomCaptionH = bottomCaptionBoxes.reduce((sum, caption) => sum + caption.box.marginBoxH, 0);
    let captionOffset = 0;
    for (const caption of topCaptionBoxes) {
      const targetY = box.contentY + captionOffset + caption.box.marginTop;
      engine.shiftBox(caption.box, box.contentX - caption.box.x, targetY - caption.box.y);
      captionOffset += caption.box.marginBoxH;
    }
    captionOffset = 0;
    for (const caption of bottomCaptionBoxes) {
      const targetY = box.contentY + topCaptionH + tableH + captionOffset + caption.box.marginTop;
      engine.shiftBox(caption.box, box.contentX - caption.box.x, targetY - caption.box.y);
      captionOffset += caption.box.marginBoxH;
    }

    // Filas y grupos de filas también generan cajas CSSOM, además de las
    // celdas que se pintan en ellas.
    const rowBoxes: Array<Box | null> = rows.map((row, rowIdx) => {
      if (!row.element && !row.anonymous) return null;
      const rowStyle = row.element ? row.element._computedStyle as ComputedStyle : row.style;
      const rowBox = new Box(row.element ?? el, rowStyle);
      rowBox.isAnonymous = row.anonymous;
      rowBox.x = box.contentX;
      rowBox.y = box.contentY + topCaptionH + (cellOffsetsY[rowIdx] ?? 0);
      rowBox.width = tableContentW;
      rowBox.height = rowHeights[rowIdx] ?? 0;
      rowBox.contentW = rowBox.width;
      rowBox.contentH = rowBox.height;
      rowBox.display = 'table-row';
      rowBox.positioned = rowStyle.position;
      rowBox.resolveTransform();
      if (row.element) (row.element as any)._primaryBox = rowBox;
      return rowBox;
    });
    const groupBoxes = new Map<Element, Box>();
    for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
      const group = rows[rowIdx].group;
      if (!group || groupBoxes.has(group)) continue;
      const groupRows = rows.map((row, index) => row.group === group ? index : -1).filter(index => index >= 0);
      if (!groupRows.length) continue;
      const first = groupRows[0], last = groupRows[groupRows.length - 1];
      const groupStyle = group._computedStyle as ComputedStyle;
      const groupBox = new Box(group, groupStyle);
      groupBox.x = box.contentX;
      groupBox.y = box.contentY + topCaptionH + (cellOffsetsY[first] ?? 0);
      groupBox.width = tableContentW;
      groupBox.height = (cellOffsetsY[last] ?? 0) + (rowHeights[last] ?? 0) - (cellOffsetsY[first] ?? 0);
      groupBox.contentW = groupBox.width;
      groupBox.contentH = groupBox.height;
      groupBox.display = groupStyle.display;
      groupBox.positioned = groupStyle.position;
      groupBox.resolveTransform();
      (group as any)._primaryBox = groupBox;
      groupBoxes.set(group, groupBox);
    }

    // Colocar celdas
    for (const pc of placedCells) {
      const targetX = box.contentX + pc.x;
      const targetY = box.contentY + topCaptionH + cellOffsetsY[pc.rowIdx];
      engine.shiftBox(pc.box, targetX - pc.box.x, targetY - pc.box.y);
      pc.box.cellRow = pc.rowIdx;
      const rowBox = rowBoxes[pc.rowIdx];
      if (rowBox) rowBox.children.push(pc.box);
    }

    // Preservar el orden DOM: row groups contienen sus filas; las filas
    // directas y las anónimas quedan como hijos directos de la tabla.
    const seenGroups = new Set<Element>();
    for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
      const row = rows[rowIdx];
      if (row.group) {
        if (seenGroups.has(row.group)) continue;
        seenGroups.add(row.group);
        const groupBox = groupBoxes.get(row.group);
        if (groupBox) {
          for (let i = 0; i < rows.length; i++) {
            if (rows[i].group !== row.group) continue;
            if (rowBoxes[i]) groupBox.children.push(rowBoxes[i]!);
            else for (const pc of placedCells) if (pc.rowIdx === i) groupBox.children.push(pc.box);
          }
          box.children.push(groupBox);
        }
      } else if (rowBoxes[rowIdx]) {
        box.children.push(rowBoxes[rowIdx]!);
      } else {
        for (const pc of placedCells) if (pc.rowIdx === rowIdx) box.children.push(pc.box);
      }
    }

    box.children.unshift(...topCaptionBoxes.map(caption => caption.box));
    for (const caption of bottomCaptionBoxes) box.children.push(caption.box);

    box.contentW = Math.max(tableContentW, ...[...topCaptionBoxes, ...bottomCaptionBoxes].map(caption => caption.box.marginBoxW));
    box.contentH = topCaptionH + tableH + bottomCaptionH;
    box.width = box.contentW + padW + borderW;
    box.height = box.contentH + padH + borderH;
    (box as any)._tableRows = rows.map(row => ({ ...row, cells: row.cells.map(cell => ({ ...cell })) }));
    (box as any)._tableCells = placedCells;
    (box as any)._tableCollapse = collapse;
    (box as any)._tableSpacing = spacing;

    // centrado con márgenes auto
    applyAutoMargins(box, containerW);

    // Absolute/fixed insets are resolved before entering table layout.
    // Only relative positioning adds an offset at this stage.
    if (cs.position === 'relative') {
      const top = engine.resolveLen(cs, cs.get('top'), undefined, cb.height ?? undefined, 'y');
      const left = engine.resolveLen(cs, cs.get('left'), containerW, undefined, 'x');
      const right = engine.resolveLen(cs, cs.get('right'), containerW, undefined, 'x');
      const bottom = engine.resolveLen(cs, cs.get('bottom'), undefined, cb.height ?? undefined, 'y');
      let dx = 0, dy = 0;
      if (left !== null) dx = left; else if (right !== null) dx = -right;
      if (top !== null) dy = top; else if (bottom !== null) dy = -bottom;
      if (dx !== 0 || dy !== 0) engine.shiftBox(box, dx, dy);
    }

    box.resolveTransform();
    return box;

    function shiftCellContents(cell: Box, dy: number) {
      for (const fragment of cell.fragments) fragment.y += dy;
      for (const line of cell.lineInfos) {
        line.y += dy;
        line.baseline += dy;
      }
      for (const line of cell.lines) {
        for (const item of line.items) item.y += dy;
      }
      if (cell.listMarker) cell.listMarker.y += dy;
      if (cell.sticky) cell.sticky.flowY += dy;
      for (const child of cell.children) engine.shiftBox(child, 0, dy);
    }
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
