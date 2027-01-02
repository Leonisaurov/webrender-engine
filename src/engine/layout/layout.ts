// Layout Engine — cálculo de geometría: flujo normal de bloques, formato
// inline con líneas de texto, box model, colapso de márgenes, anchos/altos,
// posicionamiento (relative/absolute/fixed/sticky), overflow y scroll.
// Flexbox y Grid viven en módulos propios; tablas en table.ts.

import { Element, Document, Text, ELEMENT_NODE } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { CounterStyleDefinition, formatCustomCounterMarker, formatCustomCounterStyle, formatExtendedCounterStyle } from '../css/counter-styles';
import { CrossFadeShapeSource, createBasicShapeLineBounds, createCrossFadeShapeLineBounds, createGradientShapeLineBounds, createImageShapeLineBounds } from '../css/clip-path';
import { orderImageSetImages, parseImageSet } from '../css/image-set';
import { parseBorderImageCrossFade } from '../css/image-functions';
import { parseGradient, parseLengthValue, resolveLength, parseColor, Color, LengthNode, ResolveContext, splitWhitespaceTopLevel, splitTopLevel } from '../css/values';
import { Box, BorderEdge, InlineFragment } from './box';
import {
  measureText, fontMetrics, segmentText, applyTextTransform, alignedBaselineShift, inlineLineAdvance, lineStrutMetrics, FontStyle,
  WhiteSpaceMode, layoutLines, LayoutItemInput, LineResult, TextBackend,
} from '../text/metrics';
import { computeWhiteSpaceTrimRanges, TrimmedTextRange } from '../text/white-space-trim';
import { isTextTransformWordBoundary, parseTextTransform, transformTextCharacter } from '../text/text-transform';

const blockInlinePositions = new Set(['start', 'end', 'center', 'left', 'right', 'self-start', 'self-end']);

function blockInlineAlignment(style: ComputedStyle, justifyItems: string) {
  const declaration = style.get('justify-self');
  const parts = (declaration === 'auto' ? justifyItems : declaration).trim().toLowerCase().split(/\s+/);
  const alignment = parts.at(-1) ?? 'normal';
  const mode = alignment === 'flex-start' ? 'start' : alignment === 'flex-end' ? 'end' : alignment;
  return { mode, safe: parts[0] === 'safe' };
}

export interface ViewportInfo { width: number; height: number }

export interface ContainingBlock {
  width: number;              // ancho del content-box del CB
  height: number | null;      // alto definido o null
  /** Available physical height for auto inline-size in vertical writing modes. */
  availableHeight?: number;
  /** Used physical width of an atomic horizontal inline-flex. */
  inlineFlexWidth?: number;
  /** Percentage basis for margins and padding when distinct from the probe width. */
  boxModelPercentageBasis?: number;
  x: number;                  // origen absoluto del content-box
  y: number;
  box: Box | null;            // caja del CB (para buscar contenedores de scroll)
  isInitial: boolean;         // viewport
  floats?: FloatExclusion[]; // floats rectangulares que estrechan las líneas
  /** Parent grid tracks made available to a direct subgrid item. */
  subgridColumns?: GridSubgridAxis;
  subgridRows?: GridSubgridAxis;
}

export interface GridSubgridAxis {
  sizes: number[];
  gaps: number[];
  lineNames: Map<string, number[]>;
}

interface FloatExclusion {
  x: number; y: number; width: number; height: number; side: 'left' | 'right';
  shapeBoundsAtY?: (absoluteY: number) => { left: number; right: number } | null;
}
const requestedShapeImageUrls = new WeakMap<Element, Set<string>>();
function requestShapeImage(resources: any, element: Element, url: string) {
  if (!resources?.loadImage || !url) return;
  let requested = requestedShapeImageUrls.get(element);
  if (!requested) { requested = new Set(); requestedShapeImageUrls.set(element, requested); }
  if (requested.has(url)) return;
  requested.add(url);
  void resources.loadImage(url);
}
interface MultiColumnGeometry {
  count: number;
  columnWidth: number;
  gap: number;
  rowGap: number;
  columnHeight: number | null;
  wrap: boolean;
}

export const INTRINSIC_SENTINEL = 100000;

function overflowEstablishesFormattingContext(style: ComputedStyle): boolean {
  return [style.overflowX, style.overflowY].some(value =>
    value === 'hidden' || value === 'auto' || value === 'scroll');
}

function physicalInlineSide(style: ComputedStyle, side: string): string {
  if (side !== 'inline-start' && side !== 'inline-end') return side;
  const rtl = style.get('direction') === 'rtl';
  if (side === 'inline-start') return rtl ? 'right' : 'left';
  return rtl ? 'left' : 'right';
}

function transformedTextSourceMap(raw: string, transform: string, mode: WhiteSpaceMode, baseOffset = 0): { text: string; offsets: number[]; ends: number[] } {
  let source = '';
  const sourceRanges: Array<[number, number]> = [];
  for (let index = 0; index < raw.length;) {
    if (mode === 'discard' && /[ \t\n\r\f]/.test(raw[index])) {
      index++;
      continue;
    }
    if (mode === 'preserve-spaces' && raw[index] === '\r' && raw[index + 1] === '\n') {
      const start = index;
      index += 2;
      source += ' ';
      sourceRanges.push([start, index]);
      continue;
    }
    if (mode === 'preserve-spaces' && raw[index] === '\n') {
      source += ' ';
      sourceRanges.push([index, index + 1]);
      index++;
      continue;
    }
    if (mode !== 'normal' && mode !== 'nowrap' && raw[index] === '\r' && raw[index + 1] === '\n') {
      const start = index;
      index += 2;
      source += '\n';
      sourceRanges.push([start, index]);
      continue;
    }
    if ((mode === 'normal' || mode === 'nowrap') && /[ \t\n\r]/.test(raw[index])) {
      const start = index;
      while (index < raw.length && /[ \t\n\r]/.test(raw[index])) index++;
      source += ' ';
      sourceRanges.push([start, index]);
      continue;
    }
    const codePoint = raw.codePointAt(index)!;
    const char = String.fromCodePoint(codePoint);
    source += char;
    for (let unit = 0; unit < char.length; unit++) sourceRanges.push([index, index + char.length]);
    index += char.length;
  }

  let text = '';
  const offsets: number[] = [];
  const ends: number[] = [];
  const parsedTransform = parseTextTransform(transform);
  const mathAutoSingleCharacter = Array.from(raw).length === 1;
  let capitalizeNext = true;
  for (let index = 0; index < source.length;) {
    const codePoint = source.codePointAt(index)!;
    const char = String.fromCodePoint(codePoint);
    const output = transformTextCharacter(char, parsedTransform, capitalizeNext, mathAutoSingleCharacter);
    const [sourceStart, sourceEnd] = sourceRanges[index] ?? [index, index + char.length];
    text += output;
    for (let unit = 0; unit < output.length; unit++) {
      offsets.push(baseOffset + sourceStart);
      ends.push(baseOffset + sourceEnd);
    }
    capitalizeNext = isTextTransformWordBoundary(char);
    index += char.length;
  }
  return { text, offsets, ends };
}

function parseHtmlInteger(value: string | null): number | null {
  if (value === null || !/^[+-]?\d+$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function listItemCounter(el: Element, parent: Element | null): number {
  const items = parent?.children.filter(child => child.tagName === 'li' && child._computedStyle?.display !== 'none') ?? [];
  if (parent?.tagName !== 'ol') return Math.max(1, items.indexOf(el) + 1);
  const reversed = parent.hasAttribute('reversed');
  const step = reversed ? -1 : 1;
  let value = parseHtmlInteger(parent.getAttribute('start')) ?? (reversed ? items.length : 1);
  for (const item of items) {
    value = parseHtmlInteger(item.getAttribute('value')) ?? value;
    if (item === el) return value;
    value += step;
  }
  return 1;
}

function alphabeticCounter(value: number, alphabet: string): string | null {
  if (!Number.isSafeInteger(value) || value < 1) return null;
  let result = '';
  while (value > 0) {
    value--;
    result = alphabet[value % alphabet.length] + result;
    value = Math.floor(value / alphabet.length);
  }
  return result;
}

function romanCounter(value: number): string | null {
  if (!Number.isSafeInteger(value) || value < 1 || value > 3999) return null;
  const symbols: Array<[number, string]> = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let remaining = value, result = '';
  for (const [amount, symbol] of symbols) {
    while (remaining >= amount) { result += symbol; remaining -= amount; }
  }
  return result;
}

function formatListMarker(type: string, counter: number, styles: Map<string, CounterStyleDefinition>): string {
  if (type.startsWith('"') || type.startsWith("'")) {
    const body = type.slice(1, -1);
    return decodeCssStringEscapes(body);
  }
  const custom = formatCustomCounterMarker(type, counter, styles);
  if (custom !== null) return custom;
  const normalizedType = type.toLowerCase();
  const extended = formatExtendedCounterStyle(normalizedType, counter);
  if (extended !== null) return `${extended}${normalizedType === 'cjk-earthly-branch' || normalizedType === 'cjk-heavenly-stem' ? '、' : '.'}`;
  switch (normalizedType) {
    case 'none': return '';
    case 'circle': return '○';
    case 'square': return '▪';
    case 'disclosure-open': return '▾';
    case 'disclosure-closed': return '▸';
    case 'decimal-leading-zero': {
      const abs = Math.abs(counter).toString().padStart(2, '0');
      return `${counter < 0 ? '-' : ''}${abs}.`;
    }
    case 'lower-alpha': case 'lower-latin':
      return `${alphabeticCounter(counter, 'abcdefghijklmnopqrstuvwxyz') ?? counter}.`;
    case 'upper-alpha': case 'upper-latin':
      return `${alphabeticCounter(counter, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') ?? counter}.`;
    case 'lower-greek':
      return `${alphabeticCounter(counter, 'αβγδεζηθικλμνξοπρστυφχψω') ?? counter}.`;
    case 'lower-roman':
      return `${romanCounter(counter)?.toLowerCase() ?? counter}.`;
    case 'upper-roman':
      return `${romanCounter(counter) ?? counter}.`;
    case 'decimal': return `${counter}.`;
    default: return `${counter}.`;
  }
}

export function formatCounterValue(
  type: string,
  counter: number,
  styles: Map<string, CounterStyleDefinition> = new Map(),
  seen = new Set<string>(),
): string {
  if (styles.has(type)) {
    return formatCustomCounterStyle(type, counter, styles,
      (fallback, value, chain) => formatCounterValue(fallback, value, styles, chain), seen) ?? String(counter);
  }
  const normalizedType = type.toLowerCase();
  const extended = formatExtendedCounterStyle(normalizedType, counter);
  if (extended !== null) return extended;
  switch (normalizedType) {
    case 'none': return '';
    case 'decimal': return String(counter);
    case 'decimal-leading-zero': {
      const abs = Math.abs(counter).toString().padStart(2, '0');
      return `${counter < 0 ? '-' : ''}${abs}`;
    }
    case 'lower-alpha': case 'lower-latin': return alphabeticCounter(counter, 'abcdefghijklmnopqrstuvwxyz') ?? String(counter);
    case 'upper-alpha': case 'upper-latin': return alphabeticCounter(counter, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') ?? String(counter);
    case 'lower-greek': return alphabeticCounter(counter, 'αβγδεζηθικλμνξοπρστυφχψω') ?? String(counter);
    case 'lower-roman': return romanCounter(counter)?.toLowerCase() ?? String(counter);
    case 'upper-roman': return romanCounter(counter) ?? String(counter);
    case 'disc': return '•';
    case 'circle': return '◦';
    case 'square': return '▪';
    default: return String(counter);
  }
}

function splitCssContentItems(value: string): string[] {
  const items: string[] = [];
  let start = -1, depth = 0, quote = '';
  for (let i = 0; i <= value.length; i++) {
    const ch = value[i] ?? ' ';
    if (start < 0) {
      if (/\s/.test(ch)) continue;
      start = i;
    }
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (/\s/.test(ch) && depth === 0) {
      items.push(value.slice(start, i));
      start = -1;
    }
  }
  return items;
}

function markerContentText(content: string, el: Element, styles: Map<string, CounterStyleDefinition>): string {
  const counters = ((el as any)._markerCounterValues as Map<string, number[]> | undefined) ?? new Map<string, number[]>();
  const counter = counters.get('list-item')?.at(-1) ?? listItemCounter(el, el.parentElement);
  return splitCssContentItems(content).map(item => {
    if (/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s.test(item)) return extractContent(item, el);
    const attr = item.match(/^attr\(\s*([\w-]+)\s*\)$/i);
    if (attr) return el.getAttribute(attr[1]) ?? '';
    const count = item.match(/^counter\(([\s\S]*)\)$/i);
    if (count) {
      const args = splitTopLevel(count[1], ',').map(argument => argument.trim());
      if (args.length < 1 || args.length > 2) return '';
      const value = args[0].toLowerCase() === 'list-item' ? counter : counters.get(args[0])?.at(-1) ?? 0;
      return formatCounterValue(args[1] || 'decimal', value, styles);
    }
    const counts = item.match(/^counters\(([\s\S]*)\)$/i);
    if (counts) {
      const args = splitTopLevel(counts[1], ',').map(argument => argument.trim());
      if (args.length < 2 || args.length > 3) return '';
      const separator = extractContent(args[1], el);
      return (counters.get(args[0]) ?? []).map(value => formatCounterValue(args[2] || 'decimal', value, styles)).join(separator);
    }
    return '';
  }).join('');
}

function markerTextForElement(el: Element, style: ComputedStyle, styles: Map<string, CounterStyleDefinition>): string {
  const listType = style.get('list-style-type');
  const markerStyle = (el as any)._pseudoMarkerStyle as ComputedStyle | undefined;
  const content = markerStyle?.get('content')?.trim() ?? 'normal';
  if (content === 'none') return '';
  if (content !== 'normal' && content !== '') return markerContentText(content, el, styles);
  if (listType === 'none') return '';
  return formatListMarker(listType, listItemCounter(el, el.parentElement), styles);
}

function cssUrlArgument(value: string): string | null {
  const match = value.trim().match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)$/i);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : null;
}

function markerImageForElement(el: Element, style: ComputedStyle): { url: string; width: number; height: number } | null {
  const markerContent = ((el as any)._pseudoMarkerStyle as ComputedStyle | undefined)?.get('content')?.trim() ?? 'normal';
  if (markerContent !== 'normal' && markerContent !== '') return null;
  const url = cssUrlArgument(style.get('list-style-image'));
  if (!url) return null;
  const image = (el as any)._listStyleImage as HTMLImageElement | null | undefined;
  if (image?.naturalWidth && image.naturalHeight) {
    return { url, width: image.naturalWidth, height: image.naturalHeight };
  }
  return { url, width: style.fontSizePx, height: style.fontSizePx };
}

function parseAspectRatio(raw: string): number | null {
  const parts = splitWhitespaceTopLevel(raw.trim());
  if (!parts.length || parts.some(part => part.toLowerCase() === 'auto') &&
      parts.filter(part => part.toLowerCase() === 'auto').length > 1) return null;
  const ratioSource = parts.filter(part => part.toLowerCase() !== 'auto').join(' ');
  if (!ratioSource) return null;
  const number = '[+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
  const match = ratioSource.match(new RegExp(`^(${number})(?:\\s*\\/\\s*(${number}))?$`, 'i'));
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = match[2] === undefined ? 1 : Number(match[2]);
  if (!(numerator > 0) || !(denominator > 0) || !Number.isFinite(numerator / denominator)) return null;
  return numerator / denominator;
}

function intrinsicAspectRatio(el: Element): number | null {
  if (el.tagName === 'video') {
    const media = (el as any)._mediaSession;
    return media?.width && media?.height ? media.width / media.height : 2;
  }
  if (el.tagName === 'img') {
    const natural = (el as any)._loadedImage as HTMLImageElement | null;
    if (natural && natural.naturalWidth > 0 && natural.naturalHeight > 0) return natural.naturalWidth / natural.naturalHeight;
    const svg = (el as any)._svgDocument as Element | null;
    if (svg) {
      const vb = (svg.getAttribute('viewBox') ?? '').split(/[\\s,]+/).map(Number);
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return vb[2] / vb[3];
    }
  }
  if (el.tagName === 'svg' || el.namespace === 'svg') {
    const vb = (el.getAttribute('viewBox') ?? '').split(/[\\s,]+/).map(Number);
    if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return vb[2] / vb[3];
  }
  return null;
}

export function preferredAspectRatio(el: Element, style: ComputedStyle): number | null {
  const raw = style.get('aspect-ratio').trim();
  if (raw.toLowerCase() === 'auto') return intrinsicAspectRatio(el);
  const declared = parseAspectRatio(raw);
  return /\bauto\b/i.test(raw) ? intrinsicAspectRatio(el) ?? declared : declared;
}

/** Normalize a direct text run that becomes an anonymous flex/grid item. */
export function anonymousItemText(text: string, style: ComputedStyle): string | null {
  const collapse = style.get('white-space-collapse') || 'collapse';
  // In collapsing modes, leading/trailing whitespace at an anonymous item
  // boundary is trimmed like whitespace at a line edge. Preserve it in the
  // preformatted modes, where it can affect both width and line breaks.
  const value = collapse === 'discard'
    ? text.replace(/[\t\n\r ]/g, '')
    : collapse === 'collapse'
    ? text.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '')
    : collapse === 'preserve-breaks'
      ? text.replace(/^[\t ]+|[\t ]+$/g, '')
    : text;
  return /[^\t\n\r ]/.test(value) ? value : null;
}

function isWhiteSpaceOnlyText(text: string, collapse: string): boolean {
  if (!text) return true;
  if (collapse === 'preserve' || collapse === 'preserve-spaces' || collapse === 'break-spaces') return false;
  const collapsible = collapse === 'preserve-breaks' ? /[^\t\r ]/ : /[^\t\n\r ]/;
  return !collapsible.test(text);
}

/** Ranuras de la memorización del modelo de caja. */
const SLOT_PADDING = 0;
const SLOT_MARGIN = 1;
const SLOT_BORDER = 2;
const SLOT_SIDES = 3;

interface BoxMemo {
  keys: number[];
  vals: any[];
  radii: { w: Array<number | undefined>; h: Array<number | undefined>; v: any[] };
}

let layoutVersionCounter = 1;

export interface FlowBlockItem { kind: 'block'; element: Element; style: ComputedStyle }
export interface FlowInlineItem { node: any; style: ComputedStyle; itemType: 'text' | 'element' | 'atomic' | 'break' }
export interface FlowAbsItem { element: Element; style: ComputedStyle; staticX: number; staticY: number }
export interface FormattingChild { element?: Element; textNode?: Text; style: ComputedStyle }

export interface FlowItems {
  seq: Array<FlowBlockItem | { kind: 'inlinerun'; run: FlowInlineItem[] }>;
  inlineRun: FlowInlineItem[];
  blocks: Array<{ element: Element; style: ComputedStyle }>;
  absolute: FlowAbsItem[];
  hasBlocks: boolean;
}

export class LayoutEngine {
  readonly textBackend?: TextBackend;
  viewport: ViewportInfo;
  rootFontSize = 16;
  counterStyles = new Map<string, CounterStyleDefinition>();
  layoutVersion = layoutVersionCounter++;
  private intrinsicVersion = 1;
  private intrinsicCache = new Map<number, { version: number; width: number }>();
  private _intrinsicVp = '';
  /** flujo inline por elemento, válido SOLO dentro de una pasada layoutDocument */
  private flowItemsCache = new Map<Element, FlowItems>();
  private whiteSpaceTrimRanges = new WeakMap<Text, TrimmedTextRange>();
  /** Autocuración: resuelve el estilo de un elemento sin computed (lo inyecta
   * el RenderEngine; necesita el estilo del padre para la herencia). */
  resolveMissingStyle: ((el: Element) => void) | null = null;
  private minContentCache = new Map<number, { version: number; width: number }>();
  onWarning: ((msg: string) => void) | null = null;
  document: Document | null = null;
  /** elementos fixed con CB = viewport (colección raíz para pintar) */
  rootAbsoluteBoxes: Box[] = [];

  constructor(viewport: ViewportInfo, textBackend?: TextBackend) {
    this.viewport = { ...viewport };
    this.textBackend = textBackend;
  }

  whiteSpaceTrimRange(text: Text): TrimmedTextRange {
    return this.whiteSpaceTrimRanges.get(text) ?? { start: 0, end: text.data.length };
  }

  /**
   * Invalidate intrinsic sizes when styles or content change anywhere in the
   * subtree. A parent can keep the same own style while a child changes under
   * a media query, so per-element style versions are not a safe cache key.
   */
  invalidateIntrinsicMeasurements() {
    this.intrinsicVersion++;
  }

  private warn(msg: string) {
    this.onWarning?.(msg);
  }

  private resCtx(cs: ComputedStyle, containerW: number | undefined, containerH: number | undefined): ResolveContext {
    return {
      fontSize: cs.fontSizePx,
      rootFontSize: this.rootFontSize,
      viewportW: this.viewport.width,
      viewportH: this.viewport.height,
      containerW,
      containerH,
      queryContainerW: cs.queryContainerSizes?.width,
      queryContainerH: cs.queryContainerSizes?.height,
      queryContainerI: cs.queryContainerSizes?.inline,
      queryContainerB: cs.queryContainerSizes?.block,
    };
  }

  // -----------------------------------------------------------------------
  // Entrada principal
  // -----------------------------------------------------------------------
  layoutDocument(doc: Document): { root: Box; documentHeight: number; documentWidth: number } {
    this.document = doc;
    this.layoutVersion = layoutVersionCounter++;
    this.clearSuppressedPrimaryBoxes(doc.documentElement!);
    // intrinsicCache NO se vacía en cada pasada: cada entrada lleva la versión
    // de estilo del elemento y se invalida sola cuando la cascada lo recalcula.
    // Vacíala solo si cambia el viewport (vw/vh cambian las medidas en %).
    const vpKey = `${this.viewport.width}x${this.viewport.height}`;
    if (vpKey !== this._intrinsicVp) {
      this._intrinsicVp = vpKey;
      this.intrinsicCache.clear();
      this.minContentCache.clear();
    }
    this.flowItemsCache.clear();
    this.whiteSpaceTrimRanges = computeWhiteSpaceTrimRanges(doc);
    this.absOwners = [];
    this.rootAbsoluteBoxes = [];
    // con la recascada acotada, los elementos NO recalculados conservan
    // _absChildren de la pasada anterior: limpiar aquí evita duplicados
    const htmlEl = doc.documentElement!;
    const htmlStyle = htmlEl._computedStyle!;
    const cb: ContainingBlock = {
      width: this.viewport.width, height: this.viewport.height,
      x: 0, y: 0, box: null, isInitial: true,
    };
    const root = this.layoutElement(htmlEl, htmlStyle, cb, 0, 0);
    (htmlEl as any)._primaryBox = root;
    // Procesar absolutos registrados durante el flujo
    this.processPendingAbsolutes(root);
    const docHeight = Math.max(
      root.y + root.height + root.marginBottom,
      // Child y coordinates already point at the border edge after the
      // collapsed top margin was applied. marginBoxH includes that top margin,
      // so adding it here again double-counts it (notably the default 8px body
      // margin in quirks mode). The document extent only needs the trailing
      // margin beyond the border box.
      root.children.reduce((m, c) => Math.max(m, c.y + c.height + c.marginBottom), 0),
      this.viewport.height,
    );
    const blockOverflow = htmlStyle.get('writing-mode') === 'vertical-lr'
      ? root.contentX + this.measureOverflowExtent(root, 'x') : 0;
    const docWidth = Math.max(root.marginBoxW, this.viewport.width, blockOverflow);
    return { root, documentHeight: docHeight, documentWidth: docWidth };
  }

