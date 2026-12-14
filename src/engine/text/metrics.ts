// Text Engine — medición tipográfica y salto de línea.
// La métrica de glifos proviene del canvas del host (como un navegador usa
// la plataforma de texto); las decisiones de línea, espaciado y alineación
// son del motor.

import { applyCssTextTransform } from './text-transform';

export interface FontStyle {
  family: string;        // lista de familias separada por comas
  size: number;          // px
  weight: number;
  style: string;         // normal | italic | oblique
  fontStretch?: string;
  fontKerning?: string;  // auto | normal | none
  fontVariantCaps?: string;
  textRendering?: string;
  letterSpacing: number | null;
  wordSpacing?: number;
  wordBreak?: string;
  overflowWrap?: string;
  lineBreak?: string;
  fontVariantNumeric?: string;
  writingMode?: string;
  textOrientation?: string;
}

export type FontFeatures = Pick<FontStyle, 'fontStretch' | 'fontKerning' | 'fontVariantCaps' | 'textRendering'>;

export interface FontMetrics {
  ascent: number;
  descent: number;
  lineHeight: number;    // altura por defecto ('normal')
  xHeight: number;
}

/** Platform supplied font measurements consumed by Aurora's layout and painter. */
export interface TextBackend {
  /** Measures a run using this platform's font shaping and CSS font features. */
  measureText(text: string, style: FontStyle): number;
  /** Returns glyph metrics and the platform's normal line height for a font. */
  fontMetrics(style: FontStyle): FontMetrics;
  /** Advance used for every digit when `font-variant-numeric: tabular-nums` applies. */
  tabularDigitAdvance(style: FontStyle): number;
  /** Platform line-box measurement, or null when unavailable. */
  inlineLineAdvance(parent: FontStyle, child: FontStyle, parentLineHeight: number, childLineHeight: number): number | null;
  /** Platform baseline and descent for a CSS line strut, or null when unavailable. */
  lineStrutMetrics(style: FontStyle, lineHeight: number): { ascent: number; descent: number } | null;
  /** Platform superscript/subscript baseline alignment. */
  alignedBaselineShift(parent: FontStyle, child: FontStyle, align: 'super' | 'sub'): number;
}

export interface TextRun {
  text: string;
  style: FontStyle;
}

/** Contexto de medición: un canvas oculto del host. */
let measureCtx: CanvasRenderingContext2D | null = null;
let letterSpacingSupported: boolean | null = null;

function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    measureCtx = canvas.getContext('2d')!;
  }
  return measureCtx;
}

export function fontString(style: FontStyle): string {
  const stylePart = style.style && style.style !== 'normal' ? style.style : '';
  const weightPart = String(style.weight);
  return `${stylePart} ${weightPart} ${style.size}px ${style.family}`.trim();
}

function fontCacheKey(style: FontStyle): string {
  return `${fontString(style)}|stretch:${style.fontStretch ?? 'normal'}|kerning:${style.fontKerning ?? 'auto'}|caps:${style.fontVariantCaps ?? 'normal'}|rendering:${style.textRendering ?? 'auto'}`;
}

function setCanvasFont(ctx: CanvasRenderingContext2D, style: FontStyle): void {
  ctx.font = fontString(style);
  applyCanvasFontProperties(ctx, style);
}

export function applyCanvasFontProperties(ctx: CanvasRenderingContext2D, style: FontFeatures): void {
  if ('fontStretch' in ctx) (ctx as any).fontStretch = canvasFontStretch(style.fontStretch ?? 'normal');
  if ('fontKerning' in ctx) (ctx as any).fontKerning = style.fontKerning ?? 'auto';
  if ('fontVariantCaps' in ctx) (ctx as any).fontVariantCaps = style.fontVariantCaps ?? 'normal';
  if ('textRendering' in ctx) (ctx as any).textRendering = canvasTextRendering(style.textRendering ?? 'auto');
}

const CANVAS_FONT_STRETCH: Array<[number, string]> = [
  [50, 'ultra-condensed'], [62.5, 'extra-condensed'], [75, 'condensed'],
  [87.5, 'semi-condensed'], [100, 'normal'], [112.5, 'semi-expanded'],
  [125, 'expanded'], [150, 'extra-expanded'], [200, 'ultra-expanded'],
];

function canvasFontStretch(value: string): string {
  const normalized = value.toLowerCase();
  if (!normalized.endsWith('%')) return normalized;
  const percentage = Number.parseFloat(normalized);
  if (!Number.isFinite(percentage)) return 'normal';
  return CANVAS_FONT_STRETCH.reduce((best, candidate) =>
    Math.abs(candidate[0] - percentage) < Math.abs(best[0] - percentage) ? candidate : best,
  CANVAS_FONT_STRETCH[4])[1];
}

function canvasTextRendering(value: string): string {
  switch (value.toLowerCase()) {
    case 'optimizespeed': return 'optimizeSpeed';
    case 'optimizelegibility': return 'optimizeLegibility';
    case 'geometricprecision': return 'geometricPrecision';
    default: return 'auto';
  }
}

const measureCache = new Map<string, number>();
const MEASURE_CACHE_MAX = 20000;
const tabularDigitCache = new Map<string, number>();

/**
 * Las métricas dependen del conjunto de fuentes activo del documento. Al
 * registrar una @font-face nueva se invalidan también palabras ya segmentadas,
 * porque conservan anchos calculados con la fuente de reemplazo.
 */
export function invalidateTextMetrics(): void {
  measureCache.clear();
  tabularDigitCache.clear();
  metricsCache.clear();
  segmentCache.clear();
  normalLineHeightCache.clear();
  alignedLineHeightCache.clear();
  lineStrutMetricsCache.clear();
  inlineLineAdvanceCache.clear();
}

/** Advance CSS de un dígito tabular en la misma fuente usada por el documento. */
function tabularDigitAdvanceWeb(style: FontStyle): number {
  const key = fontCacheKey(style);
  const cached = tabularDigitCache.get(key);
  if (cached !== undefined) return cached;
  const fallbackCtx = getMeasureCtx();
  setCanvasFont(fallbackCtx, style);
  let width = Math.max(...'0123456789'.split('').map(digit => fallbackCtx.measureText(digit).width));
  if (typeof document !== 'undefined' && document.body) {
    const probe = document.createElement('span');
    probe.textContent = '0123456789';
    probe.style.cssText = 'position:fixed!important;left:-10000px!important;top:0!important;display:inline-block!important;visibility:hidden!important;pointer-events:none!important;white-space:nowrap!important;margin:0!important;padding:0!important;border:0!important;';
    probe.style.setProperty('font-family', style.family, 'important');
    probe.style.setProperty('font-size', `${style.size}px`, 'important');
    probe.style.setProperty('font-weight', String(style.weight), 'important');
    probe.style.setProperty('font-style', style.style || 'normal', 'important');
    probe.style.setProperty('font-kerning', style.fontKerning ?? 'auto', 'important');
    probe.style.setProperty('font-variant-numeric', 'tabular-nums', 'important');
    probe.style.setProperty('letter-spacing', '0px', 'important');
    document.body.appendChild(probe);
    const measured = probe.getBoundingClientRect().width / 10;
    probe.remove();
    if (Number.isFinite(measured) && measured > 0) width = measured;
  }
  if (tabularDigitCache.size > 2000) tabularDigitCache.clear();
  tabularDigitCache.set(key, width);
  return width;
}

