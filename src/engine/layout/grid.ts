import { deriveLayoutStyle } from './derived-style';
// CSS Grid — implementación práctica de grid: pistas con repeat/auto-fill/
// auto-fit/minmax/fr/px/%/auto, colocación automática y explícita (líneas y
// spans), gaps y alineación (align-items/justify-items/content).

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { tokenizeCss } from '../css/tokenizer';
import { splitWhitespaceTopLevel } from '../css/values';
import { Box, GapRuleSegment, appendGapRuleSegments, verticalAlignmentBaseline } from './box';
import { LayoutEngine, ContainingBlock, GridSubgridAxis, INTRINSIC_SENTINEL, applyAutoMargins, anonymousItemText } from './layout';

interface TrackDef {
  min: string;             // 'auto' | 'min-content' | 'max-content' | '240px' | '50%' | '1fr'
  max: string;
  isFr: boolean;
  frValue: number;
  fitContentLimit?: string;
  autoFit?: boolean;
}

function trackHasPercentage(track: TrackDef): boolean {
  return track.min.includes('%') || track.max.includes('%') || !!track.fitContentLimit?.includes('%');
}

function trackForIntrinsicSizing(track: TrackDef): TrackDef {
  if (!trackHasPercentage(track)) return track;
  return {
    ...track,
    min: track.min.includes('%') ? 'auto' : track.min,
    max: track.max.includes('%') ? 'auto' : track.max,
    fitContentLimit: track.fitContentLimit?.includes('%') ? undefined : track.fitContentLimit,
  };
}

interface PlacedItem {
  element: Element;
  style: ComputedStyle;
  box: Box | null;
  rowStart: number; colStart: number; // 1-based
  rowSpan: number; colSpan: number;
  margins: ReturnType<LayoutEngine['readMargins']>;
}

interface GridGapTracks {
  sizes: number[];
  offsets: number[];
  collapsed: Set<number>;
  reverse: boolean;
}

function* uncollapsedTrackPairs(count: number, collapsed: Set<number>): Iterable<[number, number]> {
  let previous = -1;
  for (let index = 0; index < count; index++) {
    if (collapsed.has(index)) continue;
    if (previous >= 0) yield [previous, index];
    previous = index;
  }
}

function gridTrackGaps(count: number, collapsed: Set<number>, gap: number): number[] {
  const gaps = Array<number>(Math.max(0, count - 1)).fill(collapsed.size ? 0 : gap);
  // The gutters in an interior run of collapsed tracks coincide. Store that
  // one gutter at the preceding live track for sizing and physical placement.
  if (collapsed.size) for (const [before] of uncollapsedTrackPairs(count, collapsed)) gaps[before] = gap;
  return gaps;
}

function gridGapRules(box: Box, items: PlacedItem[], axis: 'column' | 'row', vertical: boolean,
  tracks: GridGapTracks, across: GridGapTracks): GapRuleSegment[] {
  const rules: GapRuleSegment[] = [];
  const acrossLast = across.sizes.length - 1;
  if (acrossLast < 0) return rules;

  const gapOrigin = vertical ? box.contentX - box.x : box.contentY - box.y;
  const crossOrigin = vertical ? box.contentY - box.y : box.contentX - box.x;
  const first = across.reverse ? acrossLast : 0;
  const last = across.reverse ? 0 : acrossLast;
  const gapStart = crossOrigin + across.offsets[first];
  const gapEnd = crossOrigin + across.offsets[last] + across.sizes[last];
  const startProp = axis === 'column' ? 'colStart' : 'rowStart';
  const spanProp = axis === 'column' ? 'colSpan' : 'rowSpan';
  const acrossStartProp = axis === 'column' ? 'rowStart' : 'colStart';
  const acrossSpanProp = axis === 'column' ? 'rowSpan' : 'colSpan';
  const breakMode = box.style.get(`${axis}-rule-break`);
  const visibility = box.style.get(`${axis}-rule-visibility-items`);
  const filterEmpty = visibility === 'around' || visibility === 'between';
  const occupiedBefore = filterEmpty ? new Int32Array(acrossLast + 2) : null;
  const occupiedAfter = filterEmpty ? new Int32Array(acrossLast + 2) : null;
  const acrossLive = filterEmpty ? across.sizes.map((_, index) => index).filter(index => !across.collapsed.has(index)) : [];
  const acrossTrackEdges = acrossLive.map((index, i) => {
    const preceding = acrossLive[i + (across.reverse ? 1 : -1)];
    const following = acrossLive[i + (across.reverse ? -1 : 1)];
    return { index, start: preceding === undefined ? gapStart : crossOrigin + across.offsets[preceding] + across.sizes[preceding],
      end: following === undefined ? gapEnd : crossOrigin + across.offsets[following] };
  });
  const spanningItems = breakMode === 'none' ? [] : items.filter(item => item[spanProp] > 1);
  const crossSpanners = breakMode === 'intersection' ? items.filter(item => item[acrossSpanProp] > 1) : [];
  const acrossPairs = breakMode === 'intersection' ? [...uncollapsedTrackPairs(acrossLast + 1, across.collapsed)] : [];
  const hasFlankingSpan = (side: number, crossBefore: number, crossAfter: number) => crossSpanners.some(item => {
    const start = item[startProp] - 1;
    const acrossStart = item[acrossStartProp] - 1;
    return start <= side && start + item[spanProp] > side &&
      acrossStart <= crossBefore && acrossStart + item[acrossSpanProp] > crossAfter;
  });

  const gapCount = tracks.sizes.length - tracks.collapsed.size - 1;
  let ruleIndex = 0;
  for (const [logicalBefore, logicalAfter] of uncollapsedTrackPairs(tracks.sizes.length, tracks.collapsed)) {
    const before = tracks.reverse ? logicalAfter : logicalBefore;
    const after = tracks.reverse ? logicalBefore : logicalAfter;
    const center = gapOrigin + (tracks.offsets[before] + tracks.sizes[before] + tracks.offsets[after]) / 2;

    // The normal break mode omits the part crossed by a spanning item, up to
    // the outer edge of the adjoining perpendicular gaps on either side.
    const covered: { start: number; end: number }[] = [];
    for (const item of spanningItems) {
      const itemStart = item[startProp] - 1;
      if (itemStart > logicalBefore || itemStart + item[spanProp] <= logicalAfter) continue;
      const crossStart = item[acrossStartProp] - 1;
      const crossEnd = Math.min(acrossLast, crossStart + item[acrossSpanProp] - 1);
      const preceding = across.reverse ? crossEnd + 1 : crossStart - 1;
      const following = across.reverse ? crossStart - 1 : crossEnd + 1;
      covered.push({
        start: preceding < 0 || preceding > acrossLast ? gapStart
          : crossOrigin + across.offsets[preceding] + across.sizes[preceding],
        end: following < 0 || following > acrossLast ? gapEnd : crossOrigin + across.offsets[following],
      });
    }
    for (const [crossBefore, crossAfter] of acrossPairs) {
      if (hasFlankingSpan(logicalBefore, crossBefore, crossAfter) &&
          hasFlankingSpan(logicalAfter, crossBefore, crossAfter)) continue;
      const lower = across.reverse ? crossAfter : crossBefore;
      const higher = across.reverse ? crossBefore : crossAfter;
      covered.push({ start: crossOrigin + across.offsets[lower] + across.sizes[lower],
        end: crossOrigin + across.offsets[higher] });
    }
    if (occupiedBefore && occupiedAfter) {
      occupiedBefore.fill(0);
      occupiedAfter.fill(0);
      for (const item of items) {
        const itemStart = item[startProp] - 1;
        const itemEnd = itemStart + item[spanProp];
        const start = item[acrossStartProp] - 1;
        const end = Math.min(acrossLast + 1, start + item[acrossSpanProp]);
        if (itemStart <= logicalBefore && logicalBefore < itemEnd) {
          occupiedBefore[start]++;
          occupiedBefore[end]--;
        }
        if (itemStart <= logicalAfter && logicalAfter < itemEnd) {
          occupiedAfter[start]++;
          occupiedAfter[end]--;
        }
      }
      // Suppress the empty slice and both junctions adjoining it. A gutter
      // between two occupied slices can still be split by rule-break above.
      let beforeCount = 0, afterCount = 0, track = 0;
      for (const edges of acrossTrackEdges) {
        while (track <= edges.index) {
          beforeCount += occupiedBefore[track];
          afterCount += occupiedAfter[track];
          track++;
        }
        if (visibility === 'between' ? !beforeCount || !afterCount : !beforeCount && !afterCount) covered.push(edges);
      }
    }
    appendGapRuleSegments(rules, vertical, center, gapStart, gapEnd, ruleIndex++, gapCount, covered);
  }
  return rules;
}

interface SubgridTrackContribution {
  minContent: number;
  maxContent: number;
}

interface NamedGridArea { rowStart: number; rowEnd: number; colStart: number; colEnd: number }
interface GridAreaTemplate { rows: number; columns: number; areas: Map<string, NamedGridArea> }

function decodedGridIdent(value: string): string | null {
  return /^(?:auto|default|inherit|initial|none|revert|revert-layer|span|unset)$/i.test(value) ? null : value;
}

function gridIdentValue(source: string): string | null {
  const tokens = tokenizeCss(source.trim()).filter(token => token.type !== 'eof' && token.type !== 'whitespace');
  if (tokens.length !== 1 || tokens[0].type !== 'ident') return null;
  return decodedGridIdent(tokens[0].value);
}

function gridLineNames(source: string): string[] {
  return tokenizeCss(source).filter(token => token.type === 'ident')
    .map(token => token.value)
    .filter(value => !/^(?:auto|default|inherit|initial|none|revert|revert-layer|span|unset)$/i.test(value));
}

function gridItemStyleWithWidth(style: ComputedStyle, width: string): ComputedStyle {
  const adjusted = deriveLayoutStyle(style, style.element, new Map(style.longhands));
  adjusted.longhands.set('width', width);
  adjusted.parentFontSize = style.parentFontSize;
  adjusted.viewportRef = style.viewportRef;
  adjusted.rootFontSizeRef = style.rootFontSizeRef;
  adjusted.queryContainerSizes = style.queryContainerSizes;
  adjusted._blockified = style._blockified;
  return adjusted;
}

function gridItemBaseline(item: PlacedItem, position: 'first' | 'last'): number {
  const box = item.box!;
  const line = position === 'last' ? box.lineInfos[box.lineInfos.length - 1] : box.lineInfos[0];
  if (line) return line.baseline - box.y;
  return box.baseline > 0 ? box.baseline : box.height;
}

function parseGridAspectRatio(raw: string): number | null {
  const parts = splitWhitespaceTopLevel(raw.trim()).filter(part => part.toLowerCase() !== 'auto');
  if (!parts.length) return null;
  const number = '[+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
  const match = parts.join(' ').match(new RegExp(`^(${number})(?:\\s*\/\\s*(${number}))?$`, 'i'));
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = Number(match[2] ?? 1);
  if (!(numerator > 0) || !(denominator > 0) || !Number.isFinite(numerator / denominator)) return null;
  return numerator / denominator;
}