  /**
   * A style recascade can turn a previously laid out subtree into
   * `display:none`. Its descendants are skipped during layout, so without
   * clearing their old associations DOM geometry APIs can expose stale boxes.
   */
  private clearSuppressedPrimaryBoxes(root: Element): void {
    const stack: Array<{ element: Element; suppressed: boolean }> = [{ element: root, suppressed: false }];
    while (stack.length) {
      const { element, suppressed } = stack.pop()!;
      const style = element._computedStyle;
      const display = style?.display;
      const hidden = suppressed || display === 'none';
      if (hidden || display === 'contents') (element as any)._primaryBox = undefined;
      for (const child of element.childNodes) {
        if (child.nodeType === ELEMENT_NODE) {
          stack.push({ element: child as Element, suppressed: hidden });
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // Resolución de longitudes y box model
  // -----------------------------------------------------------------------
  resolveLen(cs: ComputedStyle, raw: string, containerW: number | undefined, containerH: number | undefined, axis: 'x' | 'y' = 'x'): number | null {
    if (raw === 'auto' || raw === 'none' || raw === '' || raw === 'normal') return null;
    const node = parseLengthValue(raw);
    if (!node) return null;
    if (node.type === 'keyword') return null;
    // INTRINSIC_SENTINEL represents an indefinite available width during
    // max/min-content probes. Percentages must stay unresolved there; using
    // the sentinel as a real containing block turns `width:1%` into 1000px.
    if (axis === 'x' && node.type === 'percent' && containerW !== undefined && containerW >= INTRINSIC_SENTINEL - 1) return null;
    // ruta rápida: px no necesita contexto (la mayoría absoluta de llamadas)
    if (node.type === 'length' && node.unit === 'px') return node.num;
    const ctx = this.resCtx(cs, containerW, containerH);
    return resolveLength(node, ctx, axis);
  }

  /** Resolve the intrinsic inline-size keywords used by CSS Sizing. The
   * returned value follows width/box-sizing; intrinsic measurements use the
   * border box so padding and borders are included exactly once. */
  resolveInlineSize(el: Element, cs: ComputedStyle, raw: string, availableWidth: number | undefined): number | null {
    const length = this.resolveLen(cs, raw, availableWidth, undefined, 'x');
    if (length !== null) return length;

    const value = raw.trim().toLowerCase();
    if (value !== 'min-content' && value !== 'max-content' && value !== 'fit-content') return null;

    const margins = this.readMargins(cs, availableWidth);
    const marginWidth = margins.left + margins.right;
    const padding = this.resolveSideLengths(cs, 'padding', availableWidth);
    const borders = this.readBorders(cs, availableWidth);
    const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
    const minBorder = Math.max(0, this.measureMinContentBorderWidth(el));
    let maxBorder = Math.max(0, this.measureIntrinsicWidth(el));
    const replacedContent = ['img', 'svg', 'canvas', 'video'].includes(el.tagName);
    const borderBoxIntrinsic = replacedContent || ['input', 'button', 'select', 'textarea'].includes(el.tagName) ||
      this.isFlexContainerStyle(cs);
    if (replacedContent) maxBorder += extras;
    else if (!borderBoxIntrinsic) maxBorder = Math.max(0, maxBorder - marginWidth);
    maxBorder = Math.max(minBorder, maxBorder);

    let fitLimit: number;
    if (value === 'fit-content') {
      fitLimit = availableWidth === undefined || availableWidth >= INTRINSIC_SENTINEL - 1
        ? maxBorder : Math.max(0, availableWidth - marginWidth);
    } else {
      fitLimit = value === 'min-content' ? minBorder : maxBorder;
    }
    const borderSize = Math.max(minBorder, Math.min(maxBorder, fitLimit));
    return cs.boxSizing === 'border-box' ? borderSize : Math.max(0, borderSize - extras);
  }

  private intrinsicContainmentSize(cs: ComputedStyle, axis: 'x' | 'y', containerW?: number, containerH?: number): number {
    const vertical = /^(?:vertical|sideways)/i.test(cs.get('writing-mode'));
    const logical = axis === (vertical ? 'y' : 'x')
      ? cs.get('contain-intrinsic-inline-size')
      : cs.get('contain-intrinsic-block-size');
    const physical = cs.get(axis === 'x' ? 'contain-intrinsic-width' : 'contain-intrinsic-height');
    if (logical === 'none' && physical === 'none') return 0;
    const raw = logical !== 'none' ? logical : physical;
    const tokens = splitWhitespaceTopLevel(raw);
    const value = tokens[tokens.length - 1];
    if (!value || value === 'none') return 0;
    return Math.max(0, this.resolveLen(cs, value, containerW, containerH, axis) ?? 0);
  }

  private isSizeContainedOnAxis(cs: ComputedStyle, axis: 'x' | 'y'): boolean {
    if (cs.hasContainment('size')) return true;
    if (cs.hasContainment('inline-size')) {
      const vertical = /^(?:vertical|sideways)/i.test(cs.get('writing-mode'));
      if (axis === (vertical ? 'y' : 'x')) return true;
    }
    if (cs.containerType === 'size') return true;
    if (cs.containerType !== 'inline-size') return false;
    const vertical = /^(?:vertical|sideways)/i.test(cs.get('writing-mode'));
    return axis === (vertical ? 'y' : 'x');
  }

  private containsAutoHeight(cs: ComputedStyle): boolean {
    return this.isSizeContainedOnAxis(cs, 'y');
  }

  /**
   * Memorización del modelo de caja por estilo computado. Margen, padding,
   * borde y radios solo dependen del ComputedStyle y del contenedor; el layout
   * los pide varias veces por elemento (bloque, flex, grid, pintado).
   *
   * Se usan RANURAS NUMÉRICAS en vez de claves de texto: construir
   * `'margin|' + width` y buscar en un Map para cada caja era una parte
   * medible de la pasada de layout.
   */
  private boxMemoCache = new WeakMap<ComputedStyle, BoxMemo>();

  private memo<T>(cs: ComputedStyle, slot: number, key: number, make: () => T): T {
    const m = this.memoOf(cs);
    if (m.keys[slot] === key) return m.vals[slot] as T;
    const value = make();
    m.keys[slot] = key;
    m.vals[slot] = value;
    return value;
  }

  private memoOf(cs: ComputedStyle): BoxMemo {
    let m = this.boxMemoCache.get(cs);
    if (!m) {
      m = { keys: [], vals: [], radii: { w: [], h: [], v: [] } };
      this.boxMemoCache.set(cs, m);
    }
    return m;
  }

  resolveSideLengths(cs: ComputedStyle, propPrefix: string, containerW: number | undefined): number[] {
    const slot = propPrefix === 'padding' ? SLOT_PADDING : SLOT_SIDES;
    return this.memo(cs, slot, containerW ?? -1, () => {
      const sides = ['top', 'right', 'bottom', 'left'];
      return sides.map(side => {
        const raw = cs.get(propPrefix + '-' + side);
        if (raw === 'auto') return 0;
        const v = this.resolveLen(cs, raw, containerW, undefined, 'x');
        return v ?? 0;
      });
    });
  }

  readMargins(cs: ComputedStyle, containerW: number | undefined) {
    return this.memo(cs, SLOT_MARGIN, containerW ?? -1, () => {
      const raws = ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'].map(p => cs.get(p));
      const values = raws.map(r => {
        if (r === 'auto') return 0;
        return this.resolveLen(cs, r, containerW, undefined, 'x') ?? 0;
      });
      return {
        top: values[0], right: values[1], bottom: values[2], left: values[3],
        topAuto: raws[0] === 'auto', rightAuto: raws[1] === 'auto',
        bottomAuto: raws[2] === 'auto', leftAuto: raws[3] === 'auto',
      };
    });
  }

  readBorders(cs: ComputedStyle, containerW: number | undefined): [BorderEdge, BorderEdge, BorderEdge, BorderEdge] {
    return this.memo(cs, SLOT_BORDER, containerW ?? -1, () => {
      const sides = ['top', 'right', 'bottom', 'left'];
      return sides.map(side => {
        const styleV = cs.get('border-' + side + '-style');
        const width = cs.borderWidthPx(side as 'top' | 'right' | 'bottom' | 'left');
        const colorV = cs.get('border-' + side + '-color');
        const color = parseColor(colorV) ?? { r: 0, g: 0, b: 0, a: 1 };
        if ((color as any).kind === 'currentColor') {
          const c = cs.color;
          color.r = c.r; color.g = c.g; color.b = c.b; color.a = c.a;
        }
        return { width, style: styleV, color };
      }) as [BorderEdge, BorderEdge, BorderEdge, BorderEdge];
    });
  }

  /**
   * Radios: dependen de dos dimensiones, así que se guardan en un anillo con
   * comparación exacta (sin hashes que puedan colisionar y dar radios falsos).
   * El layout alterna entre (undefined, undefined) y el tamaño real del box.
   */
  readRadii(cs: ComputedStyle, boxW: number | undefined, boxH: number | undefined) {
    const m = this.memoOf(cs);
    const r = m.radii;
    for (let i = 0; i < r.w.length; i++) {
      if (r.w[i] === boxW && r.h[i] === boxH) return r.v[i] as Array<[number, number]>;
    }
    const w = Math.round(boxW ?? -1);
    const h = Math.round(boxH ?? -1);
    const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
    const value = corners.map(corner => {
      const raw = cs.get('border-' + corner + '-radius');
      if (raw === '0px' || raw === '0' || raw === '') return [0, 0] as [number, number];
      const axes = splitWhitespaceTopLevel(raw);
      const rx = this.resolveLen(cs, axes[0] ?? raw, boxW, undefined, 'x') ?? 0;
      const ry = this.resolveLen(cs, axes[1] ?? axes[0] ?? raw, boxH, undefined, 'y') ?? rx;
      return [rx, ry] as [number, number];
    });
    if (r.w.length >= 4) { r.w.shift(); r.h.shift(); r.v.shift(); }
    r.w.push(boxW); r.h.push(boxH); r.v.push(value);
    void w; void h;
    return value;
  }

  applyRadiiTo(box: Box) {
    if (!box.style) return;
    box.borderRadius = this.readRadii(box.style, box.width, box.height);
  }

  /** Los hijos inline de un contenedor flex/grid se blockifican
   * (CSS Flexbox §4 / CSS Grid §6). */
  private blockifyCache = new WeakMap<ComputedStyle, ComputedStyle>();

  blockifyStyle(st: ComputedStyle, el: Element): ComputedStyle {
    const display = st.display;
    const blockifiedDisplay = display === 'inline' || display === 'inline-block' ? 'block'
      : display === 'inline-flex' ? 'flex'
      : display === 'inline-grid' ? 'grid'
      : display === 'inline-table' ? 'table'
      : display;
    if (blockifiedDisplay === display) return st;
    // Se invoca en cada pasada de flex/grid para cada hijo inline. El estilo
    // derivado solo cambia cuando cambia el original, así que se cachea por
    // instancia de ComputedStyle (que la cascada recrea al recalcular).
    const hit = this.blockifyCache.get(st);
    if (hit) return hit;
    const longhands = new Map(st.longhands);
    longhands.set('display', blockifiedDisplay);
    const cs = new ComputedStyle(el, longhands, st.customProps);
    cs.parentFontSize = st.parentFontSize;
    cs.viewportRef = st.viewportRef;
    cs.rootFontSizeRef = st.rootFontSizeRef;
    cs._blockified = true;
    this.blockifyCache.set(st, cs);
    return cs;
  }

  /** Produce box-tree children, flattening descendants of display:contents. */
  formattingChildren(el: Element): FormattingChild[] {
    const out: FormattingChild[] = [];
    const appendPseudo = (owner: Element, key: '_pseudoBefore' | '_pseudoAfter') => {
      const pseudo = (owner as any)[key] as Element | undefined;
      const style = pseudo?._computedStyle as ComputedStyle | undefined;
      if (!pseudo || !style || style.display === 'none' ||
          ['none', 'normal', '', '""', "''"].includes(style.get('content'))) return;
      out.push({ element: pseudo, style });
    };
    const visit = (owner: Element) => {
      appendPseudo(owner, '_pseudoBefore');
      for (const node of owner.childNodes) {
        if (node.nodeType === 3) {
          const style = owner._computedStyle as ComputedStyle | undefined;
          if (style) out.push({ textNode: node as Text, style });
          continue;
        }
        if (node.nodeType !== ELEMENT_NODE) continue;
        const child = node as Element;
        if (!child._computedStyle && this.resolveMissingStyle) this.resolveMissingStyle(child);
        const style = child._computedStyle as ComputedStyle | undefined;
        if (!style || style.display === 'none') continue;
        if (style.display === 'contents') {
          (child as any)._primaryBox = undefined;
          visit(child);
        } else out.push({ element: child, style });
      }
      appendPseudo(owner, '_pseudoAfter');
    };
    visit(el);
    return out;
  }

  // -----------------------------------------------------------------------
  // Layout de un elemento
  // -----------------------------------------------------------------------
  layoutElement(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, opts?: { marginTopApplied?: boolean; collapsedTopMarginHandled?: boolean; isFormattingContextRoot?: boolean; xIncludesMargin?: boolean; widthPercentageBasis?: number }): Box {
    const display = cs.display;
    if (display === 'none') {
      const b = new Box(el, cs);
      b.width = 0; b.height = 0;
      return b;
    }
    if (display === 'contents') {
      const b = new Box(el, cs);
      b.width = 0; b.height = 0;
      return b;
    }
    let box: Box;
    if (el.tagName === 'svg' || el.namespace === 'svg') {
      box = this._svgImpl(el, cs, cb, absX, absY);
      box.resolveTransform();
    } else {
      switch (display) {
        case 'inline': box = this.layoutInlineElement(el, cs, cb, absX, absY); break;
        case 'inline-block':
        case 'inline-flex':
        case 'inline-grid': box = this.layoutAtomic(el, cs, cb, absX, absY, display); break;
        case 'flex': box = this.layoutFlex(el, cs, cb, absX, absY, display); break;
        case 'grid': box = this.layoutGridBox(el, cs, cb, absX, absY); break;
        case 'table': box = this.layoutTable(el, cs, cb, absX, absY); break;
        case 'list-item': box = this.layoutListItem(el, cs, cb, absX, absY); break;
        default: box = this.layoutBlock(el, cs, cb, absX, absY, opts); break;
      }
    }
    // Flex, grid, and table layout create their own boxes instead of passing
    // through layoutBlock's sticky setup. Attach the same scroll metadata here
    // when the specialized layout did not already provide it.
    if (cs.position === 'sticky' && !box.sticky) this.initializeStickyBox(box, cs, cb);
    if (this.containsAutoHeight(cs) && cs.get('height') === 'auto') {
      return this.applyContainerSizeContainment(box, cs, cb);
    }
    return box;
  }

  private applyContainerSizeContainment(box: Box, cs: ComputedStyle, cb: ContainingBlock): Box {
    if (!this.containsAutoHeight(cs) || cs.get('height') !== 'auto') return box;
    const extraH = box.paddingTop + box.paddingBottom + box.borders[0].width + box.borders[2].width;
    let contentH = this.intrinsicContainmentSize(cs, 'y', undefined, cb.height ?? undefined);
    const minH = this.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
    const maxH = this.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');
    if (minH !== null) contentH = Math.max(contentH, Math.max(0, cs.boxSizing === 'border-box' ? minH - extraH : minH));
    if (maxH !== null) contentH = Math.min(contentH, Math.max(0, cs.boxSizing === 'border-box' ? maxH - extraH : maxH));
    box.contentH = contentH;
    box.height = contentH + box.paddingTop + box.paddingBottom + box.borders[0].width + box.borders[2].width;
    box.resolveTransform();
    this.applyRadiiTo(box);
    if (box.scroll) {
      box.scroll.enabledY = cs.overflowY === 'scroll' || (cs.overflowY === 'auto' && box.scroll.contentH > box.contentH + 1);
    }
    return box;
  }

  // -----------------------------------------------------------------------
  // Bloque
  // -----------------------------------------------------------------------
  layoutBlock(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, opts?: { knownWidth?: number; marginTopApplied?: boolean; collapsedTopMarginHandled?: boolean; isFormattingContextRoot?: boolean; xIncludesMargin?: boolean; widthPercentageBasis?: number }): Box {
    const box = new Box(el, cs);
    box.y = absY;
    box.display = cs.display;
    box.positioned = cs.position;
    const containerW = cb.width;

    const percentageBasis = cb.boxModelPercentageBasis ?? containerW;
    const margins = this.readMargins(cs, percentageBasis);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    box.marginTopAuto = margins.topAuto; box.marginLeftAuto = margins.leftAuto;
    box.marginBottomAuto = margins.bottomAuto; box.marginRightAuto = margins.rightAuto;
    const paddings = this.resolveSideLengths(cs, 'padding', percentageBasis);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = this.readBorders(cs, containerW);
    box.borderRadius = this.readRadii(cs, undefined, undefined);

    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;
    const containerType = cs.containerType;
    const inlineSizeContained = this.isSizeContainedOnAxis(cs, 'x');
    const parentWritingMode = cb.box?.style.get('writing-mode') ?? 'horizontal-tb';
    const parentVertical = /^(?:vertical|sideways)-/.test(parentWritingMode);
    const { mode: justifyMode } = blockInlineAlignment(cs, cb.box?.style.get('justify-items') ?? 'normal');
    const blockJustifyShrinksAuto = cs.display === 'block' && blockInlinePositions.has(justifyMode);

    // Ancho
    let width: number;
    if (opts?.knownWidth !== undefined) {
      width = opts.knownWidth;
    } else {
      const widthRaw = cs.get('width');
      const widthPercentageBasis = opts?.widthPercentageBasis ?? containerW;
      const explicitWidth = this.resolveInlineSize(el, cs, widthRaw, widthPercentageBasis);
      const minWidth = this.resolveInlineSize(el, cs, cs.get('min-width'), widthPercentageBasis);
      const maxWidth = this.resolveInlineSize(el, cs, cs.get('max-width'), widthPercentageBasis);
      if (explicitWidth !== null) {
        width = cs.boxSizing === 'border-box' ? Math.max(0, explicitWidth - borderW - padW) : explicitWidth;
      } else {
        if (this.isShrinkToFit(el, cs) || blockJustifyShrinksAuto && !parentVertical) {
          const avail = Math.max(0, containerW - margins.left - margins.right - padW - borderW);
          let intrinsic = inlineSizeContained ? this.intrinsicContainmentSize(cs, 'x', containerW) : this.measureIntrinsicWidth(el);
          // La medida intrínseca de controles reemplazados es border-box; el
          // layout de bloque almacena el ancho de contenido y añade padding y
          // borde al final.
          if (['input', 'button', 'select', 'textarea'].includes(el.tagName)) {
            intrinsic = Math.max(0, intrinsic - padW - borderW);
          }
          width = Math.min(intrinsic, avail);
        } else {
          width = Math.max(0, containerW - margins.left - margins.right - padW - borderW);
        }
      }
      const applyMM = (v: number): number => {
        if (minWidth !== null) {
          const mv = cs.boxSizing === 'border-box' ? Math.max(0, minWidth - borderW - padW) : minWidth;
          if (v < mv) v = mv;
        }
        if (maxWidth !== null) {
          const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxWidth - borderW - padW) : maxWidth;
          if (v > mv) v = mv;
        }
        return v;
      };
      width = applyMM(width);
    }

    box.contentW = width;
    box.width = width + padW + borderW;
    this.applyRadiiTo(box);

    // Centro con márgenes auto
    if (!opts?.knownWidth) {
      const outer = box.width + margins.left + margins.right;
      if (margins.leftAuto && margins.rightAuto && outer < containerW) {
        const extra = containerW - outer;
        box.marginLeft = extra / 2;
        box.marginRight = extra / 2;
        box.marginLeftAuto = false;
        box.marginRightAuto = false;
      }
    }
    // absX es el inicio del bloque contenedor. El borde de un bloque empieza
    // después de su margen izquierdo; los hijos se colocan desde ese borde.
    // Los elementos absolutos ya reciben su coordenada de borde resuelta.
    box.x = absX + (opts?.xIncludesMargin ? 0 : box.marginLeft);

    // Contenido
    const contentX = box.x + box.paddingLeft + box.borders[3].width;
    // El flujo de bloques ya convierte los márgenes verticales colapsados en
    // la posición absY del borde. No volver a sumarlos al origen del contenido.
    const contentY = absY + (opts?.marginTopApplied ? 0 : box.marginTop) + box.paddingTop + box.borders[0].width;
    const innerW = width;
    const heightRaw = cs.get('height');
    let explicitH = this.resolveLen(cs, heightRaw, undefined, cb.height ?? undefined, 'y');
    const writingMode = cs.get('writing-mode') || 'horizontal-tb';
    const hasVerticalWriting = /^(?:vertical|sideways)-(?:rl|lr)$/.test(writingMode);
    if (heightRaw === 'auto' && blockJustifyShrinksAuto && parentVertical && hasVerticalWriting && cb.height !== null) {
      const maximum = this.measureVerticalInlineContentHeight(el, cs, containerW, false, cb.boxModelPercentageBasis);
      const available = Math.max(0, cb.height - margins.top - margins.bottom);
      const usedBorderHeight = maximum <= available ? maximum : Math.max(available,
        this.measureVerticalInlineContentHeight(el, cs, containerW, true, cb.boxModelPercentageBasis));
      explicitH = cs.boxSizing === 'border-box' ? usedBorderHeight : Math.max(0, usedBorderHeight - padH - borderH);
    }
    const minHeight = this.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
    const maxHeight = this.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');
    const height0 = explicitH !== null
      ? (cs.boxSizing === 'border-box' ? Math.max(0, explicitH - padH - borderH) : explicitH)
      : null;

    const flow = this.flowItemsOf(el);
    const verticalInlineFlow = hasVerticalWriting && !flow.seq.some(item => item.kind === 'block');
    const verticalInlineExtent = height0 ?? Math.max(0,
      (cb.availableHeight ?? cb.height ?? this.viewport.height) - padH - borderH);
    const multiColumns = verticalInlineFlow ? null : this.multiColumnGeometry(cs, innerW, height0);
    const flowWidth = multiColumns?.columnWidth ?? (verticalInlineFlow ? verticalInlineExtent : innerW);
    const formattingContextRoot = opts?.isFormattingContextRoot || cs.display === 'flow-root' ||
      containerType !== 'normal' || cs.hasContainment('layout') || cs.hasContainment('paint') || !!multiColumns;
    // Floats belong to a block formatting context, not to the immediate
    // parent box. Normal block descendants share the same absolute-coordinate
    // exclusion list so a float remains active across sibling block boxes.
    // Roots that establish a new BFC get an isolated list; their floats cannot
    // escape to following outer siblings.
    const startsFloatContext = formattingContextRoot ||
      physicalInlineSide(cs, cs.get('float')) === 'left' || physicalInlineSide(cs, cs.get('float')) === 'right' ||
      cs.position === 'absolute' || cs.position === 'fixed' || overflowEstablishesFormattingContext(cs) ||
      cs.display === 'inline-block' || cs.display === 'table-cell' || cs.display === 'table-caption';
    const blockFloats = startsFloatContext ? [] : (cb.floats ?? []);
    // Registrar hijos absolutos para la segunda fase
    if (flow.absolute.length > 0) {
      // Sella la versión de layout: la limpieza de la pasada siguiente solo
      // toca los elementos que realmente registraron absolutos (antes se
      // recorría el documento completo para limpiarlos).
      (el as any)._absChildren = flow.absolute;
      (el as any)._absLayoutVersion = this.layoutVersion;
      this.absOwners.push(el);
    }

    let contentH: number;
    // altura definida PROPIA (para porcentajes de los hijos): solo si height explícita
    const ownDefiniteHeight = explicitH !== null ? height0 : null;
    void height0;
    if (flow.seq.some(s => s.kind === 'block')) {
      contentH = this.layoutBlockChildrenFull(box, el, flow, {
        x: contentX, y: contentY, width: flowWidth, columnContentWidth: innerW, cbHeight: ownDefiniteHeight,
        cb: { ...cb, availableHeight: hasVerticalWriting ? verticalInlineExtent : undefined, floats: blockFloats },
        isFormattingContextRoot: formattingContextRoot,
        collapsedTopMarginHandled: opts?.collapsedTopMarginHandled,
      });
    } else if (flow.inlineRun.length > 0 || flow.seq.some(s => s.kind === 'inlinerun' && s.run.length > 0)) {
      contentH = this.layoutInlineRun(box, el, cs, flow.inlineRun, {
        x: contentX, y: contentY, width: flowWidth, blockWidth: verticalInlineFlow ? innerW : undefined,
        cbHeight: ownDefiniteHeight, cb: { ...cb, floats: blockFloats },
        lineRegion: verticalInlineFlow ? undefined : this.floatLineRegion(blockFloats, contentX, contentY, flowWidth,
          cs.lineHeight ?? fontMetrics(this.fontStyleOf(cs), this.textBackend).lineHeight),
      });
    } else {
      contentH = 0;
    }
    if (verticalInlineFlow) {
      // In a vertical inline flow, line wrapping uses the physical height as
      // the inline axis. The generated column count controls horizontal
      // overflow; the block keeps its used physical inline-size.
      contentH = verticalInlineExtent;
    }
    if (multiColumns) {
      contentH = this.distributeMultiColumnContent(box, contentX, contentY, innerW,
        multiColumns, contentH, height0, cs.get('column-fill'));
    }
    // controles de formulario sin altura explícita: una línea de texto
    if (explicitH === null && (el.tagName === 'input' || el.tagName === 'select')) {
      const fm = fontMetrics(this.fontStyleOf(cs), this.textBackend);
      contentH = Math.max(contentH, fm.lineHeight);
    }
    // Un textarea vacío no tiene hijos DOM que le den altura. Su altura
    // intrínseca sigue el atributo rows y la métrica normal de su propia fuente.
    if (explicitH === null && el.tagName === 'textarea') {
      const rawRows = parseInt(el.getAttribute('rows') ?? '2', 10);
      const rows = Number.isFinite(rawRows) ? Math.max(1, rawRows) : 2;
      contentH = Math.max(contentH, rows * fontMetrics(this.fontStyleOf(cs), this.textBackend).lineHeight);
    }

    // Los márgenes inferiores pueden colapsar a través de bloques anidados
    // hasta el borde de un item flex/grid. El item raíz del BFC debe contener
    // ese margen aunque su hijo inmediato (p. ej. ul) tenga margin-bottom:0.
    if (explicitH === null && formattingContextRoot) {
      contentH = Math.max(contentH, this.measureFormattingContextExtent(box));
    }

    const preferredRatio = preferredAspectRatio(el, cs);
    let height: number;
    if (explicitH !== null) {
      height = cs.boxSizing === 'border-box' ? Math.max(0, explicitH - padH - borderH) : explicitH;
    } else if (preferredRatio !== null) {
      const ratioWidth = cs.boxSizing === 'border-box' ? width + padW + borderW : width;
      const ratioHeight = ratioWidth / preferredRatio;
      height = cs.boxSizing === 'border-box' ? Math.max(0, ratioHeight - padH - borderH) : ratioHeight;
    } else if (el.tagName === 'audio') {
      height = 54;
    } else if (el.tagName === 'img' && width > 0) {
      height = 0;
    } else {
      height = contentH;
    }
    if (minHeight !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, minHeight - padH - borderH) : minHeight;
      if (height < mv) height = mv;
    }
    if (maxHeight !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxHeight - padH - borderH) : maxHeight;
      if (height > mv) height = mv;
    }
    box.contentH = height;
    box.height = height + padH + borderH;
    box.resolveTransform();
    // radios en % ya pueden resolverse contra el tamaño final
    this.applyRadiiTo(box);

    // Overflow / scroll
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const extentW = this.measureOverflowExtent(box, 'x');
      const extentH = this.measureOverflowExtent(box, 'y');
      const hasVScroll = extentH > height + 1 && (cs.overflowY === 'auto' || cs.overflowY === 'scroll');
      const hasHScroll = extentW > width + 1 && (cs.overflowX === 'auto' || cs.overflowX === 'scroll');
      box.scroll = {
        x: (el as any)._scrollX ?? 0,
        y: (el as any)._scrollY ?? 0,
        contentW: extentW,
        contentH: extentH,
        enabledX: cs.overflowX === 'scroll' || hasHScroll,
        enabledY: cs.overflowY === 'scroll' || hasVScroll,
      };
    }

    this.applyRelativeOffset(box, cs, cb);
    if (cs.position === 'sticky') {
      const left = this.resolveLen(cs, cs.get('left'), this.viewport.width, undefined, 'x');
      const right = this.resolveLen(cs, cs.get('right'), this.viewport.width, undefined, 'x');
      const rtlBothSides = left !== null && right !== null && cs.get('direction') === 'rtl';
      const top = this.resolveLen(cs, cs.get('top'), undefined, this.viewport.height, 'y');
      const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, this.viewport.height, 'y');
      box.sticky = {
        flowX: box.x, flowY: box.y,
        left: rtlBothSides ? undefined : left ?? undefined,
        right: left !== null && right !== null && !rtlBothSides ? undefined : right ?? undefined,
        top: top ?? undefined, bottom: bottom ?? undefined,
        appliedY: 0, appliedX: 0,
        parentBox: cb.box ?? undefined,
      };
    }