/** Mide el ancho de un texto con un estilo dado (px). */
function measureTextWeb(text: string, style: FontStyle): number {
  if (text === '') return 0;
  const key = `${fontCacheKey(style)}|${style.letterSpacing ?? 0}|${style.fontVariantNumeric ?? 'normal'}|${text}`;
  const cached = measureCache.get(key);
  if (cached !== undefined) return cached;
  const ctx = getMeasureCtx();
  setCanvasFont(ctx, style);
  let width: number;
  if (style.letterSpacing !== null && style.letterSpacing !== 0) {
    if (letterSpacingSupported === null) {
      letterSpacingSupported = 'letterSpacing' in ctx;
    }
    if (letterSpacingSupported) {
      (ctx as any).letterSpacing = `${style.letterSpacing}px`;
      width = ctx.measureText(text).width;
      (ctx as any).letterSpacing = '0px';
    } else {
      width = ctx.measureText(text).width + style.letterSpacing * text.length;
    }
  } else {
    width = ctx.measureText(text).width;
  }
  if (style.fontVariantNumeric?.includes('tabular-nums') && /\d/.test(text)) {
    const letterSpacing = style.letterSpacing ?? 0;
    if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';
    const digitWidth = tabularDigitAdvanceWeb(style);
    const naturalDigitWidth = '0123456789'.split('').map(digit => ctx.measureText(digit).width);
    for (const digit of text.match(/\d/g) ?? []) {
      width += digitWidth - naturalDigitWidth[digit.charCodeAt(0) - 48];
    }
    if ('letterSpacing' in ctx && letterSpacing !== 0) (ctx as any).letterSpacing = `${letterSpacing}px`;
  }
  if (measureCache.size > MEASURE_CACHE_MAX) measureCache.clear();
  measureCache.set(key, width);
  return width;
}

const metricsCache = new Map<string, FontMetrics>();
const normalLineHeightCache = new Map<string, number>();
const alignedLineHeightCache = new Map<string, number>();
const lineStrutMetricsCache = new Map<string, { ascent: number; descent: number }>();
let lineMetricProbe: HTMLDivElement | null = null;

function setProbeFont(element: HTMLElement, style: FontStyle): void {
  element.style.setProperty('font-family', style.family, 'important');
  element.style.setProperty('font-size', `${style.size}px`, 'important');
  element.style.setProperty('font-weight', String(style.weight), 'important');
  element.style.setProperty('font-style', style.style || 'normal', 'important');
  element.style.setProperty('font-stretch', style.fontStretch ?? 'normal', 'important');
  element.style.setProperty('font-kerning', style.fontKerning ?? 'auto', 'important');
  element.style.setProperty('font-variant-caps', style.fontVariantCaps ?? 'normal', 'important');
  element.style.setProperty('text-rendering', style.textRendering ?? 'auto', 'important');
  element.style.setProperty('letter-spacing', `${style.letterSpacing ?? 0}px`, 'important');
  element.style.setProperty('line-height', 'normal', 'important');
  element.style.setProperty('white-space', 'nowrap', 'important');
}

function getLineMetricProbe(): HTMLDivElement | null {
  if (lineMetricProbe?.isConnected) return lineMetricProbe;
  if (typeof document === 'undefined' || !document.body) return null;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'all:initial!important;position:fixed!important;left:-10000px!important;top:0!important;display:block!important;visibility:hidden!important;pointer-events:none!important;white-space:nowrap!important;margin:0!important;padding:0!important;border:0!important;width:max-content!important;height:auto!important;overflow:visible!important;';
  document.body.appendChild(probe);
  lineMetricProbe = probe;
  return probe;
}

function measureLineHeight(parent: FontStyle, child?: FontStyle, align?: 'super' | 'sub'): number | null {
  const probe = getLineMetricProbe();
  if (!probe) return null;
  probe.replaceChildren();
  setProbeFont(probe, parent);
  const base = document.createElement('span');
  base.textContent = 'MgqyÁj';
  setProbeFont(base, parent);
  probe.appendChild(base);
  if (child && align) {
    const mark = document.createElement('span');
    mark.textContent = 'MgqyÁj';
    setProbeFont(mark, child);
    mark.style.setProperty('vertical-align', align, 'important');
    probe.appendChild(mark);
  }
  const height = probe.getBoundingClientRect().height;
  probe.replaceChildren();
  return Number.isFinite(height) && height > 0 ? height : null;
}

const inlineLineAdvanceCache = new Map<string, number>();

/** Measure the host browser's used line advance for an inline font inside a
 * block strut. Some fallback font pairs overflow the nominal line-height by
 * a fractional pixel; the error accumulates in multiline content such as pre. */
function inlineLineAdvanceWeb(parent: FontStyle, child: FontStyle, parentLineHeight: number, childLineHeight: number): number | null {
  const key = `${fontString(parent)}|${parentLineHeight}|${fontString(child)}|${childLineHeight}`;
  const cached = inlineLineAdvanceCache.get(key);
  if (cached !== undefined) return cached;
  const probe = getLineMetricProbe();
  if (!probe) return null;
  probe.replaceChildren();
  setProbeFont(probe, parent);
  probe.style.setProperty('line-height', `${parentLineHeight}px`, 'important');
  probe.style.setProperty('white-space', 'pre', 'important');
  const span = document.createElement('span');
  setProbeFont(span, child);
  span.style.setProperty('line-height', `${childLineHeight}px`, 'important');
  span.style.setProperty('white-space', 'pre', 'important');
  span.textContent = 'Hg\nHg';
  probe.appendChild(span);
  const range = document.createRange();
  range.selectNodeContents(span);
  const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
  probe.replaceChildren();
  let advance: number | null = null;
  if (rects.length >= 2) {
    for (let i = 1; i < rects.length; i++) {
      const delta = rects[i].top - rects[0].top;
      if (delta > 0.01) { advance = delta; break; }
    }
  }
  if (advance !== null && Number.isFinite(advance) && advance > 0) {
    if (inlineLineAdvanceCache.size > 2000) inlineLineAdvanceCache.clear();
    inlineLineAdvanceCache.set(key, advance);
    return advance;
  }
  return null;
}

/** Measure the actual baseline position and descent of a CSS line strut. Canvas
 * font bounds plus half-leading can differ from the browser's inline baseline,
 * which matters when an atomic inline extends below the text strut. */
function lineStrutMetricsWeb(style: FontStyle, lineHeight: number): { ascent: number; descent: number } | null {
  const key = `${fontString(style)}|${style.letterSpacing ?? 0}|${lineHeight}`;
  const cached = lineStrutMetricsCache.get(key);
  if (cached) return cached;
  const probe = getLineMetricProbe();
  if (!probe) return null;
  probe.replaceChildren();
  setProbeFont(probe, style);
  probe.style.setProperty('line-height', `${lineHeight}px`, 'important');
  probe.style.setProperty('white-space', 'nowrap', 'important');
  const text = document.createElement('span');
  setProbeFont(text, style);
  text.style.setProperty('line-height', `${lineHeight}px`, 'important');
  text.textContent = 'Hg';
  const baseline = document.createElement('span');
  baseline.style.cssText = 'display:inline-block!important;width:0!important;height:0!important;margin:0!important;padding:0!important;border:0!important;vertical-align:baseline!important;';
  probe.append(text, baseline);
  const lineRect = probe.getBoundingClientRect();
  const baselineY = baseline.getBoundingClientRect().top;
  probe.replaceChildren();
  const metrics = {
    ascent: baselineY - lineRect.top,
    descent: lineRect.bottom - baselineY,
  };
  if (!Number.isFinite(metrics.ascent) || !Number.isFinite(metrics.descent) || lineRect.height <= 0 || metrics.ascent < 0 || metrics.descent < 0) return null;
  if (lineStrutMetricsCache.size > 2000) lineStrutMetricsCache.clear();
  lineStrutMetricsCache.set(key, metrics);
  return metrics;
}

function normalLineHeight(style: FontStyle, fallback: number): number {
  const key = fontString(style);
  const cached = normalLineHeightCache.get(key);
  if (cached !== undefined) return cached;
  const measured = measureLineHeight(style) ?? fallback;
  normalLineHeightCache.set(key, measured);
  return measured;
}

/**
 * Returns a browser-calibrated baseline displacement for `super`/`sub`.
 * CSS leaves the exact keyword offset to the user agent, so measuring a tiny
 * offscreen line gives more faithful results than a fixed em multiplier.
 */