function gridPreferredAspectRatio(item: PlacedItem): number | null {
  const raw = item.style.get('aspect-ratio');
  const ratio = parseGridAspectRatio(raw);
  if (!/\bauto\b/i.test(raw)) return ratio;
  const element = item.element;
  if (element.tagName === 'img') {
    const image = (element as any)._loadedImage as HTMLImageElement | null;
    if (image && image.naturalWidth > 0 && image.naturalHeight > 0) return image.naturalWidth / image.naturalHeight;
    const svg = (element as any)._svgDocument as Element | null;
    const viewBox = (svg?.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    if (viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) return viewBox[2] / viewBox[3];
  }
  if (element.tagName === 'svg' || element.namespace === 'svg') {
    const viewBox = (element.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    if (viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) return viewBox[2] / viewBox[3];
  }
  return ratio;
}

function gridWidthFromDefiniteAspectRatio(
  item: PlacedItem, engine: LayoutEngine, areaWidth: number, ratio: number,
): number | null {
  if (item.style.get('width').trim().toLowerCase() !== 'auto') return null;
  const explicitHeight = engine.resolveLen(item.style, item.style.get('height'), undefined, undefined, 'y');
  if (explicitHeight === null) return null;
  const padding = engine.resolveSideLengths(item.style, 'padding', areaWidth);
  const borders = engine.readBorders(item.style, areaWidth);
  const paddingWidth = padding[1] + padding[3];
  const borderWidth = borders[1].width + borders[3].width;
  const borderBox = item.style.boxSizing === 'border-box';
  let ratioHeight = explicitHeight;
  const minHeight = engine.resolveLen(item.style, item.style.get('min-height'), undefined, undefined, 'y');
  const maxHeight = engine.resolveLen(item.style, item.style.get('max-height'), undefined, undefined, 'y');
  if (borderBox) {
    if (minHeight !== null) ratioHeight = Math.max(ratioHeight, minHeight);
    if (maxHeight !== null) ratioHeight = Math.min(ratioHeight, maxHeight);
    return ratioHeight * ratio + item.margins.left + item.margins.right;
  }
  if (minHeight !== null) ratioHeight = Math.max(ratioHeight, minHeight);
  if (maxHeight !== null) ratioHeight = Math.min(ratioHeight, maxHeight);
  return ratioHeight * ratio + paddingWidth + borderWidth + item.margins.left + item.margins.right;
}

function parseGridAreaTemplate(source: string): GridAreaTemplate | null {
  if (!source || source.trim().toLowerCase() === 'none') return null;
  const rowTokens = splitWhitespaceTopLevel(source.trim());
  if (!rowTokens.length) return null;
  const rows: string[][] = [];
  for (const token of rowTokens) {
    if (!/^(["']).*\1$/s.test(token)) return null;
    const cells = token.slice(1, -1).trim().split(/\s+/).filter(Boolean);
    if (!cells.length) return null;
    rows.push(cells);
  }
  const columns = rows[0].length;
  if (rows.some(row => row.length !== columns)) return null;
  const cellsByName = new Map<string, Array<[number, number]>>();
  for (let row = 0; row < rows.length; row++) for (let column = 0; column < columns; column++) {
    const rawName = rows[row][column];
    if (/^\.+$/.test(rawName)) continue;
    const name = gridIdentValue(rawName);
    if (!name) return null;
    const cells = cellsByName.get(name) ?? [];
    cells.push([row, column]); cellsByName.set(name, cells);
  }
  const areas = new Map<string, NamedGridArea>();
  for (const [name, cells] of cellsByName) {
    const rowStart = Math.min(...cells.map(cell => cell[0]));
    const rowEnd = Math.max(...cells.map(cell => cell[0])) + 1;
    const colStart = Math.min(...cells.map(cell => cell[1]));
    const colEnd = Math.max(...cells.map(cell => cell[1])) + 1;
    if ((rowEnd - rowStart) * (colEnd - colStart) !== cells.length) return null;
    areas.set(name, { rowStart: rowStart + 1, rowEnd: rowEnd + 1, colStart: colStart + 1, colEnd: colEnd + 1 });
  }
  return { rows: rows.length, columns, areas };
}

function namedGridArea(style: ComputedStyle, areas: Map<string, NamedGridArea>): NamedGridArea | null {
  const rawValues = [
    style.get('grid-row-start'), style.get('grid-column-start'),
    style.get('grid-row-end'), style.get('grid-column-end'),
  ].map(value => value.trim());
  const values = rawValues.map(gridIdentValue);
  if (!values[0] || values.some(value => value !== values[0])) return null;
  return areas.get(values[0]) ?? null;
}

function addNamedLine(lines: Map<string, number[]>, name: string, line: number): void {
  const positions = lines.get(name) ?? [];
  if (!positions.includes(line)) positions.push(line);
  positions.sort((a, b) => a - b);
  lines.set(name, positions);
}

function namedSpanLine(
  name: string, origin: number, direction: -1 | 1, count: number,
  explicitTrackCount: number, lines: Map<string, number[]>,
): number | null {
  const candidates = (lines.get(name) ?? []).filter(line => direction > 0 ? line > origin : line < origin);
  candidates.sort((a, b) => direction * (a - b));
  if (candidates.length >= count) return candidates[count - 1];
  const missing = count - candidates.length;
  // Grid placement synthesizes named lines in the implicit grid when the
  // requested occurrence does not exist in the explicit grid.
  const boundary = direction > 0
    ? Math.max(explicitTrackCount + 1, origin + 1)
    : Math.min(0, origin - 1);
  return boundary + direction * (missing - 1);
}

function distributeGridContribution(
  sizes: number[], indices: number[], contribution: number, growthLimit: (index: number) => number,
  allowBeyondGrowthLimits = false, beyondGrowthLimitIndices: number[] = indices,
): void {
  let remaining = Math.max(0, contribution);
  let active = [...new Set(indices)];
  while (active.length > 0 && remaining > 0.01) {
    const share = remaining / active.length;
    const limited = active.filter(index => growthLimit(index) - sizes[index] < share - 0.01);
    if (limited.length === 0) {
      for (const index of active) sizes[index] += share;
      return;
    }
    for (const index of limited) {
      const growth = Math.max(0, growthLimit(index) - sizes[index]);
      sizes[index] += growth;
      remaining -= growth;
    }
    active = active.filter(index => !limited.includes(index));
  }
  if (allowBeyondGrowthLimits && remaining > 0.01 && beyondGrowthLimitIndices.length > 0) {
    const targets = [...new Set(beyondGrowthLimitIndices)];
    const share = remaining / targets.length;
    for (const index of targets) sizes[index] += share;
  }
}

export function createGridLayout(engine: LayoutEngine) {
  return function layoutGrid(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const box = new Box(el, cs);
    box.x = absX;
    box.y = absY;
    box.display = cs.display === 'inline-grid' ? 'inline-block' : 'grid';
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
    const explicitH = engine.resolveLen(cs, cs.get('height'), undefined, cb.height ?? undefined, 'y');
    const gridH = explicitH !== null ? Math.max(0, cs.boxSizing === 'border-box' ? explicitH - padH - borderH : explicitH) : null;
    let gridW: number;
    if (explicitW !== null) gridW = cs.boxSizing === 'border-box' ? Math.max(0, explicitW - padW - borderW) : explicitW;
    else if (containerW >= INTRINSIC_SENTINEL - 1) gridW = INTRINSIC_SENTINEL;
    else gridW = Math.max(0, containerW - padW - borderW);

    // Constrain the physical content-box width before sizing definite grid
    // tracks. Intrinsic probes must size their tracks first; clamp their
    // measured contribution below without turning max-width into a definite
    // available track size. An unresolved percentage has no intrinsic basis.
    const intrinsicWidthProbe = explicitW === null && containerW >= INTRINSIC_SENTINEL - 1;
    const constraintBasis = containerW >= INTRINSIC_SENTINEL - 1 ? undefined : containerW;
    const minGridW = engine.resolveInlineSize(el, cs, cs.get('min-width'), constraintBasis);
    const maxGridW = engine.resolveInlineSize(el, cs, cs.get('max-width'), constraintBasis);
    const contentConstraint = (value: number) => cs.boxSizing === 'border-box'
      ? Math.max(0, value - padW - borderW) : Math.max(0, value);
    const constrainGridW = (width: number) => Math.max(
      minGridW === null ? 0 : contentConstraint(minGridW),
      Math.min(width, maxGridW === null ? Infinity : contentConstraint(maxGridW)),
    );
    if (!intrinsicWidthProbe) gridW = constrainGridW(gridW);

    const writingMode = cs.get('writing-mode') || 'horizontal-tb';
    const verticalGrid = /^(?:vertical|sideways)-/.test(writingMode);
    const reverseInlineGrid = cs.get('direction') === 'rtl';
    const verticalRlGrid = /^(?:vertical|sideways)-rl$/.test(writingMode);
    const columnTrackAxis: 'x' | 'y' = verticalGrid ? 'y' : 'x';
    const rowTrackAxis: 'x' | 'y' = verticalGrid ? 'x' : 'y';
    const columnTrackAvailable = verticalGrid ? gridH : gridW;
    const rowTrackAvailable = verticalGrid ? gridW : gridH;
    const columnTrackWidth = columnTrackAxis === 'x' ? gridW : undefined;
    const columnTrackHeight = columnTrackAxis === 'y' ? gridH ?? undefined : undefined;
    const rowTrackWidth = rowTrackAxis === 'x' ? gridW : undefined;
    const rowTrackHeight = rowTrackAxis === 'y' ? gridH ?? undefined : undefined;
    const resolveRowTrackSize = (raw: string) => resolveTrackSize(
      raw, engine, cs, rowTrackWidth, rowTrackHeight, rowTrackAxis,
    );
    const resolveColumnTrackLength = (raw: string) => engine.resolveLen(
      cs, raw, columnTrackWidth, columnTrackHeight, columnTrackAxis,
    );
    const resolveRowTrackLength = (raw: string) => engine.resolveLen(
      cs, raw, rowTrackWidth, rowTrackHeight, rowTrackAxis,
    );

    const rowGapRaw = cs.get('row-gap');
    const rowGap = resolveRowTrackLength(rowGapRaw) ?? 0;
    const colGapRaw = cs.get('column-gap');
    const colGap = resolveColumnTrackLength(colGapRaw) ?? 0;
    const alignItems = cs.get('align-items') === 'normal' ? 'stretch' : cs.get('align-items');
    const alignItemsRaw = cs.get('align-items');
    const justifyItemsRaw = cs.get('justify-items');
    const justifyItemsNormal = justifyItemsRaw === 'normal' || justifyItemsRaw === 'legacy';
    const justifyItems = justifyItemsRaw === 'legacy' || justifyItemsRaw === 'normal' ? 'stretch' : justifyItemsRaw;

    // --- Pistas ---
    const colsTemplate = cs.get('grid-template-columns');
    const rowsTemplate = cs.get('grid-template-rows');
    const columnsAreSubgrid = /^subgrid(?:\s|$)/i.test(colsTemplate.trim());
    const rowsAreSubgrid = /^subgrid(?:\s|$)/i.test(rowsTemplate.trim());
    const autoRowsRaw = cs.get('grid-auto-rows');
    const autoColsRaw = cs.get('grid-auto-columns');
    const autoFlowValue = cs.get('grid-auto-flow').toLowerCase();
    const autoFlow = autoFlowValue.startsWith('column') ? 'column' : 'row';
    const denseAutoFlow = /\bdense\b/.test(autoFlowValue);

    let colTracks = columnsAreSubgrid && cb.subgridColumns
      ? fixedSubgridTracks(cb.subgridColumns.sizes)
      : parseTrackList(columnsAreSubgrid ? 'none' : colsTemplate, columnTrackAvailable ?? undefined, engine, cs);
    let rowTracks = rowsAreSubgrid && cb.subgridRows
      ? fixedSubgridTracks(cb.subgridRows.sizes)
      : parseTrackList(rowsAreSubgrid ? 'none' : rowsTemplate, rowTrackAvailable ?? undefined, engine, cs);
    const colLineNames = columnsAreSubgrid
      ? cloneLineNames(cb.subgridColumns?.lineNames)
      : parseGridLineNames(colsTemplate, engine, cs, columnTrackAvailable ?? undefined, colGap, columnTrackAxis);
    const rowLineNames = rowsAreSubgrid
      ? cloneLineNames(cb.subgridRows?.lineNames)
      : parseGridLineNames(rowsTemplate, engine, cs, rowTrackAvailable ?? undefined, rowGap, rowTrackAxis);
    if (columnsAreSubgrid) addSubgridLineNames(colsTemplate, colLineNames);
    if (rowsAreSubgrid) addSubgridLineNames(rowsTemplate, rowLineNames);
    const areaTemplate = parseGridAreaTemplate(cs.get('grid-template-areas'));
    if (areaTemplate) for (const [name, area] of areaTemplate.areas) {
      addNamedLine(colLineNames, `${name}-start`, area.colStart);
      addNamedLine(colLineNames, `${name}-end`, area.colEnd);
      addNamedLine(rowLineNames, `${name}-start`, area.rowStart);
      addNamedLine(rowLineNames, `${name}-end`, area.rowEnd);
    }
    const autoTrack: TrackDef = { min: 'auto', max: 'auto', isFr: false, frValue: 0 };
    while (areaTemplate && colTracks.length < areaTemplate.columns) colTracks.push({ ...autoTrack });
    while (areaTemplate && rowTracks.length < areaTemplate.rows) rowTracks.push({ ...autoTrack });
    // auto-fill / auto-fit necesitan el ancho disponible
    colTracks = resolveAutoTracks(colTracks, columnTrackAvailable ?? INTRINSIC_SENTINEL,
      colGap, engine, cs, columnTrackAxis);
    rowTracks = resolveAutoTracks(rowTracks, rowTrackAvailable ?? INTRINSIC_SENTINEL,
      rowGap, engine, cs, rowTrackAxis);

    // --- Items ---
    const items: PlacedItem[] = [];
    let textBuffer = '';
    let textStyle = cs;
    const flushText = () => {
      const text = anonymousItemText(textBuffer, textStyle);
      if (text !== null) {
        const anon = engine.makeAnonymousTextElement(text, textStyle);
        items.push(makePlaced(anon, anon._computedStyle as ComputedStyle, engine, gridW));
        textBuffer = '';
      } else textBuffer = '';
    };
    for (const child of engine.formattingChildren(el)) {
      if (child.element) {
        flushText();
        // blockificación de hijos inline (CSS Grid §6)
        const style = engine.blockifyStyle(child.style, child.element);
        if (style.position === 'absolute' || style.position === 'fixed') {
          (el as any)._absChildren = (el as any)._absChildren ?? [];
          engine.registerAbsOwner(el);
          (el as any)._absChildren.push({ element: child.element, style, staticX: 0, staticY: 0 });
          continue;
        }
        // Preserve the source order between anonymous text items and element
        // grid items before the order-modified placement phase.
        items.push(makePlaced(child.element, style, engine, gridW));
      } else if (child.textNode) {
        if (textBuffer && textStyle !== child.style) flushText();
        textStyle = child.style;
        textBuffer += child.textNode.data;
      }
    }
    flushText();

    const explicitColumnTrackCount = colTracks.length;
    const explicitRowTrackCount = rowTracks.length;
    const numExplicitCols = explicitColumnTrackCount || 1;
    const numExplicitRows = rowTracks.length;

    // --- Colocación ---
    const occupied = new Map<string, boolean>(); // "r,c" → true
    const key = (r: number, c: number) => `${r},${c}`;
    const isFree = (r: number, c: number, rs: number, cs2: number): boolean => {
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs2; j++) {
        if (occupied.has(key(r + i, c + j))) return false;
      }
      return true;
    };
    const occupy = (r: number, c: number, rs: number, cs2: number) => {
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs2; j++) occupied.set(key(r + i, c + j), true);
    };

    let cursorRow = 1, cursorCol = 1;
    let maxRow = 1, maxCol = 1;

    const placementOrder = items.map((item, index) => {
      const area = areaTemplate ? namedGridArea(item.style, areaTemplate.areas) : null;
      const columnStartRaw = item.style.get('grid-column-start');
      const columnEndRaw = item.style.get('grid-column-end');
      const rowStartRaw = item.style.get('grid-row-start');
      const rowEndRaw = item.style.get('grid-row-end');
      const columnIsDefinite = parseLine(columnStartRaw, explicitColumnTrackCount, 'start', 'col', areaTemplate?.areas, colLineNames) !== null ||
        parseLine(columnEndRaw, explicitColumnTrackCount, 'end', 'col', areaTemplate?.areas, colLineNames) !== null;
      const rowIsDefinite = parseLine(rowStartRaw, explicitRowTrackCount, 'start', 'row', areaTemplate?.areas, rowLineNames) !== null ||
        parseLine(rowEndRaw, explicitRowTrackCount, 'end', 'row', areaTemplate?.areas, rowLineNames) !== null;
      const columnHasSpan = parseGridSpanDetails(columnStartRaw) !== null || parseGridSpanDetails(columnEndRaw) !== null;
      const rowHasSpan = parseGridSpanDetails(rowStartRaw) !== null || parseGridSpanDetails(rowEndRaw) !== null;
      const positionedBeforeAuto = (columnIsDefinite && rowIsDefinite) ||
        (columnIsDefinite && rowHasSpan) || (rowIsDefinite && columnHasSpan);
      const majorAxisIsDefinite = autoFlow === 'row' ? columnIsDefinite : rowIsDefinite;
      const phase = area || positionedBeforeAuto ? 3 : majorAxisIsDefinite ? 2 : 1;
      const parsedOrder = Number.parseInt(item.style.get('order') ?? '0', 10);
      return { item, index, phase, order: Number.isFinite(parsedOrder) ? parsedOrder : 0 };
    }).sort((a, b) => b.phase - a.phase || a.order - b.order || a.index - b.index).map(entry => entry.item);

    // CSS Grid coloca primero las áreas determinadas por ambas posiciones o
    // por una posición y un span; luego reserva el eje mayor definido antes
    // de colocar el resto en orden del documento.
    for (const item of placementOrder) {
      const area = areaTemplate ? namedGridArea(item.style, areaTemplate.areas) : null;
      if (area) {
        item.rowStart = area.rowStart;
        item.rowSpan = area.rowEnd - area.rowStart;
        item.colStart = area.colStart;
        item.colSpan = area.colEnd - area.colStart;
        occupy(item.rowStart, item.colStart, item.rowSpan, item.colSpan);
        maxRow = Math.max(maxRow, item.rowStart + item.rowSpan - 1);
        maxCol = Math.max(maxCol, item.colStart + item.colSpan - 1);
        continue;
      }
      // columnas explícitas
      const colStartRaw = item.style.get('grid-column-start');
      const colEndRaw = item.style.get('grid-column-end');
      const rowStartRaw = item.style.get('grid-row-start');
      const rowEndRaw = item.style.get('grid-row-end');
      const colStart = parseLine(colStartRaw, explicitColumnTrackCount, 'start', 'col', areaTemplate?.areas, colLineNames);
      const colEnd = parseLine(colEndRaw, explicitColumnTrackCount, 'end', 'col', areaTemplate?.areas, colLineNames);
      const rowStart = parseLine(rowStartRaw, explicitRowTrackCount, 'start', 'row', areaTemplate?.areas, rowLineNames);
      const rowEnd = parseLine(rowEndRaw, explicitRowTrackCount, 'end', 'row', areaTemplate?.areas, rowLineNames);
      // span puede contar pistas o buscar una línea con nombre desde el borde
      // opuesto ya fijado (por ejemplo, `1 / span content`).
      const colSpanStart = parseGridSpanDetails(colStartRaw);
      const colSpanEnd = parseGridSpanDetails(colEndRaw);
      const rowSpanStart = parseGridSpanDetails(rowStartRaw);
      const rowSpanEnd = parseGridSpanDetails(rowEndRaw);

      if (colStart !== null) {
        item.colStart = colStart;
        const spanEndLine = colSpanEnd?.name
          ? namedSpanLine(colSpanEnd.name, colStart, 1, colSpanEnd.count, explicitColumnTrackCount, colLineNames) : null;
        const resolvedEnd = colEnd ?? spanEndLine;
        if (resolvedEnd !== null) item.colSpan = Math.max(1, resolvedEnd - colStart);
        else if (colSpanEnd) item.colSpan = colSpanEnd.count;
        else if (colSpanStart) item.colSpan = colSpanStart.count;
        if (colEnd !== null && colEnd < colStart) item.colSpan = 1;
      } else if (colEnd !== null) {
        const spanStartLine = colSpanStart?.name
          ? namedSpanLine(colSpanStart.name, colEnd, -1, colSpanStart.count, explicitColumnTrackCount, colLineNames) : null;
        item.colStart = spanStartLine ?? Math.max(1, colEnd - (colSpanStart?.count ?? 1));
        item.colSpan = Math.max(1, colEnd - item.colStart);
      } else if (colSpanStart || colSpanEnd) {
        // solo span: auto-placement con ese tamaño
        item.colSpan = colSpanStart?.count ?? colSpanEnd?.count ?? 1;
      }
      if (rowStart !== null) {
        item.rowStart = rowStart;
        const spanEndLine = rowSpanEnd?.name
          ? namedSpanLine(rowSpanEnd.name, rowStart, 1, rowSpanEnd.count, explicitRowTrackCount, rowLineNames) : null;
        const resolvedEnd = rowEnd ?? spanEndLine;
        if (resolvedEnd !== null) item.rowSpan = Math.max(1, resolvedEnd - rowStart);
        else if (rowSpanEnd) item.rowSpan = rowSpanEnd.count;
        else if (rowSpanStart) item.rowSpan = rowSpanStart.count;
      } else if (rowEnd !== null) {
        const spanStartLine = rowSpanStart?.name
          ? namedSpanLine(rowSpanStart.name, rowEnd, -1, rowSpanStart.count, explicitRowTrackCount, rowLineNames) : null;
        item.rowStart = spanStartLine ?? Math.max(1, rowEnd - (rowSpanStart?.count ?? 1));
        item.rowSpan = Math.max(1, rowEnd - item.rowStart);
      } else if (rowSpanStart || rowSpanEnd) {
        item.rowSpan = rowSpanStart?.count ?? rowSpanEnd?.count ?? 1;
      }

      if (denseAutoFlow && !(item.colStart !== null && item.rowStart !== null)) {
        cursorRow = 1; cursorCol = 1;
      }
      if (item.colStart !== null && item.rowStart !== null) {
        // totalmente explícito
      } else if (autoFlow === 'row') {
        if (item.colStart !== null) {
          // fila automática a partir del cursor
          let r = Math.max(cursorRow, 1);
          while (!isFree(r, item.colStart, item.rowSpan, item.colSpan)) r++;
          item.rowStart = r;
          cursorRow = r;
        } else if (item.rowStart !== null) {
          let c = 1;
          while (!isFree(item.rowStart, c, item.rowSpan, item.colSpan)) c++;
          item.colStart = c;
        } else {
          // auto-placement con cursor
          let placed = false;
          let r = cursorRow, c = cursorCol;
          while (!placed) {
            const columnLimit = Math.max(numExplicitCols, maxCol, item.colSpan);
            if (c + item.colSpan - 1 > columnLimit) {
              r++; c = 1;
              continue;
            }
            if (isFree(r, c, item.rowSpan, item.colSpan)) {
              item.rowStart = r; item.colStart = c;
              placed = true;
              cursorRow = r; cursorCol = c + item.colSpan;
            } else {
              c++;
            }
          }
        }
      } else {
        // El flujo por columnas llena las filas explícitas antes de crear
        // una nueva columna implícita. Las filas adicionales siguen siendo
        // posibles cuando un elemento tiene un span mayor que la plantilla.
        const rowLimit = Math.max(1, numExplicitRows, item.rowSpan);
        if (item.colStart !== null) {
          let r = denseAutoFlow ? 1 : Math.max(cursorRow, 1);
          while (!isFree(r, item.colStart, item.rowSpan, item.colSpan)) r++;
          item.rowStart = r;
          if (!denseAutoFlow && item.colStart === cursorCol) {
            cursorRow = r + item.rowSpan;
            if (cursorRow > rowLimit) { cursorRow = 1; cursorCol++; }
          }
        } else if (item.rowStart !== null) {
          let c = 1;
          while (!isFree(item.rowStart, c, item.rowSpan, item.colSpan)) c++;
          item.colStart = c;
        } else {
          let placed = false;
          let r = denseAutoFlow ? 1 : cursorRow;
          let c = denseAutoFlow ? 1 : cursorCol;
          while (!placed) {
            if (r + item.rowSpan - 1 > rowLimit) { c++; r = 1; continue; }
            if (isFree(r, c, item.rowSpan, item.colSpan)) {
              item.rowStart = r; item.colStart = c;
              placed = true;
              if (!denseAutoFlow) {
                cursorRow = r + item.rowSpan;
                cursorCol = c;
                if (cursorRow > rowLimit) { cursorRow = 1; cursorCol++; }
              }
            } else {
              r++;
            }
          }
        }
      }
      occupy(item.rowStart, item.colStart, item.rowSpan, item.colSpan);
      maxRow = Math.max(maxRow, item.rowStart + item.rowSpan - 1);
      maxCol = Math.max(maxCol, item.colStart + item.colSpan - 1);
    }

    // Explicit negative lines can create implicit tracks before the explicit
    // grid. Keep placement in explicit-grid coordinates until every item is
    // resolved, then shift items and named lines into the physical track list.
    const leadingRows = Math.max(0, ...items.map(item => 1 - item.rowStart));
    const leadingColumns = Math.max(0, ...items.map(item => 1 - item.colStart));
    if (leadingRows > 0) {
      for (const item of items) item.rowStart += leadingRows;
      maxRow += leadingRows;
      shiftNamedLines(rowLineNames, leadingRows);
    }
    if (leadingColumns > 0) {
      for (const item of items) item.colStart += leadingColumns;
      maxCol += leadingColumns;
      shiftNamedLines(colLineNames, leadingColumns);
    }

    // Row track definitions are also used to measure orthogonal column contributions.
    const rowCount = Math.max(numExplicitRows + leadingRows, maxRow);
    const autoRowTracks = parseTrackList(autoRowsRaw, rowTrackAvailable ?? undefined, engine, cs);
    const autoRowTrack = autoRowTracks[0] ?? trackFromRaw('auto', engine, cs, rowTrackAvailable ?? undefined);
    const sizingRowTracks = Array.from({ length: rowCount }, (_, index) => {
      const explicitIndex = index - leadingRows;
      if (explicitIndex >= 0 && explicitIndex < rowTracks.length) return rowTracks[explicitIndex];
      const autoIndex = explicitIndex < 0 ? autoRowTracks.length + explicitIndex : explicitIndex - rowTracks.length;
      return autoRowTracks.length ? autoRowTracks[(autoIndex % autoRowTracks.length + autoRowTracks.length) % autoRowTracks.length] : autoRowTrack;
    });
    const autoFitCollapsedRows = new Set<number>();
    for (let i = 0; i < rowCount; i++) {
      const explicitIndex = i - leadingRows;
      if (rowTracks[explicitIndex]?.autoFit && !items.some(item => item.rowStart <= i + 1 && item.rowStart + item.rowSpan - 1 >= i + 1)) {
        autoFitCollapsedRows.add(i);
      }
    }
    let rowGaps = rowsAreSubgrid && cb.subgridRows
      ? Array.from({ length: Math.max(0, rowCount - 1) }, (_, i) => cb.subgridRows!.gaps[i] ?? 0)
      : gridTrackGaps(rowCount, autoFitCollapsedRows, rowGap);

    const measuredVerticalColumnContributions = new Map<PlacedItem, { min?: number; max?: number }>();
    const verticalColumnContribution = (item: PlacedItem, minimum: boolean): number => {
      const sizes = measuredVerticalColumnContributions.get(item) ?? {};
      const key = minimum ? 'min' : 'max';
      const cached = sizes[key];
      if (cached !== undefined) return cached;

      const firstRow = item.rowStart - 1;
      let width = 0;
      for (let offset = 0; offset < item.rowSpan; offset++) {
        const index = firstRow + offset;
        const row = sizingRowTracks[index];
        const fixedSize = autoFitCollapsedRows.has(index) ? 0
          : row && !row.isFr && row.min === row.max ? resolveRowTrackSize(row.min) : null;
        if (fixedSize === null) {
          width = gridW;
          break;
        }
        width += fixedSize + (offset > 0 ? rowGaps[index - 1] : 0);
      }
      const style = item.style;
      const definiteHeight = engine.resolveLen(style, style.get('height'), undefined, undefined, 'y') !== null;
      const verticalItem = /^(?:vertical|sideways)-/.test(style.get('writing-mode'));
      const margins = engine.readMargins(style, undefined);
      if (verticalItem && !definiteHeight) {
        sizes[key] = engine.measureVerticalInlineContentHeight(item.element, style, width, minimum, 0) +
          margins.top + margins.bottom;
      } else {
        const probe = engine.layoutElement(item.element, style, {
          width, height: null, boxModelPercentageBasis: 0, x: 0, y: 0, box: null, isInitial: false,
        }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true });
        sizes.min = sizes.max = probe.height + margins.top + margins.bottom;
      }
      measuredVerticalColumnContributions.set(item, sizes);
      return sizes[key]!;
    };

    // --- Resolver columnas ---
    const colCount = Math.max(numExplicitCols + leadingColumns, maxCol);
    const autoColTracks = parseTrackList(autoColsRaw, columnTrackAvailable ?? undefined, engine, cs);
    const autoColTrack = autoColTracks[0] ?? trackFromRaw('auto', engine, cs, columnTrackAvailable ?? undefined);
    const sizingColTracks = Array.from({ length: colCount }, (_, index) => {
      const explicitIndex = index - leadingColumns;
      if (explicitIndex >= 0 && explicitIndex < colTracks.length) return colTracks[explicitIndex];
      const autoIndex = explicitIndex < 0 ? autoColTracks.length + explicitIndex : explicitIndex - colTracks.length;
      return autoColTracks.length ? autoColTracks[(autoIndex % autoColTracks.length + autoColTracks.length) % autoColTracks.length] : autoColTrack;
    });
    const subgridColumnContributions = new Map<PlacedItem, SubgridTrackContribution[]>();
    for (const item of items) {
      const contributions = measureSubgridColumnContributions(engine, item, colLineNames);
      if (contributions) subgridColumnContributions.set(item, contributions);
    }
    const autoFitCollapsed = new Set<number>();
    for (let i = 0; i < colCount; i++) {
      const explicitIndex = i - leadingColumns;
      if (colTracks[explicitIndex]?.autoFit && !items.some(item => item.colStart <= i + 1 && item.colStart + item.colSpan - 1 >= i + 1)) {
        autoFitCollapsed.add(i);
      }
    }
    const initialColumnGaps = columnsAreSubgrid && cb.subgridColumns
      ? Array.from({ length: Math.max(0, colCount - 1) }, (_, i) => cb.subgridColumns!.gaps[i] ?? 0)
      : gridTrackGaps(colCount, autoFitCollapsed, colGap);
    const sizeColumns = (
      sizingColTracks: TrackDef[], columnGaps: number[], columnTrackAvailable: number | null,
    ): number[] => {
      const basisWidth = columnTrackAxis === 'x' ? columnTrackAvailable ?? undefined : undefined;
      const basisHeight = columnTrackAxis === 'y' ? columnTrackAvailable ?? undefined : undefined;
      const resolveColumnTrackSize = (raw: string) => resolveTrackSize(
        raw, engine, cs, basisWidth, basisHeight, columnTrackAxis,
      );
      const resolveColumnTrackLength = (raw: string) => engine.resolveLen(
        cs, raw, basisWidth, basisHeight, columnTrackAxis,
      );
      const colSizes: number[] = [];
      for (let i = 0; i < colCount; i++) {
        if (autoFitCollapsed.has(i)) { colSizes.push(0); continue; }
        const t = sizingColTracks[i];
        if (t.isFr) {
          colSizes.push(-1); // flexible, se resuelve después
          continue;
        }
        const minPx = resolveColumnTrackSize(t.min);
        colSizes.push(minPx ?? 0);
      }
      // Track sizing contributions are constraints over the whole span. Start
      // with per-track subgrid contributions, then distribute each ordinary
      // item's remaining max-content size across the intrinsic tracks it spans.
      const intrinsicColumnSizes = [...colSizes];
      const intrinsicColumnMinSizes = [...colSizes];
      const intrinsicColumnGrowthLimits = new Array(colCount).fill(0);
      const hasIntrinsicColumnGrowthLimit = new Array(colCount).fill(false);
      const recordIntrinsicColumnGrowthLimit = (index: number, contribution: number) => {
        if (!hasIntrinsicColumnGrowthLimit[index]) {
          intrinsicColumnGrowthLimits[index] = contribution;
          hasIntrinsicColumnGrowthLimit[index] = true;
        } else {
          intrinsicColumnGrowthLimits[index] = Math.max(intrinsicColumnGrowthLimits[index], contribution);
        }
      };
      const hasIntrinsicMax = (index: number) => {
        const track = sizingColTracks[index];
        return !track.isFr && !autoFitCollapsed.has(index) &&
          (['auto', 'min-content', 'max-content'].includes(track.min) || track.max !== track.min);
      };
      const usesMinContentContribution = (index: number) =>
        sizingColTracks[index].min === 'min-content' && sizingColTracks[index].max === 'min-content';
      const growthLimit = (index: number, current: number, floor: number, allowFitContentGrowth = false): number => {
        const track = sizingColTracks[index];
        const trackLimit = resolveColumnTrackSize(track.max);
        let limit = trackLimit ?? (hasIntrinsicColumnGrowthLimit[index]
          ? intrinsicColumnGrowthLimits[index] : Number.POSITIVE_INFINITY);
        if (track.fitContentLimit !== undefined) {
          const fitLimit = resolveColumnTrackLength(track.fitContentLimit) ?? 0;
          if (allowFitContentGrowth) {
            // A spanning item can grow a fit-content track up to its fit limit,
            // even when a smaller non-spanning item established its initial
            // intrinsic growth limit. The cap is applied after contributions are
            // distributed; min-content floors may still exceed it.
            limit = Math.max(floor, fitLimit);
          } else {
            limit = Math.min(limit, Math.max(floor, fitLimit));
          }
        }
        return Math.max(current, floor, limit);
      };
      for (const [item, contributions] of subgridColumnContributions) {
        const start = item.colStart - 1;
        for (let local = 0; local < contributions.length; local++) {
          const index = start + local;
          if (index >= 0 && index < colCount && hasIntrinsicMax(index)) {
            const contribution = usesMinContentContribution(index)
              ? contributions[local].minContent : contributions[local].maxContent;
            recordIntrinsicColumnGrowthLimit(index, contribution);
            intrinsicColumnSizes[index] = Math.max(intrinsicColumnSizes[index], contribution);
            intrinsicColumnMinSizes[index] = Math.max(intrinsicColumnMinSizes[index], contributions[local].minContent);
          }
        }
      }
      const intrinsicItems = items.filter(item => !subgridColumnContributions.has(item))
        .sort((a, b) => a.colSpan - b.colSpan);
      for (const item of intrinsicItems) {
        const start = Math.max(0, item.colStart - 1);
        const end = Math.min(colCount, start + item.colSpan);
        if (sizingColTracks.slice(start, end).some(track => track.isFr)) continue;
        const eligible = Array.from({ length: Math.max(0, end - start) }, (_, offset) => start + offset)
          .filter(hasIntrinsicMax);
        if (eligible.length === 0) continue;
        const usedGaps = columnGaps.slice(start, Math.max(start, end - 1)).reduce((sum, gap) => sum + gap, 0);
        const usedTracks = () => intrinsicColumnSizes.slice(start, end)
          .reduce((sum, size) => sum + Math.max(0, size), 0);
        const usedMinTracks = () => intrinsicColumnMinSizes.slice(start, end)
          .reduce((sum, size) => sum + Math.max(0, size), 0);
        let minContent: number;
        let maxContent: number;
        if (verticalGrid) {
          minContent = verticalColumnContribution(item, true);
          maxContent = Math.max(minContent, verticalColumnContribution(item, false));
        } else {
          let minContentBorder = engine.measureMinContentBorderWidth(item.element);
          const explicitMin = engine.resolveInlineSize(item.element, item.style, item.style.get('min-width'), gridW);
          if (explicitMin !== null) {
            const padding = engine.resolveSideLengths(item.style, 'padding', gridW);
            const borders = engine.readBorders(item.style, gridW);
            const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
            minContentBorder = Math.max(minContentBorder,
              explicitMin + (item.style.boxSizing === 'border-box' ? 0 : extras));
          }
          minContent = minContentBorder + item.margins.left + item.margins.right;
          maxContent = engine.measureIntrinsicWidth(item.element) + item.margins.left + item.margins.right;
        }
        if (item.colSpan === 1) {
          const track = sizingColTracks[start];
          recordIntrinsicColumnGrowthLimit(start,
            track.max === 'min-content' ? minContent : maxContent);
        }
        const minContentTracks = eligible.filter(index => sizingColTracks[index].min === 'min-content');
        const autoMinTracks = eligible.filter(index => sizingColTracks[index].min === 'auto');
        const maxContentMinTracks = eligible.filter(index => sizingColTracks[index].min === 'max-content');
        const intrinsicMinimumTracks = [...minContentTracks, ...autoMinTracks, ...maxContentMinTracks];
        const minimumTargets = intrinsicMinimumTracks.length > 0 ? intrinsicMinimumTracks : eligible;
        if (minimumTargets.length > 0) {
          // Resolve the minimum contribution before the maximum contribution.
          const minimumContribution = minContentTracks.length === 0 && autoMinTracks.length === 0 &&
            maxContentMinTracks.length > 0 ? maxContent : minContent;
          const minDeficit = Math.max(0, minimumContribution - usedMinTracks() - usedGaps);
          // Base sizes are a hard floor even when they exceed a track's growth
          // limit (for example, min-content larger than fit-content(limit)).
          distributeGridContribution(intrinsicColumnMinSizes, minimumTargets, minDeficit,
            index => growthLimit(index, intrinsicColumnMinSizes[index], intrinsicColumnMinSizes[index]), true);
          for (let index = start; index < end; index++) {
            intrinsicColumnSizes[index] = Math.max(intrinsicColumnSizes[index], intrinsicColumnMinSizes[index]);
          }
          const maxTargets = maxContentMinTracks.length > 0
            ? maxContentMinTracks
            : eligible.filter(index => !usesMinContentContribution(index) &&
                ['auto', 'max-content'].includes(sizingColTracks[index].max));
          const maxDeficit = Math.max(0, maxContent - usedTracks() - usedGaps);
          distributeGridContribution(intrinsicColumnSizes, maxTargets, maxDeficit,
            index => growthLimit(index, intrinsicColumnSizes[index], intrinsicColumnMinSizes[index], true), true,
            maxTargets.filter(index => sizingColTracks[index].fitContentLimit === undefined));
        } else if (maxContentMinTracks.length > 0) {
          const maxDeficit = Math.max(0, maxContent - usedTracks() - usedGaps);
          distributeGridContribution(intrinsicColumnSizes, maxContentMinTracks, maxDeficit,
            index => growthLimit(index, intrinsicColumnSizes[index], intrinsicColumnMinSizes[index], true), true,
            maxContentMinTracks.filter(index => sizingColTracks[index].fitContentLimit === undefined));
        } else {
          // A fixed minimum with an intrinsic maximum (such as minmax(40px,
          // auto)) can still grow to satisfy the spanning max-content size.
          const maxDeficit = Math.max(0, maxContent - usedTracks() - usedGaps);
          distributeGridContribution(intrinsicColumnSizes, eligible, maxDeficit,
            index => growthLimit(index, intrinsicColumnSizes[index], intrinsicColumnMinSizes[index], true), true,
            eligible.filter(index => sizingColTracks[index].fitContentLimit === undefined));
        }
      }
      for (let i = 0; i < colCount; i++) {
        const t = sizingColTracks[i];
        if (!hasIntrinsicMax(i)) continue;
        const minPart = resolveColumnTrackSize(t.min) ?? 0;
        const maxPart = resolveColumnTrackSize(t.max);
        let contentSize = maxPart === null ? intrinsicColumnSizes[i] : Math.min(intrinsicColumnSizes[i], maxPart);
        if (t.fitContentLimit !== undefined) {
          const limit = resolveColumnTrackLength(t.fitContentLimit) ?? 0;
          contentSize = Math.max(intrinsicColumnMinSizes[i], Math.min(contentSize, limit));
        }
        colSizes[i] = Math.max(colSizes[i], contentSize, minPart);
      }
      // En una medida intrínseca, las pistas fr toman su fracción del mayor
      // max-content contribution que abarcan. Un ancho disponible sentinela no
      // es espacio real para repartir: usarlo aquí inflaba los grids con
      // `1fr 1fr` hasta el sentinel o perdía el ancho de sus columnas.
      const usedFixed = colSizes.filter(s => s >= 0).reduce((a, b) => a + b, 0);
      const gapTotal = columnGaps.reduce((sum, value) => sum + value, 0);
      const availableForFr = (columnTrackAvailable ?? INTRINSIC_SENTINEL) - usedFixed - gapTotal;
      const frTracks = sizingColTracks.filter((t, i) => t.isFr && !autoFitCollapsed.has(i));
      const totalFr = frTracks.reduce((s, t) => s + t.frValue, 0);
      if ((columnTrackAvailable ?? INTRINSIC_SENTINEL) >= INTRINSIC_SENTINEL - 1 && frTracks.length > 0) {
        let maxFraction = 0;
        for (const item of items) {
          let spanFr = 0;
          for (let i = item.colStart - 1; i < item.colStart - 1 + item.colSpan && i < colCount; i++) {
            const t = sizingColTracks[i];
            if (t.isFr) spanFr += t.frValue;
          }
          if (spanFr <= 0) continue;
          const contribution = verticalGrid ? verticalColumnContribution(item, false)
            : engine.measureIntrinsicWidth(item.element) + item.margins.left + item.margins.right;
          maxFraction = Math.max(maxFraction, contribution / spanFr);
        }
        for (let i = 0; i < colCount; i++) {
          if (colSizes[i] === -1) {
            const track = sizingColTracks[i];
            const minSize = resolveColumnTrackSize(track.min) ?? 0;
            colSizes[i] = Math.max(minSize, maxFraction * track.frValue);
          }
        }
      } else if (totalFr > 0) {
        // 1fr equivale a minmax(auto, 1fr): la contribución min-content puede
        // congelar una pista por encima de su fracción ideal. Distribuir primero
        // cada columna sin límites dejaba inputs y botones desbordando el footer.
        const frMin = new Array(colCount).fill(0);
        for (let i = 0; i < colCount; i++) {
          if (sizingColTracks[i].isFr && !autoFitCollapsed.has(i)) {
            frMin[i] = resolveColumnTrackSize(sizingColTracks[i].min) ?? 0;
          }
        }
        for (const item of items) {
          const start = item.colStart - 1;
          const end = Math.min(colCount, start + item.colSpan);
          const flexible = Array.from({ length: Math.max(0, end - start) }, (_, n) => start + n)
            .filter(i => sizingColTracks[i].isFr && !autoFitCollapsed.has(i));
          if (flexible.length === 0) continue;

          const subgridContributions = subgridColumnContributions.get(item);
          if (subgridContributions) {
            for (const trackIndex of flexible) {
              const contribution = subgridContributions[trackIndex - start];
              if (contribution) frMin[trackIndex] = Math.max(frMin[trackIndex], contribution.minContent);
            }
            continue;
          }

          let minContent: number;
          if (verticalGrid) {
            minContent = verticalColumnContribution(item, true);
          } else {
            minContent = engine.measureMinContentBorderWidth(item.element);
            const style = item.style;
            const padding = engine.resolveSideLengths(style, 'padding', gridW);
            const borders = engine.readBorders(style, gridW);
            const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
            const explicitMin = engine.resolveInlineSize(item.element, style, style.get('min-width'), gridW);
            if (explicitMin !== null) {
              const minBorderBox = style.boxSizing === 'border-box' ? explicitMin : explicitMin + extras;
              minContent = Math.max(minContent, minBorderBox);
            }
            minContent += item.margins.left + item.margins.right;
          }

          let fixedSpan = columnGaps.slice(start, Math.max(start, end - 1)).reduce((sum, gap) => sum + gap, 0);
          for (let i = start; i < end; i++) if (!sizingColTracks[i].isFr) fixedSpan += colSizes[i] ?? 0;
          let deficit = Math.max(0, minContent - fixedSpan);
          const spanFr = flexible.reduce((sum, i) => sum + sizingColTracks[i].frValue, 0);
          for (const i of flexible) {
            const share = spanFr > 0 ? deficit * sizingColTracks[i].frValue / spanFr : 0;
            frMin[i] = Math.max(frMin[i], share);
          }
        }

        let remaining = availableForFr;
        let active = colSizes.map((size, i) => size === -1 ? i : -1).filter(i => i >= 0);
        while (active.length > 0) {
          const activeFr = active.reduce((sum, i) => sum + sizingColTracks[i].frValue, 0);
          if (activeFr <= 0) break;
          const frUnit = remaining / Math.max(1, activeFr);
          const frozen = active.filter(i => frMin[i] > frUnit * sizingColTracks[i].frValue + 0.01);
          if (frozen.length === 0) {
            for (const i of active) colSizes[i] = frUnit * sizingColTracks[i].frValue;
            break;
          }
          for (const i of frozen) {
            colSizes[i] = frMin[i];
            remaining -= frMin[i];
          }
          active = active.filter(i => !frozen.includes(i));
        }
      } else {
        for (let i = 0; i < colCount; i++) {
          if (colSizes[i] === -1) colSizes[i] = resolveColumnTrackSize(sizingColTracks[i].min) ?? 0;
        }
      }
      return colSizes;
    };

    const cyclicColumnSizes = verticalGrid && columnTrackAvailable === null && sizingColTracks.some(trackHasPercentage);
    const cyclicColumnGap = verticalGrid && columnTrackAvailable === null &&
      !(columnsAreSubgrid && cb.subgridColumns) && colGapRaw.includes('%');
    const intrinsicTracks = cyclicColumnSizes ? sizingColTracks.map(trackForIntrinsicSizing) : sizingColTracks;
    const resolveColumnGaps = (height: number): number[] => {
      const gap = engine.resolveLen(cs, colGapRaw, undefined, height, 'y') ?? 0;
      return gridTrackGaps(colCount, autoFitCollapsed, gap);
    };
    const intrinsicGaps = cyclicColumnGap ? resolveColumnGaps(0) : initialColumnGaps;
    let colSizes = sizeColumns(intrinsicTracks, intrinsicGaps, columnTrackAvailable);
    let columnGaps = intrinsicGaps;
    let columnAvailable = columnTrackAvailable;
    if (cyclicColumnSizes || cyclicColumnGap) {
      // A cyclic percentage influences placement after the grid's own
      // intrinsic size has been established and stays fixed.
      columnAvailable = colSizes.reduce((sum, size) => sum + size, 0) +
        intrinsicGaps.reduce((sum, value) => sum + value, 0);
      if (cyclicColumnGap) columnGaps = resolveColumnGaps(columnAvailable);
      colSizes = sizeColumns(sizingColTracks, columnGaps, columnAvailable);
    }
    const rtlColumns = reverseInlineGrid && !verticalGrid;
    const columnStartOffset = columnAvailable !== null && columnAvailable < INTRINSIC_SENTINEL - 1
      ? distributeGridTracks(colSizes, sizingColTracks, columnGaps, columnAvailable,
          cs.get('justify-content'), autoFitCollapsed, reverseInlineGrid)
      : 0;

    // Layout de items en celdas y medición de filas
    const cellOffsetsX: number[] = [];
    if (rtlColumns) {
      let logicalOffset = columnStartOffset;
      for (let i = 0; i < colCount; i++) {
        logicalOffset += colSizes[i];
        cellOffsetsX.push(gridW - logicalOffset);
        logicalOffset += columnGaps[i] ?? 0;
      }
    } else {
      let accX = columnStartOffset;
      for (let i = 0; i < colCount; i++) {
        cellOffsetsX.push(accX);
        accX += colSizes[i] + (columnGaps[i] ?? 0);
      }
    }
    const gridTotalW = colSizes.reduce((sum, size) => sum + size, 0) + columnGaps.reduce((sum, gap) => sum + gap, 0);
    // Fixed vertical rows need no block-axis contributions before final layout.
    const fixedVerticalRows = verticalGrid && sizingRowTracks.every((track, index) =>
      autoFitCollapsedRows.has(index) || !track.isFr && track.min === track.max && resolveRowTrackSize(track.min) !== null);

    // posiciones temporales para medir
    const itemCells: Array<{ item: PlacedItem; x: number; y: number; w: number; h: number; fitContentWidth: boolean }> = [];
    const rowContentSizes = new Array(rowCount).fill(0);
    const rowMinimumContentSizes = new Array(rowCount).fill(0);
    const intrinsicRowGrowthLimits = new Array(rowCount).fill(0);
    const hasIntrinsicRowGrowthLimit = new Array(rowCount).fill(false);
    const recordIntrinsicRowGrowthLimit = (index: number, contribution: number) => {
      if (!hasIntrinsicRowGrowthLimit[index]) {
        intrinsicRowGrowthLimits[index] = contribution;
        hasIntrinsicRowGrowthLimit[index] = true;
      } else intrinsicRowGrowthLimits[index] = Math.max(intrinsicRowGrowthLimits[index], contribution);
    };
    const spanningRowContributions: Array<{
      start: number; end: number; minimum: number; maximum: number; definiteSize: boolean;
    }> = [];
    const baselineCandidates = new Map<string, Array<{
      row: number; position: 'first' | 'last'; item: PlacedItem; baseline: number; ascent: number; descent: number;
    }>>();
    const baselineItems = new Map<PlacedItem, {
      baseline: number; groupAscent: number; groupDescent: number; position: 'first' | 'last';
    }>();
    for (const item of items) {
      const r0 = item.rowStart - 1;
      const c0 = item.colStart - 1;
      let cellW = 0;
      for (let j = 0; j < item.colSpan && c0 + j < colCount; j++) {
        cellW += colSizes[c0 + j] + (j > 0 ? columnGaps[c0 + j - 1] ?? 0 : 0);
      }
      // A multi-track area spans toward physical left in horizontal RTL.
      // Its left edge therefore comes from the last logical column in span.
      const physicalStartColumn = rtlColumns ? Math.min(c0 + item.colSpan - 1, colCount - 1) : c0;
      let cellX = cellOffsetsX[physicalStartColumn] ?? 0;
      // Pass the full grid area as the containing-block width. layoutBlock
      // applies item margins itself for auto and percentage sizing.
      const aspectRatio = gridPreferredAspectRatio(item);
      const justifySelf = item.style.get('justify-self');
      const ratioTransferredWidth = aspectRatio !== null &&
        (justifySelf === 'auto' || justifySelf === 'normal') && justifyItemsNormal
        ? gridWidthFromDefiniteAspectRatio(item, engine, cellW, aspectRatio)
        : null;
      const effectiveJustify = justifySelf === 'auto' || justifySelf === 'normal'
        ? aspectRatio !== null && justifyItemsNormal ? 'start' : justifyItems
        : justifySelf;
      const alignSelf = item.style.get('align-self');
      const effectiveBlockAlign = alignSelf === 'auto' || alignSelf === 'normal'
        ? aspectRatio !== null && alignItemsRaw === 'normal' ? 'start' : alignItems
        : alignSelf;
      const inlineAlignMode = effectiveJustify.trim().toLowerCase().split(/\s+/).at(-1);
      const blockAlignMode = effectiveBlockAlign.trim().toLowerCase().split(/\s+/).at(-1);
      const fitContentWidth = item.style.get('width').trim().toLowerCase() === 'auto' &&
        ratioTransferredWidth === null &&
        (verticalGrid ? blockAlignMode !== 'stretch' || item.margins.leftAuto || item.margins.rightAuto
          : inlineAlignMode !== 'stretch');
      itemCells.push({ item, x: cellX, y: 0, w: cellW, h: 0, fitContentWidth });
      if (fixedVerticalRows) continue;
      const probeStyle = fitContentWidth ? gridItemStyleWithWidth(item.style, 'fit-content') : item.style;
      const itemSubgridColumns = subgridAxisForSpan(colSizes, columnGaps, colLineNames, item.colStart, item.colSpan);
      const probe = engine.layoutElement(item.element, probeStyle, {
        width: verticalGrid ? gridW : ratioTransferredWidth ?? cellW,
        height: verticalGrid ? cellW : null,
        boxModelPercentageBasis: verticalGrid ? cellW : undefined,
        x: 0, y: 0, box: null, isInitial: false, subgridColumns: itemSubgridColumns,
      }, 0, 0, { isFormattingContextRoot: true });
      item.box = probe;
      const style = item.style;
      const explicitBlockSize = verticalGrid
        ? engine.resolveInlineSize(item.element, style, style.get('width'), undefined)
        : engine.resolveLen(style, style.get('height'), undefined, gridH ?? undefined, 'y');
      const minBlockSize = verticalGrid
        ? engine.resolveInlineSize(item.element, style, style.get('min-width'), undefined)
        : engine.resolveLen(style, style.get('min-height'), undefined, gridH ?? undefined, 'y');
      const replaced = ['img', 'svg', 'canvas', 'video', 'input', 'textarea', 'select'].includes(item.element.tagName);
      const scrollableOverflow = ['auto', 'scroll', 'hidden', 'overlay'].includes(verticalGrid ? style.overflowX : style.overflowY);
      const margins = verticalGrid ? probe.marginLeft + probe.marginRight : item.margins.top + item.margins.bottom;
      let maximum = verticalGrid ? probe.marginBoxW : probe.marginBoxH;
      let minimum = maximum;
      if (verticalGrid && explicitBlockSize === null && !replaced && aspectRatio === null &&
          /^(?:block|flow-root)$/.test(style.display)) {
        const extras = probe.paddingLeft + probe.paddingRight + probe.borders[1].width + probe.borders[3].width;
        if (/^(?:vertical|sideways)-/.test(style.get('writing-mode'))) {
          // Under the resolved inline height, line widths advance along
          // physical X. Descendant blocks advance on that same axis.
          const inlineColumns = probe.lines.reduce((sum, line) => sum + line.height, 0);
          const blockColumns = probe.children.reduce((sum, child) =>
            child.isOutOfFlow || child.isAtomicInline ? sum : sum + child.marginBoxW, 0);
          maximum = minimum = Math.max(inlineColumns, blockColumns) + extras + margins;
        } else {
          const intrinsicMargins = engine.readMargins(style, undefined);
          minimum = engine.measureMinContentBorderWidth(item.element) + margins;
          maximum = Math.max(minimum, engine.measureIntrinsicWidth(item.element) -
            intrinsicMargins.left - intrinsicMargins.right + margins);
        }
        const cssExtras = style.boxSizing === 'border-box' ? 0 : extras;
        const maxBlockSize = engine.resolveInlineSize(item.element, style, style.get('max-width'), undefined);
        const constrain = (size: number) => Math.max(
          extras + margins,
          minBlockSize === null ? 0 : minBlockSize + cssExtras + margins,
          maxBlockSize === null ? size : Math.min(size, maxBlockSize + cssExtras + margins),
        );
        minimum = constrain(minimum);
        maximum = constrain(maximum);
      }
      const subgridRowContributions = measureSubgridRowContributions(engine, item, rowLineNames, rowGaps);
      if (subgridRowContributions) {
        for (let local = 0; local < subgridRowContributions.length; local++) {
          const index = r0 + local;
          if (index < rowCount) {
            rowContentSizes[index] = Math.max(rowContentSizes[index], subgridRowContributions[local]);
            rowMinimumContentSizes[index] = Math.max(rowMinimumContentSizes[index], subgridRowContributions[local]);
            recordIntrinsicRowGrowthLimit(index, subgridRowContributions[local]);
          }
        }
      } else if (item.rowSpan > 1) {
        const minimumContribution = explicitBlockSize !== null && !verticalGrid ? 0
          : minBlockSize !== null || replaced || !scrollableOverflow ? minimum : margins;
        spanningRowContributions.push({
          start: r0, end: Math.min(rowCount, r0 + item.rowSpan),
          minimum: minimumContribution, maximum, definiteSize: explicitBlockSize !== null,
        });
      } else if (r0 >= 0 && r0 < rowCount) {
        const contribution = verticalGrid && sizingRowTracks[r0].max === 'min-content' ? minimum : maximum;
        rowContentSizes[r0] = Math.max(rowContentSizes[r0], contribution);
        recordIntrinsicRowGrowthLimit(r0, contribution);
        if (explicitBlockSize !== null || minBlockSize !== null || replaced || !scrollableOverflow) {
          rowMinimumContentSizes[r0] = Math.max(rowMinimumContentSizes[r0], minimum);
        }
      }

      const itemAlign = item.style.get('align-self');
      const itemAspectRatio = gridPreferredAspectRatio(item);
      const effectiveAlign = itemAlign === 'auto' || itemAlign === 'normal'
        ? itemAspectRatio !== null && alignItemsRaw === 'normal' ? 'start' : alignItems
        : itemAlign;
      const baselinePosition: 'first' | 'last' | null = effectiveAlign === 'last baseline' ? 'last'
        : effectiveAlign === 'baseline' || effectiveAlign === 'first baseline' ? 'first' : null;
      if (item.rowSpan === 1 && !/^(?:vertical|sideways)/i.test(cs.get('writing-mode')) && baselinePosition) {
        const baseline = Math.max(0, Math.min(item.box!.height, gridItemBaseline(item, baselinePosition)));
        const candidate = {
          row: r0, position: baselinePosition, item, baseline,
          ascent: item.margins.top + baseline,
          descent: item.box!.height - baseline + item.margins.bottom,
        };
        const key = `${r0}:${baselinePosition}`;
        const row = baselineCandidates.get(key) ?? [];
        row.push(candidate);
        baselineCandidates.set(key, row);
      }
    }

    for (const candidates of baselineCandidates.values()) {
      const row = candidates[0].row;
      const ascent = Math.max(...candidates.map(candidate => candidate.ascent));
      const descent = Math.max(...candidates.map(candidate => candidate.descent));
      const requiredSize = ascent + descent;
      rowContentSizes[row] = Math.max(rowContentSizes[row], requiredSize);
      rowMinimumContentSizes[row] = Math.max(rowMinimumContentSizes[row], requiredSize);
      recordIntrinsicRowGrowthLimit(row, requiredSize);
      for (const candidate of candidates) baselineItems.set(candidate.item, {
        baseline: candidate.baseline, groupAscent: ascent, groupDescent: descent, position: candidate.position,
      });
    }

    spanningRowContributions.sort((a, b) => a.end - a.start - (b.end - b.start));
    const sizeRows = (
      sizingRowTracks: TrackDef[], rowGaps: number[], rowTrackAvailable: number | null,
    ): number[] => {
      const availableWidth = rowTrackAxis === 'x' ? rowTrackAvailable ?? undefined : undefined;
      const availableHeight = rowTrackAxis === 'y' ? rowTrackAvailable ?? undefined : undefined;
      const resolveRowTrackSize = (raw: string) => resolveTrackSize(
        raw, engine, cs, availableWidth, availableHeight, rowTrackAxis,
      );
      const resolveRowTrackLength = (raw: string) => engine.resolveLen(
        cs, raw, availableWidth, availableHeight, rowTrackAxis,
      );
      const blockContributions = [...rowContentSizes];
      const minimumContributions = [...rowMinimumContentSizes];
      const rowSizes: number[] = [];
      for (let r = 0; r < rowCount; r++) {
        if (autoFitCollapsedRows.has(r)) { rowSizes.push(0); continue; }
        const t = sizingRowTracks[r];
        if (!t.isFr && t.min !== 'auto') {
          const px = resolveRowTrackSize(t.min);
          rowSizes.push(px ?? 0);
        } else if (t.isFr) {
          rowSizes.push(-1);
        } else {
          rowSizes.push(0); // medir por contenido después
        }
      }

      // A spanning item's min/max block-size contribution constrains its rows.
      // Single-row contributions establish growth limits; process shorter spans
      // first so a track span never consumes space needed by a smaller span.
      for (const contribution of spanningRowContributions) {
        const indices = Array.from({ length: Math.max(0, contribution.end - contribution.start) },
          (_, offset) => contribution.start + offset);
        const eligible = indices.filter(index => {
          if (autoFitCollapsedRows.has(index)) return false;
          const track = sizingRowTracks[index];
          return rowSizes[index] === -1 || track.max !== track.min ||
            ['auto', 'min-content', 'max-content'].includes(track.min);
        });
        if (eligible.length === 0) continue;
        const usedGaps = rowGaps.slice(contribution.start, Math.max(contribution.start, contribution.end - 1))
          .reduce((sum, gap) => sum + gap, 0);
        const growthLimit = (
          index: number, current: number, floor: number, allowFitContentGrowth = false,
          ignoreIntrinsicLimit = false,
        ) => {
          const track = sizingRowTracks[index];
          const trackLimit = resolveRowTrackSize(track.max);
          let limit = trackLimit ?? (!ignoreIntrinsicLimit && hasIntrinsicRowGrowthLimit[index]
            ? intrinsicRowGrowthLimits[index] : Number.POSITIVE_INFINITY);
          if (track.fitContentLimit !== undefined) {
            const fitLimit = resolveRowTrackLength(track.fitContentLimit) ?? 0;
            if (allowFitContentGrowth) limit = Math.max(floor, fitLimit);
            else limit = Number.POSITIVE_INFINITY;
          }
          return Math.max(current, floor, limit);
        };
        const minContentTracks = eligible.filter(index => sizingRowTracks[index].min === 'min-content');
        const autoMinTracks = eligible.filter(index => sizingRowTracks[index].min === 'auto');
        const maxContentMinTracks = eligible.filter(index => sizingRowTracks[index].min === 'max-content');
        const intrinsicMinimumTracks = [...minContentTracks, ...autoMinTracks, ...maxContentMinTracks];
        const minimumTargets = intrinsicMinimumTracks.length > 0 ? intrinsicMinimumTracks : eligible;
        const minimumSizes = indices.map(index => Math.max(
          minimumContributions[index], rowSizes[index] >= 0 ? rowSizes[index] : 0,
        ));
        const usedMinimum = minimumSizes.reduce((sum, size) => sum + size, 0);
        const minimumContribution = minContentTracks.length === 0 && autoMinTracks.length === 0 &&
          maxContentMinTracks.length > 0 ? contribution.maximum : contribution.minimum;
        const minimumDeficit = Math.max(0, minimumContribution - usedMinimum - usedGaps);
        const minimumOffsets = minimumTargets.map(index => indices.indexOf(index));
        distributeGridContribution(minimumSizes, minimumOffsets, minimumDeficit, offset => {
          const index = indices[offset];
          return growthLimit(index, minimumSizes[offset], minimumSizes[offset]);
        }, true);
        for (let offset = 0; offset < indices.length; offset++) {
          const index = indices[offset];
          minimumContributions[index] = Math.max(minimumContributions[index], minimumSizes[offset]);
          blockContributions[index] = Math.max(blockContributions[index], minimumSizes[offset]);
        }

        const baseSizes = indices.map(index => Math.max(
          blockContributions[index], rowSizes[index] >= 0 ? rowSizes[index] : 0,
        ));
        const usedTracks = baseSizes.reduce((sum, size) => sum + size, 0);
        const targets = maxContentMinTracks.length > 0 ? maxContentMinTracks : eligible;
        const maxOffsets = targets.map(index => indices.indexOf(index));
        const contentSizes = [...baseSizes];
        const maxDeficit = Math.max(0, contribution.maximum - usedTracks - usedGaps);
        distributeGridContribution(contentSizes, maxOffsets, maxDeficit, offset => {
          const index = indices[offset];
          return growthLimit(index, contentSizes[offset], minimumContributions[index], true, contribution.definiteSize);
        }, true, maxOffsets.filter(offset => sizingRowTracks[indices[offset]].fitContentLimit === undefined));
        for (let offset = 0; offset < indices.length; offset++) {
          blockContributions[indices[offset]] = Math.max(blockContributions[indices[offset]], contentSizes[offset]);
        }
      }

      const frRowIdx = rowSizes.map((size, index) => size === -1 ? index : -1).filter(index => index >= 0);
      for (let r = 0; r < rowCount; r++) {
        if (autoFitCollapsedRows.has(r)) continue;
        const track = sizingRowTracks[r];
        if (rowSizes[r] === -1) {
          const minTrack = resolveRowTrackSize(track.min);
          rowSizes[r] = rowTrackAvailable !== null && minTrack !== null
            ? minTrack : Math.max(minTrack ?? 0, blockContributions[r] ?? 0);
        } else if (track.max !== track.min || ['auto', 'min-content', 'max-content'].includes(track.min)) {
          const minTrack = resolveRowTrackSize(track.min) ?? 0;
          const maxTrack = resolveRowTrackSize(track.max);
          let contentSize = maxTrack === null ? blockContributions[r] ?? 0 : Math.min(blockContributions[r] ?? 0, maxTrack);
          if (track.fitContentLimit !== undefined) {
            const limit = resolveRowTrackLength(track.fitContentLimit) ?? 0;
            contentSize = Math.max(minimumContributions[r] ?? 0, Math.min(contentSize, limit));
          }
          rowSizes[r] = Math.max(rowSizes[r], minTrack, contentSize);
        }
      }
      if (rowTrackAvailable !== null && frRowIdx.length > 0) {
        const rowGapTotal = rowGaps.reduce((sum, value) => sum + value, 0);
        const flexible = new Set(frRowIdx);
        let remaining = rowTrackAvailable - rowGapTotal - rowSizes.reduce((sum, size, index) =>
          sum + (flexible.has(index) ? 0 : size), 0);
        let active = [...frRowIdx];
        while (active.length > 0) {
          const activeFr = active.reduce((sum, index) => sum + sizingRowTracks[index].frValue, 0);
          if (activeFr <= 0) break;
          // Resolve flexible row tracks by freezing any base size that is larger
          // than its share. The remaining fraction is then distributed among
          // the tracks that still fit, matching the grid track-sizing algorithm.
          const frUnit = remaining / Math.max(1, activeFr);
          const frozen = active.filter(index => rowSizes[index] >
            frUnit * sizingRowTracks[index].frValue + 0.01);
          if (frozen.length === 0) {
            for (const index of active) {
              rowSizes[index] = frUnit * sizingRowTracks[index].frValue;
            }
            break;
          }
          for (const index of frozen) remaining -= rowSizes[index];
          active = active.filter(index => !frozen.includes(index));
        }
      } else if (frRowIdx.length > 0) {
        // Under an indefinite constraint the largest content-based fraction
        // determines the proportional sizes, with each track retaining its base.
        const fraction = Math.max(...frRowIdx.map(index => rowSizes[index] / Math.max(1, sizingRowTracks[index].frValue)));
        for (const index of frRowIdx) rowSizes[index] = Math.max(rowSizes[index], fraction * sizingRowTracks[index].frValue);
      }
      return rowSizes;
    };

    const cyclicRowSizes = !verticalGrid && rowTrackAvailable === null && sizingRowTracks.some(trackHasPercentage);
    const cyclicRowGap = !verticalGrid && rowTrackAvailable === null &&
      !(rowsAreSubgrid && cb.subgridRows) && rowGapRaw.includes('%');
    const resolveRowGaps = (height: number): number[] => {
      const gap = engine.resolveLen(cs, rowGapRaw, undefined, height, 'y') ?? 0;
      return gridTrackGaps(rowCount, autoFitCollapsedRows, gap);
    };
    if (cyclicRowGap) rowGaps = resolveRowGaps(0);
    const intrinsicRows = cyclicRowSizes ? sizingRowTracks.map(trackForIntrinsicSizing) : sizingRowTracks;
    let rowSizes = sizeRows(intrinsicRows, rowGaps, rowTrackAvailable);
    let rowAvailable = rowTrackAvailable;
    if (cyclicRowSizes || cyclicRowGap) {
      rowAvailable = rowSizes.reduce((sum, size) => sum + size, 0) + rowGaps.reduce((sum, gap) => sum + gap, 0);
      if (cyclicRowGap) rowGaps = resolveRowGaps(rowAvailable);
      rowSizes = sizeRows(sizingRowTracks, rowGaps, rowAvailable);
    }
    const rowStartOffset = rowAvailable !== null
      ? distributeGridTracks(rowSizes, sizingRowTracks, rowGaps, rowAvailable, cs.get('align-content'),
          autoFitCollapsedRows, verticalRlGrid)
      : 0;

    const cellOffsetsY: number[] = [];
    if (verticalGrid) {
      // Grid columns map to the parent's inline axis (Y here), while rows map
      // to its block axis (X). Discard the horizontal column offsets used by
      // the initial intrinsic-sizing probe and rebuild physical origins.
      cellOffsetsX.length = 0;
      if (verticalRlGrid) {
        let logicalOffset = rowStartOffset;
        for (let i = 0; i < rowCount; i++) {
          logicalOffset += rowSizes[i];
          cellOffsetsX.push(gridW - logicalOffset);
          logicalOffset += rowGaps[i] ?? 0;
        }
      } else {
        let accX = rowStartOffset;
        for (let i = 0; i < rowCount; i++) {
          cellOffsetsX.push(accX);
          accX += rowSizes[i] + (rowGaps[i] ?? 0);
        }
      }
      if (reverseInlineGrid) {
        let logicalOffset = columnStartOffset;
        const inlineExtent = columnAvailable ?? gridTotalW;
        for (let i = 0; i < colCount; i++) {
          logicalOffset += colSizes[i];
          cellOffsetsY.push(inlineExtent - logicalOffset);
          logicalOffset += columnGaps[i] ?? 0;
        }
      } else {
        let accY = columnStartOffset;
        for (let i = 0; i < colCount; i++) {
          cellOffsetsY.push(accY);
          accY += colSizes[i] + (columnGaps[i] ?? 0);
        }
      }
    } else {
      let accY = rowStartOffset;
      for (let i = 0; i < rowCount; i++) {
        cellOffsetsY.push(accY);
        accY += rowSizes[i] + (rowGaps[i] ?? 0);
      }
    }
    const gridTotalH = rowSizes.reduce((sum, size) => sum + size, 0) + rowGaps.reduce((sum, gap) => sum + gap, 0);

    const verticalBaselineGroups = new Map<string, {
      row: number; last: boolean; subjects: Array<{ box: Box; baseline: number }>;
    }>();
    const centralGridBaseline = !writingMode.startsWith('sideways') && cs.get('text-orientation') !== 'sideways';

    // Posicionar items
    for (const cell of itemCells) {
      const { item, fitContentWidth } = cell;
      const itemAspectRatio = gridPreferredAspectRatio(item);
      const r0 = item.rowStart - 1;
      const c0 = item.colStart - 1;
      const cellH = (() => {
        let h = 0;
        for (let j = 0; j < item.rowSpan && r0 + j < rowCount; j++) h += rowSizes[r0 + j] + (j > 0 ? rowGaps[r0 + j - 1] ?? 0 : 0);
        return h;
      })();
      const physicalCellW = verticalGrid ? cellH : cell.w;
      const physicalCellH = verticalGrid ? cell.w : cellH;
      const boxModelPercentageBasis = verticalGrid ? physicalCellH : undefined;
      if (verticalGrid) item.margins = engine.readMargins(item.style, physicalCellH);
      const itemSubgridColumns = subgridAxisForSpan(colSizes, columnGaps, colLineNames, item.colStart, item.colSpan);
      const itemSubgridRows = subgridAxisForSpan(rowSizes, rowGaps, rowLineNames, item.rowStart, item.rowSpan);
      // Resuelve el stretch después del dimensionado de pistas, ya que ambas
      // dimensiones de la celda pueden depender del contenido del item.
      const aSelfPre = item.style.get('align-self');
      const aAlignPre = aSelfPre === 'auto' || aSelfPre === 'normal'
        ? itemAspectRatio !== null && alignItemsRaw === 'normal' ? 'start' : alignItems
        : aSelfPre;
      const jSelfPre = item.style.get('justify-self');
      const jAlignPre = jSelfPre === 'auto' || jSelfPre === 'normal'
        ? itemAspectRatio !== null && justifyItemsNormal ? 'start' : justifyItems
        : jSelfPre;
      const blockStretch = aAlignPre.trim().toLowerCase().split(/\s+/).at(-1) === 'stretch';
      const inlineStretch = jAlignPre.trim().toLowerCase().split(/\s+/).at(-1) === 'stretch';
      const widthIsAuto = item.style.get('width').trim().toLowerCase() === 'auto';
      const heightIsAuto = item.style.get('height').trim().toLowerCase() === 'auto';
      const needsSubgridRelayout = item.style.get('grid-template-columns').trim().toLowerCase().startsWith('subgrid') ||
        item.style.get('grid-template-rows').trim().toLowerCase().startsWith('subgrid');
      const autoHorizontalMargins = Number(item.margins.leftAuto) + Number(item.margins.rightAuto);
      const autoVerticalMargins = Number(item.margins.topAuto) + Number(item.margins.bottomAuto);
      const stretchWidth = verticalGrid && widthIsAuto && blockStretch && autoHorizontalMargins === 0;
      const stretchHeight = verticalGrid && heightIsAuto && inlineStretch && autoVerticalMargins === 0;
      const usedHeightDiff = cellH - (item.box?.marginBoxH ?? cellH);
      const shouldStretch = verticalGrid
        ? stretchWidth || stretchHeight
        : heightIsAuto && blockStretch && (usedHeightDiff > 1 || (cyclicRowSizes || cyclicRowGap) && usedHeightDiff < -0.01);
      const needsPercentageHeight = !verticalGrid && ['height', 'min-height', 'max-height']
        .some(property => item.style.get(property).includes('%'));
      if (verticalGrid || needsSubgridRelayout || shouldStretch || needsPercentageHeight) {
        const availableWidth = physicalCellW;
        const availableHeight = physicalCellH;
        const stretchBorderBoxWidth = Math.max(0, availableWidth - item.margins.left - item.margins.right);
        const stretchBorderBoxHeight = Math.max(0, availableHeight - item.margins.top - item.margins.bottom);
        const padding = engine.resolveSideLengths(item.style, 'padding', boxModelPercentageBasis ?? availableWidth);
        const borders = engine.readBorders(item.style, availableWidth);
        const borderWidth = borders[1].width + borders[3].width;
        const borderHeight = borders[0].width + borders[2].width;
        const borderBoxHeight = item.style.boxSizing === 'border-box';
        const stretchWidthValue = item.style.boxSizing === 'border-box' ? stretchBorderBoxWidth : Math.max(0,
          stretchBorderBoxWidth - padding[1] - padding[3] - borderWidth);
        const stretchHeightValue = borderBoxHeight ? stretchBorderBoxHeight : Math.max(0,
          stretchBorderBoxHeight - padding[0] - padding[2] - borderHeight);
        const longhands = new Map(item.style.longhands);
        if (fitContentWidth) longhands.set('width', 'fit-content');
        if (stretchWidth) longhands.set('width', `${stretchWidthValue}px`);
        if (stretchHeight || (!verticalGrid && shouldStretch)) longhands.set('height', `${stretchHeightValue}px`);
        if (verticalGrid && heightIsAuto && !stretchHeight && itemAspectRatio === null &&
            /^(?:vertical|sideways)-/.test(item.style.get('writing-mode'))) {
          const maximum = engine.measureVerticalInlineContentHeight(
            item.element, item.style, availableWidth, false, boxModelPercentageBasis);
          const fittedHeight = maximum <= stretchBorderBoxHeight ? maximum : Math.max(stretchBorderBoxHeight,
            engine.measureVerticalInlineContentHeight(item.element, item.style, availableWidth, true, boxModelPercentageBasis));
          const height = borderBoxHeight ? fittedHeight : Math.max(0, fittedHeight - padding[0] - padding[2] - borderHeight);
          longhands.set('height', `${height}px`);
        }
        const st2 = deriveLayoutStyle(item.style, item.element, longhands);
        st2.parentFontSize = item.style.parentFontSize;
        st2.viewportRef = item.style.viewportRef;
        st2.rootFontSizeRef = item.style.rootFontSizeRef;
        st2.queryContainerSizes = item.style.queryContainerSizes;
        const reprobe = engine.layoutElement(item.element, st2, {
          width: Math.max(0, availableWidth),
          height: !verticalGrid && shouldStretch ? stretchBorderBoxHeight : availableHeight,
          boxModelPercentageBasis,
          x: 0, y: 0, box: null, isInitial: false,
          subgridColumns: itemSubgridColumns,
          subgridRows: itemSubgridRows,
        }, 0, 0, { isFormattingContextRoot: true });
        item.box = reprobe;
      }
      // A span on a reversed axis extends toward smaller physical coordinates.
      const leftRow = verticalRlGrid ? Math.min(rowCount - 1, r0 + item.rowSpan - 1) : r0;
      const topColumn = reverseInlineGrid ? Math.min(colCount - 1, c0 + item.colSpan - 1) : c0;
      const targetX = box.contentX + (verticalGrid ? cellOffsetsX[leftRow] ?? 0 : cell.x) + item.margins.left;
      const targetY = box.contentY + (verticalGrid ? cellOffsetsY[topColumn] ?? 0 : cellOffsetsY[r0] ?? 0) + item.margins.top;
      // align/justify
      const itemOuterW = item.box!.marginBoxW;
      const itemOuterH = item.box!.marginBoxH;
      let dx = 0, dy = 0;
      const jSelf = item.style.get('justify-self');
      const jAlign = jSelf === 'auto' || jSelf === 'normal'
        ? itemAspectRatio !== null && justifyItemsNormal ? 'start' : justifyItems
        : jSelf;
      const alignParts = jAlign.trim().toLowerCase().split(/\s+/);
      const alignMode = alignParts[alignParts.length - 1] ?? 'stretch';
      const safety = alignParts[0] === 'safe' || alignParts[0] === 'unsafe' ? alignParts[0] : null;
      const itemWritingMode = item.style.get('writing-mode') || 'horizontal-tb';
      const itemDirectionRtl = item.style.get('direction') === 'rtl';
      const itemVertical = /^(?:vertical|sideways)-/.test(itemWritingMode);
      const itemRtl = itemDirectionRtl && !itemVertical;
      if (verticalGrid) {
        const safeOverflow = safety === 'safe' && itemOuterH > physicalCellH + 0.01;
        const selfInlineStartAtEnd = itemVertical && itemDirectionRtl;
        const startAtEnd = alignMode === 'self-start' ? selfInlineStartAtEnd
          : alignMode === 'self-end' ? !selfInlineStartAtEnd : reverseInlineGrid;
        if (safeOverflow) {
          if (reverseInlineGrid) dy = physicalCellH - itemOuterH;
        } else if (alignMode === 'center') dy = (physicalCellH - itemOuterH) / 2;
        else if (((alignMode === 'start' || alignMode === 'stretch') && startAtEnd) || (alignMode === 'end' && !startAtEnd) ||
          alignMode === 'right' || (alignMode === 'self-start' && startAtEnd) ||
          (alignMode === 'self-end' && startAtEnd)) dy = physicalCellH - itemOuterH;
      } else {
        let physicalAlign = alignMode === 'start' ? (rtlColumns ? 'right' : 'left')
          : alignMode === 'end' ? (rtlColumns ? 'left' : 'right')
          : alignMode === 'self-start' ? (itemRtl ? 'right' : 'left')
          : alignMode === 'self-end' ? (itemRtl ? 'left' : 'right')
          : alignMode;
        const safeOverflow = safety === 'safe' && itemOuterW > cell.w + 0.01;
        if (safeOverflow) physicalAlign = rtlColumns ? 'right' : 'left';
        if (alignMode === 'center' && !safeOverflow) dx = (cell.w - itemOuterW) / 2;
        else if (physicalAlign === 'right') dx = cell.w - itemOuterW;
      }
      const aSelf = item.style.get('align-self');
      const aAlign = aSelf === 'auto' || aSelf === 'normal'
        ? itemAspectRatio !== null && alignItemsRaw === 'normal' ? 'start' : alignItems
        : aSelf;
      const blockAlignParts = aAlign.trim().toLowerCase().split(/\s+/);
      const blockAlignMode = blockAlignParts[blockAlignParts.length - 1] ?? 'stretch';
      const alignSafety = blockAlignParts[0] === 'safe' || blockAlignParts[0] === 'unsafe' ? blockAlignParts[0] : null;
      const blockArea = verticalGrid ? physicalCellW : cellH;
      const blockItemSize = verticalGrid ? itemOuterW : itemOuterH;
      const safeVerticalOverflow = alignSafety === 'safe' && blockItemSize > blockArea + 0.01;
      const selfBlockStartAtEnd = itemVertical ? /-(?:rl)$/.test(itemWritingMode) : itemDirectionRtl;
      const physicalBlockAlign = verticalGrid
        ? blockAlignMode === 'start' || blockAlignMode === 'stretch' ? (verticalRlGrid ? 'right' : 'left')
          : blockAlignMode === 'end' ? (verticalRlGrid ? 'left' : 'right')
          : blockAlignMode === 'self-start' ? (selfBlockStartAtEnd ? 'right' : 'left')
          : blockAlignMode === 'self-end' ? (selfBlockStartAtEnd ? 'left' : 'right')
          : blockAlignMode
        : blockAlignMode === 'self-start' ? 'start' : blockAlignMode === 'self-end' ? 'end' : blockAlignMode;
      const baselineAlignment = baselineItems.get(item);
      if (!verticalGrid && baselineAlignment?.position === 'last') {
        dy = cellH - baselineAlignment.groupDescent - baselineAlignment.baseline - item.margins.top;
      } else if (!verticalGrid && baselineAlignment) {
        dy = baselineAlignment.groupAscent - baselineAlignment.baseline - item.margins.top;
      } else if (physicalBlockAlign === 'center' && !safeVerticalOverflow) {
        if (verticalGrid) dx = (blockArea - blockItemSize) / 2;
        else dy = (cellH - itemOuterH) / 2;
      } else if (physicalBlockAlign === 'right' && !safeVerticalOverflow) dx = blockArea - blockItemSize;
      else if (physicalBlockAlign === 'end' && !safeVerticalOverflow) dy = cellH - itemOuterH - item.margins.bottom;
      else if (safeVerticalOverflow && verticalGrid && verticalRlGrid) dx = blockArea - blockItemSize;
      if (verticalGrid && autoHorizontalMargins) {
        const free = physicalCellW - item.box!.width - item.margins.left - item.margins.right;
        const share = Math.max(0, free) / autoHorizontalMargins;
        if (item.margins.leftAuto) item.box!.marginLeft = share;
        if (item.margins.rightAuto) item.box!.marginRight = share;
        dx = free < 0 && verticalRlGrid ? free : item.margins.leftAuto ? share : 0;
      }
      if (verticalGrid && autoVerticalMargins) {
        const free = physicalCellH - item.box!.height - item.margins.top - item.margins.bottom;
        const share = Math.max(0, free) / autoVerticalMargins;
        if (item.margins.topAuto) item.box!.marginTop = share;
        if (item.margins.bottomAuto) item.box!.marginBottom = share;
        dy = free < 0 && reverseInlineGrid ? free : item.margins.topAuto ? share : 0;
      }
      engine.shiftBox(item.box!, targetX - item.box!.x + dx, targetY - item.box!.y + dy);
      if (verticalGrid && item.rowSpan === 1 && !autoHorizontalMargins && blockAlignMode === 'baseline') {
        const last = aAlign === 'last baseline';
        const key = `${r0}:${last}`;
        const group = verticalBaselineGroups.get(key) ?? { row: r0, last, subjects: [] };
        const baseline = verticalAlignmentBaseline(item.box!, last, centralGridBaseline, writingMode === 'sideways-lr');
        group.subjects.push({ box: item.box!, baseline });
        verticalBaselineGroups.set(key, group);
      }
      (item.element as any)._primaryBox = item.box;
      box.children.push(item.box!);
    }

    for (const group of verticalBaselineGroups.values()) {
      const left = box.contentX + (cellOffsetsX[group.row] ?? 0);
      const fromRight = verticalRlGrid !== group.last;
      const distance = Math.max(...group.subjects.map(({ box: item, baseline }) =>
        fromRight ? item.width + item.marginRight - baseline : item.marginLeft + baseline));
      const sharedBaseline = fromRight ? left + rowSizes[group.row] - distance : left + distance;
      for (const { box: item, baseline } of group.subjects) {
        engine.shiftBox(item, sharedBaseline - baseline - item.x, 0);
      }
    }

    // Tamaño final del contenedor
    box.contentW = gridW >= INTRINSIC_SENTINEL - 1
      ? constrainGridW(Math.min(verticalGrid ? gridTotalH : gridTotalW, INTRINSIC_SENTINEL)) : gridW;
    box.contentH = verticalGrid ? columnAvailable ?? gridTotalW : rowAvailable ?? gridTotalH;
    box.width = box.contentW + padW + borderW;
    box.height = box.contentH + padH + borderH;

    const columnRule = cs.get('column-rule-style');
    const rowRule = cs.get('row-rule-style');
    const hasColumns = columnRule !== 'none' && columnRule !== 'hidden';
    const hasRows = rowRule !== 'none' && rowRule !== 'hidden';
    if (hasColumns || hasRows) {
      const columnGeometry = { sizes: colSizes, offsets: verticalGrid ? cellOffsetsY : cellOffsetsX,
        collapsed: autoFitCollapsed, reverse: reverseInlineGrid };
      const rowGeometry = { sizes: rowSizes, offsets: verticalGrid ? cellOffsetsX : cellOffsetsY,
        collapsed: autoFitCollapsedRows, reverse: verticalRlGrid };
      if (hasColumns) box.columnRules = gridGapRules(box, items, 'column', !verticalGrid, columnGeometry, rowGeometry);
      if (hasRows) box.rowRules = gridGapRules(box, items, 'row', verticalGrid, rowGeometry, columnGeometry);
    }

    // Overflow
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      let extW = box.contentW, extH = box.contentH;
      for (const child of box.children) {
        extW = Math.max(extW, child.x + child.marginBoxW - box.contentX);
        extH = Math.max(extH, child.y + child.marginBoxH - box.contentY);
      }
      box.scroll = {
        x: (el as any)._scrollX ?? 0, y: (el as any)._scrollY ?? 0,
        contentW: extW, contentH: extH,
        enabledX: cs.overflowX === 'scroll' || (cs.overflowX === 'auto' && extW > box.contentW + 1),
        enabledY: cs.overflowY === 'scroll' || (cs.overflowY === 'auto' && extH > box.contentH + 1),
      };
    }

    // centrado con márgenes auto
    applyAutoMargins(box, containerW);

    // Insets for absolute/fixed boxes were already resolved by layoutAbsolute.
    // Only relative positioning applies an additional offset here.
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
  };

  function makePlaced(element: Element, style: ComputedStyle, _engine: LayoutEngine, _gridW: number): PlacedItem {
    return {
      element, style, box: null,
      rowStart: null as any, colStart: null as any,
      rowSpan: 1, colSpan: 1,
      margins: engine.readMargins(style, undefined),
    };
  }
}

function fixedSubgridTracks(sizes: number[]): TrackDef[] {
  return sizes.map(size => {
    const fixed = `${Math.max(0, size)}px`;
    return { min: fixed, max: fixed, isFr: false, frValue: 0 };
  });
}

function cloneLineNames(source?: Map<string, number[]>): Map<string, number[]> {
  return new Map([...(source ?? new Map())].map(([name, lines]) => [name, [...lines]]));
}

function shiftNamedLines(names: Map<string, number[]>, offset: number): void {
  if (offset === 0) return;
  for (const [name, lines] of names) names.set(name, lines.map(line => line + offset));
}

function subgridAxisForSpan(
  sizes: number[], gaps: number[], names: Map<string, number[]>, startLine: number, span: number,
): GridSubgridAxis {
  const startIndex = Math.max(0, startLine - 1);
  const endIndex = Math.min(sizes.length, startIndex + Math.max(1, span));
  const lineNames = new Map<string, number[]>();
  for (const [name, parentLines] of names) {
    for (const line of parentLines) {
      if (line < startLine || line > startLine + span) continue;
      addNamedLine(lineNames, name, line - startLine + 1);
    }
  }
  return {
    sizes: sizes.slice(startIndex, endIndex),
    gaps: gaps.slice(startIndex, Math.max(startIndex, endIndex - 1)),
    lineNames,
  };
}

function addSubgridLineNames(source: string, names: Map<string, number[]>): void {
  const tokens = splitTrackTokens(source.trim());
  if (tokens[0]?.toLowerCase() !== 'subgrid') return;
  let line = 1;
  for (const token of tokens.slice(1)) {
    const repeated = token.match(/^repeat\(\s*(\d+)\s*,\s*([\s\S]*)\)$/i);
    const repeatCount = repeated ? Math.min(1000, Number(repeated[1])) : 1;
    const list = repeated ? repeated[2].trim() : token;
    const groups: string[][] = [];
    let rest = list;
    while (rest) {
      const group = rest.match(/^\[([^\]]*)\]/);
      if (!group) break;
      const lineNames = gridLineNames(group[1]);
      if (lineNames.length) groups.push(lineNames);
      rest = rest.slice(group[0].length).trim();
    }
    for (let repeat = 0; repeat < repeatCount; repeat++) {
      for (const lineNames of groups) {
        for (const name of lineNames) addNamedLine(names, name, line);
        line++;
      }
    }
  }
}