    return box;
  }

  isShrinkToFit(el: Element, cs: ComputedStyle): boolean {
    const tag = el.tagName;
    if (physicalInlineSide(cs, cs.get('float')) === 'left' || physicalInlineSide(cs, cs.get('float')) === 'right') return true;
    if (tag === 'button' || tag === 'select' || tag === 'svg') return true;
    // Inputs of every type are replaced controls. Checkboxes and radio buttons
    // have a compact intrinsic size; treating an auto-width radio as a block
    // expanded it to the full line and inflated the surrounding label.
    if (tag === 'input') return true;
    if (tag === 'img' || tag === 'canvas' || tag === 'video' || tag === 'audio' || tag === 'textarea') return true;
    return false;
  }

  private applyRelativeOffset(box: Box, cs: ComputedStyle, cb: ContainingBlock) {
    if (cs.position !== 'relative') return;
    const top = this.resolveLen(cs, cs.get('top'), undefined, cb.height ?? undefined, 'y');
    const left = this.resolveLen(cs, cs.get('left'), cb.width, undefined, 'x');
    const right = this.resolveLen(cs, cs.get('right'), cb.width, undefined, 'x');
    const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, cb.height ?? undefined, 'y');
    let dx = 0, dy = 0;
    if (left !== null) dx = left;
    else if (right !== null) dx = -right;
    if (top !== null) dy = top;
    else if (bottom !== null) dy = -bottom;
    if (dx !== 0 || dy !== 0) this.shiftBox(box, dx, dy);
  }

  private initializeStickyBox(box: Box, cs: ComputedStyle, cb: ContainingBlock) {
    const left = this.resolveLen(cs, cs.get('left'), this.viewport.width, undefined, 'x');
    const right = this.resolveLen(cs, cs.get('right'), this.viewport.width, undefined, 'x');
    const rtlBothSides = left !== null && right !== null && cs.get('direction') === 'rtl';
    const top = this.resolveLen(cs, cs.get('top'), undefined, this.viewport.height, 'y');
    const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, this.viewport.height, 'y');
    box.sticky = {
      flowX: box.x, flowY: box.y,
      left: rtlBothSides ? undefined : left ?? undefined,
      right: left !== null && right !== null && !rtlBothSides ? undefined : right ?? undefined,
      top: top ?? undefined, bottom: bottom ?? undefined,
      appliedY: 0, appliedX: 0,
      parentBox: cb.box ?? undefined,
    };
  }

  shiftBox(box: Box, dx: number, dy: number) {
    box.x += dx;
    box.y += dy;
    if (box.multiColumnFragments) {
      for (const fragment of box.multiColumnFragments) { fragment.x += dx; fragment.y += dy; }
    }
    for (const f of box.fragments) {
      f.x += dx; f.y += dy;
      if (f.inlineDecoration) {
        f.inlineDecoration.x += dx;
        f.inlineDecoration.y += dy;
      }
    }
    for (const li of box.lineInfos) { li.x += dx; li.y += dy; li.baseline += dy; }
    for (const line of box.lines) {
      for (const item of line.items) {
        item.x += dx; item.y += dy;
      }
    }
    if (box.listMarker) { box.listMarker.x += dx; box.listMarker.y += dy; }
    if (box.sticky) { box.sticky.flowX += dx; box.sticky.flowY += dy; }
    for (const child of box.children) this.shiftBox(child, dx, dy);
  }

  // -----------------------------------------------------------------------
  // Clasificación de hijos de flujo
  // -----------------------------------------------------------------------
  isInlineLevel(display: string): boolean {
    return display === 'inline' || this.isAtomic(display);
  }
  isAtomic(display: string): boolean {
    return display === 'inline-block' || display === 'inline-flex' || display === 'inline-grid';
  }
  isReplaced(el: Element): boolean {
    return ['img', 'canvas', 'video', 'audio', 'svg', 'button', 'select', 'textarea', 'input'].includes(el.tagName);
  }

  flowItemsOf(el: Element): FlowItems {
    // caché por pasada de layout: el DOM no cambia durante un layoutDocument;
    // los elementos inline anidados se re-preguntan varias veces (probes de
    // intrínsecos + buildItems) y este walk es la parte dominante del walk.
    const cached = this.flowItemsCache.get(el);
    if (cached) return cached;
    const items: FlowItems = {
      seq: [], inlineRun: [], blocks: [], absolute: [], hasBlocks: false,
    };
    type StreamEntry = { el?: Element; textNode?: Text; textStyle?: ComputedStyle; pseudo?: string };
    const stream: StreamEntry[] = [];
    for (const child of this.formattingChildren(el)) {
      if (child.element) stream.push({ el: child.element });
      else if (child.textNode) stream.push({ textNode: child.textNode, textStyle: child.style });
    }

    let inlineBuffer: FlowInlineItem[] = [];
    let cursorX = 0;
    let cursorY = 0;

    const flushInline = (trimTrailingWhitespace = false) => {
      if (trimTrailingWhitespace) {
        while (inlineBuffer.length > 0) {
          const last = inlineBuffer[inlineBuffer.length - 1];
          const trailingText = last.itemType === 'text' ? (last.node as Text).data : '';
          if (last.itemType !== 'text' || /[^\t\n\r]/.test(trailingText) ||
              last.style.get('white-space-collapse') !== 'collapse' || /\n/.test(trailingText)) break;
          inlineBuffer.pop();
        }
      }
      if (inlineBuffer.length > 0) {
        items.seq.push({ kind: 'inlinerun', run: inlineBuffer });
        items.inlineRun = items.inlineRun.concat(inlineBuffer);
        inlineBuffer = [];
        cursorY += 20; // estimación de una línea para static pos
      }
    };

    for (const entry of stream) {
      const childEl = entry.el;
      if (childEl) {
        const style = childEl._computedStyle as ComputedStyle | undefined;
        if (!style) continue;
        if (style.display === 'none') continue;
        if (style.position === 'absolute' || style.position === 'fixed') {
          // Un elemento fuera de flujo no hace que el espacio colapsable que
          // lo precede empiece una línea nueva (p. ej. el panel absoluto tras
          // el botón de un menú dentro de un <li>).
          flushInline(true);
          items.absolute.push({ element: childEl, style, staticX: cursorX, staticY: cursorY });
          continue;
        }
        if (this.isInlineLevel(style.display)) {
          const itemType: FlowInlineItem['itemType'] =
            childEl.tagName === 'br' ? 'break' :
            (this.isAtomic(style.display) || this.isReplaced(childEl)) ? 'atomic' : 'element';
          inlineBuffer.push({ node: childEl, style, itemType });
          cursorX += this.estimateInlineAdvance(childEl, style);
          continue;
        }
        flushInline(true);
        items.hasBlocks = true;
        items.blocks.push({ element: childEl, style });
        items.seq.push({ kind: 'block', element: childEl, style });
        continue;
      }
      // Texto
      const textNode = entry.textNode!;
      const text = textNode.data;
      const parentStyle = entry.textStyle ?? el._computedStyle as ComputedStyle;
      if (isWhiteSpaceOnlyText(text, parentStyle.get('white-space-collapse'))) {
        if (inlineBuffer.length > 0) {
          inlineBuffer.push({ node: textNode, style: parentStyle, itemType: 'text' });
        }
        continue;
      }
      inlineBuffer.push({ node: textNode, style: parentStyle, itemType: 'text' });
      cursorX += measureText(applyTextTransform(text, parentStyle.textTransform), this.fontStyleOf(parentStyle), false, this.textBackend);
    }
    flushInline(true);
    this.flowItemsCache.set(el, items);
    return items;
  }

  private estimateInlineAdvance(el: Element, style: ComputedStyle): number {
    if (this.isAtomic(style.display) || this.isReplaced(el)) {
      return this.measureIntrinsicWidth(el);
    }
    return 0;
  }

  // -----------------------------------------------------------------------
  // Flujo de bloques con colapso de márgenes y contenido mixto
  // -----------------------------------------------------------------------
  private widestFloatFreeBand(floats: FloatExclusion[], x: number, width: number, y: number): { x: number; width: number } {
    const right = x + width;
    const blocked = floats
      .filter(float => y >= float.y - 0.01 && y < float.y + float.height - 0.01)
      .map(float => ({ left: Math.max(x, float.x), right: Math.min(right, float.x + float.width) }))
      .filter(interval => interval.right > interval.left + 0.01)
      .sort((a, b) => a.left - b.left || a.right - b.right);
    const bands: Array<{ x: number; width: number }> = [];
    let cursor = x;
    for (const interval of blocked) {
      if (interval.left > cursor + 0.01) bands.push({ x: cursor, width: interval.left - cursor });
      cursor = Math.max(cursor, interval.right);
    }
    if (cursor < right - 0.01) bands.push({ x: cursor, width: right - cursor });
    if (bands.length === 0 && blocked.length === 0) bands.push({ x, width });
    return bands.sort((a, b) => b.width - a.width || a.x - b.x)[0] ?? { x, width: 0 };
  }

  private layoutBlockChildrenFull(box: Box, el: Element, flow: FlowItems, geom: {
    x: number; y: number; width: number; columnContentWidth?: number; cbHeight: number | null; cb: ContainingBlock;
    isFormattingContextRoot?: boolean;
    collapsedTopMarginHandled?: boolean;
  }): number {
    const parentCs = el._computedStyle as ComputedStyle;
    const pt = this.resolveLen(parentCs, parentCs.get('padding-top'), geom.width, undefined, 'x') ?? 0;
    const bt = box.borders[0].width;
    const establishesBarrier = pt > 0 || bt > 0 || overflowEstablishesFormattingContext(parentCs) || parentCs.containerType !== 'normal' ||
      parentCs.hasContainment('layout') ||
      parentCs.position === 'absolute' || parentCs.position === 'fixed' ||
      box.display.includes('flex') || box.display.includes('grid') || box.display === 'table-cell' ||
      box.display === 'inline-block' || box.isAtomicInline || !!geom.isFormattingContextRoot;

    let cursorY = geom.y;
    const floatRects: FloatExclusion[] = [];
    const floatExclusions = geom.cb.floats ?? [];
    let floatBottom = geom.y;
    // Si la cadena de márgenes iniciales se aplicó al colocar este bloque,
    // el primer descendiente ya no debe sumar el margen por segunda vez.

    for (let seqIndex = 0; seqIndex < flow.seq.length; seqIndex++) {
      const seqItem = flow.seq[seqIndex];
      if (seqItem.kind === 'block') {
        const child = seqItem;
        const cs = child.style;
        const childWidth = geom.columnContentWidth !== undefined && cs.get('column-span') === 'all'
          ? geom.columnContentWidth : geom.width;
        const topMargin = this.collapsedTopMargin(child.element, childWidth);
        const marginTop = topMargin.value;
        const mbRaw = cs.get('margin-bottom');
        const marginBottom = mbRaw === 'auto' ? 0 : (this.resolveLen(cs, mbRaw, childWidth, undefined, 'x') ?? 0);
        const floatSide = physicalInlineSide(cs, cs.get('float'));
        if (floatSide === 'left' || floatSide === 'right') {
          // Floats leave the block cursor in place and reduce the inline band
          // for following content until their margin box ends.
          // A float's margins do not collapse with the preceding block. This
          // also preserves the pending margin when an empty inline run between
          // the block and float creates no line box.
          let floatY = cursorY + ((box as any)._pendingMarginBottom ?? 0) + marginTop;
          const allFloats = floatExclusions;
          let bandLeft = geom.x, bandRight = geom.x + geom.width;
          let availableW = geom.width;
          let childBox: Box | null = null;
          // A later float must fit a contiguous band that obeys the CSS 2
          // placement rules. Same-side floats advance away from their side's
          // edge (a later right float goes left of earlier right floats); an
          // opposite-side float bounds the other edge. Summing widths treats
          // displaced floats as edge-contiguous and can place a new float on
          // top of an existing one.
          for (let attempt = 0; attempt < 256; attempt++) {
            const overlaps = allFloats.filter(f =>
              floatY >= f.y - 0.01 && floatY < f.y + f.height - 0.01,
            );
            bandLeft = geom.x;
            bandRight = geom.x + geom.width;
            for (const float of overlaps) {
              if (floatSide === 'right') {
                if (float.side === 'right') bandRight = Math.min(bandRight, float.x);
                else bandLeft = Math.max(bandLeft, float.x + float.width);
              } else {
                if (float.side === 'left') bandLeft = Math.max(bandLeft, float.x + float.width);
                else bandRight = Math.min(bandRight, float.x);
              }
            }
            availableW = Math.max(0, bandRight - bandLeft);
            if (availableW <= 0.01 && overlaps.length) {
              const nextBottom = Math.min(...overlaps.map(f => f.y + f.height).filter(bottom => bottom > floatY + 0.01));
              if (Number.isFinite(nextBottom)) { floatY = nextBottom; continue; }
            }
            const floatCb: ContainingBlock = {
              ...geom.cb, width: availableW, height: geom.cbHeight,
              x: bandLeft, y: floatY, box,
              floats: allFloats,
            };
            childBox = this.layoutElement(child.element, cs, floatCb, floatCb.x, floatY, {
              marginTopApplied: true,
              collapsedTopMarginHandled: topMargin.nested,
            });
            if (overlaps.length && childBox.marginBoxW > availableW + 0.01) {
              const nextBottom = Math.min(...overlaps.map(f => f.y + f.height).filter(bottom => bottom > floatY + 0.01));
              if (Number.isFinite(nextBottom)) { floatY = nextBottom; childBox = null; continue; }
            }
            break;
          }
          if (!childBox) {
            bandLeft = geom.x;
            bandRight = geom.x + geom.width;
            const floatCb: ContainingBlock = {
              ...geom.cb, width: geom.width, height: geom.cbHeight,
              x: geom.x, y: floatY, box, floats: allFloats,
            };
            childBox = this.layoutElement(child.element, cs, floatCb, floatCb.x, floatY, {
              marginTopApplied: true,
              collapsedTopMarginHandled: topMargin.nested,
            });
          }
          const targetX = floatSide === 'left'
            ? bandLeft + childBox.marginLeft
            : bandRight - childBox.marginRight - childBox.width;
          this.shiftBox(childBox, targetX - childBox.x, 0);
          (child.element as any)._primaryBox = childBox;
          box.children.push(childBox);
          const floatRect: FloatExclusion = {
            x: childBox.x - childBox.marginLeft,
            y: childBox.y - childBox.marginTop,
            width: childBox.marginBoxW,
            height: childBox.marginBoxH,
            side: floatSide,
          };
          floatExclusions.push(floatRect);
          const shapeOutside = cs.get('shape-outside');
          if (shapeOutside && shapeOutside !== 'none') {
            const shapeMargin = Math.max(0, this.resolveLen(cs, cs.get('shape-margin'), geom.width, geom.cbHeight ?? undefined, 'x') ?? 0);
            const imageMatch = shapeOutside.trim().match(/^url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|((?:\\.|[^)])*))\s*\)(?:\s+(margin|border|padding|content)-box)?$/i);
            const gradientMatch = shapeOutside.trim().match(/^((?:image|(?:repeating-)?(?:linear|radial|conic)-gradient)\([\s\S]*\))(?:\s+(margin|border|padding|content)-box)?$/i);
            const imageSetMatch = shapeOutside.trim().match(/^((?:-webkit-)?image-set\([\s\S]*\))(?:\s+(margin|border|padding|content)-box)?$/i);
            const crossFadeMatch = shapeOutside.trim().match(/^((-webkit-)?cross-fade\([\s\S]*\))(?:\s+(margin|border|padding|content)-box)?$/i);
            let shapeBoundsAtY: ReturnType<typeof createBasicShapeLineBounds> = null;
            const gradientImage = gradientMatch ? parseGradient(gradientMatch[1], cs.color, cs.get('color-scheme'), 'shape-outside') : null;
            const imageSetCandidates = imageSetMatch ? parseImageSet(imageSetMatch[1]) : null;
            const crossFadeInputs = crossFadeMatch ? parseBorderImageCrossFade(crossFadeMatch[1]) : null;
            if (gradientMatch && gradientImage) {
              const threshold = Number.parseFloat(cs.get('shape-image-threshold')) || 0;
              shapeBoundsAtY = createGradientShapeLineBounds(childBox, gradientImage, gradientMatch[1], threshold, shapeMargin,
                `${gradientMatch[2]?.toLowerCase() ?? 'margin'}-box`);
            } else if (imageSetMatch && imageSetCandidates) {
              const resources = (this as any).engine?.resources;
              const resourceBases = (cs as any)._resourceBases as Map<string, string | null> | undefined;
              const sourceBase = resourceBases?.has('shape-outside')
                ? resourceBases.get('shape-outside') || (this as any).engine?.baseUrl || '/'
                : (this as any).engine?.baseUrl || '/';
              const threshold = Number.parseFloat(cs.get('shape-image-threshold')) || 0;
              const geometryBox = `${imageSetMatch[2]?.toLowerCase() ?? 'margin'}-box`;
              for (const candidate of orderImageSetImages(imageSetCandidates, window.devicePixelRatio || 1)) {
                if (candidate.kind === 'gradient') {
                  shapeBoundsAtY = createGradientShapeLineBounds(childBox, candidate.gradient, candidate.source,
                    threshold, shapeMargin, geometryBox);
                  if (shapeBoundsAtY) break;
                  continue;
                }
                const absoluteUrl = resources?.resolveUrl?.(candidate.url, sourceBase) ?? candidate.url;
                const image = resources?.getCachedImage?.(absoluteUrl) ?? null;
                if (image) {
                  shapeBoundsAtY = createImageShapeLineBounds(childBox, image, threshold, shapeMargin, geometryBox);
                  if (shapeBoundsAtY) break;
                } else requestShapeImage(resources, child.element, absoluteUrl);
              }
            } else if (crossFadeMatch && crossFadeInputs) {
              const resources = (this as any).engine?.resources;
              const resourceBases = (cs as any)._resourceBases as Map<string, string | null> | undefined;
              const sourceBase = resourceBases?.has('shape-outside')
                ? resourceBases.get('shape-outside') || (this as any).engine?.baseUrl || '/'
                : (this as any).engine?.baseUrl || '/';
              const sources: CrossFadeShapeSource[] = [];
              let unresolved = false;
              const resolveUrlImage = (url: string, weight: number) => {
                const absoluteUrl = resources?.resolveUrl?.(url, sourceBase) ?? url;
                const image = resources?.getCachedImage?.(absoluteUrl) ?? null;
                if (image) sources.push({ kind: 'image', image, weight });
                else {
                  unresolved = true;
                  requestShapeImage(resources, child.element, absoluteUrl);
                }
              };
              for (const input of crossFadeInputs) {
                if (input.image.kind === 'gradient') {
                  sources.push({ kind: 'gradient', gradient: input.image.gradient, weight: input.weight });
                } else if (input.image.kind === 'url') {
                  resolveUrlImage(input.image.url, input.weight);
                } else {
                  let found = false, pendingUrl: string | null = null;
                  for (const candidate of orderImageSetImages(input.image.candidates, window.devicePixelRatio || 1)) {
                    if (candidate.kind === 'gradient') {
                      sources.push({ kind: 'gradient', gradient: candidate.gradient, weight: input.weight });
                      found = true; break;
                    }
                    const absoluteUrl = resources?.resolveUrl?.(candidate.url, sourceBase) ?? candidate.url;
                    const image = resources?.getCachedImage?.(absoluteUrl) ?? null;
                    if (image) { sources.push({ kind: 'image', image, weight: input.weight }); found = true; break; }
                    pendingUrl ??= absoluteUrl;
                  }
                  if (!found) {
                    unresolved = true;
                    if (pendingUrl) requestShapeImage(resources, child.element, pendingUrl);
                  }
                }
              }
              if (!unresolved) {
                const threshold = Number.parseFloat(cs.get('shape-image-threshold')) || 0;
                shapeBoundsAtY = createCrossFadeShapeLineBounds(childBox, sources, crossFadeMatch[1], threshold, shapeMargin,
                  `${crossFadeMatch[3]?.toLowerCase() ?? 'margin'}-box`);
              }
            } else if (imageMatch) {
              const rawUrl = (imageMatch[1] ?? imageMatch[2] ?? imageMatch[3] ?? '').trim();
              const url = rawUrl.replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[\t\n\f\r ])?|\\([\s\S])/g,
                (_match, hex: string | undefined, escaped: string | undefined) => {
                  if (!hex) return escaped ?? '';
                  const point = Number.parseInt(hex, 16);
                  return point === 0 || point > 0x10ffff || point >= 0xd800 && point <= 0xdfff
                    ? '\ufffd' : String.fromCodePoint(point);
                });
              const resources = (this as any).engine?.resources;
              const resourceBases = (cs as any)._resourceBases as Map<string, string | null> | undefined;
              const sourceBase = resourceBases?.has('shape-outside')
                ? resourceBases.get('shape-outside') || (this as any).engine?.baseUrl || '/'
                : (this as any).engine?.baseUrl || '/';
              const absoluteUrl = resources?.resolveUrl?.(url, sourceBase) ?? url;
              const image = resources?.getCachedImage?.(absoluteUrl) ?? null;
              if (image) {
                const threshold = Number.parseFloat(cs.get('shape-image-threshold')) || 0;
                shapeBoundsAtY = createImageShapeLineBounds(childBox, image, threshold, shapeMargin,
                  `${imageMatch[4]?.toLowerCase() ?? 'margin'}-box`);
              } else requestShapeImage(resources, child.element, absoluteUrl);
            } else if (/^(?:inset|circle|ellipse|polygon|path|shape|rect|xywh)\(/i.test(shapeOutside) ||
                /^(?:margin|border|padding|content)-box$/i.test(shapeOutside)) {
              shapeBoundsAtY = createBasicShapeLineBounds(childBox, shapeOutside, shapeMargin);
            }
            if (shapeBoundsAtY) floatRect.shapeBoundsAtY = shapeBoundsAtY;
          }
          floatRects.push(floatRect);
          floatBottom = Math.max(floatBottom, floatRect.y + floatRect.height);
          continue;
        }
        const childIsAtomicLike = cs.display === 'inline-block' || cs.display.includes('flex') ||
          cs.display.includes('grid') || cs.display === 'table' || this.hasBorderOrPaddingTop(cs);

        const cursorBeforeChild = cursorY;
        const storedMarginParts = (box as any)._pendingMarginCollapseParts as number[] | undefined;
        const isFirstInFlowBlock = cursorBeforeChild === geom.y && !storedMarginParts;
        const priorMarginParts = storedMarginParts ?? (isFirstInFlowBlock
          ? [] : [(box as any)._pendingMarginBottom ?? 0]);
        let childY: number;
        let marginTopApplied = false;
        if (isFirstInFlowBlock) {
          // primer hijo
          if (!establishesBarrier && geom.collapsedTopMarginHandled) {
            // El margen propio y el del primer descendiente ya se colapsaron
            // con el margen superior de este bloque en su padre.
            childY = cursorY;
            marginTopApplied = true;
          } else if (establishesBarrier || childIsAtomicLike || el.tagName === 'html') {
            // El elemento raíz no tiene un padre que pueda absorber el margen
            // inicial del body; aplicamos aquí la cadena completa del borde.
            childY = cursorY + marginTop;
            marginTopApplied = true;
          } else {
            // Conserva el escape para bloques sin cadena colapsada calculada.
            childY = cursorY;
          }
        } else {
          // margen previo pendiente (colapso entre hermanos)
          childY = cursorY + collapseMarginSet([...priorMarginParts, ...topMargin.parts]);
          marginTopApplied = true;
        }

        const clearSide = physicalInlineSide(cs, cs.get('clear'));
        if (clearSide === 'left' || clearSide === 'right' || clearSide === 'both') {
          const floatsToClear = floatExclusions
            .filter(f => clearSide === 'both' || f.side === clearSide);
          const floatBottom = floatsToClear.reduce((bottom, f) => Math.max(bottom, f.y + f.height), -Infinity);
          if (Number.isFinite(floatBottom) && childY < floatBottom) {
            // The clear edge is the float's margin edge. Clearance may consume
            // the block's collapsed top margin, so do not add that margin again
            // when layoutBlock computes the content origin.
            childY = floatBottom;
            marginTopApplied = true;
          }
        }

        const parentWritingMode = parentCs.get('writing-mode') || 'horizontal-tb';
        const childWritingMode = cs.get('writing-mode') || 'horizontal-tb';
        const horizontalFlow = !/^(?:vertical|sideways)-/.test(parentWritingMode) &&
          !/^(?:vertical|sideways)-/.test(childWritingMode);
        const isFloatAvoidingBfc = horizontalFlow && (
          cs.display === 'flow-root' || overflowEstablishesFormattingContext(cs) ||
          cs.containerType !== 'normal' || cs.hasContainment('layout') || cs.hasContainment('paint') ||
          cs.get('column-count') !== 'auto' || cs.get('column-width') !== 'auto'
        );
        const percentageBasis = geom.cb.boxModelPercentageBasis ?? childWidth;
        let childBox: Box | null = null;
        let childPlacementX = geom.x;
        let childPlacementWidth = childWidth;
        if (isFloatAvoidingBfc && floatExclusions.length > 0) {
          const originalChildY = childY;
          let placementY = childY;
          let placed = false;
          for (let attempt = 0; attempt < 256; attempt++) {
            const activeFloats = floatExclusions.filter(float =>
              placementY >= float.y - 0.01 && placementY < float.y + float.height - 0.01,
            );
            const band = this.widestFloatFreeBand(activeFloats, geom.x, childWidth, placementY);
            if (band.width > 0.01) {
              const bfcCb: ContainingBlock = {
                ...geom.cb, width: band.width, height: geom.cbHeight,
                x: band.x, y: placementY, box, floats: floatExclusions,
                boxModelPercentageBasis: percentageBasis,
              };
              const candidate = this.layoutElement(child.element, cs, bfcCb, band.x, placementY, {
                marginTopApplied: placementY !== originalChildY || marginTopApplied,
                collapsedTopMarginHandled: (placementY !== originalChildY || marginTopApplied) && topMargin.nested,
                widthPercentageBasis: percentageBasis,
              });
              const overlappingFloats = floatExclusions.filter(float =>
                candidate.x - candidate.marginLeft < float.x + float.width - 0.01 &&
                candidate.x + candidate.width + candidate.marginRight > float.x + 0.01 &&
                candidate.y - candidate.marginTop < float.y + float.height - 0.01 &&
                candidate.y + candidate.height + candidate.marginBottom > float.y + 0.01,
              );
              if (candidate.marginBoxW <= band.width + 0.01 && overlappingFloats.length === 0) {
                childBox = candidate;
                childPlacementX = band.x;
                childPlacementWidth = band.width;
                childY = placementY;
                marginTopApplied = placementY !== originalChildY || marginTopApplied;
                placed = true;
                break;
              }
            }
            const nextBottom = (activeFloats.length > 0 ? activeFloats : floatExclusions)
              .map(float => float.y + float.height)
              .filter(bottom => bottom > placementY + 0.01)
              .reduce((next, bottom) => Math.min(next, bottom), Infinity);
            if (Number.isFinite(nextBottom)) {
              placementY = nextBottom;
              continue;
            }
            break;
          }
          if (!placed) {
            const fullCb: ContainingBlock = {
              ...geom.cb, width: childWidth, height: geom.cbHeight,
              x: geom.x, y: placementY, box, floats: floatExclusions,
              boxModelPercentageBasis: percentageBasis,
            };
            childY = placementY;
            marginTopApplied = placementY !== originalChildY || marginTopApplied;
            childBox = this.layoutElement(child.element, cs, fullCb, geom.x, childY, {
              marginTopApplied,
              collapsedTopMarginHandled: marginTopApplied && topMargin.nested,
              widthPercentageBasis: percentageBasis,
            });
            childPlacementWidth = childWidth;
          }
        } else {
          childBox = this.layoutElement(child.element, cs, {
            width: childWidth, height: geom.cbHeight, availableHeight: geom.cb.availableHeight,
            x: geom.x, y: childY, box: box, isInitial: false,
            floats: floatExclusions,
          }, geom.x, childY, {
            marginTopApplied,
            collapsedTopMarginHandled: marginTopApplied && topMargin.nested,
          });
        }
        if (!childBox) {
          childBox = this.layoutElement(child.element, cs, {
            width: childWidth, height: geom.cbHeight, availableHeight: geom.cb.availableHeight,
            x: geom.x, y: childY, box, isInitial: false, floats: floatExclusions,
          }, geom.x, childY, {
            marginTopApplied,
            collapsedTopMarginHandled: marginTopApplied && topMargin.nested,
          });
        }
        const { mode: justifyMode, safe } = blockInlineAlignment(cs, parentCs.get('justify-items'));
        const hasAutoInlineMargin = cs.get('margin-left') === 'auto' || cs.get('margin-right') === 'auto';
        if (cs.display === 'block' && !hasAutoInlineMargin && !/^(?:vertical|sideways)-/.test(parentWritingMode) &&
            blockInlinePositions.has(justifyMode)) {
          const freeInline = childPlacementWidth - childBox.marginBoxW;
          const safeOverflow = safe && freeInline < -0.01;
          const parentRtl = parentCs.get('direction') === 'rtl';
          const childWritingMode = cs.get('writing-mode') || 'horizontal-tb';
          const childRtl = cs.get('direction') === 'rtl' && !/^(?:vertical|sideways)-/.test(childWritingMode);
          const physicalAlign = safeOverflow ? (parentRtl ? 'right' : 'left')
            : justifyMode === 'start' ? (parentRtl ? 'right' : 'left')
            : justifyMode === 'end' ? (parentRtl ? 'left' : 'right')
            : justifyMode === 'self-start' ? (childRtl ? 'right' : 'left')
            : justifyMode === 'self-end' ? (childRtl ? 'left' : 'right')
            : justifyMode;
          const inlineOffset = justifyMode === 'center' && !safeOverflow
            ? freeInline / 2
            : physicalAlign === 'right' ? freeInline : 0;
          if (inlineOffset !== 0) this.shiftBox(childBox, inlineOffset, 0);
        }
        // <center>: -webkit-center también centra las CAJAS bloque hijas
        if (parentCs.get('text-align') === '-aurora-center' && childBox.marginBoxW < childPlacementWidth - 1) {
          const dx = (childPlacementWidth - childBox.marginBoxW) / 2;
          if (dx > 0) this.shiftBox(childBox, dx, 0);
        }
        (child.element as any)._primaryBox = childBox;
        box.children.push(childBox);
        // childY ya incluye el margen superior (colapsado con el anterior),
        // así que el cursor avanza solo el border-box; el margen inferior queda
        // pendiente para colapsar con el próximo hermano.
        const escapedMarginParts = (childBox as any)._escapedMarginParts as number[] | undefined;
        const escapedMarginBottom = (childBox as any)._escapedMarginBottom ?? 0;
        const escapedParts = escapedMarginParts ?? (escapedMarginBottom !== 0 ? [escapedMarginBottom] : []);
        if ((storedMarginParts || cursorBeforeChild !== geom.y) &&
            this.isEmptyCollapsibleBlock(childBox, cs, childWidth)) {
          const collapsedParts = [...priorMarginParts, ...topMargin.parts, marginBottom, ...escapedParts];
          (box as any)._pendingMarginCollapseParts = collapsedParts;
          (box as any)._pendingMarginBottom = collapseMarginSet(collapsedParts);
          cursorY = cursorBeforeChild;
        } else {
          cursorY = childY + childBox.height;
          const pendingParts = [marginBottom, ...escapedParts];
          (box as any)._pendingMarginCollapseParts = pendingParts;
          (box as any)._pendingMarginBottom = collapseMarginSet(pendingParts);
        }
      } else {
        // run inline como bloque anónimo
        const run = seqItem.run;
        if (run.length === 0) continue;
        // Un bloque anterior deja su margen inferior pendiente para colapsar
        // con el siguiente bloque. Si lo que sigue es un run inline, ese
        // margen separa el bloque del anonymous block que contiene el texto.
        const pendingBottom = (box as any)._pendingMarginBottom ?? 0;
        const runY = cursorY + pendingBottom;
        const anonBox = new Box(el, el._computedStyle as ComputedStyle);
        anonBox.isAnonymous = true;
        anonBox.x = geom.x;
        anonBox.y = runY;
        anonBox.display = 'block';
        const lineRegion = this.floatLineRegion(floatExclusions, geom.x, runY, geom.width,
          parentCs.lineHeight ?? fontMetrics(this.fontStyleOf(parentCs), this.textBackend).lineHeight);
        const nextBlock = flow.seq[seqIndex + 1];
        const runH = this.layoutInlineRun(anonBox, el, el._computedStyle as ComputedStyle, run, {
          x: geom.x, y: runY, width: geom.width, cbHeight: geom.cbHeight, cb: geom.cb,
          lineRegion,
          suppressInlineReplacedStrut: (el.tagName === 'td' || el.tagName === 'th') &&
            nextBlock?.kind === 'block' &&
            (nextBlock.element.tagName === 'table' || nextBlock.style.display === 'table'),
        });
        // Un inline run without a line or fragment does not interrupt margin
        // collapse between the adjacent blocks.
        if (runH === 0 && anonBox.lines.length === 0 && anonBox.fragments.length === 0 && anonBox.children.length === 0) {
          continue;
        }
        anonBox.contentW = geom.width;
        anonBox.contentH = runH;
        anonBox.width = geom.width;
        anonBox.height = runH;
        cursorY = runY + runH;
        (box as any)._pendingMarginBottom = 0;
        (box as any)._pendingMarginCollapseParts = [];
        box.children.push(anonBox);
      }
    }

    // margen inferior escapado
    const pendingMarginParts = (box as any)._pendingMarginCollapseParts as number[] | undefined;
    const pendingBottom = pendingMarginParts ? collapseMarginSet(pendingMarginParts) : (box as any)._pendingMarginBottom ?? 0;
    const barrierBottom = (this.resolveLen(parentCs, parentCs.get('padding-bottom'), geom.width, undefined, 'x') ?? 0) > 0 ||
      box.borders[2].width > 0 || establishesBarrier;
    let contentEnd = cursorY;
    if (barrierBottom) {
      // Un margen final no colapsa fuera de un padre con padding/borde inferior
      // (ni de otro BFC). Debe formar parte de su altura automática, como en
      // CSS; antes se descartaba y acortaba tarjetas, formularios y secciones.
      contentEnd = Math.max(contentEnd, floatBottom) + pendingBottom;
    } else {
      (box as any)._escapedMarginBottom = pendingBottom;
      (box as any)._escapedMarginParts = pendingMarginParts ?? [pendingBottom];
    }

    const writingMode = parentCs.get('writing-mode');
    const verticalRightToLeft = writingMode === 'vertical-rl';
    const verticalBlockOnly = /^vertical-(?:rl|lr)$/.test(writingMode) &&
      parentCs.display === 'block' && flow.seq.length > 0 && flow.seq.every(item =>
        item.kind === 'block' && item.style.get('float') === 'none') &&
      flow.absolute.length === 0 && !(geom.cb.floats?.length) &&
      parentCs.get('column-count') === 'auto' && parentCs.get('column-width') === 'auto';
    if (verticalBlockOnly) {
      // Block progression is horizontal in vertical writing modes. Reposition
      // the already measured child boxes along the parent's block axis while
      // keeping their own inline layout and physical dimensions intact.
      const rtlInline = parentCs.get('direction') === 'rtl';
      let blockCursor = verticalRightToLeft ? geom.x + geom.width : geom.x;
      let inlineExtent = 0;
      for (const item of flow.seq) {
        if (item.kind !== 'block') continue;
        const childBox = (item.element as any)._primaryBox as Box | undefined;
        if (!childBox) continue;
        const originalX = childBox.x;
        const originalRight = childBox.x + childBox.width;
        if (childBox.style.get('width') === 'auto' && !this.isReplaced(item.element) &&
            preferredAspectRatio(item.element, childBox.style) === null) {
          // In vertical writing, an auto physical width is the block size.
          // Derive it from inline columns or the already laid out block
          // children; the physical height fills the available inline size.
          let intrinsicContentWidth: number | null = childBox.lines.length > 0
            ? childBox.lines.reduce((sum, line) => sum + line.height, 0)
            : null;
          if (intrinsicContentWidth === null && childBox.children.length > 0) {
            const left = Math.min(...childBox.children.map(child => child.x - child.marginLeft));
            const right = Math.max(...childBox.children.map(child => child.x + child.width + child.marginRight));
            intrinsicContentWidth = Math.max(0, right - left);
          }
          if (intrinsicContentWidth !== null) {
            const extraWidth = childBox.paddingLeft + childBox.paddingRight +
              childBox.borders[1].width + childBox.borders[3].width;
            let contentWidth = intrinsicContentWidth;
            const minWidth = this.resolveInlineSize(item.element, childBox.style,
              childBox.style.get('min-width'), geom.width);
            const maxWidth = this.resolveInlineSize(item.element, childBox.style,
              childBox.style.get('max-width'), geom.width);
            const toContentWidth = (value: number) => childBox.style.boxSizing === 'border-box'
              ? Math.max(0, value - extraWidth) : value;
            if (minWidth !== null) contentWidth = Math.max(contentWidth, toContentWidth(minWidth));
            if (maxWidth !== null) contentWidth = Math.min(contentWidth, toContentWidth(maxWidth));
            childBox.contentW = Math.max(0, contentWidth);
            childBox.width = childBox.contentW + extraWidth;
            childBox.resolveTransform();
            this.applyRadiiTo(childBox);
          }
        }
        const childX = verticalRightToLeft
          ? blockCursor - childBox.marginRight - childBox.width
          : blockCursor + childBox.marginLeft;
        let childY = geom.y + childBox.marginTop;
        if (geom.cbHeight !== null) {
          const free = geom.cbHeight - childBox.marginBoxH;
          const { mode, safe } = blockInlineAlignment(item.style, parentCs.get('justify-items'));
          const autoMargins = Number(childBox.marginTopAuto) + Number(childBox.marginBottomAuto);
          if (autoMargins && free >= 0) {
            const margin = free / autoMargins;
            if (childBox.marginTopAuto) {
              childBox.marginTop = margin;
              childY += margin;
            }
            if (childBox.marginBottomAuto) childBox.marginBottom = margin;
          } else if (item.style.display !== 'block' || autoMargins || !blockInlinePositions.has(mode) || safe && free < 0) {
            if (rtlInline) childY += free;
          } else {
            const itemMode = item.style.get('writing-mode');
            const itemStartsAtBottom = /^(?:vertical|sideways)-/.test(itemMode) &&
              (item.style.get('direction') === 'rtl') !== (itemMode === 'sideways-lr');
            const alignBottom = mode === 'right' || mode === 'start' && rtlInline || mode === 'end' && !rtlInline ||
              mode === 'self-start' && itemStartsAtBottom || mode === 'self-end' && !itemStartsAtBottom;
            childY += mode === 'center' ? free / 2 : alignBottom ? free : 0;
          }
        }
        const contentDx = verticalRightToLeft
          ? childX + childBox.width - originalRight
          : childX - originalX;
        this.shiftBox(childBox, contentDx, childY - childBox.y);
        // The contents are anchored to the inline-start side: preserve that
        // absolute column geometry while moving the auto-sized border box.
        childBox.x = childX;
        childBox.resolveTransform();
        blockCursor = verticalRightToLeft
          ? childX - childBox.marginLeft
          : childX + childBox.width + childBox.marginRight;
        inlineExtent = Math.max(inlineExtent, childBox.marginBoxH);
      }
      return inlineExtent;
    }
    return contentEnd - geom.y;
  }

  private multiColumnGeometry(cs: ComputedStyle, contentWidth: number, containerHeight: number | null): MultiColumnGeometry | null {
    const countRaw = cs.get('column-count') || 'auto';
    const widthRaw = cs.get('column-width') || 'auto';
    if (countRaw === 'auto' && widthRaw === 'auto') return null;
    const parsedCount = countRaw === 'auto' ? null : Number.parseInt(countRaw, 10);
    if (parsedCount !== null && (!Number.isFinite(parsedCount) || parsedCount < 1)) return null;
    const requestedWidth = widthRaw === 'auto' ? null
      : this.resolveLen(cs, widthRaw, contentWidth, undefined, 'x');
    const gapRaw = cs.get('column-gap') || 'normal';
    const gap = gapRaw === 'normal' ? cs.fontSizePx
      : Math.max(0, this.resolveLen(cs, gapRaw, contentWidth, undefined, 'x') ?? 0);
    const widthBasedCount = requestedWidth !== null
      ? Math.max(1, Math.floor((contentWidth + gap + 0.001) / Math.max(0.001, requestedWidth + gap)))
      : null;
    const count = Math.min(1000, parsedCount === null ? widthBasedCount ?? 1
      : widthBasedCount === null ? parsedCount : Math.min(parsedCount, widthBasedCount));
    const columnWidth = Math.max(0, (contentWidth - gap * (count - 1)) / count);
    const rowGapRaw = cs.get('row-gap') || 'normal';
    // In multicol, `normal` resolves to 1em (unlike grid and flex).
    const rowGap = rowGapRaw === 'normal' ? cs.fontSizePx
      : Math.max(0, this.resolveLen(cs, rowGapRaw, contentWidth, containerHeight ?? undefined, 'y') ?? 0);
    const columnHeightRaw = cs.get('column-height') || 'auto';
    const columnHeight = columnHeightRaw === 'auto' ? containerHeight
      : Math.max(0, this.resolveLen(cs, columnHeightRaw, contentWidth, containerHeight ?? undefined, 'y') ?? 0);
    const columnWrap = cs.get('column-wrap') || 'auto';
    const wrap = columnWrap === 'wrap' || columnWrap === 'auto' && columnHeightRaw !== 'auto';
    return { count, columnWidth, gap, rowGap, columnHeight, wrap };
  }

  /** Distributes laid-out lines and block children through column fragmentainers. */
  private distributeMultiColumnContent(
    box: Box, contentX: number, contentY: number, contentWidth: number,
    columns: MultiColumnGeometry, contentHeight: number, explicitHeight: number | null, fill: string,
  ): number {
    const { count, columnWidth, gap, rowGap } = columns;
    box.columns = { count, width: columnWidth, gap };
    box.columnRules = [];
    if (count < 2) return contentHeight;

    let targetHeight = fill === 'auto' && explicitHeight !== null
      ? Math.max(1, explicitHeight)
      : Math.max(1, Math.ceil(contentHeight / count));
    const balanceHeight = (fragmentHeights: number[], minimum: number) => {
      const columnCountAt = (height: number) => {
        let columnsUsed = 1, usedHeight = 0;
        for (const fragmentHeight of fragmentHeights) {
          if (usedHeight > 0 && usedHeight + fragmentHeight > height + 0.001) {
            columnsUsed++;
            usedHeight = 0;
          }
          usedHeight += fragmentHeight;
        }
        return columnsUsed;
      };
      if (columnCountAt(minimum) <= count) return minimum;
      let low = minimum, high = Math.max(minimum, fragmentHeights.reduce((sum, height) => sum + height, 0));
      for (let i = 0; i < 24 && high - low > 0.01; i++) {
        const middle = (low + high) / 2;
        if (columnCountAt(middle) <= count) high = middle;
        else low = middle;
      }
      return high + 0.001;
    };
    if (fill !== 'auto' && explicitHeight === null && box.lines.length > 0) {
      targetHeight = balanceHeight(box.lineInfos.map(line => line.height), targetHeight);
    }
    if (columns.columnHeight !== null) targetHeight = Math.min(targetHeight, Math.max(1, columns.columnHeight));
    const rowColumnHeight = columns.columnHeight ?? targetHeight;
    const hasSpanner = box.children.some(child => child.style.get('column-span') === 'all');
    // Wrapped column sets may be separated by column spanners. A spanner
    // closes the current row/set below; content after it starts a fresh set.
    const wrapColumns = columns.wrap && count > 1;
    // Keep the wrapped row's nominal geometry separate from the actual
    // continuation point left by a spanner that crosses a row boundary.
    // A later row can begin at rowY while its first fragment starts at
    // flowCursor, so neither value can safely stand in for the other.
    let rowY = contentY;
    let flowCursor = contentY;
    let lineStartY = contentY;
    const defaultTargetHeight = targetHeight;
    const remainingHeight = () => explicitHeight === null ? Infinity : Math.max(0, explicitHeight - (lineStartY - contentY));
    let column = 0;
    // `used` is the block-flow cursor inside each column. Floats do not move
    // that cursor; `extent` separately tracks their contribution to the
    // fragmentainer's occupied height.
    let used = Array<number>(count).fill(0);
    let extent = Array<number>(count).fill(0);
    let floatExtent = Array<number>(count).fill(0);
    let lastEnd = contentY;
    const ruleStyle = box.style.get('column-rule-style');
    const hasRule = ruleStyle !== 'none' && ruleStyle !== 'hidden' && ruleStyle !== '';
    const visibility = box.style.get('column-rule-visibility-items');
    const rowRuleStyle = box.style.get('row-rule-style');
    const hasRowRule = rowRuleStyle !== 'none' && rowRuleStyle !== 'hidden' && rowRuleStyle !== '';
    const rowVisibility = box.style.get('row-rule-visibility-items');
    const occupancy = (hasRule && visibility !== 'all' || wrapColumns && hasRowRule && rowVisibility !== 'all')
      ? Array<number>(count).fill(0) : null;
    if (hasRowRule && wrapColumns) box.rowRules = [];
    else box.rowRules = undefined;
    const pendingRowRule: { current: { occupancy: number[]; y: number; index: number } | null } = { current: null };
    let rowIndex = 0;
    let hasSeenSpanner = false;
    let previousSpannerCrossedRow = false;
    const continuous = hasRule && box.style.get('column-rule-break') === 'none';
    const lastRuleByGap = continuous ? new Map<number, Box['columnRules'][number]>() : null;
    const decorateOverflow = hasRule && hasSpanner && visibility === 'all';
    let overflowGapCount = 0;

    const maxUsed = () => Math.max(0, ...extent);
    const recordRule = (index: number, y: number, length: number, gapCount: number) => {
      if (length <= 0) return;
      const previous = lastRuleByGap?.get(index);
      if (previous && previous.gapCount === gapCount && Math.abs(previous.y + previous.length - y) < 1e-7) {
        previous.length += length;
        return;
      }
      const rule = { x: contentX - box.x + (index + 1) * columnWidth + index * gap + gap / 2,
        y, length, vertical: true, index, gapCount };
      box.columnRules.push(rule);
      lastRuleByGap?.set(index, rule);
    };
    const recordRules = (height: number, startY = lineStartY) => {
      if (!hasRule || height <= 0) return;
      const gapCount = used.length - 1;
      if (decorateOverflow) overflowGapCount = Math.max(overflowGapCount, gapCount);
      const lineGapCount = decorateOverflow ? Math.min(gapCount, count - 1) : gapCount;
      for (let i = 0; i < lineGapCount; i++) {
        if (occupancy && visibility !== 'all') {
          const before = occupancy[i] > 0, after = occupancy[i + 1] > 0;
          if (visibility === 'around' ? !before && !after : !before || !after) continue;
        }
        recordRule(i, startY - box.y, height, gapCount);
      }
    };
    const recordWrappedRowRules = (before: number[], after: number[], y: number, index: number) => {
      if (!hasRowRule || !box.rowRules || rowGap <= 0 || !after.some(value => value > 0) && rowVisibility !== 'all') return;
      if (box.rowRules.some(rule => !rule.vertical && Math.abs(rule.y - y) < 1e-7 && rule.index === index)) return;
      // `all` decorates the complete row edge, including the column gaps.
      // `around` and `between` remain item-aware: draw only the column-width
      // segments adjacent to content in the corresponding columns.
      const rule = { y, vertical: false, index, gapCount: Math.max(1, index + 1) };
      if (rowVisibility === 'all') {
        box.rowRules.push({
          x: contentX - box.x,
          ...rule,
          length: count * columnWidth + Math.max(0, count - 1) * gap,
        });
        return;
      }
      for (let i = 0; i < count; i++) {
        const occupiedBefore = before[i] > 0;
        const occupiedAfter = after[i] > 0;
        if (rowVisibility === 'around' && !occupiedBefore && !occupiedAfter) continue;
        if (rowVisibility === 'between' && (!occupiedBefore || !occupiedAfter)) continue;
        box.rowRules.push({
          x: contentX - box.x + i * (columnWidth + gap),
          ...rule,
          length: columnWidth,
        });
      }
    };
    const nextColumn = () => {
      if (column + 1 >= used.length && wrapColumns) {
        const currentOccupancy = occupancy ? [...occupancy] : used.map(value => value > 0 ? 1 : 0);
        if (maxUsed() > 0) recordRules(hasSeenSpanner ? Math.max(0, rowY + rowColumnHeight - lineStartY) : rowColumnHeight);
        if (pendingRowRule.current) {
          recordWrappedRowRules(pendingRowRule.current.occupancy, currentOccupancy, pendingRowRule.current.y, pendingRowRule.current.index);
        }
        pendingRowRule.current = { occupancy: currentOccupancy,
          y: rowY - box.y + rowColumnHeight + rowGap / 2, index: rowIndex };
        rowIndex++;
        lastEnd = Math.max(lastEnd, rowY + rowColumnHeight);
        rowY += rowColumnHeight + rowGap;
        lineStartY = Math.max(rowY, flowCursor);
        used = Array<number>(count).fill(0);
        extent = Array<number>(count).fill(0);
        floatExtent = Array<number>(count).fill(0);
        occupancy?.fill(0);
        column = 0;
        return true;
      }
      // Without column wrapping, overflow columns remain in the same row.
      if (column + 1 >= used.length) {
        used.push(0);
        extent.push(0);
        floatExtent.push(0);
        occupancy?.push(0);
      }
      column++;
      return true;
    };
    const columnX = (index: number) => contentX + index * (columnWidth + gap);
    const avoidsColumnBreak = (value: string) => value === 'avoid' || value === 'avoid-column';
    const wrappedLineHeight = (start: number) => {
      let tallestFragment = 0;
      for (let index = start; index < box.children.length; index++) {
        const child = box.children[index];
        if (child.style.get('column-span') === 'all') break;
        if (child.lines.length > 0 && child.children.every(atomic => atomic.isAtomicInline)) {
          tallestFragment = Math.max(tallestFragment,
            ...child.lineInfos.map(line => line.height));
        } else {
          tallestFragment = Math.max(tallestFragment,
            child.marginTop + child.height + child.marginBottom);
        }
      }
      return Math.max(1, Math.min(remainingHeight(), rowColumnHeight,
        defaultTargetHeight, tallestFragment || defaultTargetHeight));
    };

    const columnLineHeight = (start: number) => {
      const heights: number[] = [];
      let total = 0, tallest = 0;
      let canBalance = true;
      let index = start;
      for (; index < box.children.length; index++) {
        const child = box.children[index];
        const style = child.style;
        if (style.get('column-span') === 'all') break;
        const height = child.marginTop + child.height + child.marginBottom;
        const splitLines = child.lines.length > 0 && child.children.every(atomic => atomic.isAtomicInline) &&
          !avoidsColumnBreak(style.get('break-inside'));
        if (splitLines || style.get('float') !== 'none' || style.get('break-before') !== 'auto' ||
            style.get('break-after') !== 'auto' || height < 0) canBalance = false;
        heights.push(height);
        total += height;
        tallest = Math.max(tallest, height);
      }
      const limit = remainingHeight();
      if (index === box.children.length && fill === 'auto' && explicitHeight !== null) return Math.max(1, limit);
      if (!canBalance) return Math.max(1, Math.min(limit, defaultTargetHeight));
      return Math.max(1, Math.min(limit, balanceHeight(heights, Math.max(tallest, total / count))));
    };
    const shiftLine = (owner: Box, lineIndex: number, dx: number, dy: number) => {
      const info = owner.lineInfos[lineIndex];
      info.x += dx; info.y += dy; info.baseline += dy;
      const line = owner.lines[lineIndex];
      line.x += dx;
      for (const item of line.items) {
        item.x += dx; item.y += dy;
        if (item.fragment) {
          item.fragment.x += dx; item.fragment.y += dy;
          if (item.fragment.inlineDecoration) {
            item.fragment.inlineDecoration.x += dx;
            item.fragment.inlineDecoration.y += dy;
          }
        }
        if (item.box) this.shiftBox(item.box, dx, dy);
      }
    };

    const moveInlineLines = (owner: Box, avoidBreakBefore = false) => {
      const lineCount = Math.min(owner.lines.length, owner.lineInfos.length);
      if (lineCount === 0) return;
      const originalY = owner.y;
      const runHeight = owner.lineInfos.slice(0, lineCount).reduce((sum, line) => sum + line.height, 0);
      const widows = Math.max(1, Number.parseInt(owner.style.get('widows') || '2', 10) || 2);
      const orphans = Math.max(1, Number.parseInt(owner.style.get('orphans') || '2', 10) || 2);
      const orphanMinimumHeight = owner.lineInfos.slice(0, Math.min(orphans, lineCount))
        .reduce((sum, line) => sum + line.height, 0);
      // If the remaining space cannot hold the minimum first fragment, move
      // the whole block before placing any line. Only blocks taller than a
      // fragmentainer reach this check; short blocks still move as a unit.
      const requiredStartHeight = runHeight <= targetHeight ? runHeight : orphanMinimumHeight;
      if (!avoidBreakBefore && used[column] > 0 && used[column] + requiredStartHeight > targetHeight + 0.001) {
        nextColumn();
      }
      let linesByColumn = Array<number>(used.length).fill(0);
      let lineIndicesByColumn: number[][] = Array.from({ length: used.length }, () => []);
      let trackedRowIndex = rowIndex;
      const resetLineFragmentCounters = () => {
        if (trackedRowIndex === rowIndex) return;
        // `widows` and `orphans` constrain fragments within each column, not
        // the same numbered column in a preceding wrapped row.
        trackedRowIndex = rowIndex;
        linesByColumn = Array<number>(used.length).fill(0);
        lineIndicesByColumn = Array.from({ length: used.length }, () => []);
      };
      resetLineFragmentCounters();
      for (let lineIndex = 0; lineIndex < lineCount; lineIndex++) {
        resetLineFragmentCounters();
        const info = owner.lineInfos[lineIndex];
        const lineHeight = info.height;
        const remaining = lineCount - lineIndex;

        const fits = used[column] + lineHeight <= targetHeight + 0.001;
        if (!fits && used[column] > 0) {
          if (lineIndex === 0 && avoidBreakBefore) {
            // Honor an avoided break before this block even if its first line overfills.
          } else if (lineIndex > 0 && remaining < widows) {
            // Move the minimum trailing lines before advancing. This matters
            // when nextColumn() wraps: row occupancy/rules must be recorded
            // after those lines have left the preceding row, not before.
            const sourceColumn = column;
            const moveCount = Math.min(widows - remaining,
              Math.max(0, lineIndicesByColumn[sourceColumn].length - orphans));
            if (moveCount > 0) {
              const movedLineIndices = lineIndicesByColumn[sourceColumn].splice(-moveCount);
              linesByColumn[sourceColumn] -= moveCount;
              for (const movedLineIndex of movedLineIndices) {
                const movedHeight = owner.lineInfos[movedLineIndex].height;
                used[sourceColumn] = Math.max(0, used[sourceColumn] - movedHeight);
                extent[sourceColumn] = Math.max(used[sourceColumn], floatExtent[sourceColumn]);
                if (occupancy) occupancy[sourceColumn] = Math.max(0, occupancy[sourceColumn] - 1);
              }
              nextColumn();
              resetLineFragmentCounters();
              while (lineIndicesByColumn.length <= column) lineIndicesByColumn.push([]);
              while (linesByColumn.length <= column) linesByColumn.push(0);
              for (const movedLineIndex of movedLineIndices) {
                const movedHeight = owner.lineInfos[movedLineIndex].height;
                const targetY = lineStartY + used[column];
                shiftLine(owner, movedLineIndex, columnX(column) - columnX(sourceColumn),
                  targetY - owner.lineInfos[movedLineIndex].y);
                lineIndicesByColumn[column].push(movedLineIndex);
                linesByColumn[column]++;
                used[column] += movedHeight;
                extent[column] = Math.max(extent[column], used[column]);
                if (occupancy) occupancy[column]++;
              }
            }
          } else if (linesByColumn[column] > 0 && linesByColumn[column] < orphans) {
            // Keep the minimum orphan lines together; this column may exceed its balance target.
          } else {
            nextColumn();
          }
        }
        const targetY = lineStartY + used[column];
        const dx = columnX(column) - contentX;
        const dy = targetY - info.y;
        shiftLine(owner, lineIndex, dx, dy);
        used[column] += lineHeight;
        extent[column] = Math.max(extent[column], used[column]);
        if (occupancy) occupancy[column]++;
        while (linesByColumn.length <= column) linesByColumn.push(0);
        while (lineIndicesByColumn.length <= column) lineIndicesByColumn.push([]);
        linesByColumn[column]++;
        lineIndicesByColumn[column].push(lineIndex);
      }
      lastEnd = Math.max(lastEnd, lineStartY + maxUsed());
      if (owner !== box) {
        owner.x = contentX; owner.y = originalY;
        owner.width = columnWidth; owner.contentW = columnWidth;
        owner.height = Math.max(0, ...owner.lineInfos.map(line => line.y + line.height - originalY));
        owner.contentH = owner.height;
      }
    };

    if (box.lines.length > 0) {
      // A text-only multicol container stores its own line boxes.
      moveInlineLines(box);
      const rowHeight = maxUsed();
      recordRules(wrapColumns ? rowColumnHeight : explicitHeight !== null ? Math.max(rowHeight, explicitHeight) : rowHeight);
      lastEnd = Math.max(lastEnd, lineStartY + rowHeight);
    } else {
      if (hasSpanner && !wrapColumns) targetHeight = columnLineHeight(0);
      let avoidBreakAfterPrevious = false;
      for (const [childIndex, child] of box.children.entries()) {
        const childStyle = child.style;
        const breakBefore = childStyle.get('break-before');
        const avoidBreakAtBoundary = avoidsColumnBreak(breakBefore) || avoidBreakAfterPrevious;
        if ((breakBefore === 'column' || breakBefore === 'always') && used[column] > 0) nextColumn();

        if (childStyle.get('column-span') === 'all') {
          const filled = maxUsed();
          let spanY: number;
          if (wrapColumns) {
            const currentOccupancy = occupancy ? [...occupancy] : used.map(value => value > 0 ? 1 : 0);
            const currentRowOccupied = currentOccupancy.some(value => value > 0) || filled > 0;
            // A row boundary from the preceding row is real only when this
            // row also contains content. Do not draw a row rule into the
            // spanner line itself.
            if (currentRowOccupied && pendingRowRule.current) {
              recordWrappedRowRules(pendingRowRule.current.occupancy, currentOccupancy, pendingRowRule.current.y, pendingRowRule.current.index);
            }
            pendingRowRule.current = null;
            // Keep a partial row's nominal end independent from the block
            // continuation. A spanner stays in the current row when its
            // margin box fits in the remaining column block-size; otherwise
            // it begins after the row and its gap.
            const rowEnd = rowY + rowColumnHeight;
            const rowBoundary = rowEnd + rowGap;
            const spannerOuterHeight = child.marginTop + child.height + child.marginBottom;
            const occupiedEnd = lineStartY + filled;
            const remainingInRow = Math.max(0, rowEnd - occupiedEnd);
            const flowStart = currentRowOccupied ? occupiedEnd : Math.max(lineStartY, flowCursor);
            const remainingForSpanner = Math.max(0, rowEnd - flowStart);
            const spanStart = spannerOuterHeight <= remainingForSpanner + 0.001
              ? flowStart : Math.max(rowBoundary, flowStart);
            const spanEnd = spanStart + spannerOuterHeight;
            const nextIsSpanner = box.children[childIndex + 1]?.style.get('column-span') === 'all';
            if (currentRowOccupied) {
              if (!hasSeenSpanner) {
                const firstLineEnd = spanStart < rowBoundary - 0.001 &&
                  spanEnd >= rowEnd - 0.001 && !nextIsSpanner ? rowBoundary : rowEnd;
                recordRules(Math.max(0, firstLineEnd - lineStartY));
              } else if (previousSpannerCrossedRow) {
                if (rowGap === 0 && spanStart >= rowBoundary - 0.001) {
                  recordRules(Math.max(0, rowEnd - lineStartY));
                } else if (spanStart >= rowBoundary - 0.001) {
                  recordRules(0);
                } else if (spanEnd >= rowEnd - 0.001 && !nextIsSpanner) {
                  recordRules(Math.max(0, rowBoundary - spanEnd), spanEnd);
                } else {
                  recordRules(0);
                }
              } else if (spanStart >= rowBoundary - 0.001) {
                recordRules(Math.max(0, rowEnd - lineStartY));
              } else {
                const lineEnd = spanEnd >= rowEnd - 0.001 && !nextIsSpanner ? rowBoundary : rowEnd;
                recordRules(Math.max(0, lineEnd - lineStartY));
              }
            }
            spanY = spanStart + child.marginTop;
          } else {
            recordRules(filled);
            spanY = rowY + filled + child.marginTop;
          }
          const nominalSpanStart = spanY - child.marginTop;
          const rowBoundary = rowY + rowColumnHeight + rowGap;
          const currentRowEnd = rowY + rowColumnHeight;
          if (wrapColumns && hasSeenSpanner && hasRowRule && rowGap > 0 &&
              (nominalSpanStart >= currentRowEnd - 0.001 || Math.abs(nominalSpanStart - rowY) < 0.001)) {
            const occupied = occupancy ? [...occupancy] : used.map(value => value > 0 ? 1 : 0);
            const boundaryY = nominalSpanStart >= currentRowEnd - 0.001
              ? rowY + rowColumnHeight + rowGap / 2 : rowY - rowGap / 2;
            recordWrappedRowRules(occupied, occupied, boundaryY - box.y, rowIndex);
          }
          if (wrapColumns && hasRowRule && rowVisibility === 'all' &&
              nominalSpanStart >= rowBoundary - 0.001) {
            recordWrappedRowRules(Array<number>(count).fill(0), Array<number>(count).fill(0),
              rowY - box.y + rowColumnHeight + rowGap / 2, rowIndex);
          }
          const dx = contentX - child.x;
          const dy = spanY - child.y;
          this.shiftBox(child, dx, dy);
          if (continuous) {
            const length = child.marginTop + child.height + child.marginBottom;
            const ruleY = wrapColumns ? spanY - child.marginTop : rowY + filled;
            for (let i = 0; i < count - 1; i++) recordRule(i, ruleY - box.y, length, count - 1);
          }
          used = Array<number>(count).fill(0);
          extent = Array<number>(count).fill(0);
          floatExtent = Array<number>(count).fill(0);
          if (occupancy) { occupancy.length = count; occupancy.fill(0); }
          column = 0;
          const spanCrossedRowBoundary = wrapColumns &&
            nominalSpanStart + child.marginTop + child.height + child.marginBottom >
              rowY + rowColumnHeight + 0.001;
          flowCursor = spanY + child.height + child.marginBottom;
          if (wrapColumns) {
            const rowStep = rowColumnHeight + rowGap;
            if (rowStep > 0) {
              const offset = Math.max(0, flowCursor - contentY);
              const rowIndexAtCursor = Math.floor(offset / rowStep);
              const rowOffset = offset - rowIndexAtCursor * rowStep;
              rowY = contentY + rowIndexAtCursor * rowStep;
              // Continuation in the inter-row gap belongs to the next row.
              if (rowGap > 0 && rowOffset >= rowColumnHeight - 0.001) rowY += rowStep;
            } else {
              rowY = flowCursor;
            }
          } else {
            rowY = flowCursor;
          }
          lineStartY = Math.max(rowY, flowCursor);
          lastEnd = Math.max(lastEnd, flowCursor);
          if (wrapColumns) {
            // A new spanner starts a new column set, so its row sequence
            // and pending gap decoration numbering restart here.
            rowIndex = 0;
            pendingRowRule.current = null;
            targetHeight = wrappedLineHeight(childIndex + 1);
          } else {
            targetHeight = columnLineHeight(childIndex + 1);
          }
          previousSpannerCrossedRow = spanCrossedRowBoundary;
          hasSeenSpanner = true;
          avoidBreakAfterPrevious = false;
          continue;
        }

        const floatSide = physicalInlineSide(childStyle, childStyle.get('float'));
        if (floatSide === 'left' || floatSide === 'right') {
          const outerHeight = child.marginTop + child.height + child.marginBottom;
          if (!avoidBreakAtBoundary && used[column] > 0 && used[column] + outerHeight > targetHeight) nextColumn();
          const targetY = lineStartY + used[column] + child.marginTop;
          this.shiftBox(child, columnX(column) - child.x, targetY - child.y);
          floatExtent[column] = Math.max(floatExtent[column], used[column] + outerHeight);
          extent[column] = Math.max(extent[column], floatExtent[column]);
          if (occupancy) occupancy[column]++;
          lastEnd = Math.max(lastEnd, lineStartY + extent[column]);
          const breakAfter = childStyle.get('break-after');
          if ((breakAfter === 'column' || breakAfter === 'always') && used[column] > 0) nextColumn();
          avoidBreakAfterPrevious = avoidsColumnBreak(breakAfter);
          continue;
        }

        const breakInside = childStyle.get('break-inside');
        const forcedFragmentHeight = child.marginTop + child.height + child.marginBottom;
        // An unbreakable empty block may still be forced to fragment when a
        // spanner leaves less block-size than the block's border box in the
        // current wrapped row. Put each slice in the next column fragmentainer
        // at that row's shared origin, then continue at the next wrapped row.
        // This is the same forced-progress rule used for an item taller than a
        // complete column; the ordinary keep-together path still wins whenever
        // the item fits in the remaining row space.
        const fragmentableEmptyBlock = child.children.length === 0 && child.lines.length === 0 &&
          child.marginTop === 0 && child.marginBottom === 0;
        if (wrapColumns && fragmentableEmptyBlock && used[column] > 0 && child.height <= targetHeight &&
            forcedFragmentHeight > Math.min(targetHeight - used[column],
              rowY + rowColumnHeight - lineStartY - used[column]) + 0.001) nextColumn();
        if (wrapColumns && fragmentableEmptyBlock &&
            forcedFragmentHeight > Math.min(targetHeight - used[column],
              rowY + rowColumnHeight - lineStartY - used[column]) + 0.001) {
          const fragments: Array<{ x: number; y: number; width: number; height: number }> = [];
          let remaining = child.height;
          let distributeOnRow = -1;
          while (remaining > 0.001) {
            const rowRemaining = rowY + rowColumnHeight - lineStartY - used[column];
            const available = Math.min(targetHeight - used[column], rowRemaining);
            if (available <= 0.001) {
              const previousRow = rowIndex;
              nextColumn();
              if (rowIndex !== previousRow) distributeOnRow = rowIndex;
              continue;
            }
            const columnsLeft = distributeOnRow === rowIndex ? used.length - column : 1;
            const fragmentHeight = Math.min(remaining, available,
              distributeOnRow === rowIndex ? remaining / Math.max(1, columnsLeft) : remaining);
            const fragment = { x: columnX(column), y: lineStartY + used[column],
              width: child.width, height: fragmentHeight };
            fragments.push(fragment);
            used[column] += fragmentHeight;
            extent[column] = Math.max(extent[column], used[column]);
            if (occupancy) occupancy[column]++;
            lastEnd = Math.max(lastEnd, fragment.y + fragment.height);
            remaining -= fragmentHeight;
            if (remaining > 0.001) {
              const previousRow = rowIndex;
              nextColumn();
              if (rowIndex !== previousRow) distributeOnRow = rowIndex;
            }
          }
          const first = fragments[0];
          this.shiftBox(child, first.x - child.x, first.y - child.y);
          if (fragments.length > 1) child.multiColumnFragments = fragments;
          const breakAfter = childStyle.get('break-after');
          if ((breakAfter === 'column' || breakAfter === 'always') && used[column] > 0) nextColumn();
          avoidBreakAfterPrevious = avoidsColumnBreak(breakAfter);
          continue;
        }
        if (avoidsColumnBreak(breakInside)) {
          const outerHeight = child.marginTop + child.height + child.marginBottom;
          if (!avoidBreakAtBoundary && used[column] > 0 && used[column] + outerHeight > targetHeight) nextColumn();
          const targetY = lineStartY + used[column] + child.marginTop;
          this.shiftBox(child, columnX(column) - child.x, targetY - child.y);
          used[column] += outerHeight;
          extent[column] = Math.max(extent[column], used[column]);
          if (occupancy) occupancy[column]++;
          lastEnd = Math.max(lastEnd, lineStartY + extent[column]);
          const breakAfter = childStyle.get('break-after');
          if ((breakAfter === 'column' || breakAfter === 'always') && used[column] > 0) nextColumn();
          avoidBreakAfterPrevious = avoidsColumnBreak(breakAfter);
          continue;
        }

        // A block that owns inline lines can fragment at line boundaries.
        // Atomic/replaced descendants remain attached to their line through
        // moveInlineLines, while blocks with nested block formatting contexts
        // keep the indivisible fallback below.
        if (child.lines.length > 0 && child.children.every(atomic => atomic.isAtomicInline)) {
          moveInlineLines(child, avoidBreakAtBoundary);
          const breakAfter = childStyle.get('break-after');
          if ((breakAfter === 'column' || breakAfter === 'always') && used[column] > 0) nextColumn();
          avoidBreakAfterPrevious = avoidsColumnBreak(breakAfter);
          continue;
        }

        const outerHeight = child.marginTop + child.height + child.marginBottom;
        if (!avoidBreakAtBoundary && used[column] > 0 && used[column] + outerHeight > targetHeight) nextColumn();
        const targetY = lineStartY + used[column] + child.marginTop;
        this.shiftBox(child, columnX(column) - child.x, targetY - child.y);
        used[column] += outerHeight;
        extent[column] = Math.max(extent[column], used[column]);
        if (occupancy) occupancy[column]++;
        lastEnd = Math.max(lastEnd, lineStartY + extent[column]);
        const breakAfter = childStyle.get('break-after');
        if ((breakAfter === 'column' || breakAfter === 'always') && used[column] > 0) nextColumn();
        avoidBreakAfterPrevious = avoidsColumnBreak(breakAfter);
      }
      const rowHeight = maxUsed();
      if (!wrapColumns || rowHeight > 0) {
        const finalLineRuleHeight = Math.max(0, rowY + rowColumnHeight - lineStartY);
        recordRules(wrapColumns ? finalLineRuleHeight : explicitHeight !== null ? Math.max(rowHeight, remainingHeight()) : rowHeight);
      }
      lastEnd = Math.max(lastEnd, rowY + (wrapColumns && rowHeight > 0
        ? Math.max(rowHeight, rowColumnHeight) : rowHeight));
    }
    const finalPendingRowRule = pendingRowRule.current;
    if (finalPendingRowRule) {
      const currentOccupancy = occupancy ? [...occupancy] : used.map(value => value > 0 ? 1 : 0);
      recordWrappedRowRules(finalPendingRowRule.occupancy, currentOccupancy,
        finalPendingRowRule.y, finalPendingRowRule.index);
    }
    if (overflowGapCount > count - 1) {
      const length = Math.max(lastEnd - contentY, explicitHeight ?? 0);
      for (let i = count - 1; i < overflowGapCount; i++) recordRule(i, contentY - box.y, length, overflowGapCount);
    }

    box.columns = { count: used.length, width: columnWidth, gap };
    return Math.max(0, lastEnd - contentY);
  }

  private hasBorderOrPaddingTop(cs: ComputedStyle): boolean {
    const pt = this.resolveLen(cs, cs.get('padding-top'), undefined, undefined, 'x') ?? 0;
    const bt = cs.borderWidthPx('top');
    return pt > 0 || bt > 0;
  }

  private isEmptyCollapsibleBlock(box: Box, cs: ComputedStyle, containingWidth: number): boolean {
    if ((cs.display !== 'block' && cs.display !== 'list-item') || box.height > 0.01 ||
        box.children.length > 0 || box.lines.length > 0 || box.fragments.length > 0 ||
        cs.position === 'absolute' || cs.position === 'fixed' ||
        physicalInlineSide(cs, cs.get('float')) !== 'none' || cs.get('clear') !== 'none' ||
        overflowEstablishesFormattingContext(cs) || cs.containerType !== 'normal' || cs.hasContainment('layout')) return false;
    const padding = this.resolveSideLengths(cs, 'padding', containingWidth);
    return padding[0] === 0 && padding[2] === 0 && cs.borderWidthPx('top') === 0 && cs.borderWidthPx('bottom') === 0;
  }

  /**
   * Margen superior efectivo de un bloque cuando su primer bloque descendiente
   * puede colapsar a través de él. El margen se aplica una sola vez desde el
   * padre que coloca el bloque y luego se suprime en esa primera cadena.
   */
  private collapsedTopMargin(el: Element, containingWidth: number): { value: number; nested: boolean; parts: number[] } {
    const cs = el._computedStyle;
    if (!cs) return { value: 0, nested: false, parts: [0] };
    const raw = cs.get('margin-top');
    const own = raw === 'auto' ? 0 : (this.resolveLen(cs, raw, containingWidth, undefined, 'x') ?? 0);
    const display = cs.display;
    if (display !== 'block' && display !== 'list-item') return { value: own, nested: false, parts: [own] };
    if (cs.position === 'absolute' || cs.position === 'fixed' ||
        physicalInlineSide(cs, cs.get('float')) === 'left' || physicalInlineSide(cs, cs.get('float')) === 'right' ||
        this.hasBorderOrPaddingTop(cs) || overflowEstablishesFormattingContext(cs) ||
        display.includes('flex') || display.includes('grid') || display === 'flow-root' ||
        display === 'table' || display === 'inline-block') {
      return { value: own, nested: false, parts: [own] };
    }

    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        if (!isWhiteSpaceOnlyText((node as Text).data, cs.get('white-space-collapse'))) return { value: own, nested: false, parts: [own] };
        continue;
      }
      if (node.nodeType !== ELEMENT_NODE) continue;
      const child = node as Element;
      const childStyle = child._computedStyle;
      if (!childStyle || childStyle.display === 'none') continue;
      if (childStyle.position === 'absolute' || childStyle.position === 'fixed' ||
          physicalInlineSide(childStyle, childStyle.get('float')) === 'left' ||
          physicalInlineSide(childStyle, childStyle.get('float')) === 'right') continue;
      if (childStyle.display === 'inline' && this.inlineIsEmptyForMarginCollapse(child, containingWidth)) continue;
      if (childStyle.display === 'inline' || this.isAtomic(childStyle.display) || this.isReplaced(child)) {
        return { value: own, nested: false, parts: [own] };
      }
      // An independent formatting context stops its children's margins at
      // its own edge. Its outer block margin still adjoins the parent's.
      if (!['block', 'list-item', 'flex', 'grid', 'table'].includes(childStyle.display)) {
        return { value: own, nested: false, parts: [own] };
      }
      const nested = this.collapsedTopMargin(child, containingWidth);
      const parts = [own, ...nested.parts];
      return { value: collapseMarginSet(parts), nested: true, parts };
    }
    return { value: own, nested: false, parts: [own] };
  }

  private inlineIsEmptyForMarginCollapse(el: Element, containingWidth: number): boolean {
    const decorated = (cs: ComputedStyle): boolean => ['top', 'right', 'bottom', 'left'].some(side =>
      (this.resolveLen(cs, cs.get(`padding-${side}`), containingWidth, undefined, 'x') ?? 0) > 0 ||
      (this.resolveLen(cs, cs.get(`border-${side}-width`), containingWidth, undefined, 'x') ?? 0) > 0,
    );
    const generated = (owner: Element): boolean =>
      [(owner as any)._pseudoBefore, (owner as any)._pseudoAfter].some(pseudo => {
        const content = pseudo?._computedStyle?.get('content');
        return !!content && !['none', 'normal', '""', "''"].includes(content);
      });
    const hasVisibleFlow = (node: any): boolean => {
      if (node.nodeType === 3) return /[^\t\n\r ]/.test(node.data);
      if (node.nodeType !== ELEMENT_NODE) return false;
      const child = node as Element;
      const cs = child._computedStyle;
      if (!cs || cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed' ||
          physicalInlineSide(cs, cs.get('float')) === 'left' ||
          physicalInlineSide(cs, cs.get('float')) === 'right') return false;
      if (this.isReplaced(child) || child.tagName === 'br' || generated(child) || decorated(cs) ||
          (cs.display !== 'inline' && cs.display !== 'contents')) return true;
      return child.childNodes.some(hasVisibleFlow);
    };
    const cs = el._computedStyle;
    return !!cs && !generated(el) && !decorated(cs) && !el.childNodes.some(hasVisibleFlow);
  }

  private floatLineRegion(floats: FloatExclusion[], x: number, y: number, width: number, lineHeight = 16) {
    if (floats.length === 0) return undefined;
    return (lineYOffset: number) => {
      const absY = y + lineYOffset;
      const active = floats.filter(f => f.shapeBoundsAtY || absY >= f.y - 0.01 && absY < f.y + f.height - 0.01);
      const bands: Array<{ left: number; right: number }> = [];
      for (const f of active) {
        if (f.shapeBoundsAtY) {
          const band = Math.max(0, lineHeight);
          const inset = Math.min(0.01, band / 4);
          const offsets = band > 0 ? [inset, band / 2, band - inset] : [0];
          const slices = offsets.map(offset => {
            const sampleY = absY + offset;
            if (sampleY < f.y || sampleY >= f.y + f.height) return null;
            return f.shapeBoundsAtY!(sampleY);
          }).filter(Boolean) as Array<{ left: number; right: number }>;
          if (!slices.length) continue;
          const shape = {
            left: Math.max(f.x, Math.min(...slices.map(slice => slice.left))),
            right: Math.min(f.x + f.width, Math.max(...slices.map(slice => slice.right))),
          };
          if (shape.left >= shape.right) continue;
          bands.push(shape);
          continue;
        }
        bands.push({ left: f.x, right: f.x + f.width });
      }
      const containerRight = x + width;
      const merged = bands
        .map(band => ({ left: Math.max(x, band.left), right: Math.min(containerRight, band.right) }))
        .filter(band => band.right > band.left + 0.01)
        .sort((a, b) => a.left - b.left || a.right - b.right)
        .reduce<Array<{ left: number; right: number }>>((result, band) => {
          const previous = result[result.length - 1];
          if (previous && band.left <= previous.right + 0.5) previous.right = Math.max(previous.right, band.right);
          else result.push({ ...band });
          return result;
        }, []);
      const gaps: Array<{ left: number; right: number }> = [];
      let cursor = x;
      for (const band of merged) {
        if (band.left > cursor + 0.01) gaps.push({ left: cursor, right: band.left });
        cursor = Math.max(cursor, band.right);
      }
      if (cursor < containerRight - 0.01) gaps.push({ left: cursor, right: containerRight });
      if (gaps.length === 0) return { offsetX: 0, maxWidth: 0 };
      // A line box must occupy one contiguous segment. Choosing the widest
      // available gap handles a right float relocated left by an earlier
      // occupied band, whose remaining text space can sit on either side.
      const gap = gaps.reduce((best, candidate) => candidate.right - candidate.left > best.right - best.left
        ? candidate : best);
      return { offsetX: gap.left - x, maxWidth: gap.right - gap.left };
    };
  }

  // -----------------------------------------------------------------------
  // Contenido inline
  // -----------------------------------------------------------------------
  layoutInlineRun(box: Box, containerEl: Element, cs: ComputedStyle, run: FlowInlineItem[], geom: {
    x: number; y: number; width: number; cbHeight: number | null; cb: ContainingBlock;
    blockWidth?: number;
    suppressInlineReplacedStrut?: boolean;
    lineRegion?: (lineYOffset: number) => { offsetX: number; maxWidth: number };
  }): number {
    const lineItems: LayoutItemInput[] = [];
    let pendingCollapsedInlineSpace = 0;
    const vertical = geom.blockWidth !== undefined;
    const inlineReversed = vertical && (cs.get('direction') === 'rtl') !== (cs.get('writing-mode') === 'sideways-lr');
    const firstLetterStyle = (containerEl as any)._pseudoFirstLetterStyle as ComputedStyle | undefined;
    let firstLetterApplied = false;

    // shift acumulado de baseline (sup/sub anidados): el texto de un inline
    // con vertical-align super/sub se dibuja desplazado sobre la línea
    const addDecorationSource = (inherited: ComputedStyle[], style: ComputedStyle): ComputedStyle[] =>
      style.textDecorationLine === 'none' || inherited.includes(style) ? inherited : [...inherited, style];
    const decorationText = (sources: ComputedStyle[]) => {
      const lines = new Set<string>();
      for (const source of sources) {
        for (const line of source.textDecorationLine.split(/\s+/)) if (line && line !== 'none') lines.add(line);
      }
      return [...lines].join(' ') || 'none';
    };
    const buildItems = (nodes: FlowInlineItem[], inheritedDecorationSources: ComputedStyle[], inheritedEl: Element, shift = 0, parentFont = this.fontStyleOf(cs)) => {
      for (const item of nodes) {
        if (item.itemType === 'break') {
          pendingCollapsedInlineSpace = 0;
          lineItems.push({
            kind: 'break',
            style: this.fontStyleOf(item.style),
            paintStyle: item.style,
            lineHeight: item.style.lineHeight,
            element: item.node,
          });
          continue;
        }
        if (item.itemType === 'text') {
          const node = item.node as Text;
          const decorationSources = addDecorationSource(inheritedDecorationSources, item.style);
          const fontStyle = this.fontStyleOf(item.style);
          const ws = this.whiteSpaceMode(item.style);
          const trimRange = this.whiteSpaceTrimRange(node);
          const mappedText = transformedTextSourceMap(node.data.slice(trimRange.start, trimRange.end), item.style.textTransform, ws, trimRange.start);
          const transformed = mappedText.text;
          const words = segmentText(transformed, fontStyle, ws, this.textBackend);
          if (words.length === 0 && /[\t\n\r ]/.test(node.data) && lineItems.length > 0 &&
              lineItems[lineItems.length - 1].kind !== 'break') {
            pendingCollapsedInlineSpace = measureText(' ', fontStyle, false, this.textBackend);
          }
          let sourceCursor = 0;
          for (let wordIndex = 0; wordIndex < words.length; wordIndex++) {
            const originalWord = words[wordIndex];
            const w = wordIndex === 0 && pendingCollapsedInlineSpace > 0
              ? { ...originalWord, spaceBefore: Math.max(originalWord.spaceBefore, pendingCollapsedInlineSpace) }
              : originalWord;
            if (wordIndex === 0) pendingCollapsedInlineSpace = 0;
            const transformedStart = w.text ? transformed.indexOf(w.text, sourceCursor) : sourceCursor;
            const safeStart = transformedStart >= 0 ? transformedStart : sourceCursor;
            const sourceMap = mappedText.offsets.slice(safeStart, safeStart + w.text.length);
            const sourceMapEnd = mappedText.ends.slice(safeStart, safeStart + w.text.length);
            let leadingSpaceSourceRange: { start: number; end: number } | undefined;
            if (w.spaceBefore > 0 && safeStart > 0 && /[ \t\n\r]/.test(transformed[safeStart - 1])) {
              let leadingStart = safeStart - 1;
              while (leadingStart > 0 && /[ \t\n\r]/.test(transformed[leadingStart - 1])) leadingStart--;
              leadingSpaceSourceRange = {
                start: mappedText.offsets[leadingStart],
                end: mappedText.ends[safeStart - 1],
              };
            }
            sourceCursor = safeStart + w.text.length;
            const lineItem: LayoutItemInput = {
              kind: 'text', word: w, style: fontStyle,
              paintStyle: item.style,
              lineHeight: item.style.lineHeight,
              baselineShift: shift,
              textNode: node,
              sourceMap,
              sourceMapEnd,
              leadingSpaceSourceRange,
              decoration: decorationText(decorationSources),
              decorationSources,
              element: (node.parentNode as Element | null) ?? inheritedEl,
            } as any;
            if (!firstLetterApplied && firstLetterStyle && w.text && w.text !== '\n') {
              // CSS incluye la puntuación que toca a la primera letra dentro
              // del pseudoelemento. Mantener la palabra como una sola unidad
              // evita crear un punto de salto artificial antes del resto.
              const match = w.text.match(/^\p{P}*\p{L}\p{M}*\p{P}*/u);
              if (match?.[0]) {
                const letterText = match[0];
                const remainder = w.text.slice(letterText.length);
                const firstFont = this.fontStyleOf(firstLetterStyle);
                const firstWidth = measureText(letterText, firstFont, false, this.textBackend);
                w.width = firstWidth + measureText(remainder, fontStyle, false, this.textBackend);
                lineItem.firstLetter = {
                  text: letterText,
                  width: firstWidth,
                  style: firstFont,
                  paintStyle: firstLetterStyle,
                  lineHeight: firstLetterStyle.lineHeight,
                };
                firstLetterApplied = true;
              }
            }
            lineItems.push(lineItem);
          }
          continue;
        }
        if (item.itemType === 'atomic') {
          const childEl = item.node as Element;
          const childStyle = item.style;
          const childBox = this.layoutAtomic(childEl, childStyle, {
            width: geom.blockWidth ?? geom.width, height: geom.cbHeight,
            availableHeight: vertical ? geom.width : geom.cbHeight ?? undefined,
            x: geom.x, y: geom.y, box: null, isInitial: false,
          }, geom.x, geom.y, childStyle.display);
          (childEl as any)._primaryBox = childBox;
          const va = childStyle.get('vertical-align');
          if (vertical) {
            lineItems.push({
              kind: 'atomic', element: childEl, width: childBox.marginBoxH, height: childBox.marginBoxW,
              baseline: childBox.marginBoxW / 2,
              verticalAlign: va === 'baseline' ? undefined : va,
              _box: childBox,
            } as LayoutItemInput);
            continue;
          }
          let baselineOffset = childBox.marginBoxH;
          if (childEl.tagName === 'img' || childEl.tagName === 'svg' || childEl.tagName === 'canvas' || childEl.tagName === 'input') {
            // baselineOffset se expresa desde el borde de la caja; el margin-top
            // se suma abajo al convertirlo a coordenadas del margin-box.
            baselineOffset = childBox.height + childBox.marginBottom;
            if (childEl.tagName === 'input' && /^(text|search|email|url|tel|password|number)$/.test((childEl.getAttribute('type') || 'text').toLowerCase())) {
              // Los campos de texto nativos alinean su baseline con el texto
              // interior, unos píxeles por encima del borde inferior.
              baselineOffset = Math.max(0, childBox.height - fontMetrics(this.fontStyleOf(childStyle), this.textBackend).descent) + childBox.marginBottom;
            }
          } else {
            // inline-block: baseline de la última línea propia si existe
            const lastLine = childBox.lineInfos[childBox.lineInfos.length - 1];
            if (lastLine) {
              baselineOffset = lastLine.baseline - childBox.y;
            } else if (childBox.isAtomicInline && childBox.baseline > 0) {
              // inline-flex / inline-grid no guarda line boxes en el contenedor;
              // su baseline fue calculado a partir del primer flex/grid item.
              baselineOffset = childBox.baseline;
            }
          }
          lineItems.push({
            kind: 'atomic',
            element: childEl,
            width: childBox.marginBoxW,
            height: childBox.marginBoxH,
            // layoutLines calcula ascent/descent desde el borde superior del
            // margin-box. La posición del Box, en cambio, se expresa desde su
            // borde superior (sin margen). Conservar ambos orígenes evita
            // perder margin-top en inline-flex/inline-block.
            baseline: childBox.marginTop + baselineOffset,
            _borderBaseline: baselineOffset,
            verticalAlign: va === 'baseline' ? undefined : va,
            useMeasuredStrut: childBox.inlineBaselineNeedsMeasuredStrut,
            _box: childBox,
          } as any);
          continue;
        }
        // elemento inline
        const childEl = item.node as Element;
        const childStyle = item.style;
        const inlineContentStart = lineItems.length;
        const decorationSources = addDecorationSource(inheritedDecorationSources, childStyle);
        // ::before del inline
        const pb = (childEl as any)._pseudoBefore as Element | undefined;
        if (pb && pb._computedStyle) {
          this.pushPseudoText(pb, pb._computedStyle as ComputedStyle, childEl, lineItems, decorationSources);
        }
        const inner = this.flowItemsOf(childEl);
        const innerRun: FlowInlineItem[] = [];
        for (const s of inner.seq) {
          if (s.kind === 'block') {
            // bloque dentro de inline: tratar como atomic (aprox)
            innerRun.push({ node: s.element, style: s.style, itemType: 'atomic' });
          } else {
            innerRun.push(...s.run);
          }
        }
        // vertical-align super/sub del inline desplaza TODO su texto
        const va = childStyle.get('vertical-align');
        const childFont = this.fontStyleOf(childStyle);
        const childShift = va === 'super' ? alignedBaselineShift(parentFont, childFont, 'super', this.textBackend)
          : va === 'sub' ? alignedBaselineShift(parentFont, childFont, 'sub', this.textBackend)
          : 0;
        buildItems(innerRun, decorationSources, childEl, shift + childShift, childFont);
        const pa = (childEl as any)._pseudoAfter as Element | undefined;
        if (pa && pa._computedStyle) {
          this.pushPseudoText(pa, pa._computedStyle as ComputedStyle, childEl, lineItems, decorationSources);
        }
        // Un inline no crea una Box propia: su modelo de caja debe entrar en
        // el flujo de palabras. El borde y padding horizontales ocupan sitio
        // al principio/final del fragmento; los verticales amplían la línea.
        const inlineContent = lineItems.slice(inlineContentStart).filter(part => part.kind === 'text' || part.kind === 'atomic');
        if (inlineContent.length) {
          const side = (name: string, kind: 'padding' | 'border' | 'margin', axis: 'x' | 'y') => {
            const property = kind === 'border' ? `border-${name}-width` : `${kind}-${name}`;
            return this.resolveLen(childStyle, childStyle.get(property), geom.width, undefined, axis) ?? 0;
          };
          const first = inlineContent[0] as any;
          const last = inlineContent[inlineContent.length - 1] as any;
          const startEdge = side('left', 'margin', 'x') + side('left', 'border', 'x') + side('left', 'padding', 'x');
          const endEdge = side('right', 'padding', 'x') + side('right', 'border', 'x') + side('right', 'margin', 'x');
          first.inlineStart = (first.inlineStart ?? 0) + startEdge;
          last.inlineEnd = (last.inlineEnd ?? 0) + endEdge;
          if (startEdge + endEdge > 0) {
            for (const part of inlineContent) if (part.kind === 'text') (part as any).useMeasuredStrut = true;
          }
        }
        void childStyle;
      }
    };

    // La decoración del contenedor se propaga a sus inlines, incluso cuando
    // el primer nodo del run es texto y después aparece otro elemento inline.
    buildItems(run, addDecorationSource([], cs), containerEl);

    // -aurora-center (elemento <center>, Chrome: -webkit-center): centra texto
    // Y TAMBIÉN cajas bloque hijas (el bloque lo implementa layoutBlockChildrenFull)
    const align = cs.textAlign === '-aurora-center' ? 'center'
      : cs.textAlign === 'justify-all' ? 'justify' : cs.textAlign;
    const textIndentTokens = splitWhitespaceTopLevel(cs.get('text-indent'));
    const textIndentLength = textIndentTokens.find(token => !/^(hanging|each-line)$/i.test(token)) ?? '0px';
    const indent = this.resolveLen(cs, textIndentLength, geom.width, undefined, 'x') ?? 0;
    const indentHanging = textIndentTokens.some(token => token.toLowerCase() === 'hanging');
    const indentEachLine = textIndentTokens.some(token => token.toLowerCase() === 'each-line');
    const strutStyle = this.fontStyleOf(cs);
    const strutLineHeight = cs.lineHeight ?? fontMetrics(strutStyle, this.textBackend).lineHeight;
    const insideMarkerImage = cs.display === 'list-item' && cs.get('list-style-position') === 'inside'
      ? markerImageForElement(containerEl, cs)
      : null;
    const insideMarker = cs.display === 'list-item' && cs.get('list-style-position') === 'inside'
      ? markerTextForElement(containerEl, cs, this.counterStyles)
      : '';
    const markerStyle = (containerEl as any)._pseudoMarkerStyle as ComputedStyle | undefined;
    const markerFontStyle = markerStyle ? this.fontStyleOf(markerStyle) : strutStyle;
    const insideMarkerAdvance = insideMarkerImage ? insideMarkerImage.width + 4
      : insideMarker ? measureText(insideMarker, markerFontStyle, false, this.textBackend) + 4 : 0;
    const baseLineRegion = geom.lineRegion ? (index: number, yOffset: number) => geom.lineRegion!(yOffset) : undefined;
    const markerLineRegion = insideMarkerAdvance > 0
      ? (index: number, yOffset: number) => {
          const region = baseLineRegion?.(index, yOffset) ?? { offsetX: 0, maxWidth: geom.width };
          return index === 0
            ? { offsetX: region.offsetX + (cs.get('direction') === 'rtl' ? 0 : insideMarkerAdvance),
                maxWidth: Math.max(0, region.maxWidth - insideMarkerAdvance) }
            : region;
        }
      : baseLineRegion;
    const lineRegion = indent !== 0
      ? (index: number, yOffset: number, afterForcedBreak = false) => {
          const region = markerLineRegion?.(index, yOffset) ?? { offsetX: 0, maxWidth: geom.width };
          const applies = indentHanging && indentEachLine
            ? index > 0 && !afterForcedBreak
            : indentHanging
              ? index > 0
              : indentEachLine
                ? index === 0 || afterForcedBreak
                : index === 0;
          if (!applies) return region;
          return {
            offsetX: region.offsetX + (cs.get('direction') === 'rtl' ? 0 : indent),
            maxWidth: Math.max(0, region.maxWidth - indent),
          };
        }
      : markerLineRegion;
    const needsStrutMetrics = lineItems.some(item => item.useMeasuredStrut);
    const strutMetrics = needsStrutMetrics ? lineStrutMetrics(strutStyle, strutLineHeight, this.textBackend) : null;

    const lineHeightPx = (item: LayoutItemInput): number => {
      if (item.kind === 'text') {
        const fontStyle = (item as any).style as FontStyle;
        const fm = fontMetrics(fontStyle, this.textBackend);
        const lh = item.lineHeight ?? fm.lineHeight;
        const sameSize = Math.abs(fontStyle.size - strutStyle.size) < 0.01;
        // Different weights/styles should retain their own declared line-height.
        // In preformatted blocks, a child font-family switch can make the used
        // line advance exceed the nominal strut; Chromium's advance is probed
        // for this multiline case so the error does not accumulate per row.
        const sameFamily = fontStyle.family === strutStyle.family;
        if (containerEl.tagName === 'pre' && sameSize && !sameFamily && !(item as any).baselineShift) {
          return inlineLineAdvance(strutStyle, fontStyle, strutLineHeight, lh, this.textBackend) ?? lh;
        }
        return lh;
      }
      return 0;
    };

    const lines = layoutLines(lineItems as any, {
      maxWidth: geom.width,
      textBackend: this.textBackend,
      lineRegion,
      textAlign: inlineReversed && (align === 'left' || align === 'right')
        ? (align === 'left' ? 'right' : 'left') : align,
      textJustify: cs.get('text-justify'),
      direction: vertical ? 'ltr' : cs.get('direction'),
      textAlignLast: cs.get('text-align-last'),
      lineHeightPx,
      wrapStyle: cs.get('text-wrap-style') || 'auto',
      strutStyle,
      strutLineHeight,
      strutMetrics,
      suppressInlineReplacedStrut: !!geom.suppressInlineReplacedStrut,
      wrap: cs.get('text-wrap-mode') !== 'nowrap' && !['nowrap', 'pre'].includes(this.whiteSpaceMode(cs)),
    });

    if (vertical) {
      return this.layoutVerticalInlineLines(box, cs, lines, geom, inlineReversed);
    }

    let y = geom.y;
    box.lines = [];
    box.fragments = [];
    box.lineInfos = [];
    box.children = [];

    for (const line of lines) {
      const lineXOffset = 0;
      const lineBox: Box['lines'][0] = {
        items: [],
        height: line.height,
        baseline: line.baseline,
        x: geom.x + (line.offsetX ?? 0) + lineXOffset,
      };
      for (const item of line.items) {
        if (item.kind === 'text') {
          const deco = (item as any).decoration ?? 'none';
          const itemEl = (item as any).element ?? box.element;
          const itemX = geom.x + (line.offsetX ?? 0) + lineXOffset + item.x;
          // Todos los fragmentos de una línea comparten el baseline del renglón.
          // `item.ascent` solo determina cuánto contribuye a la línea; usarlo
          // como baseline propio desalineaba los textos con tamaño/line-height
          // distinto, aunque sus cajas y el avance de línea fueran correctos.
          const baseline = y + line.baseline - ((item as any).baselineShift ?? 0);
          const paintStyle = ((item as any).paintStyle ?? itemEl._computedStyle) as ComputedStyle;
          const firstLetter = (item as any).firstLetter as {
            text: string; width: number; style: FontStyle; paintStyle: ComputedStyle;
          } | undefined;
          if (firstLetter) {
            const firstLetterSources = addDecorationSource((item as any).decorationSources ?? [], firstLetter.paintStyle);
            const firstAscent = (item as any).firstLetterAscent ?? item.ascent;
            const firstDescent = (item as any).firstLetterDescent ?? item.descent;
            const firstFrag: InlineFragment = {
              kind: 'text', text: firstLetter.text, x: itemX, y: baseline,
              width: firstLetter.width, font: firstLetter.style.family,
              letterSpacing: firstLetter.style.letterSpacing,
              style: firstLetter.paintStyle, color: { r: 0, g: 0, b: 0, a: 1 },
              decoration: deco, decorationSources: firstLetterSources, element: itemEl, textNode: (item as any).textNode, lineIndex: box.lines.length,
              sourceMap: (item as any).sourceMap?.slice(0, firstLetter.text.length),
              sourceMapEnd: (item as any).sourceMapEnd?.slice(0, firstLetter.text.length),
              leadingSpaceSourceRange: (item as any).leadingSpaceSourceRange,
              leadingSpaceWidth: (item as any)._spaceBefore ?? 0,
            };
            lineBox.items.push({
              kind: 'text', x: itemX, y, width: firstLetter.width,
              height: firstAscent + firstDescent, ascent: firstAscent,
              descent: firstDescent, fragment: firstFrag,
            });
            box.fragments.push(firstFrag);
            const remainder = item.word!.text.slice(firstLetter.text.length);
            const remainderWidth = Math.max(0, item.word!.width - firstLetter.width);
            if (remainder) {
              const restFrag: InlineFragment = {
                kind: 'text', text: remainder, x: itemX + firstLetter.width, y: baseline,
                width: remainderWidth, font: (item.style as FontStyle).family,
                letterSpacing: (item.style as FontStyle).letterSpacing,
                style: paintStyle, color: { r: 0, g: 0, b: 0, a: 1 },
                decoration: deco, decorationSources: (item as any).decorationSources, element: itemEl, textNode: (item as any).textNode, lineIndex: box.lines.length,
                sourceMap: (item as any).sourceMap?.slice(firstLetter.text.length),
                sourceMapEnd: (item as any).sourceMapEnd?.slice(firstLetter.text.length),
              };
              lineBox.items.push({
                kind: 'text', x: itemX + firstLetter.width, y,
                width: remainderWidth, height: item.ascent + item.descent,
                ascent: item.ascent, descent: item.descent, fragment: restFrag,
              });
              box.fragments.push(restFrag);
            }
          } else {
            const frag: InlineFragment = {
              kind: 'text', text: item.word!.text,
              x: itemX, y: baseline, width: item.word!.width,
              font: (item.style as FontStyle).family,
              letterSpacing: (item.style as FontStyle).letterSpacing,
              style: paintStyle, color: { r: 0, g: 0, b: 0, a: 1 },
              decoration: deco, decorationSources: (item as any).decorationSources, element: itemEl, textNode: (item as any).textNode, lineIndex: box.lines.length,
              sourceMap: (item as any).sourceMap,
              sourceMapEnd: (item as any).sourceMapEnd,
              leadingSpaceSourceRange: (item as any).leadingSpaceSourceRange,
              leadingSpaceWidth: (item as any)._spaceBefore ?? 0,
            };
            lineBox.items.push({
              kind: 'text', x: itemX, y,
              width: item.word!.width, height: item.ascent + item.descent,
              ascent: item.ascent, descent: item.descent, fragment: frag,
            });
            box.fragments.push(frag);
          }
        } else if (item.kind === 'atomic') {
          const childBox = (item as any)._box as Box | undefined;
          if (childBox) {
            // item.x se mide desde el inicio del margin-box; la caja visible
            // empieza después del margen inline del elemento atómico.
            const targetX = geom.x + (line.offsetX ?? 0) + lineXOffset + item.x + childBox.marginLeft;
            let targetY: number;
            const va = (item as any).verticalAlign ?? 'baseline';
            const atomicH = (item as any).height as number;
            const atomicBaseline = (item as any).baseline as number;
            const borderBaseline = (item as any)._borderBaseline as number ?? atomicBaseline;
            switch (va) {
              case 'middle': {
                // centrar respecto al centro de la línea
                targetY = y + (line.height - atomicH) / 2 + childBox.marginTop;
                break;
              }
              case 'top': {
                targetY = y + childBox.marginTop;
                break;
              }
              case 'bottom': {
                targetY = y + line.height - atomicH + childBox.marginTop;
                break;
              }
              case 'sub': {
                targetY = y + line.baseline - borderBaseline + 4;
                break;
              }
              case 'super': {
                targetY = y + line.baseline - borderBaseline - 4;
                break;
              }
              default: {
                if (/^-?[\d.]+px$/.test(va)) {
                  targetY = y + line.baseline - borderBaseline + parseFloat(va);
                } else {
                  targetY = y + line.baseline - borderBaseline;
                }
              }
            }
            this.shiftBox(childBox, targetX - childBox.x, targetY - childBox.y);
            lineBox.items.push({
              kind: 'atomic', x: childBox.x, y: childBox.y,
              width: childBox.width, height: childBox.height,
              ascent: item.ascent, descent: item.descent, box: childBox,
            });
            box.children.push(childBox);
          }
        }
      }
      // Mantener el índice real de línea para que los fragmentos inline y los
      // cambios de posición posteriores sigan asociados a su line box.
      box.lines.push(lineBox);
      box.lineInfos.push({
        x: geom.x + (line.offsetX ?? 0), y, baseline: y + line.baseline, height: line.height, width: line.width,
      });
      y += line.height;
    }
    this.attachInlineDecorations(box, geom.width);
    return y - geom.y;
  }

  /** Calcula una caja decorada por línea para inline text, incluida en pintura y CSSOM. */
  private layoutVerticalInlineLines(
    box: Box, cs: ComputedStyle, lines: LineResult[],
    geom: { x: number; y: number; width: number; blockWidth?: number }, inlineReversed: boolean,
  ): number {
    const mode = cs.get('writing-mode');
    const growsLeft = /-(?:rl)$/.test(mode);
    const blockWidth = geom.blockWidth ?? geom.width;
    const orientationFor = (text: string, font: FontStyle): 'upright' | 'sideways' => {
      const writingMode = font.writingMode || cs.get('writing-mode');
      const forcedOrientation = font.textOrientation || cs.get('text-orientation') || 'mixed';
      if (forcedOrientation === 'upright') return 'upright';
      if (forcedOrientation === 'sideways' || writingMode.startsWith('sideways-')) return 'sideways';
      return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u.test(text)
        ? 'upright' : 'sideways';
    };
    box.lines = [];
    box.fragments = [];
    box.lineInfos = [];
    box.children = [];
    let blockAdvance = 0;
    for (const line of lines) {
      const columnX = growsLeft
        ? geom.x + blockWidth - blockAdvance - line.height
        : geom.x + blockAdvance;
      const inlineOffset = line.offsetX ?? 0;
      const inlinePosition = (start: number, size: number) =>
        geom.y + (inlineReversed ? geom.width - start - size : start);
      const lineBox: Box['lines'][0] = {
        items: [], height: line.height, baseline: line.baseline, x: columnX,
      };
      for (const item of line.items) {
        if (item.kind === 'text' && item.word) {
          const text = item.word.text;
          const font = item.style ?? this.fontStyleOf(cs);
          const metrics = fontMetrics(font, this.textBackend);
          const orientation = orientationFor(text, font);
          const inlineY = inlinePosition(inlineOffset + item.x, item.width ?? item.word.width);
          const shift = (item as any).baselineShift ?? 0;
          const x = orientation === 'sideways'
            ? columnX + line.baseline - shift
            : columnX + Math.max(0, (line.height - font.size) / 2);
          const y = inlineY + (orientation === 'sideways' ? metrics.ascent : font.size * 0.82);
          const itemElement = item.element ?? box.element;
          const paintStyle = (item.paintStyle ?? itemElement._computedStyle) as ComputedStyle;
          const fragment: InlineFragment = {
            kind: 'text', text, x, y, width: item.width ?? item.word.width, font: font.family,
            letterSpacing: item.justifyLetterSpacing === undefined
              ? font.letterSpacing
              : (font.letterSpacing ?? 0) + item.justifyLetterSpacing,
            style: paintStyle,
            color: { r: 0, g: 0, b: 0, a: 1 }, decoration: item.decoration ?? 'none',
            decorationSources: item.decorationSources, element: itemElement,
            textNode: item.textNode, sourceMap: item.sourceMap, sourceMapEnd: item.sourceMapEnd,
            leadingSpaceSourceRange: item.leadingSpaceSourceRange,
            leadingSpaceWidth: item._spaceBefore ?? 0, lineIndex: box.lines.length,
            verticalOrientation: orientation,
          };
          lineBox.items.push({
            kind: 'text', x, y, width: orientation === 'sideways' ? metrics.ascent + metrics.descent : font.size,
            height: item.word.width, ascent: metrics.ascent, descent: metrics.descent, fragment,
          });
          box.fragments.push(fragment);
        } else if (item.kind === 'atomic') {
          const childBox = (item as any)._box as Box | undefined;
          if (!childBox) continue;
          const crossSpace = line.height - childBox.marginBoxW;
          const va = item.verticalAlign;
          const crossOffset = va === 'top' ? crossSpace : va === 'bottom' ? 0 : crossSpace / 2;
          const targetX = columnX + crossOffset + childBox.marginLeft;
          const targetY = inlinePosition(inlineOffset + item.x, childBox.marginBoxH) + childBox.marginTop;
          this.shiftBox(childBox, targetX - childBox.x, targetY - childBox.y);
          lineBox.items.push({
            kind: 'atomic', x: childBox.x, y: childBox.y, width: childBox.width, height: childBox.height,
            ascent: item.ascent, descent: item.descent, box: childBox,
          });
          box.children.push(childBox);
        }
      }
      box.lines.push(lineBox);
      box.lineInfos.push({
        x: columnX, y: geom.y + inlineOffset, baseline: columnX + line.baseline,
        height: line.height, width: line.width,
      });
      blockAdvance += line.height;
    }
    return blockAdvance;
  }

  private attachInlineDecorations(box: Box, containingWidth: number) {
    const byElement = new Map<Element, Map<number, InlineFragment[]>>();
    for (const fragment of box.fragments) {
      const element = fragment.element;
      const style = element?._computedStyle as ComputedStyle | undefined;
      if (!style || style.display !== 'inline') continue;
      let byLine = byElement.get(element);
      if (!byLine) { byLine = new Map(); byElement.set(element, byLine); }
      const fragments = byLine.get(fragment.lineIndex) ?? [];
      fragments.push(fragment);
      byLine.set(fragment.lineIndex, fragments);
    }
    const length = (style: ComputedStyle, property: string, axis: 'x' | 'y' = 'x') =>
      this.resolveLen(style, style.get(property), containingWidth, undefined, axis) ?? 0;
    for (const [element, byLine] of byElement) {
      const style = element._computedStyle as ComputedStyle;
      const lineIndices = [...byLine.keys()].sort((a, b) => a - b);
      const borders: [BorderEdge, BorderEdge, BorderEdge, BorderEdge] = (['top', 'right', 'bottom', 'left'] as const).map(side => ({
        width: length(style, `border-${side}-width`, side === 'top' || side === 'bottom' ? 'y' : 'x'),
        style: style.get(`border-${side}-style`),
        color: parseColor(style.get(`border-${side}-color`)) ?? style.color,
      })) as [BorderEdge, BorderEdge, BorderEdge, BorderEdge];
      const leftEdge = borders[3].width + length(style, 'padding-left');
      const rightEdge = borders[1].width + length(style, 'padding-right');
      const topEdge = borders[0].width + length(style, 'padding-top', 'y');
      const bottomEdge = borders[2].width + length(style, 'padding-bottom', 'y');
      const radius = (property: string): [number, number] => {
        const values = splitWhitespaceTopLevel(style.get(property));
        const rx = this.resolveLen(style, values[0] ?? '0px', containingWidth, undefined, 'x') ?? 0;
        const ry = this.resolveLen(style, values[1] ?? values[0] ?? '0px', containingWidth, undefined, 'y') ?? rx;
        return [rx, ry];
      };
      const radii = [
        radius('border-top-left-radius'), radius('border-top-right-radius'),
        radius('border-bottom-right-radius'), radius('border-bottom-left-radius'),
      ] as [[number, number], [number, number], [number, number], [number, number]];
      const hasBorder = borders.some(edge => edge.width > 0 && edge.style !== 'none');
      if (leftEdge + rightEdge + topEdge + bottomEdge <= 0 && !hasBorder && style.backgroundColor.a <= 0) continue;
      const metrics = fontMetrics(this.fontStyleOf(style), this.textBackend);
      for (let index = 0; index < lineIndices.length; index++) {
        const fragments = byLine.get(lineIndices[index])!;
        const left = Math.min(...fragments.map(fragment => fragment.x));
        const right = Math.max(...fragments.map(fragment => fragment.x + fragment.width));
        const baseline = fragments[0].y;
        const x = left - (index === 0 ? leftEdge : 0);
        const end = right + (index === lineIndices.length - 1 ? rightEdge : 0);
        fragments[0].inlineDecoration = {
          x, y: baseline - metrics.ascent - topEdge,
          width: end - x, height: metrics.ascent + metrics.descent + topEdge + bottomEdge,
          radius: radii, background: style.backgroundColor, borders,
        };
      }
    }
  }

  private pushPseudoText(pseudoEl: Element, pStyle: ComputedStyle, owner: Element, lineItems: LayoutItemInput[], inheritedSources: ComputedStyle[] = []) {
    const content = pStyle.get('content');
    if (!content || content === 'none' || content === 'normal' || content === '""' || content === "''") return;
    const text = extractContent(content, owner);
    if (!text) return;
    const sources = pStyle.textDecorationLine === 'none' || inheritedSources.includes(pStyle)
      ? inheritedSources : [...inheritedSources, pStyle];
    const lines = [...new Set(sources.flatMap(source => source.textDecorationLine.split(/\s+/).filter(line => line && line !== 'none')))];
    const decoration = lines.join(' ') || 'none';
    const fontStyle = this.fontStyleOf(pStyle);
    const words = segmentText(applyTextTransform(text, pStyle.textTransform), fontStyle, 'normal', this.textBackend);
    for (const w of words) {
      lineItems.push({ kind: 'text', word: w, style: fontStyle, paintStyle: pStyle, lineHeight: pStyle.lineHeight,
        decoration, decorationSources: sources, element: owner } as any);
    }
  }

  private layoutInlineElement(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this.layoutAtomic(el, cs, cb, absX, absY, 'inline-block');
  }

  private layoutAtomic(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, display: string): Box {
    // los SVG dentro de runs inline usan su layout propio (tamaño natural)
    if (el.tagName === 'svg' || el.namespace === 'svg') {
      const box = this._svgImpl(el, cs, cb, absX, absY);
      box.resolveTransform();
      return box;
    }
    // inline-flex / inline-grid: ejecutar el algoritmo real con shrink-to-fit
    if (display === 'inline-flex' || cs.display === 'inline-flex' || display === 'inline-grid' || cs.display === 'inline-grid') {
      let innerCb = cb;
      if (!(cs.display === 'inline-flex' && /^(?:vertical|sideways)-/.test(cs.get('writing-mode')))) {
        const margins = this.readMargins(cs, cb.width);
        const outer = this.measureIntrinsicWidth(el);
        const availableWidth = Math.max(0, cb.width - margins.left - margins.right);
        const known = Math.min(outer, availableWidth);
        innerCb = { ...cb, width: known, inlineFlexWidth: known };
      }
      const box = display.includes('grid')
        ? this.layoutGridBox(el, cs, innerCb, absX, absY)
        : this.layoutFlex(el, cs, innerCb, absX, absY, display);
      box.display = 'inline-block';
      box.isAtomicInline = true;
      const lastLine = box.lineInfos[box.lineInfos.length - 1];
      if (display === 'inline-block' && lastLine) {
        box.baseline = lastLine.baseline - box.y;
      } else if (display === 'inline-flex' && !cs.get('flex-direction').startsWith('column')) {
        // El baseline de una fila flex se determina por el primer flex item.
        // Si ese item no aporta una baseline de texto (por ejemplo un SVG o
        // un bloque vacío), la baseline se sintetiza al final de la caja; no
        // se debe saltar al siguiente item textual. Chromium añade entonces
        // el descendente del strut de la línea exterior.
        const baselineItem = box.children.find(child => !child.isOutOfFlow);
        const itemLine = baselineItem?.lineInfos[0];
        box.baseline = baselineItem && itemLine
          ? itemLine.baseline - box.y
          : baselineItem
            ? baselineItem.y - box.y + (baselineItem.baseline > 0
              ? baselineItem.baseline
              : baselineItem.height + baselineItem.marginBottom)
            : box.height + box.marginBottom;
        box.inlineBaselineNeedsMeasuredStrut = !!baselineItem && !itemLine;
      } else {
        // El baseline de una caja sin línea de texto cae en el borde inferior
        // del margin-box. Box.baseline es local al borde de la caja; el
        // margin-top se incorpora al colocarla en la línea.
        box.baseline = box.height + box.marginBottom;
      }
      box.resolveTransform();
      return this.containsAutoHeight(cs) && cs.get('height') === 'auto'
        ? this.applyContainerSizeContainment(box, cs, cb)
        : box;
    }
    let knownContentWidth: number | undefined;
    if (display === 'inline-block' && (cs.get('width') === 'auto' || cs.get('width') === '')) {
      const margins = this.readMargins(cs, cb.width);
      const padding = this.resolveSideLengths(cs, 'padding', cb.width);
      const borders = this.readBorders(cs, cb.width);
      const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
      const marginExtras = margins.left + margins.right;
      const inlineSizeContained = this.isSizeContainedOnAxis(cs, 'x');
      // maxContentOfChildren devuelve el border-box propio (incluye padding y
      // borde), pero no los márgenes; mantener esa misma referencia al limitar
      // el ancho disponible evita que una palabra final se parta dentro del
      // shrink-to-fit inline-block.
      const containedWidth = inlineSizeContained ? this.intrinsicContainmentSize(cs, 'x', cb.width) : 0;
      const maxContentBorder = inlineSizeContained ? containedWidth + extras : Math.max(0, this.maxContentOfChildren(el, cs));
      const minContentBorder = inlineSizeContained ? containedWidth + extras : Math.max(0, this.measureMinContentWidth(el)) + extras;
      const availableBorder = Math.max(0, cb.width - marginExtras);
      const usedBorder = Math.min(Math.max(minContentBorder, availableBorder), Math.max(minContentBorder, maxContentBorder));
      knownContentWidth = Math.max(0, usedBorder - extras);
    }
    const box = this.layoutBlock(el, cs, {
      width: cb.width, height: cb.height, x: absX, y: absY, box: null, isInitial: false,
    }, absX, absY, knownContentWidth === undefined ? undefined : { knownWidth: knownContentWidth });
    box.display = display;
    box.isAtomicInline = true;
    box.resolveTransform();
    const lastLine = box.lineInfos[box.lineInfos.length - 1];
    if (lastLine && display === 'inline-block' && box.lineInfos.length > 0) {
      box.baseline = lastLine.baseline - box.y;
    } else {
      box.baseline = box.height + box.marginBottom;
    }
    if (this.containsAutoHeight(cs) && cs.get('height') === 'auto') {
      this.applyContainerSizeContainment(box, cs, cb);
    }
    return box;
  }

  // -----------------------------------------------------------------------
  // list-item
  // -----------------------------------------------------------------------
  private layoutListItem(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const box = this.layoutBlock(el, cs, cb, absX, absY);
    const markerText = markerTextForElement(el, cs, this.counterStyles);
    const markerImage = markerImageForElement(el, cs);
    if (!markerText && !markerImage) return box;
    const markerStyle = (el as any)._pseudoMarkerStyle as ComputedStyle | undefined;
    const font = this.fontStyleOf(markerStyle ?? cs);
    const markerWidth = markerImage?.width ?? measureText(markerText, font, false, this.textBackend);
    const markerHeight = markerImage?.height ?? 0;
    const firstLine = box.lineInfos[0];
    const markerX = cs.get('list-style-position') === 'inside'
      ? cs.get('direction') === 'rtl' ? box.contentX + box.contentW - markerWidth : box.contentX
      : box.contentX - markerWidth - Math.max(8, (box.paddingLeft > 0 ? 0 : 8));
    const markerY = firstLine ? firstLine.baseline : box.contentY + cs.fontSizePx * 0.8;
    box.listMarker = {
      type: cs.get('list-style-type'), text: markerText, x: markerX, y: markerY,
      width: markerWidth, height: markerHeight, imageUrl: markerImage?.url ?? null,
    };
    return box;
  }

  // -----------------------------------------------------------------------
  // Estilo → texto
  // -----------------------------------------------------------------------
  private fontStyleCache = new WeakMap<ComputedStyle, { key: string; value: FontStyle }>();

  fontStyleOf(cs: ComputedStyle): FontStyle {
    // Se llama para cada fragmento de texto de cada pasada de layout; el objeto
    // se reutiliza mientras el estilo no cambie (evita basura de GC).
    const wordBreak = cs.get('word-break') || 'normal';
    const declaredOverflowWrap = cs.get('overflow-wrap') || 'normal';
    const wordWrap = cs.get('word-wrap') || 'normal';
    const overflowWrap = declaredOverflowWrap !== 'normal' ? declaredOverflowWrap : wordWrap;
    const lineBreak = cs.get('line-break') || 'auto';
    const rawFontStretch = cs.get('font-stretch') || 'normal';
    const stretchNode = parseLengthValue(rawFontStretch);
    const fontStretch = stretchNode?.type === 'calc'
      ? `${resolveLength(stretchNode, {
          fontSize: cs.fontSizePx, rootFontSize: cs.rootFontSizeRef ?? 16,
          viewportW: cs.viewportRef?.width ?? 1280, viewportH: cs.viewportRef?.height ?? 800,
          containerW: 100, containerH: 100,
        }) ?? 100}%`
      : rawFontStretch;
    const fontKerning = cs.get('font-kerning') || 'auto';
    const fontVariantCaps = cs.get('font-variant-caps') || 'normal';
    const textRendering = cs.get('text-rendering') || 'auto';
    const fontVariantNumeric = cs.get('font-variant-numeric') || 'normal';
    const writingMode = cs.get('writing-mode') || 'horizontal-tb';
    const textOrientation = cs.get('text-orientation') || 'mixed';
    const key = `${cs.fontSizePx}|${cs.fontWeight}|${cs.fontStyle}|${fontStretch}|${fontKerning}|${fontVariantCaps}|${textRendering}|${cs.letterSpacingPx}|${cs.wordSpacingPx}|${fontVariantNumeric}|${wordBreak}|${overflowWrap}|${lineBreak}|${writingMode}|${textOrientation}|${cs.fontFamilyList.join(', ')}`;
    const hit = this.fontStyleCache.get(cs);
    if (hit && hit.key === key) return hit.value;
    const value: FontStyle = {
      family: cs.fontFamilyList.join(', '),
      size: cs.fontSizePx,
      weight: cs.fontWeight,
      style: cs.fontStyle,
      fontStretch,
      fontKerning,
      fontVariantCaps,
      textRendering,
      letterSpacing: cs.letterSpacingPx,
      wordSpacing: cs.wordSpacingPx,
      wordBreak,
      overflowWrap,
      lineBreak,
      fontVariantNumeric,
      writingMode,
      textOrientation,
    };
    this.fontStyleCache.set(cs, { key, value });
    return value;
  }

  whiteSpaceMode(cs: ComputedStyle): WhiteSpaceMode {
    const ws = cs.get('white-space');
    const wrapMode = cs.get('text-wrap-mode') || 'wrap';
    const collapse = cs.get('white-space-collapse') || 'collapse';
    if (collapse === 'collapse') return 'normal';
    if (collapse === 'discard') return 'discard';
    if (collapse === 'preserve') return wrapMode === 'nowrap' ? 'pre' : 'pre-wrap';
    if (collapse === 'preserve-breaks') return 'pre-line';
    if (collapse === 'preserve-spaces') return 'preserve-spaces';
    if (collapse === 'break-spaces') return 'break-spaces';
    if (ws === 'pre') return wrapMode === 'wrap' ? 'pre-wrap' : 'pre';
    if (ws === 'pre-wrap') return wrapMode === 'nowrap' ? 'pre' : 'pre-wrap';
    if (ws === 'pre-line') return 'pre-line';
    if (ws === 'break-spaces') return 'break-spaces';
    if (ws === 'nowrap') return wrapMode === 'wrap' ? 'normal' : 'nowrap';
    return 'normal';
  }

  // -----------------------------------------------------------------------
  // Medición intrínseca
  // -----------------------------------------------------------------------
  private measuring = new Set<number>();

  measureIntrinsicWidth(el: Element): number {
    const style = el._computedStyle as ComputedStyle | undefined;
    if (!style || style.display === 'none') return 0;
    const version = this.intrinsicVersion;
    const cached = this.intrinsicCache.get(el.uid);
    if (cached && cached.version === version) return cached.width;
    // Guardia de re-entrada: medir un elemento que ya se está midiendo
    // (shrink-to-fit dentro de la medición) sin recursión infinita.
    if (this.measuring.has(el.uid)) {
      if (el.tagName === 'img') return this.replacedIntrinsicWidth(el, style);
      if (el.tagName === 'input' || el.tagName === 'textarea' || el.tagName === 'button' || el.tagName === 'select') return this.inputIntrinsicWidth(el, style);
      if (el.tagName === 'svg') return this.svgIntrinsicWidth(el, style);
      if (this.isFlexContainerStyle(style)) return this.flexMaxContent(el, style);
      // texto puro sin layout (suma de palabras + reemplazados)
      const margins = this.readMargins(style, undefined);
      return this.maxContentOfChildren(el, style) + margins.left + margins.right;
    }
    this.measuring.add(el.uid);
    try {
      return this.measureIntrinsicWidthInner(el, style, version);
    } finally {
      this.measuring.delete(el.uid);
    }
  }

  /** Intrinsic physical inline extent of a vertical box with auto height. */
  measureVerticalInlineContentHeight(
    el: Element, style: ComputedStyle, width: number, minimum: boolean, boxModelPercentageBasis?: number,
  ): number {
    const probe = this.layoutElement(el, style, {
      width, height: null, availableHeight: minimum ? 0 : INTRINSIC_SENTINEL, boxModelPercentageBasis,
      x: 0, y: 0, box: null, isInitial: false,
    }, 0, 0, { isFormattingContextRoot: true, marginTopApplied: true });
    return this.verticalInlineContribution(probe, true);
  }

  private verticalInlineContribution(box: Box, root = false): number {
    const style = box.style;
    const vertical = /^(?:vertical|sideways)-/.test(style.get('writing-mode'));
    if (!vertical || !root && style.get('height') !== 'auto' || this.isReplaced(box.element) ||
        this.containsAutoHeight(style) || preferredAspectRatio(box.element, style) !== null ||
        this.isFlexContainerStyle(style) || style.display === 'grid' || style.display === 'table') {
      return box.height;
    }

    // The probe lays out nested vertical blocks with an artificial available
    // height. Their used heights can equal that limit even though their
    // contents occupy a much smaller inline extent.
    let height = Math.max(0, ...box.lineInfos.map(line => line.width));
    for (const child of box.children) {
      if (child.isOutOfFlow || child.isAtomicInline) continue;
      height = Math.max(height, this.verticalInlineContribution(child) + child.marginTop + child.marginBottom);
    }
    const extras = box.paddingTop + box.paddingBottom + box.borders[0].width + box.borders[2].width;
    const cssExtras = style.boxSizing === 'border-box' ? 0 : extras;
    const min = this.resolveLen(style, style.get('min-height'), undefined, undefined, 'y');
    const max = this.resolveLen(style, style.get('max-height'), undefined, undefined, 'y');
    height += extras;
    if (max !== null) height = Math.min(height, max + cssExtras);
    if (min !== null) height = Math.max(height, min + cssExtras);
    return Math.max(height, extras);
  }

  private measureIntrinsicWidthInner(el: Element, style: ComputedStyle, version: number): number {
    let width = 0;
    const specifiedWidth = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    const inlineSizeContained = this.isSizeContainedOnAxis(style, 'x');
    if (specifiedWidth !== null) {
      // width explícito participa de la contribución max-content incluso en
      // inline-flex/grid; medir solo sus descendientes devolvía el ancho del
      // rótulo e ignoraba, por ejemplo, botones de icono con caja de 34px.
      const padding = this.resolveSideLengths(style, 'padding', undefined);
      const borders = this.readBorders(style, undefined);
      const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
      width = (style.boxSizing === 'border-box' ? specifiedWidth : specifiedWidth + extras);
      const margins = this.readMargins(style, undefined);
      width += margins.left + margins.right;
    } else if (inlineSizeContained) {
      const padding = this.resolveSideLengths(style, 'padding', undefined);
      const borders = this.readBorders(style, undefined);
      const margins = this.readMargins(style, undefined);
      width = this.intrinsicContainmentSize(style, 'x') + padding[1] + padding[3] +
        borders[1].width + borders[3].width + margins.left + margins.right;
    } else if (el.tagName === 'img') {
      width = this.replacedIntrinsicWidth(el, style);
    } else if (el.tagName === 'svg') {
      width = this.svgIntrinsicWidth(el, style);
    } else if (el.tagName === 'audio') {
      width = 300;
    } else if (el.tagName === 'canvas' || el.tagName === 'video') {
      const w = parseFloat(el.getAttribute('width') ?? String((el as any)._mediaSession?.width || 300));
      width = isNaN(w) ? 300 : w;
    } else if (el.tagName === 'button' && this.isFlexContainerStyle(style)) {
      // A button with `display:flex` measures its flex items (including
      // descendants hidden by media queries), not its native text label.
      width = this.flexMaxContent(el, style);
    } else if (el.tagName === 'input' || el.tagName === 'button' || el.tagName === 'select' || el.tagName === 'textarea') {
      width = this.inputIntrinsicWidth(el, style);
    } else if (el.tagName === 'br') {
      width = 0;
    } else if (this.isFlexContainerStyle(style)) {
      // Σ contribuciones border-box + gaps reales (no espacios colapsados)
      width = this.flexMaxContent(el, style);
    } else {
      const box = this.layoutElement(el, style, {
        width: INTRINSIC_SENTINEL, height: null, x: 0, y: 0, box: null, isInitial: false,
      }, 0, 0);
      width = box.width + box.marginLeft + box.marginRight;
      if (width >= INTRINSIC_SENTINEL - 1) {
        width = this.maxContentOfChildren(el, style);
      }
    }
    this.intrinsicCache.set(el.uid, { version, width });
    return width;
  }

  private maxContentOfChildren(el: Element, style: ComputedStyle): number {
    const pw = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const bw = borders[1].width + borders[3].width;
    let maxW = 0;
    const flow = this.flowItemsOf(el);
    for (const s of flow.seq) {
      if (s.kind === 'block') {
        maxW = Math.max(maxW, this.measureIntrinsicWidth(s.element));
      }
    }
    let textW = 0;
    const font = this.fontStyleOf(style);
    let pending = 0;
    for (const item of flow.inlineRun) {
      if (item.itemType === 'text') {
        const words = segmentText(applyTextTransform((item.node as Text).data, style.textTransform), font, this.whiteSpaceMode(style), this.textBackend);
        for (const w of words) {
          textW += Math.max(w.spaceBefore, pending) + w.width;
          pending = w.spaceAfter ?? 0;
        }
      } else if (item.itemType === 'atomic' || item.itemType === 'element') {
        textW += pending + this.measureIntrinsicWidth(item.node as Element);
        pending = 0;
      }
    }
    maxW = Math.max(maxW, textW);
    return maxW + pw[1] + pw[3] + bw;
  }

  measureMinContentWidth(el: Element): number {
    const style = el._computedStyle as ComputedStyle | undefined;
    if (!style) return 0;
    const version = this.intrinsicVersion;
    const cached = this.minContentCache.get(el.uid);
    if (cached && cached.version === version) return cached.width;
    let width = 0;
    const replaced = ['img', 'svg', 'canvas', 'video', 'input', 'textarea', 'select'].includes(el.tagName);
    const explicitWidth = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    const inlineSizeContained = this.isSizeContainedOnAxis(style, 'x');
    if (explicitWidth !== null && !replaced && !this.isFlexContainerStyle(style)) {
      const padding = this.resolveSideLengths(style, 'padding', undefined);
      const borders = this.readBorders(style, undefined);
      const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
      width = style.boxSizing === 'border-box' ? Math.max(0, explicitWidth - extras) : explicitWidth;
    } else if (inlineSizeContained && explicitWidth === null && !replaced) {
      width = this.intrinsicContainmentSize(style, 'x');
    } else if (replaced && explicitWidth !== null) {
      // The automatic minimum of a replaced flex item is its border-box
      // min-content size. `measureIntrinsicWidth()` includes margins for
      // explicit widths, but margins are accounted for separately by flexbox;
      // including them here can make a 13px checkbox grow to 20px.
      const padding = this.resolveSideLengths(style, 'padding', undefined);
      const borders = this.readBorders(style, undefined);
      const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
      width = style.boxSizing === 'border-box' ? explicitWidth : explicitWidth + extras;
    } else if (replaced) {
      const specifiedWidth = style.get('width').trim();
      // Una imagen escalada con width:% sigue al tamaño disponible del flex
      // item; su ancho natural no debe congelar ese item en min-content.
      if (/^(img|svg|canvas|video|input|textarea|select)$/.test(el.tagName) && /%$/.test(specifiedWidth)) {
        width = 0;
      } else if (el.tagName === 'input' || el.tagName === 'textarea' || el.tagName === 'select') {
        // Input intrinsic widths are border-box sizes and do not include CSS
        // margins; those are added by the flex-item sizing algorithm.
        width = this.inputIntrinsicWidth(el, style);
      } else {
        width = this.measureIntrinsicWidth(el);
      }
    } else if (this.isFlexContainerStyle(style)) {
      // nowrap: Σ min-content de los items + gaps reales
      width = this.flexMinContent(el, style);
    } else if (style.get('text-wrap-mode') === 'nowrap' || this.whiteSpaceMode(style) === 'pre') {
      // Sin puntos de corte suaves, min-content coincide con el ancho de la
      // línea max-content. Tratar cada palabra como un corte válido permitía
      // que `min-width:auto` encogiera flex items aunque su texto tuviera
      // `white-space:nowrap`, desplazando a sus hermanos.
      const margins = this.readMargins(style, undefined);
      const padding = this.resolveSideLengths(style, 'padding', undefined);
      const borders = this.readBorders(style, undefined);
      const extras = padding[1] + padding[3] + borders[1].width + borders[3].width;
      width = Math.max(0, this.measureIntrinsicWidth(el) - margins.left - margins.right - extras);
    } else {
      // Las palabras sin espacio colapsable entre ellas se concatenan aunque
      // cambien de nodo/elemento inline: min-content de "Nebula<em>Labs</em>"
      // es "NebulaLabs". Los elementos inline se expanden en el recorrido.
      let maxWord = 0;
      const state = { run: '', runW: 0, pending: 0 };
      const flushRun = () => {
        if (state.run) { maxWord = Math.max(maxWord, state.runW); state.run = ''; state.runW = 0; }
      };
      const walk = (owner: Element, ownerStyle: ComputedStyle) => {
        const font = this.fontStyleOf(ownerStyle);
        const flow = this.flowItemsOf(owner);
        for (const s of flow.seq) {
          if (s.kind === 'block') {
            flushRun();
            state.pending = 0;
            maxWord = Math.max(maxWord, this.measureMinContentWidth(s.element));
            continue;
          }
          for (const item of s.run) {
            if (item.itemType === 'text') {
              const words = segmentText(applyTextTransform((item.node as Text).data, ownerStyle.textTransform), font, this.whiteSpaceMode(ownerStyle), this.textBackend);
              for (const w of words) {
                if (w.spaceBefore > 0 || state.pending > 0) flushRun();
                const wordBreak = ownerStyle.get('word-break');
                const overflowWrap = ownerStyle.get('overflow-wrap') !== 'normal'
                  ? ownerStyle.get('overflow-wrap') : ownerStyle.get('word-wrap');
                if (wordBreak === 'break-all' || overflowWrap === 'anywhere') {
                  // break-all and anywhere create real min-content break
                  // opportunities. break-word remains emergency-only and
                  // keeps the full word's min-content contribution.
                  flushRun();
                  const widths = w.emergencyBreaks?.map(part => part.width) ?? [w.width];
                  for (const width of widths) maxWord = Math.max(maxWord, width);
                  state.pending = w.spaceAfter ?? 0;
                  continue;
                }
                state.run += w.text;
                state.runW += w.width;
                state.pending = w.spaceAfter ?? 0;
              }
            } else if (item.itemType === 'atomic') {
              const childStyle = item.style;
              const childEl = item.node as Element;
              // Una imagen al 100% dentro de un flex-item toma el ancho del
              // contenedor y no fija su min-content al ancho intrínseco. El
              // caso directo ya se filtra arriba; aquí se cubren wrappers.
              const inner = ['img', 'svg', 'canvas', 'video', 'input', 'textarea', 'select'].includes(childEl.tagName) && /%$/.test(childStyle.get('width').trim())
                ? 0
                : this.measureIntrinsicWidth(childEl);
              if (state.pending > 0) { flushRun(); maxWord = Math.max(maxWord, inner); state.pending = 0; }
              else { state.run += '\uFFFC'; state.runW += inner; }
              void childStyle;
            } else if (item.itemType === 'element') {
              const childEl = item.node as Element;
              const childStyle = (childEl._computedStyle ?? ownerStyle) as ComputedStyle;
              const hadGap = state.pending > 0;
              if (hadGap) { flushRun(); state.pending = 0; }
              // expandir el elemento inline continuando el run actual
              walk(childEl, childStyle);
            }
          }
        }
      };
      walk(el, style);
      flushRun();
      width = maxWord;
    }
    this.minContentCache.set(el.uid, { version, width });
    return width;
  }

  /** Aporte min-content en caja exterior, sin sumar dos veces padding/borde. */
  measureMinContentBorderWidth(el: Element): number {
    const style = el._computedStyle as ComputedStyle | undefined;
    if (!style) return 0;
    const inner = this.measureMinContentWidth(el);
    const alreadyOuter = ['input', 'textarea', 'select'].includes(el.tagName) ||
      this.isFlexContainerStyle(style);
    if (alreadyOuter) return inner;
    const padding = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    return inner + padding[1] + padding[3] + borders[1].width + borders[3].width;
  }

  replacedIntrinsicWidth(img: Element, style: ComputedStyle): number {
    const w = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    if (w !== null) return w;
    const attrW = parseFloat(img.getAttribute('width') ?? '');
    if (!isNaN(attrW)) return attrW;
    const natural = (img as any)._loadedImage?.naturalWidth;
    if (natural) return natural;
    return 0;
  }

  svgIntrinsicWidth(svg: Element, style: ComputedStyle): number {
    const w = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    if (w !== null) return w;
    const attrW = parseFloat(svg.getAttribute('width') ?? '');
    if (!isNaN(attrW)) return attrW;
    return 300;
  }

  inputIntrinsicWidth(input: Element, style: ComputedStyle): number {
    const t = input.type;
    if (t === 'checkbox' || t === 'radio') return 13;
    const padding = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const padBorderW = padding[1] + padding[3] + borders[1].width + borders[3].width;
    const addBox = (contentW: number) => style.boxSizing === 'border-box'
      ? contentW
      : contentW + padBorderW;
    if (t === 'button' || t === 'submit' || t === 'reset') {
      const font = this.fontStyleOf(style);
      // max-content vía items de flujo: texto colapsado + hijos atómicos (iconos)
      // + el gap propio del contenedor (CSS: max-content contribution)
      const flow = this.flowItemsOf(input);
      let inner = 0;
      let itemCount = 0;
      let pending = 0;
      for (const item of flow.inlineRun) {
        if (item.itemType === 'text') {
          const words = segmentText(applyTextTransform((item.node as Text).data, style.textTransform), font, this.whiteSpaceMode(style), this.textBackend);
          let frag = 0;
          for (const w of words) {
            frag += Math.max(w.spaceBefore, pending) + w.width;
            pending = w.spaceAfter ?? 0;
          }
          if (frag > 0) { inner += frag; itemCount++; }
        } else if (item.itemType === 'atomic' || item.itemType === 'element') {
          // Un espacio colapsable al final del nodo de texto separa el texto
          // del siguiente inline atómico (p. ej. "Anual <span>−20 %</span>").
          inner += pending + this.measureIntrinsicWidth(item.node as Element);
          pending = 0;
          itemCount++;
        }
      }
      if (itemCount === 0) {
        // sin items de flujo: usar textContent colapsado (value/label)
        const raw = input.tagName === 'input' ? (input.getAttribute('value') ?? '') : (input.textContent ?? '');
        const label = raw.replace(/[ \t\n\r\f]+/g, ' ').trim();
          inner = measureText(label, font, false, this.textBackend);
      } else if (itemCount > 1) {
        const gap = this.resolveLen(style, style.get('column-gap'), undefined, undefined, 'x') ?? 0;
        inner += gap * (itemCount - 1);
      }
      return inner + padBorderW;
    }
    const w = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    if (w !== null) return addBox(w);
    if (t === 'text' || t === 'email' || t === 'search' || t === 'url' || t === 'tel' || t === 'password' || input.tagName === 'textarea') {
      const sizeAttr = input.tagName === 'textarea' ? input.getAttribute('cols') : input.getAttribute('size');
      const parsedSize = Number.parseInt(sizeAttr ?? '', 10);
      const size = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 20;
      const font = this.fontStyleOf(style);
      // Chrome's default text control is approximately 20ch plus its internal
      // control inset. Include author padding/border in the border-box size.
      const contentW = measureText('0'.repeat(size), font, false, this.textBackend) + font.size * 1.8;
      return contentW + padBorderW;
    }
    return 175 + padBorderW;
  }

  // -----------------------------------------------------------------------
  // Extensión de overflow
  // -----------------------------------------------------------------------
  private measureOverflowExtent(box: Box, axis: 'x' | 'y'): number {
    let extent = axis === 'x' ? box.contentW : box.contentH;
    const contentX = box.contentX;
    const contentY = box.contentY;
    const walk = (b: Box) => {
      for (const child of b.children) {
        if (child.isOutOfFlow) continue;
        const endX = child.x + child.marginBoxW;
        const endY = child.y + child.marginBoxH;
        if (axis === 'x') extent = Math.max(extent, endX - contentX);
        else extent = Math.max(extent, endY - contentY);
        if (!child.scroll) walk(child);
      }
      for (const f of b.fragments) {
        if (axis === 'x') extent = Math.max(extent, f.x + f.width - contentX);
        else extent = Math.max(extent, f.y + 16 - contentY);
      }
    };
    walk(box);
    return Math.max(extent, axis === 'x' ? box.contentW : box.contentH);
  }

  /** Extensión de flujo hasta márgenes descendientes colapsados al borde del BFC. */
  private measureFormattingContextExtent(box: Box): number {
    let bottom = box.contentY + box.contentH;
    const walk = (parent: Box) => {
      for (const child of parent.children) {
        if (child.isOutOfFlow || child.positioned === 'absolute' || child.positioned === 'fixed') continue;
        if (child.multiColumnFragments?.length) {
          for (const fragment of child.multiColumnFragments) {
            bottom = Math.max(bottom, fragment.y + fragment.height + child.marginBottom);
          }
        } else {
          bottom = Math.max(bottom, child.y + child.height + child.marginBottom);
        }
        if (!child.scroll && child.style.overflowX === 'visible' && child.style.overflowY === 'visible') walk(child);
      }
    };
    walk(box);
    return Math.max(box.contentH, bottom - box.contentY);
  }

  // -----------------------------------------------------------------------
  // Posicionamiento absoluto (segunda fase)
  // -----------------------------------------------------------------------
  private pendingAbsolutes: Array<{ el: Element; cs: ComputedStyle; staticX: number; staticY: number }> = [];
  /** Elementos con absolutos registrados en la pasada en curso. */
  private absOwners: Element[] = [];

  /** Flex/grid registran absolutos directamente; deben anotarse igual. */
  registerAbsOwner(el: Element) {
    if (this.absOwners[this.absOwners.length - 1] !== el && !this.absOwners.includes(el)) {
      this.absOwners.push(el);
    }
  }

  processPendingAbsolutes(rootBox: Box) {
    // Solo los elementos que registraron absolutos en ESTA pasada (antes se
    // recorría el documento entero buscando _absChildren).
    const owners = this.absOwners;
    for (const el of owners) {
      const abs = (el as any)._absChildren as FlowAbsItem[] | undefined;
      if (!abs || abs.length === 0) continue;
      const ownerBox = (el as any)._primaryBox as Box | undefined;
      const staticOriginX = ownerBox?.contentX ?? 0;
      const staticOriginY = ownerBox?.contentY ?? 0;
      for (const item of abs) {
        // `staticX/Y` salen del flujo local del dueño. La fase absoluta trabaja
        // con coordenadas del documento; conservar el origen evita que hijos
        // sin inset explícito (incluidos pseudo-elementos) salten a (0, 0).
        const isFixed = item.style.position === 'fixed';
        this.layoutAbsolute(item.element, item.style,
          isFixed ? item.staticX : staticOriginX + item.staticX,
          isFixed ? item.staticY : staticOriginY + item.staticY);
      }
    }
    // Ninguna entrada sobrevive a la pasada: si un elemento deja de tener
    // absolutos, su registro se descarta.
    for (const el of owners) (el as any)._absChildren = undefined;
    void rootBox;
  }

  layoutAbsolute(el: Element, cs: ComputedStyle, staticX: number, staticY: number): Box {
    const cbInfo = this.findContainingBlock(el, cs);
    const cb = cbInfo.cb;
    const isFixed = cs.position === 'fixed';

    const containerW = cb.width;
    const containerH = cb.height ?? this.viewport.height;

    const top = this.resolveLen(cs, cs.get('top'), undefined, containerH, 'y');
    const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, containerH, 'y');
    const left = this.resolveLen(cs, cs.get('left'), containerW, undefined, 'x');
    const right = this.resolveLen(cs, cs.get('right'), containerW, undefined, 'x');

    const margins = this.readMargins(cs, containerW);
    const pw = this.resolveSideLengths(cs, 'padding', containerW);
    const borders = this.readBorders(cs, containerW);
    const padW = pw[1] + pw[3];
    const borderW = borders[1].width + borders[3].width;

    const availW = containerW;
    const widthRaw = cs.get('width');
    const explicitW = this.resolveInlineSize(el, cs, widthRaw, containerW);
    let width: number;
    let intrinsicWidthIsOuterBox = false;
    if (explicitW !== null) {
      width = cs.boxSizing === 'border-box' ? Math.max(0, explicitW - padW - borderW) : explicitW;
    } else if (left !== null && right !== null) {
      width = Math.max(0, availW - left - right - margins.left - margins.right - padW - borderW);
    } else {
      const intrinsic = Math.max(0, this.measureIntrinsicWidth(el) - margins.left - margins.right);
      const spaceFor = availW - (left ?? 0) - (right ?? 0) - margins.left - margins.right - padW - borderW;
      // measureIntrinsicWidth devuelve el border-box. Mantener esa referencia
      // también en el límite disponible evita restar padding/borde una segunda
      // vez al anclar el border-box al inset derecho.
      width = Math.min(intrinsic, Math.max(0, spaceFor + padW + borderW));
      intrinsicWidthIsOuterBox = true;
    }
    const minW = this.resolveInlineSize(el, cs, cs.get('min-width'), containerW);
    const maxW = this.resolveInlineSize(el, cs, cs.get('max-width'), containerW);
    const toWidthSpace = (value: number) => {
      if (intrinsicWidthIsOuterBox) {
        return cs.boxSizing === 'border-box' ? value : value + padW + borderW;
      }
      return cs.boxSizing === 'border-box' ? Math.max(0, value - padW - borderW) : value;
    };
    if (maxW !== null) width = Math.min(width, toWidthSpace(maxW));
    if (minW !== null) width = Math.max(width, toWidthSpace(minW));

    const fixedToViewport = isFixed && !cbInfo.box;
    const cbX = fixedToViewport ? 0 : cb.x;
    const cbY = fixedToViewport ? 0 : cb.y;
    let x: number;
    if (left !== null) {
      x = cbX + left + margins.left;
    } else if (right !== null) {
      const outerWidth = width + (intrinsicWidthIsOuterBox ? 0 : padW + borderW);
      x = cbX + availW - right - margins.right - outerWidth;
    } else if (margins.leftAuto && margins.rightAuto) {
      const outerWidth = width + (intrinsicWidthIsOuterBox ? 0 : padW + borderW);
      x = cbX + (availW - outerWidth) / 2;
    } else {
      x = staticX + margins.left;
    }

    const explicitH = this.resolveLen(cs, cs.get('height'), undefined, containerH, 'y');
    let yGuess: number;
    if (top !== null) yGuess = cbY + top;
    else if (bottom !== null) yGuess = cbY; // se recolocará tras conocer la altura
    else yGuess = staticY + margins.top;

    // With auto dimensions, opposing insets stretch an absolutely positioned
    // non-replaced box to fill the containing block. Block boxes already fill
    // their available width in normal layout, but inline boxes become atomic
    // inline-blocks and otherwise shrink to their intrinsic width (zero for an
    // empty overlay such as a masked background). Give the used dimensions to
    // layout before descending so children see the same definite containing
    // size as the final positioned box.
    let layoutStyle = cs;
    const replaced = /^(img|svg|canvas|input|textarea|select|button|video|audio|iframe|object|embed)$/.test(el.tagName);
    const inlineLevel = /^(inline|inline-block|inline-flex|inline-grid|inline-table|ruby)$/.test(cs.display);
    const stretchWidth = widthRaw === 'auto' && left !== null && right !== null && inlineLevel && !replaced;
    const stretchHeight = explicitH === null && top !== null && bottom !== null;
    if (stretchWidth || stretchHeight) {
      const longhands = new Map(cs.longhands);
      if (stretchWidth) {
        const usedWidth = cs.boxSizing === 'border-box' ? width + padW + borderW : width;
        longhands.set('width', `${usedWidth}px`);
      }
      if (stretchHeight) {
      const padding = this.resolveSideLengths(cs, 'padding', containerW);
      const borders = this.readBorders(cs, containerW);
      const verticalExtras = padding[0] + padding[2] + borders[0].width + borders[2].width;
      let contentHeight = Math.max(0,
        containerH - top - bottom - margins.top - margins.bottom - verticalExtras);
      const minHeight = this.resolveLen(cs, cs.get('min-height'), undefined, containerH, 'y');
      const maxHeight = this.resolveLen(cs, cs.get('max-height'), undefined, containerH, 'y');
      const toContentHeight = (value: number) => cs.boxSizing === 'border-box'
        ? Math.max(0, value - verticalExtras)
        : value;
      if (minHeight !== null) contentHeight = Math.max(contentHeight, toContentHeight(minHeight));
      if (maxHeight !== null) contentHeight = Math.min(contentHeight, toContentHeight(maxHeight));

      const usedHeight = cs.boxSizing === 'border-box' ? contentHeight + verticalExtras : contentHeight;
      longhands.set('height', `${usedHeight}px`);
      }
      layoutStyle = new ComputedStyle(el, longhands, cs.customProps);
      layoutStyle.parentFontSize = cs.parentFontSize;
      layoutStyle.parentWeight = cs.parentWeight;
      layoutStyle.viewportRef = cs.viewportRef;
      layoutStyle.rootFontSizeRef = cs.rootFontSizeRef;
    }

    const childBox = this.layoutElement(el, layoutStyle, {
      width, height: containerH, x, y: yGuess, box: cbInfo.box, isInitial: false,
    }, x, yGuess, { xIncludesMargin: true });
    (el as any)._primaryBox = childBox;
    childBox.isOutOfFlow = true;
    childBox.positioned = cs.position;

    // Posición Y
    let y: number;
    if (top !== null) {
      y = cbY + top + margins.top;
    } else if (bottom !== null) {
      y = cbY + containerH - bottom - margins.bottom - childBox.marginBoxH;
    } else {
      y = staticY + margins.top;
    }
    const dy = y - childBox.y;
    if (dy !== 0) this.shiftBox(childBox, 0, dy);
    childBox.y = y;
    childBox.x = x;

    // Adjuntar al containing block
    if (cbInfo.box) {
      cbInfo.box.children.push(childBox);
    } else {
      this.rootAbsoluteBoxes.push(childBox);
    }
    return childBox;
  }

  findContainingBlock(el: Element, cs: ComputedStyle): { cb: ContainingBlock; box: Box | null } {
    // Los pseudoelementos absolutos viven en el árbol de layout, pero no en el
    // árbol DOM consultable. Su dueño es su padre CSS y debe participar en la
    // búsqueda del containing block (p.ej. `li::before` dentro de un `li`
    // relativo); sin este enlace se anclaban al viewport y todos acababan en
    // la esquina superior izquierda.
    const pseudoOwner = cs.position === 'absolute' ? (el as any)._pseudoOwner as Element | undefined : undefined;
    let p = pseudoOwner ?? el.parentElement;
    while (p) {
      const pBox = (p as any)._primaryBox as Box | undefined;
      const pStyle = p._computedStyle as ComputedStyle | undefined;
      const establishesTransformCB = pStyle && (
        pStyle.get('transform') !== 'none' || pStyle.get('translate') !== 'none' ||
        pStyle.get('rotate') !== 'none' || pStyle.get('scale') !== 'none' ||
        pStyle.get('perspective') !== 'none' || pStyle.get('filter') !== 'none' ||
        (pStyle.get('backdrop-filter') || 'none') !== 'none' ||
        (pStyle.get('-webkit-backdrop-filter') || 'none') !== 'none' ||
        pStyle.hasContainment('layout') || pStyle.hasContainment('paint'));
      const establishesPositionCB = pStyle && cs.position === 'absolute' && pStyle.position !== 'static';
      if (pStyle && (establishesTransformCB || establishesPositionCB)) {
        if (pBox) {
          return {
            cb: {
              width: pBox.paddingBoxW, height: pBox.paddingBoxH || null,
              x: pBox.paddingBoxX, y: pBox.paddingBoxY,
              box: pBox, isInitial: false,
            },
            box: pBox,
          };
        }
        break;
      }
      p = p.parentElement;
    }
    return {
      cb: { width: this.viewport.width, height: this.viewport.height, x: 0, y: 0, box: null, isInitial: true },
      box: null,
    };
  }

  /** Crea un elemento virtual para texto anónimo en flex/grid. */
  /** Propiedades CSS que SÍ se heredan (las anónimas solo heredan estas). */
  static INHERITED_PROPS = new Set([
    'color', 'color-scheme', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-kerning',
    'font-variant', 'font-variant-caps', 'font-variant-numeric', 'text-rendering',
    'text-wrap-mode', 'text-wrap-style', 'line-height', 'letter-spacing', 'word-spacing', 'text-align',
    'text-transform', 'text-decoration-line', 'text-decoration-color', 'text-shadow',
    'text-decoration-skip-ink', 'text-underline-offset', 'text-indent', 'white-space', 'white-space-collapse', 'word-break', 'overflow-wrap', 'word-wrap', 'line-break',
    'text-align-last', 'text-justify', 'direction', 'visibility', 'pointer-events', 'cursor', 'quotes', 'list-style-type',
    'list-style-position', 'list-style-image', 'orphans', 'widows',
    'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width', 'flood-color', 'flood-opacity',
    'lighting-color', 'color-interpolation-filters', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
    'stroke-dasharray', 'stroke-dashoffset', 'clip-rule', 'paint-order', 'marker-start', 'marker-mid', 'marker-end',
    'border-collapse', 'border-spacing', 'empty-cells', 'caption-side', 'user-select', 'accent-color',
    'writing-mode', 'text-orientation', 'image-rendering',
  ]);

  isFlexContainerStyle(style: ComputedStyle): boolean {
    const d = style.display;
    return d === 'flex' || d === 'inline-flex';
  }

  /** Contenido max-content de un contenedor flex: Σ contribuciones
   * border-box de los items + gaps reales del contenedor (NO los espacios
   * colapsados, que entre items flex son el gap). */
  flexMaxContent(el: Element, style: ComputedStyle): number {
    const pw = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const bw = borders[1].width + borders[3].width;
    const isFlexRow = style.get('flex-direction').startsWith('row');
    const verticalWriting = /^(?:vertical|sideways)/i.test(style.get('writing-mode'));
    const mainIsX = isFlexRow !== verticalWriting;
    const gap = this.resolveLen(style, isFlexRow ? style.get('column-gap') : style.get('row-gap'), undefined, undefined, 'x') ?? 0;
    const parts = this.flexItemBounds(el);
    // La contribución de ancho suma los items cuando el eje principal cae en
    // X (incluida una columna en escritura vertical); en el caso contrario,
    // el ancho es una contribución del eje cruzado.
    const total = mainIsX ? parts.reduce((a, b) => a + b, 0) : parts.reduce((a, b) => Math.max(a, b), 0);
    const gaps = mainIsX ? Math.max(0, parts.length - 1) * gap : 0;
    return total + gaps + pw[1] + pw[3] + bw;
  }

  /** Contenido min-content de un contenedor flex/grid (nowrap):
   * Σ min-content de los items + gaps. */
  flexMinContent(el: Element, style: ComputedStyle): number {
    const pw = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const bw = borders[1].width + borders[3].width;
    const isFlexRow = style.get('flex-direction').startsWith('row');
    const verticalWriting = /^(?:vertical|sideways)/i.test(style.get('writing-mode'));
    const mainIsX = isFlexRow !== verticalWriting;
    const gap = this.resolveLen(style, isFlexRow ? style.get('column-gap') : style.get('row-gap'), undefined, undefined, 'x') ?? 0;
    const parts = this.flexItemMinParts(el);
    const wraps = style.get('flex-wrap') === 'wrap' || style.get('flex-wrap') === 'wrap-reverse';
    // Un flex row con wrap puede dividir los items en líneas: su contribución
    // min-content horizontal es el item más ancho, no la suma de todos como
    // en nowrap. Sumar los indicadores del hero inflaba el ancho mínimo y
    // hacía que el contenido centrado se saliera del viewport móvil.
    const total = mainIsX
      ? (wraps ? parts.reduce((a, b) => Math.max(a, b), 0) : parts.reduce((a, b) => a + b, 0))
      : parts.reduce((a, b) => Math.max(a, b), 0);
    const gaps = mainIsX && !wraps ? Math.max(0, parts.length - 1) * gap : 0;
    return total + gaps + pw[1] + pw[3] + bw;
  }

  /** Partes max-content de los items flex: nodos de texto contiguos → un
   * item anónimo; elementos → su intrinsic. */
  private flexItemBounds(el: Element): number[] {
    const parts: number[] = [];
    let textBuf = '';
    const style = el._computedStyle as ComputedStyle;
    const flush = () => {
      const text = anonymousItemText(textBuf, style);
      textBuf = '';
      if (text !== null) {
        let sum = 0;
        let pending = 0;
        const font = this.fontStyleOf(style);
        const words = segmentText(applyTextTransform(text, style.textTransform), font, this.whiteSpaceMode(style), this.textBackend);
        for (const w of words) {
          sum += Math.max(w.spaceBefore, pending) + w.width;
          pending = w.spaceAfter ?? 0;
        }
        if (sum > 0) parts.push(sum);
      }
    };
    const consider = (child: Element) => {
      const st = child._computedStyle as ComputedStyle | undefined;
      if (!st || st.display === 'none') return;
      if (st.position === 'absolute' || st.position === 'fixed') return;
      flush();
      parts.push(this.measureIntrinsicWidth(child));
    };
    const pb = (el as any)._pseudoBefore as Element | undefined;
    const pa = (el as any)._pseudoAfter as Element | undefined;
    if (pb?._computedStyle) consider(pb);
    for (const child of el.childNodes) {
      if (child.nodeType === 1) consider(child as Element);
      else if (child.nodeType === 3) {
        textBuf += (child as Text).data;
      }
    }
    flush();
    if (pa?._computedStyle) consider(pa);
    return parts;
  }

  private flexItemMinParts(el: Element): number[] {
    const parts: number[] = [];
    let textBuf = '';
    const flush = () => {
      const style = el._computedStyle as ComputedStyle;
      const text = anonymousItemText(textBuf, style);
      textBuf = '';
      if (text === null) return;
      const font = this.fontStyleOf(style);
      const words = segmentText(applyTextTransform(text, style.textTransform), font, this.whiteSpaceMode(style), this.textBackend);
      const textRun = Math.max(...words.map(w => w.width), 0);
      if (textRun > 0) parts.push(textRun);
    };
    const consider = (child: Element) => {
      const st = child._computedStyle as ComputedStyle | undefined;
      if (!st || st.display === 'none') return;
      if (st.position === 'absolute' || st.position === 'fixed') return;
      flush();
      parts.push(this.measureMinContentBorderWidth(child));
    };
    for (const child of el.childNodes) {
      if (child.nodeType === 1) consider(child as Element);
      else if (child.nodeType === 3) {
        textBuf += (child as Text).data;
      }
    }
    flush();
    return parts;
  }

  makeAnonymousTextElement(text: string, parentStyle: ComputedStyle): Element {
    const el = new Element('#text');
    el.appendChild(new Text(text));
    // Un item anónimo de texto NO hereda propiedades no heredables del
    // contenedor (padding, border, background…): solo las heredadas.
    const longhands = new Map<string, string>();
    for (const [prop, value] of parentStyle.longhands) {
      if (LayoutEngine.INHERITED_PROPS.has(prop)) longhands.set(prop, value);
    }
    longhands.set('display', 'inline-block');
    const cs = new ComputedStyle(el, longhands, parentStyle.customProps);
    cs.parentFontSize = parentStyle.fontSizePx;
    cs.viewportRef = parentStyle.viewportRef;
    cs.rootFontSizeRef = parentStyle.rootFontSizeRef;
    el._computedStyle = cs;
    (el as any)._isAnonymousText = true;
    return el;
  }

  // -----------------------------------------------------------------------
  // Flexbox / Grid / Tablas / SVG (módulos externos)
  // -----------------------------------------------------------------------
  layoutFlex(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, display: string): Box {
    return this._flexImpl(el, cs, cb, absX, absY, display);
  }
  _flexImpl: any = null;

  layoutGridBox(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this._gridImpl(el, cs, cb, absX, absY);
  }
  _gridImpl: any = null;

  layoutTable(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this._tableImpl(el, cs, cb, absX, absY);
  }
  _tableImpl: any = null;

  layoutSvg(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this._svgImpl(el, cs, cb, absX, absY);
  }
  _svgImpl: any = null;
}

