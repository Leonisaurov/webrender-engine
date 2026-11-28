// Valores CSS — parseo y resolución de valores: longitudes y unidades,
// calc(), colores, gradientes, transforms y expansión de shorthands.

import { tokenizeCss, CssToken } from './tokenizer';

// ---------------------------------------------------------------------------
// Longitudes
// ---------------------------------------------------------------------------
export type LengthNode =
  | { type: 'length'; num: number; unit: string }
  | { type: 'number'; num: number }
  | { type: 'percent'; num: number }
  | { type: 'keyword'; value: string }
  | { type: 'calc'; expr: CalcNode };

export type CalcNode =
  | { t: 'len'; num: number; unit: string }
  | { t: 'num'; num: number }
  | { t: 'pct'; num: number }
  | { t: 'bin'; op: '+' | '-' | '*' | '/'; l: CalcNode; r: CalcNode }
  | { t: 'fn'; kind: 'min' | 'max' | 'clamp'; args: CalcNode[] };

export interface ResolveContext {
  fontSize: number;      // em basis
  rootFontSize: number;  // rem basis
  viewportW: number;
  viewportH: number;
  containerW?: number;   // % horizontal
  containerH?: number;   // % vertical (solo si es definida)
}

/** ¿El valor es una palabra clave que no se puede resolver a px? */
export function isKeywordLength(v: LengthNode): v is { type: 'keyword'; value: string } {
  return v.type === 'keyword';
}

const lengthParseCache = new Map<string, LengthNode | null>();

export function parseLengthValue(raw: string): LengthNode | null {
  // caché de parseo: esta función es pura y se llama decenas de miles de
  // veces por layout (paddings, margins, borders, tamaños); el AST es
  // inmutable para resolveLength, así que compartirlo es seguro.
  const hit = lengthParseCache.get(raw);
  if (hit !== undefined) return hit;
  const node = parseLengthValueUncached(raw);
  if (lengthParseCache.size > 8000) lengthParseCache.clear();
  lengthParseCache.set(raw, node);
  return node;
}

