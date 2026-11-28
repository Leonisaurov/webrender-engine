// Text Engine — medición tipográfica y salto de línea.
// La métrica de glifos proviene del canvas del host (como un navegador usa
// la plataforma de texto); las decisiones de línea, espaciado y alineación
// son del motor.

export interface FontStyle {
  family: string;        // lista de familias separada por comas
  size: number;          // px
  weight: number;
  style: string;         // normal | italic | oblique
  letterSpacing: number | null;
}

export interface FontMetrics {
  ascent: number;
  descent: number;
  lineHeight: number;    // altura por defecto ('normal')
  xHeight: number;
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

const measureCache = new Map<string, number>();
const MEASURE_CACHE_MAX = 20000;

/** Mide el ancho de un texto con un estilo dado (px). */
export function measureText(text: string, style: FontStyle): number {
  if (text === '') return 0;
  const key = `${fontString(style)}|${style.letterSpacing ?? 0}|${text}`;
  const cached = measureCache.get(key);
  if (cached !== undefined) return cached;
  const ctx = getMeasureCtx();
  ctx.font = fontString(style);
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
  if (measureCache.size > MEASURE_CACHE_MAX) measureCache.clear();
  measureCache.set(key, width);
  return width;
}

const metricsCache = new Map<string, FontMetrics>();

/** Métricas de fuente (ascent/descent/lineHeight normal). */
export function fontMetrics(style: FontStyle): FontMetrics {
  const key = fontString(style);
  const cached = metricsCache.get(key);
  if (cached) return cached;
  const ctx = getMeasureCtx();
  ctx.font = fontString(style);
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
  const lineHeight = ascent + descent;
  const result: FontMetrics = { ascent, descent, lineHeight, xHeight };
  if (metricsCache.size > 2000) metricsCache.clear();
  metricsCache.set(key, result);
  return result;
}

// ---------------------------------------------------------------------------
// Procesamiento de texto en blanco y salto de línea
// ---------------------------------------------------------------------------

export type WhiteSpaceMode = 'normal' | 'pre' | 'pre-wrap' | 'pre-line' | 'nowrap';

export interface Word {
  text: string;
  width: number;
  /** espacio colapsable previo (ancho) */
  spaceBefore: number;
  /** espacio colapsable posterior (ancho) — se transfiere a la siguiente
   * palabra aunque cruce el límite de un elemento inline (CSS text §3:
   * las secuencias de espacios colapsables se fusionan entre cajas). */
  spaceAfter: number;
  /** ¿se puede partir después de esta palabra? */
  breakAfter: boolean;
}

/** Divide un texto en palabras medibles según white-space.
 *  Con caché: la segmentación depende solo de (texto, fuente, white-space) —
 *  nunca del ancho disponible — así los re-layouts reutilizan las palabras
 *  (y sus medidas) sin re-partir ni re-medir. Los Word son inmutables durante
 *  layoutLines (solo se leen), así que compartir objetos es seguro. */
const segmentCache = new Map<string, Word[]>();

export function segmentText(text: string, style: FontStyle, mode: WhiteSpaceMode): Word[] {
  const ls = style.letterSpacing ?? 0;
  const key = `${mode}|${style.family}|${style.size}|${style.weight}|${style.style}|${ls}|${text}`;
  const hit = segmentCache.get(key);
  if (hit) return hit;
  const words = segmentTextUncached(text, style, mode);
  if (segmentCache.size > 6000) segmentCache.clear();
  segmentCache.set(key, words);
  return words;
}

function segmentTextUncached(text: string, style: FontStyle, mode: WhiteSpaceMode): Word[] {
  const words: Word[] = [];
  const pushWord = (t: string, spaceBefore: number, breakAfter: boolean) => {
    if (t === '') {
      if (spaceBefore > 0 && words.length > 0) {
        words[words.length - 1].breakAfter = words[words.length - 1].breakAfter || breakAfter;
        words[words.length - 1].spaceBefore = Math.max(words[words.length - 1].spaceBefore, spaceBefore);
      }
      return;
    }
    words.push({ text: t, width: measureText(t, style), spaceBefore, spaceAfter: 0, breakAfter });
  };

  if (mode === 'pre') {
    // preservar todo, sin wrap (los \n se manejan fuera)
    pushWord(text, 0, false);
    return words;
  }

  if (mode === 'pre-wrap' || mode === 'pre-line') {
    // preservar espacios pero permitir salto
    let buf = '';
    let spaceBefore = 0;
    for (const ch of text) {
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        if (buf) { pushWord(buf, spaceBefore, true); buf = ''; spaceBefore = 0; }
        if (ch === '\n') {
          // marcador de salto duro: emitir palabra vacía con flag especial
          words.push({ text: '\n', width: 0, spaceBefore: 0, spaceAfter: 0, breakAfter: false });
          spaceBefore = 0;
        } else {
          const w = mode === 'pre-wrap' ? measureText(ch === '\t' ? '  ' : ' ', style) : measureText(' ', style);
          spaceBefore += w;
        }
      } else {
        buf += ch;
      }
    }
    if (buf) pushWord(buf, spaceBefore, false);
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
  const collapsed = text.replace(/[ \t\n\r\f]+/g, ' ');
  let i = 0;
  const n = collapsed.length;
  const spaceWidth = measureText(' ', style);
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
          words.push({ text: '', width: 0, spaceBefore: spaceWidth, spaceAfter: spaceWidth, breakAfter: true });
        }
      } else {
        pushWord(word, spaceWidth, true);
      }
    } else {
      let word = '';
      while (i < n && collapsed[i] !== ' ') { word += collapsed[i]; i++; }
      pushWord(word, 0, true);
    }
  }
  return words;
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
  // atomic:
  element?: any;
  width?: number;
  height?: number;
  baseline?: number;     // distancia desde top del item hasta su baseline
  verticalAlign?: string;
  // colocación
  x: number;
  ascent: number;        // distancia desde top del item hasta baseline de línea (para text: ascent de la fuente)
  descent: number;
}