function alignedBaselineShiftWeb(parent: FontStyle, child: FontStyle, align: 'super' | 'sub'): number {
  const key = `${fontString(parent)}|${fontString(child)}|${align}`;
  const cached = alignedLineHeightCache.get(key);
  if (cached !== undefined) return cached;
  const parentMetrics = fontMetricsWeb(parent);
  const childMetrics = fontMetricsWeb(child);
  const parentLeading = (parentMetrics.lineHeight - parentMetrics.ascent - parentMetrics.descent) / 2;
  const childLeading = (childMetrics.lineHeight - childMetrics.ascent - childMetrics.descent) / 2;
  const parentAscent = parentMetrics.ascent + parentLeading;
  const parentDescent = parentMetrics.descent + parentLeading;
  const childAscent = childMetrics.ascent + childLeading;
  const childDescent = childMetrics.descent + childLeading;
  const target = measureLineHeight(parent, child, align);
  const shift = align === 'super'
    ? (target ?? parentMetrics.lineHeight + parent.size / 3) - parentDescent - childAscent
    : parentAscent + childDescent - (target ?? parentMetrics.lineHeight + parent.size / 4);
  const result = align === 'super' ? Math.max(0, shift) : Math.min(0, shift);
  alignedLineHeightCache.set(key, result);
  return result;
}

/** Métricas de fuente (ascent/descent/lineHeight normal). */
function fontMetricsWeb(style: FontStyle): FontMetrics {
  const key = fontCacheKey(style);
  const cached = metricsCache.get(key);
  if (cached) return cached;
  const ctx = getMeasureCtx();
  setCanvasFont(ctx, style);
  const m = ctx.measureText('Mgqy\u00C1j');
  let ascent: number, descent: number;
  const fbAscent = (m as any).fontBoundingBoxAscent;
  const fbDescent = (m as any).fontBoundingBoxDescent;
  if (typeof fbAscent === 'number' && fbAscent > 0) {
    ascent = fbAscent;
    descent = fbDescent;
  } else {
    ascent = style.size * 0.8;
    descent = style.size * 0.2;
  }
  const xHeight = (m as any).actualBoundingBoxAscent ? (m as any).actualBoundingBoxAscent * 0.7 : style.size * 0.5;
  // Font bounds are not the same as the host browser's CSS normal line box.
  // Read the actual normal line height once for each face/size/weight/style.
  const lineHeight = normalLineHeight(style, Math.max(ascent + descent, style.size * 1.125));
  const result: FontMetrics = { ascent, descent, lineHeight, xHeight };
  if (metricsCache.size > 2000) metricsCache.clear();
  metricsCache.set(key, result);
  return result;
}

/** Creates an adapter backed by the browser's Canvas and DOM font metrics. */
export function createWebTextBackend(): TextBackend {
  return Object.freeze({
    measureText: measureTextWeb,
    fontMetrics: fontMetricsWeb,
    tabularDigitAdvance: tabularDigitAdvanceWeb,
    inlineLineAdvance: inlineLineAdvanceWeb,
    lineStrutMetrics: lineStrutMetricsWeb,
    alignedBaselineShift: alignedBaselineShiftWeb,
  });
}

// Compatibility adapter for existing callers that use the metrics functions
// without supplying a platform backend. RenderEngine instances create and
// carry their own adapter or injected backend.
const defaultTextBackend = createWebTextBackend();
const textBackendIds = new WeakMap<TextBackend, number>();
let nextTextBackendId = 1;

function textBackendId(backend: TextBackend): number {
  let id = textBackendIds.get(backend);
  if (id === undefined) {
    id = nextTextBackendId++;
    textBackendIds.set(backend, id);
  }
  return id;
}

export function measureText(text: string, style: FontStyle, backend: TextBackend = defaultTextBackend): number {
  return backend.measureText(text, style);
}

export function tabularDigitAdvance(style: FontStyle, backend: TextBackend = defaultTextBackend): number {
  return backend.tabularDigitAdvance(style);
}

export function fontMetrics(style: FontStyle, backend: TextBackend = defaultTextBackend): FontMetrics {
  return backend.fontMetrics(style);
}

export function inlineLineAdvance(
  parent: FontStyle,
  child: FontStyle,
  parentLineHeight: number,
  childLineHeight: number,
  backend: TextBackend = defaultTextBackend,
): number | null {
  return backend.inlineLineAdvance(parent, child, parentLineHeight, childLineHeight);
}

export function lineStrutMetrics(
  style: FontStyle,
  lineHeight: number,
  backend: TextBackend = defaultTextBackend,
): { ascent: number; descent: number } | null {
  return backend.lineStrutMetrics(style, lineHeight);
}

export function alignedBaselineShift(
  parent: FontStyle,
  child: FontStyle,
  align: 'super' | 'sub',
  backend: TextBackend = defaultTextBackend,
): number {
  return backend.alignedBaselineShift(parent, child, align);
}

// ---------------------------------------------------------------------------
// Procesamiento de texto en blanco y salto de línea
// ---------------------------------------------------------------------------

export type WhiteSpaceMode = 'normal' | 'pre' | 'pre-wrap' | 'pre-line' | 'preserve-spaces' | 'discard' | 'break-spaces' | 'nowrap';

export interface Word {
  text: string;
  width: number;
  /** Emergency break points used only when this unbreakable word cannot fit
   * on an otherwise empty line (overflow-wrap / legacy word-wrap). */
  emergencyBreaks?: Array<{ text: string; width: number }>;
  /** Collapsed whitespace with no glyphs; it may separate inline text, but
   * must not create a line when the whole block is otherwise empty. */
  collapsibleSpace?: boolean;
  /** espacio colapsable previo (ancho) */
  spaceBefore: number;
  /** espacio colapsable posterior (ancho) — se transfiere a la siguiente
   * palabra aunque cruce el límite de un elemento inline (CSS text §3:
   * las secuencias de espacios colapsables se fusionan entre cajas). */
  spaceAfter: number;
  /** ¿se puede partir después de esta palabra? */
  breakAfter: boolean;
  /** Break-spaces wraps at preserved whitespace without the line-fit epsilon. */
  breakSpaces?: boolean;
}

/** Divide un texto en palabras medibles según white-space.
 *  Con caché: la segmentación depende del backend, texto, fuente y white-space —
 *  nunca del ancho disponible — así los re-layouts reutilizan las palabras
 *  (y sus medidas) sin re-partir ni re-medir. Los Word son inmutables durante
 *  layoutLines (solo se leen), así que compartir objetos es seguro. */
const segmentCache = new Map<string, Word[]>();

export function segmentText(
  text: string,
  style: FontStyle,
  mode: WhiteSpaceMode,
  backend: TextBackend = defaultTextBackend,
): Word[] {
  const ls = style.letterSpacing ?? 0;
  const ws = style.wordSpacing ?? 0;
  const key = `${textBackendId(backend)}|${mode}|${style.family}|${style.size}|${style.weight}|${style.style}|${style.fontStretch ?? 'normal'}|${style.fontKerning ?? 'auto'}|${style.fontVariantCaps ?? 'normal'}|${style.textRendering ?? 'auto'}|${ls}|${ws}|${style.fontVariantNumeric ?? 'normal'}|${style.wordBreak ?? 'normal'}|${style.overflowWrap ?? 'normal'}|${style.lineBreak ?? 'auto'}|${style.writingMode ?? 'horizontal-tb'}|${style.textOrientation ?? 'mixed'}|${text}`;
  const hit = segmentCache.get(key);
  if (hit) return hit;
  const words = segmentTextUncached(text, style, mode, backend);
  if (segmentCache.size > 6000) segmentCache.clear();
  segmentCache.set(key, words);
  return words;
}