/**
 * Returns per-parent-track intrinsic contributions for a column subgrid.
 * The normal intrinsic-width path treats the subgrid as one box and loses
 * which descendant occupies which inherited track. That is especially wrong
 * when adjacent tracks have very different min/max-content sizes.
 */
function measureSubgridColumnContributions(
  engine: LayoutEngine, item: PlacedItem, parentLineNames: Map<string, number[]>,
): SubgridTrackContribution[] | null {
  const template = item.style.get('grid-template-columns').trim();
  if (!/^subgrid(?:\s|$)/i.test(template) || item.colSpan < 1) return null;
  const trackCount = item.colSpan;
  const names = subgridAxisForSpan(
    Array(trackCount).fill(0), Array(Math.max(0, trackCount - 1)).fill(0),
    parentLineNames, item.colStart, item.colSpan,
  ).lineNames;
  addSubgridLineNames(template, names);
  const areas = parseGridAreaTemplate(item.style.get('grid-template-areas'));
  if (areas) for (const [name, area] of areas.areas) {
    addNamedLine(names, `${name}-start`, area.colStart);
    addNamedLine(names, `${name}-end`, area.colEnd);
  }

  const children = engine.formattingChildren(item.element);
  const contributions = Array.from({ length: trackCount }, () => ({ minContent: 0, maxContent: 0 }));
  let autoCursor = 0;
  const contributeItem = (element: Element, style: ComputedStyle, isAnonymousText = false) => {
    if (!isAnonymousText && (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed')) return;
    const area = isAnonymousText || !areas ? null : namedGridArea(style, areas.areas);
    const startRaw = isAnonymousText ? 'auto' : style.get('grid-column-start');
    const endRaw = isAnonymousText ? 'auto' : style.get('grid-column-end');
    const startLine = area?.colStart ?? parseLine(startRaw, trackCount, 'start', 'col', areas?.areas, names);
    const endLine = area?.colEnd ?? parseLine(endRaw, trackCount, 'end', 'col', areas?.areas, names);
    const startSpan = parseGridSpan(startRaw);
    const endSpan = parseGridSpan(endRaw);
    const span = area ? area.colEnd - area.colStart : Math.max(1,
      startLine !== null && endLine !== null ? endLine - startLine : startSpan ?? endSpan ?? 1);
    let firstTrack = startLine !== null ? startLine - 1
      : endLine !== null ? endLine - span - 1
        : autoCursor;
    firstTrack = Math.max(0, Math.min(trackCount - 1, firstTrack));
    const covered = Math.max(1, Math.min(span, trackCount - firstTrack));
    const nestedContributions = !isAnonymousText && /^subgrid(?:\s|$)/i.test(style.get('grid-template-columns').trim())
      ? measureSubgridColumnContributions(engine, {
          element, style, box: null, rowStart: 1, colStart: firstTrack + 1, rowSpan: 1, colSpan: covered,
          margins: { top: 0, right: 0, bottom: 0, left: 0, topAuto: false, rightAuto: false, bottomAuto: false, leftAuto: false },
        }, names)
      : null;
    if (nestedContributions) {
      for (let offset = 0; offset < covered; offset++) {
        const track = contributions[firstTrack + offset];
        track.minContent = Math.max(track.minContent, nestedContributions[offset]?.minContent ?? 0);
        track.maxContent = Math.max(track.maxContent, nestedContributions[offset]?.maxContent ?? 0);
      }
      if (startLine === null && endLine === null) autoCursor = (firstTrack + covered) % trackCount;
      return;
    }
    const minContent = engine.measureMinContentBorderWidth(element) / covered;
    const maxContent = engine.measureIntrinsicWidth(element) / covered;
    for (let offset = 0; offset < covered; offset++) {
      const track = contributions[firstTrack + offset];
      track.minContent = Math.max(track.minContent, minContent);
      track.maxContent = Math.max(track.maxContent, maxContent);
    }
    if (startLine === null && endLine === null) autoCursor = (firstTrack + covered) % trackCount;
  };
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child.textNode) {
      const style = child.style;
      let text = child.textNode.data;
      while (index + 1 < children.length && children[index + 1].textNode && children[index + 1].style === style) {
        text += children[++index].textNode!.data;
      }
      const normalized = anonymousItemText(text, style);
      if (normalized !== null) {
        const anonymous = engine.makeAnonymousTextElement(normalized, style);
        contributeItem(anonymous, anonymous._computedStyle as ComputedStyle, true);
      }
    } else if (child.element) {
      contributeItem(child.element, child.style);
    }
  }

  const margins = engine.readMargins(item.style, undefined);
  const padding = engine.resolveSideLengths(item.style, 'padding', undefined);
  const borders = engine.readBorders(item.style, undefined);
  const left = margins.left + padding[3] + borders[3].width;
  const right = margins.right + padding[1] + borders[1].width;
  if (contributions.length) {
    contributions[0].minContent += left;
    contributions[0].maxContent += left;
    contributions[contributions.length - 1].minContent += right;
    contributions[contributions.length - 1].maxContent += right;
  }
  return contributions;
}