/** Centra horizontalmente con margin: auto (compartido por block/flex/grid/table). */
export function applyAutoMargins(box: Box, containerW: number) {
  if (box.marginLeftAuto && box.marginRightAuto) {
    const outer = box.width + box.marginLeft + box.marginRight;
    if (outer < containerW) {
      const extra = containerW - outer;
      box.marginLeft = extra / 2;
      box.marginRight = extra / 2;
      box.x += box.marginLeft;
      // desplazar el subárbol para mantener coordenadas absolutas coherentes
      shiftBoxBy(box.children, extra / 2, 0);
    }
  }
}

function shiftBoxBy(children: Box[], dx: number, dy: number) {
  for (const child of children) {
    child.x += dx;
    child.y += dy;
    for (const f of child.fragments) { f.x += dx; f.y += dy; }
    for (const li of child.lineInfos) { li.x += dx; li.y += dy; li.baseline += dy; }
    if (child.listMarker) child.listMarker.x += dx;
    shiftBoxBy(child.children, dx, dy);
  }
}

function collapseMarginSet(margins: number[]): number {
  let largestPositive = 0;
  let mostNegative = 0;
  for (const margin of margins) {
    if (margin > largestPositive) largestPositive = margin;
    else if (margin < mostNegative) mostNegative = margin;
  }
  return largestPositive + mostNegative;
}