function segmentTextUncached(text: string, style: FontStyle, mode: WhiteSpaceMode, backend: TextBackend): Word[] {
  const words: Word[] = [];
  const widthOfText = (value: string) => {
    const verticalUpright = /^(?:vertical|sideways)-(?:rl|lr)$/.test(style.writingMode ?? '') &&
      style.textOrientation === 'upright';
    const advance = verticalUpright
      ? graphemesOf(value).length * style.size + Math.max(0, graphemesOf(value).length - 1) * (style.letterSpacing ?? 0)
      : measureText(value, style, backend);
    return advance + (style.wordSpacing ?? 0) * (value.match(/ /g)?.length ?? 0);
  };
  const pushWord = (t: string, spaceBefore: number, breakAfter: boolean) => {
    if (t === '') {
      if (spaceBefore > 0 && words.length > 0) {
        words[words.length - 1].breakAfter = words[words.length - 1].breakAfter || breakAfter;
        words[words.length - 1].spaceBefore = Math.max(words[words.length - 1].spaceBefore, spaceBefore);
      }
      return;
    }
    words.push({ text: t, width: widthOfText(t), spaceBefore, spaceAfter: 0, breakAfter });
  };
  const pushBreakableText = (value: string, spaceBefore: number, breakAfter: boolean) => {
    const parts = splitLineBreakText(value, style);
    for (let i = 0; i < parts.length; i++) {
      pushWord(parts[i], i === 0 ? spaceBefore : 0, i < parts.length - 1 ? true : breakAfter);
      // overflow-wrap: break-word (and its word-wrap alias) does not create
      // ordinary break opportunities. Keep the word intact until layout has
      // established that it cannot fit on a fresh line.
      const emergency = emergencyBreaksFor(style);
      const word = words[words.length - 1];
      if (emergency && word?.text === parts[i] && graphemesOf(parts[i]).length > 1) {
        word.emergencyBreaks = graphemesOf(parts[i]).map(text => ({ text, width: widthOfText(text) }));
      }
    }
  };

  if (mode === 'pre') {
    // Preservar el contenido y no envolver; cada LF sí termina una línea.
    // El marcador se consume en layoutLines, que mantiene también las líneas
    // vacías iniciales, consecutivas y finales.
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      pushWord(lines[i], 0, false);
      if (i < lines.length - 1) {
        words.push({ text: '\n', width: 0, spaceBefore: 0, spaceAfter: 0, breakAfter: false });
      }
    }
    return words;
  }

  if (mode === 'break-spaces') {
    let textRun = '';
    const flushTextRun = (breakAfter: boolean) => {
      if (!textRun) return;
      const start = words.length;
      pushBreakableText(textRun, 0, breakAfter);
      for (let index = start; index < words.length; index++) words[index].breakSpaces = true;
      textRun = '';
    };
    for (const ch of text) {
      if (ch === '\n') {
        flushTextRun(true);
        words.push({ text: '\n', width: 0, spaceBefore: 0, spaceAfter: 0, breakAfter: false });
      } else if (ch === ' ' || ch === '\t') {
        flushTextRun(true);
        const preserved = ch === '\t' ? '        ' : ch;
        words.push({ text: preserved, width: widthOfText(preserved), spaceBefore: 0, spaceAfter: 0, breakAfter: true, breakSpaces: true });
      } else {
        textRun += ch;
      }
    }
    flushTextRun(false);
    return words;
  }

  if (mode === 'pre-wrap' || mode === 'pre-line' || mode === 'preserve-spaces') {
    // preservar espacios pero permitir salto
    let buf = '';
    let spaceBefore = 0;
    let preLineSpacePending = false;
    for (const ch of text) {
      if (ch === ' ' || ch === '\t' || ch === '\n' || mode === 'pre-line' && ch === '\r') {
        if (buf) { pushBreakableText(buf, spaceBefore, true); buf = ''; spaceBefore = 0; }
        if (ch === '\n') {
          // marcador de salto duro: emitir palabra vacía con flag especial
          words.push({ text: '\n', width: 0, spaceBefore: 0, spaceAfter: 0, breakAfter: false });
          spaceBefore = 0;
          preLineSpacePending = false;
        } else {
          if (mode === 'pre-line' && preLineSpacePending) continue;
          const preservedSpaces = mode === 'pre-wrap' || mode === 'preserve-spaces';
          const spaceCount = ch === '\t' && preservedSpaces ? 2 : 1;
          const w = (preservedSpaces
            ? measureText(ch === '\t' ? '  ' : ' ', style, backend)
            : measureText(' ', style, backend)) + (style.wordSpacing ?? 0) * spaceCount;
          spaceBefore += w;
          if (mode === 'pre-line') preLineSpacePending = true;
        }
      } else {
        buf += ch;
        preLineSpacePending = false;
      }
    }
    if (buf) pushBreakableText(buf, spaceBefore, false);
    else if (spaceBefore > 0 && words.length > 0) {
      // espacio final del fragmento: queda pendiente para el siguiente
      words[words.length - 1].spaceAfter = spaceBefore;
      words[words.length - 1].breakAfter = true;
    } else if (spaceBefore > 0) {
      // fragmento SOLO de espacios (p. ej. un ' ' entre <a> y <a>): el espacio
      // debe sobrevivir como palabra pseudo-vacía para fusionarse entre cajas
          words.push({ text: '', width: 0, spaceBefore, spaceAfter: spaceBefore, breakAfter: true });
    }
    return words;
  }

  // normal / nowrap: colapsar espacios
  const collapsed = text.replace(/[ \t\n\r]+/g, ' ');
  let i = 0;
  const n = collapsed.length;
  const spaceWidth = measureText(' ', style, backend) + (style.wordSpacing ?? 0);
  while (i < n) {
    if (collapsed[i] === ' ') {
      // espacio
      while (i < n && collapsed[i] === ' ') i++;
      // palabra siguiente
      let word = '';
      while (i < n && collapsed[i] !== ' ') { word += collapsed[i]; i++; }
      if (word === '') {
        // espacio final del fragmento: pendiente para la siguiente palabra,
        // aunque pertenezca a otro nodo/elemento inline
        if (words.length > 0) {
          words[words.length - 1].spaceAfter = spaceWidth;
          words[words.length - 1].breakAfter = true;
        } else {
          // fragmento SOLO de espacios (un ' ' entre dos inline): pseudo-palabra
          words.push({ text: '', width: 0, spaceBefore: spaceWidth, spaceAfter: spaceWidth, breakAfter: true, collapsibleSpace: true });
        }
      } else {
        pushBreakableText(word, spaceWidth, true);
      }
    } else {
      let word = '';
      while (i < n && collapsed[i] !== ' ') { word += collapsed[i]; i++; }
      pushBreakableText(word, 0, true);
    }
  }
  return words;
}

const CJK_BREAKABLE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const DICTIONARY_BREAKABLE = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const CJK_OPEN_PUNCTUATION = /^[\(\[\{\u3008\u300A\u300C\u300E\u3010\u3014\u3016\u3018\u301A\uFF08\uFF3B\uFF5B]/u;
const CJK_CLOSE_PUNCTUATION = /^[\)\]\}\u3001\u3002\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\uFF09\uFF0C\uFF0E\uFF1A\uFF1B\uFF1F\uFF01\uFF3D\uFF5D]/u;
const CJK_STRICT_NONSTARTER = /^[\u3041\u3043\u3045\u3047\u3049\u3063\u3083\u3085\u3087\u308E\u3095\u3096\u30A1\u30A3\u30A5\u30A7\u30A9\u30C3\u30E3\u30E5\u30E7\u30EE\u30F5\u30F6\u30FC]/u;
const OPEN_PUNCTUATION = /^[\(\[\{\u3008\u300A\u300C\u300E\u3010\u3014\u3016\u3018\u301A\uFF08\uFF3B\uFF5B]/u;
const CLOSE_PUNCTUATION = /^[\)\]\},.;:!?…\u0E2F\u0E46\u3001\u3002\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\uFF09\uFF0C\uFF0E\uFF1A\uFF1B\uFF1F\uFF01\uFF3D\uFF5D]/u;
let graphemeSegmenter: any = null;
let wordSegmenter: any = null;