/** Sizes the parent auto rows from the direct items of a row subgrid. */
function measureSubgridRowContributions(
  engine: LayoutEngine, item: PlacedItem, parentLineNames: Map<string, number[]>, parentGaps: number[],
): number[] | null {
  const template = item.style.get('grid-template-rows').trim();
  if (!/^subgrid(?:\s|$)/i.test(template) || item.rowSpan < 1 || !item.box) return null;
  const trackCount = item.rowSpan;
  const names = subgridAxisForSpan(
    Array(trackCount).fill(0), Array(Math.max(0, trackCount - 1)).fill(0),
    parentLineNames, item.rowStart, item.rowSpan,
  ).lineNames;
  addSubgridLineNames(template, names);
  const areas = parseGridAreaTemplate(item.style.get('grid-template-areas'));
  if (areas) for (const [name, area] of areas.areas) {
    addNamedLine(names, `${name}-start`, area.rowStart);
    addNamedLine(names, `${name}-end`, area.rowEnd);
  }

  const children = engine.formattingChildren(item.element);
  const boxes = new Map(item.box.children.map(child => [child.element, child]));
  const anonymousBoxes = item.box.children.filter(child => (child.element as any)._isAnonymousText);
  const localParentGaps = parentGaps.slice(item.rowStart - 1, item.rowStart - 1 + Math.max(0, trackCount - 1));
  let anonymousIndex = 0;
  const contributions = new Array<number>(trackCount).fill(0);
  let autoCursor = 0;
  const contributeItem = (childBox: Box, style: ComputedStyle, isAnonymousText = false) => {
    if (!isAnonymousText && (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed')) return;
    const area = isAnonymousText || !areas ? null : namedGridArea(style, areas.areas);
    const startRaw = isAnonymousText ? 'auto' : style.get('grid-row-start');
    const endRaw = isAnonymousText ? 'auto' : style.get('grid-row-end');
    const startLine = area?.rowStart ?? parseLine(startRaw, trackCount, 'start', 'row', areas?.areas, names);
    const endLine = area?.rowEnd ?? parseLine(endRaw, trackCount, 'end', 'row', areas?.areas, names);
    const startSpan = parseGridSpan(startRaw);
    const endSpan = parseGridSpan(endRaw);
    const span = area ? area.rowEnd - area.rowStart : Math.max(1,
      startLine !== null && endLine !== null ? endLine - startLine : startSpan ?? endSpan ?? 1);
    let firstTrack = startLine !== null ? startLine - 1
      : endLine !== null ? endLine - span - 1
        : autoCursor;
    firstTrack = Math.max(0, Math.min(trackCount - 1, firstTrack));
    const covered = Math.max(1, Math.min(span, trackCount - firstTrack));
    const nestedContributions = !isAnonymousText && /^subgrid(?:\s|$)/i.test(style.get('grid-template-rows').trim())
      ? measureSubgridRowContributions(engine, {
          element: childBox.element, style, box: childBox, rowStart: firstTrack + 1,
          colStart: 1, rowSpan: covered, colSpan: 1,
          margins: { top: 0, right: 0, bottom: 0, left: 0, topAuto: false, rightAuto: false, bottomAuto: false, leftAuto: false },
        }, names, localParentGaps)
      : null;
    if (nestedContributions) {
      for (let offset = 0; offset < covered; offset++) {
        contributions[firstTrack + offset] = Math.max(contributions[firstTrack + offset], nestedContributions[offset] ?? 0);
      }
    } else {
      const gaps = localParentGaps.slice(firstTrack, firstTrack + covered - 1).reduce((sum, gap) => sum + gap, 0);
      const share = Math.max(0, childBox.marginBoxH - gaps) / covered;
      for (let offset = 0; offset < covered; offset++) {
        contributions[firstTrack + offset] = Math.max(contributions[firstTrack + offset], share);
      }
    }
    if (startLine === null && endLine === null) autoCursor = (firstTrack + covered) % trackCount;
  };
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child.textNode) {
      const style = child.style;
      let text = child.textNode.data;
      while (index + 1 < children.length && children[index + 1].textNode && children[index + 1].style === style) {
        text += children[++index].textNode!.data;
      }
      const normalized = anonymousItemText(text, style);
      if (normalized === null) continue;
      const childBox = anonymousBoxes[anonymousIndex++];
      if (!childBox) return null;
      contributeItem(childBox, style, true);
    } else if (child.element && child.style.display !== 'none' &&
        child.style.position !== 'absolute' && child.style.position !== 'fixed') {
      const childBox = boxes.get(child.element);
      if (!childBox) return null;
      contributeItem(childBox, child.style);
    }
  }

  const topExtras = item.box.marginTop + item.box.paddingTop + item.box.borders[0].width;
  const bottomExtras = item.box.marginBottom + item.box.paddingBottom + item.box.borders[2].width;
  if (contributions.length) {
    contributions[0] += topExtras;
    contributions[contributions.length - 1] += bottomExtras;
    const totalGaps = parentGaps.slice(item.rowStart - 1, item.rowStart - 1 + trackCount - 1)
      .reduce((sum, gap) => sum + gap, 0);
    const measured = contributions.reduce((sum, size) => sum + size, 0) + totalGaps;
    const residual = Math.max(0, item.box.marginBoxH - measured) / trackCount;
    if (residual > 0) for (let index = 0; index < contributions.length; index++) contributions[index] += residual;
  }
  return contributions;
}