function parseLengthValueUncached(raw: string): LengthNode | null {
  const s = raw.trim();
  if (s === '') return null;
  if (s === '0') return { type: 'length', num: 0, unit: 'px' };
  if (/^auto$/i.test(s)) return { type: 'keyword', value: 'auto' };
  if (/^none$/i.test(s)) return { type: 'keyword', value: 'none' };
  if (/^-?[\d.]+(px|em|rem|vw|vh|vmin|vmax|%|ex|ch|pt|cm|mm|in|pc|q)?$/i.test(s)) {
    const m = s.match(/^(-?[\d.]+)(.*)$/)!;
    const unit = (m[2] || 'px').toLowerCase();
    if (unit === '%') return { type: 'percent', num: parseFloat(m[1]) };
    return { type: 'length', num: parseFloat(m[1]), unit };
  }
  if (/^(min-content|max-content|fit-content|fit-content\(.+\)|intrinsic)$/i.test(s)) {
    return { type: 'keyword', value: s.replace(/\s+/g, '').toLowerCase() };
  }
  if (/^calc\(/i.test(s)) {
    const expr = parseCalcExpression(s.slice(s.indexOf('(') + 1, s.lastIndexOf(')')));
    if (expr) return { type: 'calc', expr };
    return null;
  }
  if (/^min\(|^max\(|^clamp\(/i.test(s)) {
    const fn = s.slice(0, s.indexOf('(')).toLowerCase();
    const argText = s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'));
    const args = splitTopLevel(argText, ',');
    const nodes: CalcNode[] = [];
    for (const a of args) {
      const n = parseLengthValue(a);
      if (!n) return null;
      nodes.push(toCalcNode(n));
    }
    if (fn === 'clamp' && nodes.length === 3) {
      return { type: 'calc', expr: { t: 'fn', kind: 'clamp', args: nodes } };
    }
    if ((fn === 'min' || fn === 'max') && nodes.length >= 2) {
      return { type: 'calc', expr: { t: 'fn', kind: fn, args: nodes } };
    }
    return null;
  }
  return null;
}

/** Convierte un LengthNode en nodo de cálculo. */
export function toCalcNode(node: LengthNode): CalcNode {
  switch (node.type) {
    case 'length': return { t: 'len', num: node.num, unit: node.unit };
    case 'number': return { t: 'num', num: node.num };
    case 'percent': return { t: 'pct', num: node.num };
    case 'calc': return node.expr;
    case 'keyword': return { t: 'num', num: 0 };
  }
}

/** Resuelve un nodo de longitud a px. */
export function resolveLength(node: LengthNode, ctx: ResolveContext, axis: 'x' | 'y' = 'x'): number | null {
  switch (node.type) {
    case 'number': return node.num;
    case 'length': {
      switch (node.unit) {
        case 'px': return node.num;
        case 'em': return node.num * ctx.fontSize;
        case 'rem': return node.num * ctx.rootFontSize;
        case 'vw': return node.num * ctx.viewportW / 100;
        case 'vh': return node.num * ctx.viewportH / 100;
        case 'vmin': return node.num * Math.min(ctx.viewportW, ctx.viewportH) / 100;
        case 'vmax': return node.num * Math.max(ctx.viewportW, ctx.viewportH) / 100;
        case 'ex': return node.num * ctx.fontSize * 0.5;
        case 'ch': return node.num * ctx.fontSize * 0.5;
        case 'pt': return node.num * 96 / 72;
        case 'cm': return node.num * 96 / 2.54;
        case 'mm': return node.num * 96 / 25.4;
        case 'in': return node.num * 96;
        case 'pc': return node.num * 16;
        case 'q': return node.num * 96 / 25.4 / 4;
        case '': return node.num;
        default: return node.num;
      }
    }
    case 'percent': {
      const basis = axis === 'x' ? ctx.containerW : ctx.containerH;
      if (basis === undefined || basis === null) return null;
      return node.num * basis / 100;
    }
    case 'calc': return resolveCalc(node.expr, ctx, axis);
    case 'keyword': return null;
  }
}

export function resolveCalc(node: CalcNode, ctx: ResolveContext, axis: 'x' | 'y'): number {
  switch (node.t) {
    case 'num': return node.num;
    case 'len': return resolveLength({ type: 'length', num: node.num, unit: node.unit }, ctx, axis) ?? 0;
    case 'pct': return resolveLength({ type: 'percent', num: node.num }, ctx, axis) ?? 0;
    case 'bin': {
      const l = resolveCalc(node.l, ctx, axis);
      const r = resolveCalc(node.r, ctx, axis);
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r !== 0 ? l / r : 0;
      }
      return 0;
    }
    case 'fn': {
      const vals = node.args.map(a => resolveCalc(a, ctx, axis));
      if (node.kind === 'min') return Math.min(...vals);
      if (node.kind === 'max') return Math.max(...vals);
      const [mn, v, mx] = vals;
      return Math.max(mn, Math.min(v, mx));
    }
  }
}

/** Clampa una longitud con min/max si están definidos. */
export function applyMinMax(value: number | null, min: LengthNode | null, max: LengthNode | null, ctx: ResolveContext, axis: 'x' | 'y'): number | null {
  let v = value;
  if (max) {
    const mv = resolveLength(max, ctx, axis);
    if (mv !== null && v !== null && v > mv) v = mv;
    else if (mv !== null && v === null) v = mv;
  }
  if (min) {
    const mv = resolveLength(min, ctx, axis);
    if (mv !== null && v !== null && v < mv) v = mv;
    else if (mv !== null && v === null) v = mv;
  }
  return v;
}

/** Parser de expresiones calc (shunting-yard simplificado). */
export function parseCalcExpression(src: string): CalcNode | null {
  const tokens = tokenizeCss(src).filter(t => t.type !== 'whitespace' && t.type !== 'eof');
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parsePrimary(): CalcNode | null {
    const t = peek();
    if (!t) return null;
    if (t.type === 'number') { next(); return { t: 'num', num: t.number! }; }
    if (t.type === 'percentage') { next(); return { t: 'pct', num: t.number! }; }
    if (t.type === 'dimension') { next(); return { t: 'len', num: t.number!, unit: t.unit! }; }
    if (t.type === 'delim' && (t.value === '+' || t.value === '-')) {
      // número con signo pegado ya lo maneja el tokenizer; un signo suelto aquí
      next();
      const operand = parsePrimary();
      if (!operand) return null;
      return { t: 'bin', op: t.value as '+' | '-', l: { t: 'num', num: 0 }, r: operand };
    }
    if (t.type === 'function') {
      // calc anidado u otras funciones
      if (t.value.toLowerCase() === 'calc') {
        next();
        // saltar parenOpen
        next();
        const e = parseAddSub();
        const close = next();
        if (close?.type !== 'parenClose') return null;
        return e;
      }
      return null;
    }
    if (t.type === 'parenOpen') {
      next();
      const e = parseAddSub();
      const close = next();
      if (close?.type !== 'parenClose') return null;
      return e;
    }
    return null;
  }

  function parseMulDiv(): CalcNode | null {
    let left = parsePrimary();
    if (!left) return null;
    while (peek() && peek().type === 'delim' && (peek().value === '*' || peek().value === '/')) {
      const op = next().value as '*' | '/';
      const right = parsePrimary();
      if (!right) return null;
      left = { t: 'bin', op, l: left, r: right };
    }
    return left;
  }

  function parseAddSub(): CalcNode | null {
    let left = parseMulDiv();
    if (!left) return null;
    while (peek() && peek().type === 'delim' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value as '+' | '-';
      const right = parseMulDiv();
      if (!right) return null;
      left = { t: 'bin', op, l: left, r: right };
    }
    return left;
  }

  const result = parseAddSub();
  return result;
}

// ---------------------------------------------------------------------------
// Colores
// ---------------------------------------------------------------------------
export interface Color { r: number; g: number; b: number; a: number; kind?: 'currentColor' | 'system' }

const NAMED_COLORS: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', purple: '#800080', gray: '#808080', grey: '#808080',
  silver: '#c0c0c0', maroon: '#800000', navy: '#000080', olive: '#808000', lime: '#00ff00',
  aqua: '#00ffff', cyan: '#00ffff', fuchsia: '#ff00ff', magenta: '#ff00ff', teal: '#008080',
  pink: '#ffc0cb', brown: '#a52a2a', gold: '#ffd700', coral: '#ff7f50', crimson: '#dc143c',
  indigo: '#4b0082', violet: '#ee82ee', salmon: '#fa8072', tan: '#d2b48c', khaki: '#f0e68c',
  tomato: '#ff6347', turquoise: '#40e0d0', wheat: '#f5deb3', whitesmoke: '#f5f5f5',
  ghostwhite: '#f8f8ff', aliceblue: '#f0f8ff', lavender: '#e6e6fa', beige: '#f5f5dc',
  honeydew: '#f0fff0', ivory: '#fffff0', lightgray: '#d3d3d3', lightgrey: '#d3d3d3',
  darkgray: '#a9a9a9', darkgrey: '#a9a9a9', dimgray: '#696969', slategray: '#708090',
  darkslategray: '#2f4f4f', lightgreen: '#90ee90', palegreen: '#98fb98', seagreen: '#2e8b57',
  forestgreen: '#228b22', darkgreen: '#006400', lightcoral: '#f08080', indianred: '#cd5c5c',
  orchid: '#da70d6', plum: '#dda0dd', rebeccapurple: '#663399', skyblue: '#87ceeb',
  steelblue: '#4682b4', royalblue: '#4169e1', midnightblue: '#191970', lightblue: '#add8e6',
  powderblue: '#b0e0e6', mintcream: '#f5fffa', azure: '#f0ffff', linen: '#faf0e6',
  oldlace: '#fdf5e6', floralwhite: '#fffaf0', seashell: '#fff5ee', snow: '#fffafa',
  papayawhip: '#ffefd5', peachpuff: '#ffdab9', moccasin: '#ffe4b5', navajowhite: '#ffdead',
  bisque: '#ffe4c4', blanchedalmond: '#ffebcd', cornsilk: '#fff8dc', darkorange: '#ff8c00',
  darkred: '#8b0000', deeppink: '#ff1493', hotpink: '#ff69b4', lightpink: '#ffb6c1',
  goldenrod: '#daa520', darkgoldenrod: '#b8860b', rosybrown: '#bc8f8f', sienna: '#a0522d',
  chocolate: '#d2691e', peru: '#cd853f', sandybrown: '#f4a460', burlywood: '#deb887',
  chartreuse: '#7fff00', lawngreen: '#7cfc00', darkkhaki: '#bdb76b', yellowgreen: '#9acd32',
  mediumseagreen: '#3cb371', limegreen: '#32cd32', springgreen: '#00ff7f', aquamarine: '#7fffd4',
  mediumturquoise: '#48d1cc', darkturquoise: '#00ced1', cadetblue: '#5f9ea0', lightcyan: '#e0ffff',
  paleturquoise: '#afeeee', deepskyblue: '#00bfff', dodgerblue: '#1e90ff', cornflowerblue: '#6495ed',
  lightsteelblue: '#b0c4de', mediumpurple: '#9370db', blueviolet: '#8a2be2', darkviolet: '#9400d3',
  darkorchid: '#9932cc', thistle: '#d8bfd8', plum2: '#dda0dd',
};

const colorParseCache = new Map<string, Color | null>();

export function parseColor(raw: string): Color | null {
  // caché pura: los mismos valores de color se re-parsean en cada layout/pintura
  const hit = colorParseCache.get(raw);
  if (hit !== undefined) return hit;
  const c = parseColorUncached(raw);
  if (colorParseCache.size > 4000) colorParseCache.clear();
  colorParseCache.set(raw, c);
  return c;
}

function parseColorUncached(raw: string): Color | null {
  const s = raw.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (s === 'currentcolor') return { r: 0, g: 0, b: 0, a: 1, kind: 'currentColor' };
  if (NAMED_COLORS[s]) return hexToColor(NAMED_COLORS[s]);
  // hex
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex.split('').map(c => c + c).join('');
    }
    if (hex.length === 6 || hex.length === 8) {
      return hexToColor('#' + hex);
    }
    return null;
  }
  // rgb/rgba/hsl/hsla
  const fnMatch = s.match(/^(rgba?|hsla?)\((.*)\)$/);
  if (fnMatch) {
    const fn = fnMatch[1];
    const argText = fnMatch[2];
    const parts = splitTopLevel(argText, ',');
    let nums: number[] = [];
    let alpha = 1;
    if (parts.length >= 3) {
      // sintaxis clásica
      nums = parts.slice(0, 3).map(p => parseColorComponent(p.trim(), fn.startsWith('hsl')));
      if (parts.length >= 4) alpha = parseAlpha(parts[3].trim());
    } else {
      // sintaxis moderna "1 2 3 / 0.5"
      const slash = argText.indexOf('/');
      const main = slash >= 0 ? argText.slice(0, slash).trim() : argText.trim();
      nums = main.split(/\s+/).slice(0, 3).map(p => parseColorComponent(p, fn.startsWith('hsl')));
      if (slash >= 0) alpha = parseAlpha(argText.slice(slash + 1).trim());
    }
    if (nums.some(n => n === null)) return null;
    if (fn.startsWith('rgb')) {
      return { r: clamp255(nums[0]), g: clamp255(nums[1]), b: clamp255(nums[2]), a: clamp01(alpha) };
    }
    // hsl
    const h = nums[0], sn = nums[1] / 100, ln = nums[2] / 100;
    const rgb = hslToRgb(h, sn, ln);
    return { r: rgb[0], g: rgb[1], b: rgb[2], a: clamp01(alpha) };
  }
  // oklch/oklab/lab: no soportados — null
  return null;
}