export interface LineResult {
  items: PositionedLineItem[];
  width: number;
  /** baseline de la línea respecto al top de la línea */
  baseline: number;
  height: number;
}

export interface LayoutItemInput {
  kind: 'text' | 'atomic' | 'break';
  word?: Word;
  style?: FontStyle;
  element?: any;
  width?: number;
  height?: number;
  baseline?: number;
  verticalAlign?: string;
  /** desplazamiento de baseline vertical (sup/sub), px positivos = subir */
  baselineShift?: number;
  decoration?: string;
  _box?: any;
}

export interface LineLayoutOptions {
  maxWidth: number;
  textAlign: string;           // left|right|center|justify|start|end
  lineHeightPx: (item: LayoutItemInput) => number;
  wordBreakLong?: boolean;     // romper palabras largas (overflow-wrap)
}

/**
 * Compone líneas con los items dados. Devuelve líneas con colocaciones.
 * Algoritmo: greedy por palabras; atomics son indivisibles.
 */
export function layoutLines(items: LayoutItemInput[], opts: LineLayoutOptions): LineResult[] {
  const lines: LineResult[] = [];
  let current: Array<PositionedLineItem> = [];
  let x = 0;
  let lineHasContent = false;
  let forceBreak = false;
  /** espacio colapsable pendiente del fragmento anterior (se fusiona con
   * el espacio del siguiente aunque cambien de nodo/elemento). */
  let pendingSpace = 0;

  const flushLine = () => {
    if (current.length === 0 && !forceBreak) return;
    // 1) Ajustar ascent/descent por line-height de cada item (half-leading,
    //    puede ser NEGATIVO: line-height fija la altura de línea exacta).
    //    El baselineShift (sup/sub) sube/baja el glifo manteniendo la altura.
    for (const it of current) {
      const shift = (it as any).baselineShift ?? 0;
      if (shift && it.kind === 'text') {
        it.ascent += shift;
        it.descent -= shift;
        if (it.descent < 1) it.descent = 1;
      }
      const lh = opts.lineHeightPx(it);
      const itemH = it.ascent + it.descent;
      const extra = lh - itemH;
      if (extra !== 0 && it.kind === 'text') {
        it.ascent += extra / 2;
        it.descent += extra / 2;
      }
    }
    // 2) Baseline de línea = máximo ascent; altura = ascent + descent máximos
    let maxAscent = 0;
    let maxDescent = 0;
    for (const it of current) {
      maxAscent = Math.max(maxAscent, it.ascent);
      maxDescent = Math.max(maxDescent, it.descent);
    }
    const baseline = current.length === 0 ? 0 : maxAscent;
    const lineH = maxAscent + maxDescent;
    // Alinear horizontalmente
    let lineW = x;
    if (current.length > 0) lineW = current[current.length - 1].x + (current[current.length - 1].width ?? 0);
    let shift = 0;
    const align = opts.textAlign === 'start' ? 'left' : opts.textAlign === 'end' ? 'right' : opts.textAlign;
    if (align === 'center') shift = (opts.maxWidth - lineW) / 2;
    else if (align === 'right') shift = opts.maxWidth - lineW;
    if (shift > 0) for (const it of current) it.x += shift;

    lines.push({
      items: current,
      width: lineW,
      baseline,
      height: Math.max(lineH, 0.01),
    });
    current = [];
    x = 0;
    lineHasContent = false;
    forceBreak = false;
    pendingSpace = 0;
  };

  for (const item of items) {
    if (item.kind === 'break') {
      flushLine();
      forceBreak = true;
      flushLine();
      continue;
    }
    if (item.kind === 'text') {
      const word = item.word!;
      const style = item.style!;
      const fm = fontMetrics(style);
      if (word.text === '\n') {
        flushLine();
        continue;
      }
      // el espacio pendiente del fragmento anterior se fusiona con el propio
      // (una sola secuencia colapsable entre cajas inline)
      const space = lineHasContent ? Math.max(word.spaceBefore, pendingSpace) : 0;
      const needed = space + word.width;
      if (x + needed > opts.maxWidth + 0.5 && lineHasContent) {
        // No cabe: nueva línea
        flushLine();
      }
      const spacePlaced = lineHasContent ? Math.max(word.spaceBefore, pendingSpace) : 0;
      current.push({
        kind: 'text',
        word,
        style,
        element: (item as any).element,
        decoration: (item as any).decoration,
        baselineShift: (item as any).baselineShift ?? 0,
        x: x + spacePlaced,
        ascent: fm.ascent,
        descent: fm.descent,
        width: word.width,
        verticalAlign: 'baseline',
      } as any);
      x += spacePlaced + word.width;
      pendingSpace = word.spaceAfter ?? 0;
      lineHasContent = true;
      continue;
    }
    if (item.kind === 'atomic') {
      const w = item.width ?? 0;
      const h = item.height ?? 0;
      const space = lineHasContent ? pendingSpace : 0;
      if (lineHasContent && x + space + w > opts.maxWidth + 0.5) {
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
        x: x + spacePlaced,
        ascent,
        descent,
        verticalAlign: va,
        _box: (item as any)._box,
      } as any);
      x += spacePlaced + w;
      pendingSpace = 0;
      lineHasContent = true;
      continue;
    }
  }
  flushLine();
  return lines;
}

function wordAtLineStartTrim(space: number, _len: number): number {
  // Un espacio al inicio de línea se elimina (CSS text processing)
  return 0;
}

/** Transforma el texto según text-transform. */
export function applyTextTransform(text: string, transform: string): string {
  switch (transform) {
    case 'uppercase': return text.toUpperCase();
    case 'lowercase': return text.toLowerCase();
    case 'capitalize':
      return text.replace(/(^|\s|\(|\[|\{)([a-zà-ÿ])/g, (m, p1, p2) => p1 + p2.toUpperCase());
    default: return text;
  }
}