function parseGridSpan(raw: string): number | null {
  return parseGridSpanDetails(raw)?.count ?? null;
}

// ---------------------------------------------------------------------------
// Parsing de listas de pistas
// ---------------------------------------------------------------------------
export function parseTrackList(value: string, availW: number | undefined, engine: LayoutEngine, cs: ComputedStyle): TrackDef[] {
  const tracks: TrackDef[] = [];
  if (!value || value === 'none') return tracks;
  const parts = splitTrackTokens(value);
  let i = 0;
  while (i < parts.length) {
    const p = parts[i];
    if (/^\[.*\]$/s.test(p)) { i++; continue; }
    if (p.toLowerCase().startsWith('repeat(')) {
      const closeIdx = findClosingParen(value, value.toLowerCase().indexOf('repeat(') + 7);
      // más simple: parts ya viene separado por tokens; reconstruir
      const inner = p.slice(7, -1);
      const commaIdx = inner.indexOf(',');
      let countStr = inner.slice(0, commaIdx).trim();
      const trackListStr = inner.slice(commaIdx + 1);
      let count: number;
      if (countStr === 'auto-fill' || countStr === 'auto-fit') {
        count = -1; // marcador
        tracks.push({ min: `__repeat_${countStr}_${trackListStr}`, max: '', isFr: false, frValue: 0 });
        i++;
        continue;
      }
      count = parseInt(countStr, 10);
      if (isNaN(count)) count = 1;
      const innerTracks = parseTrackList(trackListStr, availW, engine, cs);
      for (let k = 0; k < count; k++) tracks.push(...innerTracks);
      i++;
      continue;
    }
    tracks.push(trackFromRaw(p, engine, cs, availW));
    i++;
  }
  return tracks;
}