function parseColorComponent(p: string, isAngle: boolean): number {
  if (p.endsWith('%')) {
    const v = parseFloat(p);
    if (isAngle) return v * 3.6;
    return v * 2.55;
  }
  return parseFloat(p) || 0;
}
function parseAlpha(p: string): number {
  if (p.endsWith('%')) return parseFloat(p) / 100;
  return parseFloat(p) || 0;
}
function clamp255(n: number): number { return Math.max(0, Math.min(255, Math.round(n))); }
function clamp01(n: number): number { return Math.max(0, Math.min(1, n)); }

export function hexToColor(hex: string): Color | null {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (h.length === 6) h += 'ff';
  if (h.length !== 8) return null;
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a: parseInt(h.slice(6, 8), 16) / 255,
  };
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function colorToCss(c: Color): string {
  if (c.a >= 1) return `rgb(${c.r}, ${c.g}, ${c.b})`;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})`;
}

export function mixColors(a: Color, b: Color, t: number): Color {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
    a: a.a + (b.a - a.a) * t,
  };
}

// ---------------------------------------------------------------------------
// Gradientes
// ---------------------------------------------------------------------------
export interface GradientStop { color: Color; pos: number | null }
export type GradientImage =
  | { type: 'linear'; angle: number; stops: GradientStop[] }
  | { type: 'radial'; shape: 'circle' | 'ellipse'; size: string; posX: number; posY: number; stops: GradientStop[] };

export function parseGradient(raw: string): GradientImage | null {
  const s = raw.trim();
  const m = s.match(/^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/i);
  if (!m) return null;
  const kind = m[2].toLowerCase();
  if (kind === 'conic') return null;
  const body = m[3];
  const parts = splitTopLevel(body, ',');
  if (parts.length < 2) return null;
  let stops: GradientStop[] = [];
  let angle = 180;
  let shape: 'circle' | 'ellipse' = 'ellipse';
  let size = 'farthest-corner';
  let posX = 50, posY = 50;
  let startIdx = 0;
  const first = parts[0].trim().toLowerCase();
  if (kind === 'linear') {
    if (first.startsWith('to ')) {
      const dir = first.slice(3).trim();
      angle = angleFromKeywords(dir);
      startIdx = 1;
    } else if (/^[-\d.]+deg\b/.test(first) || /^[-\d.]+rad\b/.test(first) || /^[-\d.]+turn\b/.test(first) || /^[-\d.]+grad\b/.test(first)) {
      const num = parseFloat(first);
      const unit = first.replace(/^[-\d.]+/, '');
      angle = unit === 'rad' ? num * 180 / Math.PI : unit === 'turn' ? num * 360 : unit === 'grad' ? num * 0.9 : num;
      startIdx = 1;
    }
  } else if (kind === 'radial') {
    // Puede llevar "shape size at position"
    const shapeMatch = first.match(/^(circle|ellipse)\b/);
    if (shapeMatch) { shape = shapeMatch[1] as any; }
    const sizeMatch = first.match(/\b(closest-side|closest-corner|farthest-side|farthest-corner)\b/);
    if (sizeMatch) { size = sizeMatch[1]; startIdx = 1; }
    const atMatch = first.match(/\bat\s+(.+)$/);
    if (atMatch) {
      const posParts = atMatch[1].trim().split(/\s+/);
      posX = parsePosPercent(posParts[0]) ?? 50;
      posY = parsePosPercent(posParts[1] ?? posParts[0]) ?? 50;
      startIdx = 1;
    }
    if (!shapeMatch && !sizeMatch && !atMatch && !/^(\d+%|top|bottom|left|right|center)/.test(first)) {
      startIdx = 0;
    } else if (!/^#|^rgb|^hsl|^(repeating-)?/.test(parts[0].trim().toLowerCase())) {
      // solo saltar la primera parte si no es un color
      const looksLikeColor = parseColor(parts[0]) !== null;
      if (!looksLikeColor && startIdx === 0) startIdx = 1;
    }
  }
  for (let i = startIdx; i < parts.length; i++) {
    const p = parts[i].trim();
    const colorMatch = p.match(/^(.*?)(?:\s+([\d.]+%|[-\d.]+px))?$/);
    const color = parseColor(colorMatch![1] || p);
    if (!color) continue;
    const posRaw = colorMatch![2];
    let pos: number | null = null;
    if (posRaw) {
      if (posRaw.endsWith('%')) pos = parseFloat(posRaw) / 100;
      else pos = null; // posiciones en px se resuelven al pintar (aprox: tratamos como proporción del recorrido)
    }
    stops.push({ color, pos });
  }
  if (stops.length === 0) return null;
  // Posiciones implícitas: distribuir uniformemente
  let lastPos = 0;
  for (let i = 0; i < stops.length; i++) {
    if (stops[i].pos === null) {
      if (i === 0) stops[i].pos = 0;
      else if (i === stops.length - 1) stops[i].pos = 1;
      else stops[i].pos = null; // se rellenará en segundo pase
    }
  }
  // Segundo pase: interpolar los null
  for (let i = 1; i < stops.length - 1; i++) {
    if (stops[i].pos === null) {
      let nextIdx = i + 1;
      while (nextIdx < stops.length && stops[nextIdx].pos === null) nextIdx++;
      const prevPos = stops[i - 1].pos ?? 0;
      const nextPos = stops[nextIdx]?.pos ?? 1;
      const count = nextIdx - i + 1;
      for (let k = 0; k < count; k++) {
        stops[i + k].pos = prevPos + (nextPos - prevPos) * (k + 1) / count;
      }
      i = nextIdx - 1;
    }
  }
  lastPos = 0;
  // Asegurar monotonicidad
  for (const st of stops) {
    if (st.pos !== null && st.pos < lastPos) st.pos = lastPos;
    if (st.pos !== null) lastPos = st.pos;
  }
  if (kind === 'linear') {
    return { type: 'linear', angle, stops };
  }
  return { type: 'radial', shape, size, posX, posY, stops };
}

function parsePosPercent(p: string): number | null {
  if (p.endsWith('%')) return parseFloat(p);
  if (p === 'left' || p === 'top') return 0;
  if (p === 'right' || p === 'bottom') return 100;
  if (p === 'center') return 50;
  const n = parseFloat(p);
  return isNaN(n) ? null : n;
}

function angleFromKeywords(dir: string): number {
  switch (dir) {
    case 'to top': return 0;
    case 'to right': return 90;
    case 'to bottom': return 180;
    case 'to left': return 270;
    case 'to top right': case 'to right top': return 45;
    case 'to bottom right': case 'to right bottom': return 135;
    case 'to bottom left': case 'to left bottom': return 225;
    case 'to top left': case 'to left top': return 315;
    default: return 180;
  }
}

// ---------------------------------------------------------------------------
// Transformaciones 2D
// ---------------------------------------------------------------------------
export interface Matrix2D { a: number; b: number; c: number; d: number; e: number; f: number }
export const IDENTITY: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function matrixMultiply(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

export function parseTransform(raw: string): Matrix2D | null {
  const s = raw.trim();
  if (!s || s === 'none') return null;
  let result: Matrix2D = { ...IDENTITY };
  // Dividir en funciones
  const fns = s.match(/(\w+)\(([^)]*)\)/g);
  if (!fns) return null;
  for (const fn of fns) {
    const m = fn.match(/(\w+)\(([^)]*)\)/)!;
    const name = m[1].toLowerCase();
    const args = m[2].split(/[,\s]+/).filter(a => a !== '').map(a => {
      if (a.endsWith('deg')) return parseFloat(a) * Math.PI / 180;
      if (a.endsWith('rad')) return parseFloat(a);
      if (a.endsWith('turn')) return parseFloat(a) * Math.PI * 2;
      if (a.endsWith('%')) return parseFloat(a); // se resuelve con el tamaño del elemento
      const v = parseFloat(a);
      return isNaN(v) ? 0 : v;
    });
    let mat: Matrix2D = { ...IDENTITY };
    switch (name) {
      case 'translate': {
        const tx = args[0] ?? 0, ty = args[1] ?? 0;
        mat = { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
        break;
      }
      case 'translatex': mat = { a: 1, b: 0, c: 0, d: 1, e: args[0] ?? 0, f: 0 }; break;
      case 'translatey': mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: args[0] ?? 0 }; break;
      case 'scale': {
        const sx = args[0] ?? 1, sy = args[1] ?? args[0] ?? 1;
        mat = { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
        break;
      }
      case 'scalex': mat = { a: args[0] ?? 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; break;
      case 'scaley': mat = { a: 1, b: 0, c: 0, d: args[0] ?? 1, e: 0, f: 0 }; break;
      case 'rotate': {
        const cos = Math.cos(args[0] ?? 0), sin = Math.sin(args[0] ?? 0);
        mat = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
        break;
      }
      case 'skew': {
        const x = Math.tan(args[0] ?? 0), y = Math.tan(args[1] ?? 0);
        mat = { a: 1, b: y, c: x, d: 1, e: 0, f: 0 };
        break;
      }
      case 'skewx': mat = { a: 1, b: 0, c: Math.tan(args[0] ?? 0), d: 1, e: 0, f: 0 }; break;
      case 'skewy': mat = { a: 1, b: Math.tan(args[0] ?? 0), c: 0, d: 1, e: 0, f: 0 }; break;
      case 'matrix': {
        mat = {
          a: args[0] ?? 1, b: args[1] ?? 0, c: args[2] ?? 0, d: args[3] ?? 1,
          e: args[4] ?? 0, f: args[5] ?? 0,
        };
        break;
      }
      case 'translate3d': case 'translatez': {
        // Aproximación 2D: ignorar Z
        const tx = name === 'translatez' ? 0 : (args[0] ?? 0);
        const ty = name === 'translatez' ? 0 : (args[1] ?? 0);
        mat = { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
        break;
      }
      case 'rotate3d': case 'rotatex': case 'rotatey': case 'rotatez': {
        // Aproximación: rotateZ
        const ang = name === 'rotate3d' ? (args[3] ?? 0) : (args[0] ?? 0);
        const cos = Math.cos(ang), sin = Math.sin(ang);
        if (name === 'rotatex' || name === 'rotatey') mat = { ...IDENTITY };
        else mat = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
        break;
      }
      case 'matrix3d': {
        // Flatten: tomar componentes 2D
        const vals = fn.match(/\(([^)]*)\)/)![1].split(',').map(parseFloat);
        mat = {
          a: vals[0] ?? 1, b: vals[1] ?? 0, c: vals[4] ?? 0, d: vals[5] ?? 1,
          e: vals[12] ?? 0, f: vals[13] ?? 0,
        };
        break;
      }
      case 'scale3d': case 'scalez': {
        const sx = name === 'scalez' ? 1 : (args[0] ?? 1);
        const sy = name === 'scalez' ? 1 : (args[1] ?? sx);
        mat = { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
        break;
      }
      case 'perspective': {
        // 2D: sin efecto
        break;
      }
    }
    result = matrixMultiply(result, mat);
  }
  return result;
}

export function interpolateMatrix(from: Matrix2D, to: Matrix2D, t: number): Matrix2D {
  return {
    a: from.a + (to.a - from.a) * t,
    b: from.b + (to.b - from.b) * t,
    c: from.c + (to.c - from.c) * t,
    d: from.d + (to.d - from.d) * t,
    e: from.e + (to.e - from.e) * t,
    f: from.f + (to.f - from.f) * t,
  };
}

// ---------------------------------------------------------------------------
// Utilidades de parseo de listas
// ---------------------------------------------------------------------------
export function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { buf += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(buf); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim() !== '') out.push(buf);
  return out.map(s => s.trim()).filter(s => s !== '');
}