function graphemesOf(text: string): string[] {
  const Segmenter = (Intl as any).Segmenter;
  if (!Segmenter) return Array.from(text);
  if (!graphemeSegmenter) graphemeSegmenter = new Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(graphemeSegmenter.segment(text), (part: any) => part.segment as string);
}

/**
 * Keep Western words intact while exposing normal CJK line-break positions.
 * Grapheme boundaries are also used for the CSS emergency-wrapping modes.
 */
function splitLineBreakText(text: string, style: FontStyle): string[] {
  if (!text) return [''];
  const wordBreak = (style.wordBreak ?? 'normal').toLowerCase();
  const lineBreak = (style.lineBreak ?? 'auto').toLowerCase();
  // break-all exposes character breaks immediately. overflow-wrap and the
  // legacy break-word values are kept as emergency opportunities below.
  const breakAll = wordBreak === 'break-all';
  if (/^(?:vertical|sideways)-(?:rl|lr)$/.test(style.writingMode ?? '') && style.textOrientation === 'upright') {
    return graphemesOf(text);
  }
  const hasCjk = CJK_BREAKABLE.test(text);
  const hasDictionaryScript = DICTIONARY_BREAKABLE.test(text);
  if (!breakAll && hasDictionaryScript) return splitDictionaryWords(text);
  const keepAll = wordBreak === 'keep-all' || lineBreak === 'keep-all';
  if (keepAll && hasCjk) return [text];
  if (!breakAll && !hasCjk) return [text];
  const units = graphemesOf(text);
  if (breakAll) return units;

  const result: string[] = [];
  let part = '';
  let containsCjk = false;
  let last = '';
  for (const unit of units) {
    const isCjk = CJK_BREAKABLE.test(unit);
    const closes = CJK_CLOSE_PUNCTUATION.test(unit);
    if (part) {
      const strictNonstarter = lineBreak === 'strict' && CJK_STRICT_NONSTARTER.test(unit);
      if (!closes && !strictNonstarter && !CJK_OPEN_PUNCTUATION.test(unit) &&
          !CJK_OPEN_PUNCTUATION.test(last) && (containsCjk || isCjk)) {
        result.push(part);
        part = '';
        containsCjk = false;
      }
    }
    part += unit;
    containsCjk ||= isCjk;
    last = unit;
  }
  if (part) result.push(part);
  return result.length ? result : [text];
}

function emergencyBreaksFor(style: FontStyle): boolean {
  const wordBreak = (style.wordBreak ?? 'normal').toLowerCase();
  const overflowWrap = (style.overflowWrap ?? 'normal').toLowerCase();
  return wordBreak === 'break-word' || overflowWrap === 'break-word' || overflowWrap === 'anywhere';
}

/** ICU's dictionary segmentation gives browser-like word opportunities in
 * Thai, Lao, Khmer and Myanmar, where ordinary text has no spaces. */
function splitDictionaryWords(text: string): string[] {
  const Segmenter = (Intl as any).Segmenter;
  if (!Segmenter) return graphemesOf(text);
  if (!wordSegmenter) wordSegmenter = new Segmenter(undefined, { granularity: 'word' });
  const parts = Array.from(wordSegmenter.segment(text), (part: any) => part.segment as string);
  const result: string[] = [];
  let opening = '';
  for (const part of parts) {
    if (OPEN_PUNCTUATION.test(part)) {
      opening += part;
    } else if (CLOSE_PUNCTUATION.test(part) && result.length > 0) {
      result[result.length - 1] += opening + part;
      opening = '';
    } else {
      result.push(opening + part);
      opening = '';
    }
  }
  if (opening) {
    if (result.length) result[result.length - 1] += opening;
    else result.push(opening);
  }
  return result.length ? result : [text];
}

export interface LineItemPlacement {
  word: Word;
  x: number;             // offset de línea
}

export interface PositionedLineItem {
  kind: 'text' | 'atomic' | 'break';
  // text:
  word?: Word;
  style?: FontStyle;
  paintStyle?: any;
  lineHeight?: number | null;
  firstLetter?: InlineFirstLetter;
  decoration?: string;
  /** Computed styles that originate each propagated inline text decoration. */
  decorationSources?: any[];
  /** Source node for a text fragment; retained through line breaking. */
  textNode?: any;
  /** UTF-16 source offsets for the visible code units in this fragment. */
  sourceMap?: number[];
  /** End offsets for the source ranges represented by each visible code unit. */
  sourceMapEnd?: number[];
  /** Source range and width of whitespace preceding this word. */
  leadingSpaceSourceRange?: { start: number; end: number };
  useMeasuredStrut?: boolean;
  /** Espacio de padding/borde/margen inline anterior y posterior al fragmento. */
  inlineStart?: number;
  inlineEnd?: number;
  /** Espacio colapsable que precede esta palabra, antes de justificar la línea. */
  _spaceBefore?: number;
  /** Extra tracking assigned to this fragment by inter-character justification. */
  justifyLetterSpacing?: number;
  // atomic:
  element?: any;
  width?: number;
  height?: number;
  baseline?: number;     // distancia desde top del margin-box hasta su baseline
  _borderBaseline?: number; // baseline relativa al border-box para colocar la caja
  verticalAlign?: string;
  // colocación
  x: number;
  ascent: number;        // distancia desde top del item hasta baseline de línea (para text: ascent de la fuente)
  descent: number;
}

export interface LineResult {
  items: PositionedLineItem[];
  width: number;
  /** Inline content origin for this line when a float reduces its width. */
  offsetX?: number;
  /** baseline de la línea respecto al top de la línea */
  baseline: number;
  height: number;
}

export interface LayoutItemInput {
  kind: 'text' | 'atomic' | 'break';
  word?: Word;
  style?: FontStyle;
  /** Estilo computado de origen; puede ser distinto del elemento propietario (p. ej. ::before). */
  paintStyle?: any;
  /** line-height resuelto usando el estilo del propio fragmento de texto. */
  lineHeight?: number | null;
  firstLetter?: InlineFirstLetter;
  element?: any;
  /** Source node for a text fragment; enables safe paint-only text updates. */
  textNode?: any;
  /** UTF-16 source offsets for the visible code units in this word. */
  sourceMap?: number[];
  /** End offsets for the source ranges represented by each visible code unit. */
  sourceMapEnd?: number[];
  /** Source range of whitespace preceding this word in the same text node. */
  leadingSpaceSourceRange?: { start: number; end: number };
  width?: number;
  height?: number;
  baseline?: number;
  _borderBaseline?: number;
  verticalAlign?: string;
  /** El baseline inline-flex del primer item atómico necesita el strut real del navegador. */
  useMeasuredStrut?: boolean;
  /** desplazamiento de baseline vertical (sup/sub), px positivos = subir */
  baselineShift?: number;
  decoration?: string;
  /** Computed styles that originate each propagated inline text decoration. */
  decorationSources?: any[];
  /** Espacio de padding/borde/margen inline anterior y posterior al fragmento. */
  inlineStart?: number;
  inlineEnd?: number;
  _box?: any;
}

/** Estilo tipográfico del primer carácter, conservado dentro de su palabra. */
export interface InlineFirstLetter {
  text: string;
  width: number;
  style: FontStyle;
  paintStyle: any;
  lineHeight: number | null;
}