function autoRepeatCount(
  innerTracks: TrackDef[], available: number, gap: number, engine: LayoutEngine, cs: ComputedStyle,
  axis: 'x' | 'y',
): number {
  if (innerTracks.length === 0 || available >= INTRINSIC_SENTINEL - 1) return 1;
  const sizes = innerTracks.map(track => {
    const min = resolveTrackSize(track.min, engine, cs,
      axis === 'x' ? available : undefined, axis === 'y' ? available : undefined, axis);
    if (min !== null) return min;
    return resolveTrackSize(track.max, engine, cs,
      axis === 'x' ? available : undefined, axis === 'y' ? available : undefined, axis);
  });
  if (sizes.some(size => size === null)) return 1;
  const groupSize = sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0) + gap * innerTracks.length;
  return groupSize > 0 && Number.isFinite(groupSize)
    ? Math.max(1, Math.floor((available + gap) / groupSize))
    : 1;
}

function splitTrackTokens(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let brackets = 0;
  let buf = '';
  for (const ch of value) {
    if (ch === '(') { depth++; buf += ch; continue; }
    if (ch === ')') { depth--; buf += ch; continue; }
    if (ch === '[') { brackets++; buf += ch; continue; }
    if (ch === ']') { brackets--; buf += ch; continue; }
    if (/\s/.test(ch) && depth === 0 && brackets === 0) {
      if (buf) { out.push(buf); buf = ''; }
      continue;
    }
    buf += ch;
  }
  if (buf) out.push(buf);
  return out;
}