export function collapseMargins(a: number, b: number): number {
  return collapseMarginSet([a, b]);
}

/** Extrae el contenido de un ::before/::after. */
export function extractContent(content: string, el: Element): string {
  const s = content.trim();
  const strMatch = s.match(/^"((?:[^"\\]|\\.)*)"\s*$/);
  if (strMatch) return decodeCssStringEscapes(strMatch[1]);
  const singleStringMatch = s.match(/^'((?:[^'\\]|\\.)*)'\s*$/);
  if (singleStringMatch) return decodeCssStringEscapes(singleStringMatch[1]);
  const attrMatch = s.match(/^attr\(([^)]+)\)$/);
  if (attrMatch) return el.getAttribute(attrMatch[1].trim()) ?? '';
  return s.replace(/^['"]|['"]$/g, '');
}

/** Decodes CSS string escapes, including 1–6 digit hexadecimal escapes. */
function decodeCssStringEscapes(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== '\\' || i + 1 >= value.length) {
      result += value[i];
      continue;
    }
    let j = i + 1;
    if (/[0-9a-f]/i.test(value[j])) {
      let hex = '';
      while (j < value.length && hex.length < 6 && /[0-9a-f]/i.test(value[j])) hex += value[j++];
      let cp = parseInt(hex, 16);
      if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) cp = 0xfffd;
      result += String.fromCodePoint(cp);
      // A single whitespace after a hex escape terminates the escape. CRLF is
      // one terminator sequence, as defined by CSS Syntax.
      if (value[j] === '\r' && value[j + 1] === '\n') j++;
      if (/[\t\n\r\f ]/.test(value[j] ?? '')) j++;
      i = j - 1;
      continue;
    }
    if (value[j] === '\r' || value[j] === '\n' || value[j] === '\f') {
      if (value[j] === '\r' && value[j + 1] === '\n') j++;
      i = j;
      continue;
    }
    result += value[j];
    i = j;
  }
  return result;
}

export function resolveUsedLength(node: LengthNode | null, ctx: ResolveContext, axis: 'x' | 'y'): number | null {
  if (!node) return null;
  return resolveLength(node, ctx, axis);
}