export interface LineLayoutOptions {
  maxWidth: number;
  /** Available horizontal band for a line at its current vertical offset. */
  lineRegion?: (lineIndex: number, yOffset: number, afterForcedBreak?: boolean) => { offsetX: number; maxWidth: number };
  textAlign: string;           // left|right|center|justify|start|end
  textJustify?: string;        // auto|none|inter-word|inter-character
  direction?: string;          // ltr|rtl, used to resolve logical text alignment
  textAlignLast?: string;      // auto|start|end|left|right|center|justify
  lineHeightPx: (item: LayoutItemInput) => number;
  wrap?: boolean;              // false para white-space:nowrap/pre
  wrapStyle?: string;          // auto|balance|stable|pretty|avoid-short-last-line
  wordBreakLong?: boolean;     // romper palabras largas (overflow-wrap)
  /** Caja strut del bloque para líneas de texto más pequeñas que el padre. */
  strutStyle?: FontStyle;
  strutLineHeight?: number | null;
  strutMetrics?: { ascent: number; descent: number } | null;
  suppressInlineReplacedStrut?: boolean;
  /** Omit the replaced-image strut when the inline run ends before a block. */
  /** Platform text measurements for this render engine. */
  textBackend?: TextBackend;
}

interface BalanceGroup {
  first: LayoutItemInput;
  width: number;
  leadingSpace: number;
  hasAtomic: boolean;
}

/**
 * Plan line starts for paragraphs with static line widths. Inline atomics are
 * indivisible break groups; float bands and emergency word breaks retain
 * greedy layout because their line widths depend on geometry the planner
 * cannot model.
 */
function plannedBreakStarts(items: LayoutItemInput[], maxWidth: number, style: 'balance' | 'pretty'): Set<LayoutItemInput> {
  const starts = new Set<LayoutItemInput>();
  if (!(maxWidth > 0)) return starts;
  let paragraph: LayoutItemInput[] = [];

  const balanceParagraph = () => {
    if (paragraph.length < 3 || paragraph.some(item =>
      item.kind === 'text' && (!item.word || item.word.emergencyBreaks))) {
      paragraph = [];
      return;
    }
    const groups: BalanceGroup[] = [];
    let group: BalanceGroup | null = null;
    let pendingSpace = 0;
    let hasContent = false;
    for (const item of paragraph) {
      if (item.kind === 'atomic') {
        const leadingSpace = hasContent ? pendingSpace : 0;
        const width = leadingSpace + (item.inlineStart ?? 0) + (item.width ?? 0) + (item.inlineEnd ?? 0);
        if (!group) group = { first: item, width: 0, leadingSpace, hasAtomic: true };
        group.width += width;
        group.hasAtomic = true;
        groups.push(group);
        group = null;
        hasContent = true;
        pendingSpace = 0;
        continue;
      }
      const word = item.word!;
      if (word.text === '\n') { paragraph = []; return; }
      if (word.collapsibleSpace) {
        if (hasContent) pendingSpace = Math.max(pendingSpace, word.spaceBefore, word.spaceAfter);
        continue;
      }
      const leadingSpace = hasContent ? Math.max(word.spaceBefore, pendingSpace) : 0;
      const width = leadingSpace + (item.inlineStart ?? 0) + word.width + (item.inlineEnd ?? 0);
      if (!group) group = { first: item, width: 0, leadingSpace, hasAtomic: false };
      group.width += width;
      hasContent = true;
      pendingSpace = word.spaceAfter;
      if (word.breakAfter) {
        groups.push(group);
        group = null;
      }
    }
    if (group) groups.push(group);
    paragraph = [];
    const count = groups.length;
    if (count < 3 || count > 180) return;
    const fitTolerance = groups.some(line => line.hasAtomic) ? 0.05 : 0.5;

    // Greedy wrapping gives the minimum possible line count for ordered,
    // positive-width break groups. Balance only redistributes those breaks.
    let minLines = 1, greedyWidth = 0;
    for (const line of groups) {
      const width = line.width - (greedyWidth === 0 ? line.leadingSpace : 0);
      if (greedyWidth > 0 && greedyWidth + width > maxWidth + fitTolerance) {
        minLines++;
        greedyWidth = line.width - line.leadingSpace;
      } else greedyWidth += width;
    }
    if (minLines <= 1 || minLines > count) return;

    if (style === 'pretty') {
      // Keep a final one-word line from becoming an orphan when moving the
      // previous line's last word leaves at least two words on that line and
      // the pair fits. This is the useful, bounded part of `pretty` wrapping;
      // the browser's broader line-quality heuristics need shaping data that
      // this text planner does not have.
      const ranges: Array<{ start: number; end: number; width: number }> = [];
      let start = 0, lineWidth = 0;
      for (let i = 0; i < count; i++) {
        const width = groups[i].width - (lineWidth === 0 ? groups[i].leadingSpace : 0);
        if (lineWidth > 0 && lineWidth + width > maxWidth + fitTolerance) {
          ranges.push({ start, end: i, width: lineWidth });
          start = i;
          lineWidth = groups[i].width - groups[i].leadingSpace;
        } else {
          lineWidth += width;
        }
      }
      ranges.push({ start, end: count, width: lineWidth });
      const last = ranges[ranges.length - 1];
      const previous = ranges[ranges.length - 2];
      if (last && previous && last.end - last.start === 1 && previous.end - previous.start >= 3) {
        const moved = groups[previous.end - 1];
        const finalLineWidth = moved.width - moved.leadingSpace + last.width;
        if (finalLineWidth <= maxWidth + fitTolerance) starts.add(moved.first);
      }
      return;
    }

    const prefix = new Array<number>(count + 1).fill(0);
    for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + groups[i].width;
    const totalWidth = prefix[count] - groups[0].leadingSpace;
    const targetWidth = Math.min(maxWidth, totalWidth / minLines);
    const costs = Array.from({ length: minLines + 1 }, () => new Array<number>(count + 1).fill(Infinity));
    const previous = Array.from({ length: minLines + 1 }, () => new Array<number>(count + 1).fill(-1));
    costs[0][0] = 0;
    for (let line = 1; line <= minLines; line++) {
      const available = maxWidth;
      for (let end = line; end <= count; end++) {
        for (let start = line - 1; start < end; start++) {
          const before = costs[line - 1][start];
          if (!Number.isFinite(before)) continue;
          const width = prefix[end] - prefix[start] - groups[start].leadingSpace;
          if (width > available + fitTolerance && end > start + 1) continue;
          const ragged = width - targetWidth;
          const candidate = before + ragged * ragged;
          if (candidate < costs[line][end]) {
            costs[line][end] = candidate;
            previous[line][end] = start;
          }
        }
      }
    }
    if (!Number.isFinite(costs[minLines][count])) return;
    let end = count;
    for (let line = minLines; line > 1; line--) {
      const start = previous[line][end];
      if (start <= 0) return;
      starts.add(groups[start].first);
      end = start;
    }
  };

  for (const item of items) {
    if (item.kind === 'break' || item.kind === 'text' && item.word?.text === '\n') {
      balanceParagraph();
    } else paragraph.push(item);
  }
  balanceParagraph();
  return starts;
}

/**
 * Compone líneas con los items dados. Devuelve líneas con colocaciones.
 * Algoritmo: greedy por palabras; atomics son indivisibles.
 */