/** Recoge las posiciones de líneas con nombre, incluidas las repeticiones fijas. */
function parseGridLineNames(
  value: string, engine: LayoutEngine, cs: ComputedStyle,
  available?: number, gap = 0, axis: 'x' | 'y' = 'x',
): Map<string, number[]> {
  const names = new Map<string, number[]>();
  const add = (name: string, line: number) => {
    const positions = names.get(name) ?? [];
    if (positions[positions.length - 1] !== line) positions.push(line);
    names.set(name, positions);
  };
  const walk = (source: string, baseTrack: number): number => {
    const tokens = splitTrackTokens(source);
    let tracks = 0;
    for (const token of tokens) {
      if (/^\[.*\]$/s.test(token)) {
        for (const name of gridLineNames(token.slice(1, -1))) add(name, baseTrack + tracks + 1);
        continue;
      }
      if (token.toLowerCase().startsWith('repeat(') && token.endsWith(')')) {
        const inner = token.slice(7, -1);
        const comma = inner.indexOf(',');
        if (comma > 0) {
          const countToken = inner.slice(0, comma).trim().toLowerCase();
          const repeated = inner.slice(comma + 1).trim();
          const repeatedTracks = parseTrackList(repeated, available, engine, cs);
          const oneRepeatCount = repeatedTracks.length;
          let count = /^\d+$/.test(countToken) ? Math.max(0, parseInt(countToken, 10)) : 1;
          if (countToken === 'auto-fill' || countToken === 'auto-fit') {
            count = autoRepeatCount(repeatedTracks, available ?? INTRINSIC_SENTINEL,
              gap, engine, cs, axis);
          }
          for (let repeat = 0; repeat < count; repeat++) walk(repeated, baseTrack + tracks + repeat * oneRepeatCount);
          tracks += oneRepeatCount * count;
          continue;
        }
      }
      tracks++;
    }
    return tracks;
  };
  walk(value, 0);
  return names;
}

function findClosingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

export function trackFromRaw(raw: string, engine: LayoutEngine, cs: ComputedStyle, availW: number | undefined): TrackDef {
  const s = raw.trim().toLowerCase();
  void engine; void cs;
  const fitContent = s.match(/^fit-content\((.*)\)$/);
  if (fitContent) return { min: 'auto', max: 'max-content', isFr: false, frValue: 0, fitContentLimit: fitContent[1] };
  if (s.endsWith('fr')) {
    const factor = parseFloat(s);
    return { min: s, max: s, isFr: true, frValue: Number.isFinite(factor) ? factor : 1 };
  }
  if (s.startsWith('minmax(')) {
    const inner = s.slice(7, -1);
    const commaIdx = inner.indexOf(',');
    const min = inner.slice(0, commaIdx).trim();
    const max = inner.slice(commaIdx + 1).trim();
    const factor = parseFloat(max);
    return { min, max, isFr: max.endsWith('fr'), frValue: max.endsWith('fr') ? Number.isFinite(factor) ? factor : 1 : 0 };
  }
  return { min: s, max: s, isFr: false, frValue: 0 };
}

function resolveTrackSize(
  raw: string, engine: LayoutEngine, cs: ComputedStyle,
  availW: number | undefined, availH: number | undefined, axis: 'x' | 'y' = 'x',
): number | null {
  const s = raw.trim().toLowerCase();
  if (s === 'auto' || s === 'min-content' || s === 'max-content') return null;
  if (s.endsWith('fr')) return null;
  return engine.resolveLen(cs, raw, availW, availH, axis);
}

/** Resuelve pistas repeat(auto-fill/auto-fit). */
function resolveAutoTracks(
  tracks: TrackDef[], available: number, gap: number, engine: LayoutEngine, cs: ComputedStyle, axis: 'x' | 'y' = 'x',
): TrackDef[] {
  const out: TrackDef[] = [];
  for (const t of tracks) {
    if (t.min.startsWith('__repeat_')) {
      const m = t.min.match(/^__repeat_(auto-fill|auto-fit)_(.*)$/);
      if (!m) continue;
      const kind = m[1];
      const inner = parseTrackList(m[2], available, engine, cs);
      if (inner.length === 0) continue;
      const count = autoRepeatCount(inner, available, gap, engine, cs, axis);
      for (let k = 0; k < count; k++) {
        for (const track of inner) out.push({ ...track, autoFit: kind === 'auto-fit' });
      }
    } else {
      out.push(t);
    }
  }
  return out;
}

/** Applies CSS Box Alignment to the grid tracks and returns the leading offset. */
function distributeGridTracks(
  sizes: number[], tracks: TrackDef[], gaps: number[], available: number,
  alignment: string, collapsed: Set<number>, reverse = false,
): number {
  const trackCount = sizes.length - collapsed.size;
  if (trackCount === 0 || !Number.isFinite(available)) return 0;
  const used = sizes.reduce((sum, size) => sum + size, 0) + gaps.reduce((sum, gap) => sum + gap, 0);
  const free = available - used;
  const parts = alignment.trim().toLowerCase().split(/\s+/);
  const safe = parts[0] === 'safe';
  const mode = parts[parts.length - 1] ?? 'normal';
  if (free < -0.01) {
    // Safe alignment falls back to logical start. Track offsets below are
    // measured from that origin, which is the right edge for horizontal RTL.
    if (safe) return 0;
    if (mode === 'center' || mode === 'space-around' || mode === 'space-evenly') return free / 2;
    if (mode === 'end' || mode === 'flex-end') return free;
    if (mode === 'start' || mode === 'flex-start') return 0;
    if (mode === 'right') return reverse ? 0 : free;
    if (mode === 'left') return reverse ? free : 0;
    return 0;
  }
  if (free <= 0.01) return 0;
  if (mode === 'normal' || mode === 'stretch') {
    const stretchable = tracks.map((track, index) => !collapsed.has(index) && track.max === 'auto' && !track.isFr ? index : -1)
      .filter(index => index >= 0);
    if (stretchable.length > 0) {
      const share = free / stretchable.length;
      for (const index of stretchable) sizes[index] += share;
    }
    return 0;
  }
  if (mode === 'space-between' && trackCount > 1) {
    const share = free / (trackCount - 1);
    for (const [before] of uncollapsedTrackPairs(sizes.length, collapsed)) gaps[before] += share;
    return 0;
  }
  if (mode === 'space-around') {
    const share = free / trackCount;
    for (const [before] of uncollapsedTrackPairs(sizes.length, collapsed)) gaps[before] += share;
    return share / 2;
  }
  if (mode === 'space-evenly') {
    const share = free / (trackCount + 1);
    for (const [before] of uncollapsedTrackPairs(sizes.length, collapsed)) gaps[before] += share;
    return share;
  }
  if (mode === 'center') return free / 2;
  if (mode === 'end' || mode === 'flex-end') return free;
  if (mode === 'right') return reverse ? 0 : free;
  if (mode === 'left') return reverse ? free : 0;
  if (mode === 'start' || mode === 'flex-start') return 0;
  return 0;
}

/** Parsea un número de línea de grid ('2', 'span 3', '-1', 'auto'). */
function parseGridSpanDetails(raw: string | null): { count: number; name: string | null } | null {
  const tokens = tokenizeCss(raw ?? '').filter(token => token.type !== 'eof' && token.type !== 'whitespace');
  if (tokens[0]?.type !== 'ident' || tokens[0].value.toLowerCase() !== 'span') return null;
  let count = 1, hasCount = false, name: string | null = null;
  for (const token of tokens.slice(1)) {
    if (token.type === 'number' && /^\+?\d+$/.test(token.value) && !hasCount && Number(token.value) > 0) {
      count = Number(token.value); hasCount = true;
      continue;
    }
    const ident = token.type === 'ident' ? decodedGridIdent(token.value) : null;
    if (ident && !name) { name = ident; continue; }
    return null;
  }
  return tokens.length > 1 ? { count, name } : null;
}

function parseLine(
  raw: string, count: number, kind: 'start' | 'end', axis: 'row' | 'col',
  areas?: Map<string, NamedGridArea>, lineNames?: Map<string, number[]>,
): number | null {
  const rawValue = (raw ?? 'auto').trim();
  const s = rawValue.toLowerCase();
  const tokens = tokenizeCss(rawValue).filter(token => token.type !== 'eof' && token.type !== 'whitespace');
  const singleIdent = tokens.length === 1 && tokens[0].type === 'ident'
    ? tokens[0].value : null;
  void kind;
  if (s === '' || singleIdent?.toLowerCase() === 'auto') return null;
  if (tokens[0]?.type === 'ident' && tokens[0].value.toLowerCase() === 'span') return null;
  const namedAreaLine = singleIdent?.match(/^(.+)-(start|end)$/i);
  if (namedAreaLine) {
    const area = areas?.get(namedAreaLine[1]);
    const edge = namedAreaLine[2].toLowerCase();
    if (area) return axis === 'row'
      ? edge === 'start' ? area.rowStart : area.rowEnd
      : edge === 'start' ? area.colStart : area.colEnd;
  }
  let namedLineName: string | null = null;
  let namedLineIndex: number | null = null;
  if (tokens.length === 1 && singleIdent) {
    namedLineName = gridIdentValue(singleIdent);
  } else if (tokens.length === 2) {
    const firstIdent = tokens[0].type === 'ident' ? decodedGridIdent(tokens[0].value) : null;
    const secondIdent = tokens[1].type === 'ident' ? decodedGridIdent(tokens[1].value) : null;
    if (firstIdent && tokens[1].type === 'number' && /^[+-]?\d+$/.test(tokens[1].value)) {
      namedLineName = firstIdent;
      namedLineIndex = Number(tokens[1].value);
    } else if (secondIdent && tokens[0].type === 'number' && /^[+-]?\d+$/.test(tokens[0].value)) {
      namedLineName = secondIdent;
      namedLineIndex = Number(tokens[0].value);
    }
  }
  if (namedLineName) {
    const positions = lineNames?.get(namedLineName);
    const occurrence = namedLineIndex ?? 1;
    if (occurrence !== 0) {
      const namedPositions = positions ?? [];
      const index = occurrence > 0 ? occurrence - 1 : namedPositions.length + occurrence;
      if (index >= 0 && index < namedPositions.length) return namedPositions[index];
      if (occurrence > 0) return count + (occurrence - namedPositions.length);
      if (index < 0) return 1 + index;
    }
  }
  if (tokens.length !== 1 || tokens[0].type !== 'number' || !/^[+-]?\d+$/.test(tokens[0].value)) return null;
  const n = Number(tokens[0].value);
  if (!Number.isFinite(n) || n === 0) return null;
  if (n < 0) {
    // -1 names the final explicit grid line (one after the last track).
    return count + n + 2;
  }
  return n;
}