export function layoutLines(items: LayoutItemInput[], opts: LineLayoutOptions): LineResult[] {
  const textBackend = opts.textBackend ?? defaultTextBackend;
  const lines: LineResult[] = [];
  let current: Array<PositionedLineItem> = [];
  let x = 0;
  let lineHasContent = false;
  let pendingHardBreak: LayoutItemInput | null = null;
  let lineAfterForcedBreak = false;
  /** espacio colapsable pendiente del fragmento anterior (se fusiona con
   * el espacio del siguiente aunque cambien de nodo/elemento). */
  let pendingSpace = 0;
  let lineOffsetY = 0;
  const planningStyle = opts.wrapStyle === 'balance' ? 'balance'
    : opts.wrapStyle === 'pretty' || opts.wrapStyle === 'avoid-short-last-line' ? 'pretty' : null;
  const plannedStarts = opts.wrap && planningStyle && !opts.lineRegion
    ? plannedBreakStarts(items, opts.maxWidth, planningStyle)
    : new Set<LayoutItemInput>();
  const region = () => opts.lineRegion?.(lines.length, lineOffsetY, lineAfterForcedBreak) ?? { offsetX: 0, maxWidth: opts.maxWidth };

  const flushLine = (lastLineOfParagraph = false) => {
    if (current.length === 0) return;
    let maxAscent = 0;
    let maxDescent = 0;
    // 1) Ajustar ascent/descent por line-height de cada item (half-leading,
    //    puede ser NEGATIVO: line-height fija la altura de línea exacta).
    //    Después se desplazan los superíndices/subíndices: el desplazamiento
    //    expande el lado correspondiente de la línea aunque line-height sea
    //    `normal`.
    for (const it of current) {
      const lh = opts.lineHeightPx(it);
      const itemH = it.ascent + it.descent;
      const extra = lh - itemH;
      if (extra !== 0 && it.kind === 'text') {
        it.ascent += extra / 2;
        it.descent += extra / 2;
      }
      const shift = (it as any).baselineShift ?? 0;
      if (shift && it.kind === 'text') {
        it.ascent += shift;
        it.descent -= shift;
      }
      const firstLetter = (it as any).firstLetter as InlineFirstLetter | undefined;
      if (firstLetter) {
        const fm = fontMetrics(firstLetter.style, textBackend);
        const firstLh = firstLetter.lineHeight ?? fm.lineHeight;
        const firstLeading = firstLh - fm.ascent - fm.descent;
        const firstAscent = fm.ascent + firstLeading / 2;
        const firstDescent = fm.descent + firstLeading / 2;
        (it as any).firstLetterAscent = firstAscent;
        (it as any).firstLetterDescent = firstDescent;
        maxAscent = Math.max(maxAscent, firstAscent);
        maxDescent = Math.max(maxDescent, firstDescent);
      }
    }
    // 2) Baseline de línea = máximo ascent; altura = ascent + descent máximos
    const atomicWithStrutLine = current.length > 0 && current.every(item => {
      if (item.kind !== 'atomic') return false;
      const element = (item as any).element;
      const display = element?._computedStyle?.get('display') ?? '';
      if (!/^(inline|inline-block|inline-flex|inline-grid|inline-table)$/.test(display)) return false;
      const replacedImage = ['img', 'svg', 'canvas'].includes(element?.tagName);
      if (replacedImage && opts.suppressInlineReplacedStrut) return false;
      return replacedImage || element?.tagName === 'textarea' || display === 'inline-flex';
    });
    const smallerTextOnlyLine = !!opts.strutStyle && current.length > 0 && current.every((item) =>
      item.kind === 'text' && !!item.style && item.style.size < opts.strutStyle!.size - 0.01);
    const measuredInlineTextLine = current.some(item => item.kind === 'text' && !!(item as any).useMeasuredStrut);
    if (opts.strutStyle && (atomicWithStrutLine || smallerTextOnlyLine || measuredInlineTextLine)) {
      const strut = fontMetrics(opts.strutStyle, textBackend);
      const targetHeight = opts.strutLineHeight ?? strut.lineHeight;
      const leading = targetHeight - strut.ascent - strut.descent;
      const hasMeasuredAtomicStrut = atomicWithStrutLine && current.some(item => !!(item as any).useMeasuredStrut);
      const measuredStrut = hasMeasuredAtomicStrut || measuredInlineTextLine ? opts.strutMetrics : null;
      const ascent = measuredStrut?.ascent ?? strut.ascent + leading / 2;
      const descent = measuredStrut?.descent ?? strut.descent + leading / 2;
      if (measuredInlineTextLine && measuredStrut) {
        for (const item of current) {
          if (item.kind !== 'text' || !item.style || (item as any).baselineShift) continue;
          const sameFont = item.style.family === opts.strutStyle.family &&
            item.style.size === opts.strutStyle.size && item.style.weight === opts.strutStyle.weight &&
            item.style.style === opts.strutStyle.style;
          if (sameFont) {
            item.ascent = ascent;
            item.descent = descent;
          }
        }
      }
      maxAscent = Math.max(maxAscent, ascent);
      maxDescent = Math.max(maxDescent, descent);
    }
    for (const it of current) {
      maxAscent = Math.max(maxAscent, it.ascent);
      maxDescent = Math.max(maxDescent, it.descent);
    }
    const baseline = current.length === 0 ? 0 : maxAscent;
    const lineH = maxAscent + maxDescent;
    const lineRegion = region();
    // Alinear horizontalmente
    let lineW = x;
    if (current.length > 0) {
      const last = current[current.length - 1];
      lineW = last.x + (last.width ?? last.word?.width ?? 0) + ((last as any).inlineEnd ?? 0);
    }
    let shift = 0;
    const rtl = opts.direction === 'rtl';
    const align = opts.textAlign === 'start' ? (rtl ? 'right' : 'left')
      : opts.textAlign === 'end' ? (rtl ? 'left' : 'right') : opts.textAlign;
    const lastAlignValue = opts.textAlignLast ?? 'auto';
    const lastAlign = lastAlignValue === 'auto'
      ? (align === 'justify' ? 'left' : align)
      : lastAlignValue === 'start' ? (rtl ? 'right' : 'left')
        : lastAlignValue === 'end' ? (rtl ? 'left' : 'right')
          : lastAlignValue === 'match-parent' ? align : lastAlignValue;
    const usedAlign = lastLineOfParagraph ? lastAlign : align;
    const lineText = current.filter(item => item.kind === 'text' && item.word).map(item => item.word!.text).join('');
    const justifyMode = opts.textJustify === 'auto'
      ? (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(lineText) ? 'inter-character' : 'inter-word')
      : (opts.textJustify ?? 'auto');
    if (usedAlign === 'justify' && lineW < lineRegion.maxWidth - 0.5 && justifyMode !== 'none') {
      if (justifyMode === 'inter-character') {
        const internalGaps = current.map(item => item.kind === 'text' && item.word
          ? Math.max(0, graphemesOf(item.word.text).length - 1)
          : 0);
        const boundaryGaps = current.map((item, index) => {
          const next = current[index + 1];
          return item.kind === 'text' && next?.kind === 'text' &&
            !(next as any)._spaceBefore && !(item as any).inlineEnd && !(next as any).inlineStart ? 1 : 0;
        });
        const opportunities = internalGaps.reduce<number>((sum, count) => sum + count, 0) + boundaryGaps.reduce<number>((sum, count) => sum + count, 0);
        if (opportunities > 0) {
          const extra = (lineRegion.maxWidth - lineW) / opportunities;
          let accumulated = 0;
          for (let index = 0; index < current.length; index++) {
            const item = current[index] as any;
            item.x += accumulated;
            if (item.kind !== 'text') continue;
            const internalExtra = internalGaps[index] * extra;
            const boundaryExtra = boundaryGaps[index] * extra;
            item.justifyLetterSpacing = extra;
            item.justifyExtraWidth = internalExtra + boundaryExtra;
            item.width = (item.width ?? item.word?.width ?? 0) + item.justifyExtraWidth;
            accumulated += item.justifyExtraWidth;
          }
          lineW += accumulated;
        }
      } else {
      const opportunities = current.reduce((count, item) => count + ((item as any)._spaceBefore > 0 ? 1 : 0), 0);
      if (opportunities > 0) {
        const extra = (lineRegion.maxWidth - lineW) / opportunities;
        let expanded = 0;
        for (const item of current) {
          if ((item as any)._spaceBefore > 0) expanded++;
          item.x += extra * expanded;
        }
        lineW = lineRegion.maxWidth;
      }
      }
    }
    if (usedAlign === 'justify' && lineW < lineRegion.maxWidth - 0.5) shift = rtl ? lineRegion.maxWidth - lineW : 0;
    else if (usedAlign === 'center') shift = (lineRegion.maxWidth - lineW) / 2;
    else if (usedAlign === 'right') shift = lineRegion.maxWidth - lineW;
    if (shift !== 0) for (const it of current) it.x += shift;

    lines.push({
      items: current,
      width: lineW,
      offsetX: lineRegion.offsetX,
      baseline,
      height: Math.max(lineH, 0.01),
    });
    lineAfterForcedBreak = false;
    lineOffsetY += Math.max(lineH, 0.01);
    current = [];
    x = 0;
    lineHasContent = false;
    pendingSpace = 0;
  };

  const pushEmptyLine = (source: LayoutItemInput) => {
    const style = source.style ?? { family: 'sans-serif', size: 16, weight: 400, style: 'normal', letterSpacing: null };
    const fm = fontMetrics(style, textBackend);
    current.push({
      kind: 'text',
      word: { text: '', width: 0, spaceBefore: 0, spaceAfter: 0, breakAfter: false },
      style,
      paintStyle: source.paintStyle,
      lineHeight: source.lineHeight,
      element: source.element,
      decoration: source.decoration ?? 'none',
      decorationSources: source.decorationSources,
      x: 0,
      ascent: fm.ascent,
      descent: fm.descent,
      width: 0,
      verticalAlign: 'baseline',
    });
    flushLine();
  };

  const hardBreak = (source: LayoutItemInput) => {
    if (current.length > 0) {
      flushLine(true);
    } else if (pendingHardBreak || lines.length === 0) {
      pushEmptyLine(pendingHardBreak ?? source);
    }
    pendingHardBreak = source;
    lineAfterForcedBreak = true;
  };

  for (const item of items) {
    if (item.kind === 'break') {
      hardBreak(item);
      continue;
    }
    if (plannedStarts.has(item) && lineHasContent) flushLine();
    if (item.kind === 'text') {
      const word = item.word!;
      const style = item.style!;
      const fm = fontMetrics(style, textBackend);
      if (word.text === '\n') {
        hardBreak(item);
        continue;
      }
      pendingHardBreak = null;
      if (word.collapsibleSpace) {
        // Preserve a single pending separator between visible inline text,
        // while trimming leading whitespace and ignoring whitespace-only
        // blocks. Browsers don't create a strut line for an empty paragraph.
        if (lineHasContent) pendingSpace = Math.max(pendingSpace, word.spaceBefore, word.spaceAfter);
        continue;
      }
      // el espacio pendiente del fragmento anterior se fusiona con el propio
      // (una sola secuencia colapsable entre cajas inline)
      const space = lineHasContent ? Math.max(word.spaceBefore, pendingSpace) : 0;
      const inlineStart = (item as any).inlineStart ?? 0;
      const inlineEnd = (item as any).inlineEnd ?? 0;
      const needed = space + inlineStart + word.width + inlineEnd;
      const fitEpsilon = word.breakSpaces ? 0 : 0.5;
      if (opts.wrap !== false && x + needed > region().maxWidth + fitEpsilon && lineHasContent) {
        // No cabe: nueva línea
        flushLine();
      }
      const emergencyBreaks = word.emergencyBreaks;
      const mustEmergencyWrap = opts.wrap !== false && !!emergencyBreaks?.length &&
        word.width + inlineStart + inlineEnd > region().maxWidth + 0.5;
      const pieces = mustEmergencyWrap
        ? emergencyBreaks!.map(piece => ({ ...piece, word: { ...word, text: piece.text, width: piece.width, emergencyBreaks: undefined } }))
        : [{ text: word.text, width: word.width, word }];
      let sourceCursor = 0;
      for (let i = 0; i < pieces.length; i++) {
        const piece = pieces[i];
        const first = i === 0;
        const last = i === pieces.length - 1;
        const pieceSpace = first && lineHasContent ? Math.max(word.spaceBefore, pendingSpace) : 0;
        const pieceStart = first ? inlineStart : 0;
        const pieceEnd = last ? inlineEnd : 0;
        if (opts.wrap !== false && lineHasContent &&
            x + pieceSpace + pieceStart + piece.width + pieceEnd > region().maxWidth + fitEpsilon) {
          flushLine();
        }
        const spacePlaced = first && lineHasContent ? Math.max(word.spaceBefore, pendingSpace) : 0;
        current.push({
          kind: 'text',
          word: piece.word,
          style,
          paintStyle: item.paintStyle,
          lineHeight: item.lineHeight,
          firstLetter: first ? item.firstLetter : undefined,
          element: (item as any).element,
          textNode: item.textNode,
          sourceMap: item.sourceMap?.slice(sourceCursor, sourceCursor + piece.text.length),
          sourceMapEnd: item.sourceMapEnd?.slice(sourceCursor, sourceCursor + piece.text.length),
          leadingSpaceSourceRange: first ? item.leadingSpaceSourceRange : undefined,
          decoration: (item as any).decoration,
          decorationSources: (item as any).decorationSources,
          baselineShift: (item as any).baselineShift ?? 0,
          inlineEnd: pieceEnd,
          _spaceBefore: spacePlaced,
          useMeasuredStrut: (item as any).useMeasuredStrut,
          x: x + spacePlaced + pieceStart,
          ascent: fm.ascent,
          descent: fm.descent,
          width: piece.width,
          verticalAlign: 'baseline',
        } as any);
        x += spacePlaced + pieceStart + piece.width + pieceEnd;
        sourceCursor += piece.text.length;
        lineHasContent = true;
      }
      pendingSpace = word.spaceAfter ?? 0;
      lineHasContent = true;
      continue;
    }
    if (item.kind === 'atomic') {
      pendingHardBreak = null;
      const w = item.width ?? 0;
      const inlineStart = (item as any).inlineStart ?? 0;
      const inlineEnd = (item as any).inlineEnd ?? 0;
      const h = item.height ?? 0;
      const space = lineHasContent ? pendingSpace : 0;
      if (lineHasContent && x + space + inlineStart + w + inlineEnd > region().maxWidth + 0.05) {
        flushLine();
      }
      const spacePlaced = lineHasContent ? pendingSpace : 0;
      const va = item.verticalAlign ?? 'baseline';
      // baseline del atomic respecto a su top
      const atomicBaseline = item.baseline ?? h;
      let ascent: number, descent: number;
      switch (va) {
        case 'baseline':
          ascent = atomicBaseline;
          descent = h - atomicBaseline;
          break;
        case 'middle': {
          // centrar respecto a la mitad de la línea base aproximada (x-height/2)
          ascent = h / 2 + (opts.maxWidth > 0 ? 0 : 0);
          descent = h / 2;
          // Ajuste por x-height se hace en colocación final
          break;
        }
        case 'top':
          ascent = atomicBaseline;
          descent = h - atomicBaseline;
          break;
        case 'bottom':
          ascent = atomicBaseline;
          descent = h - atomicBaseline;
          break;
        default:
          ascent = atomicBaseline;
          descent = h - atomicBaseline;
      }
      current.push({
        kind: 'atomic',
        element: item.element,
        width: w,
        height: h,
        baseline: atomicBaseline,
        _borderBaseline: item._borderBaseline,
        useMeasuredStrut: item.useMeasuredStrut,
        inlineEnd,
        _spaceBefore: spacePlaced,
        x: x + spacePlaced + inlineStart,
        ascent,
        descent,
        verticalAlign: va,
        _box: (item as any)._box,
      } as any);
      x += spacePlaced + inlineStart + w + inlineEnd;
      pendingSpace = 0;
      lineHasContent = true;
      continue;
    }
  }
  // The break has already ended the current line. A trailing <br> does not
  // add another line box by itself; a following inline item or another break
  // will materialize the next line when it is actually needed.
  flushLine(true);
  return lines;
}

function wordAtLineStartTrim(space: number, _len: number): number {
  // Un espacio al inicio de línea se elimina (CSS text processing)
  return 0;
}

/** Transforma el texto según text-transform. */
export function applyTextTransform(text: string, transform: string): string {
  return applyCssTextTransform(text, transform);
}
