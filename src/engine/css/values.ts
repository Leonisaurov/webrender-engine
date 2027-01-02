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
  | {
      t: 'fn';
      kind: 'min' | 'max' | 'clamp' | 'round' | 'mod' | 'rem' | 'abs' | 'sign' |
        'sin' | 'cos' | 'tan' | 'asin' | 'acos' | 'atan' | 'atan2' | 'pow' |
        'sqrt' | 'hypot' | 'log' | 'exp';
      args: CalcNode[];
      strategy?: 'nearest' | 'up' | 'down' | 'to-zero';
    };

export interface ResolveContext {
  fontSize: number;      // em basis
  rootFontSize: number;  // rem basis
  viewportW: number;
  viewportH: number;
  containerW?: number;   // % horizontal
  containerH?: number;   // % vertical (solo si es definida)
  queryContainerW?: number;
  queryContainerH?: number;
  queryContainerI?: number;
  queryContainerB?: number;
}

export interface QueryContainerSizes {
  width: number;
  height: number;
  inline: number;
  block: number;
}

const CQ_UNIT_RE = /(?:^|[^\w-])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:cqw|cqh|cqi|cqb|cqmin|cqmax)\b/i;

export function containsContainerQueryUnit(value: string): boolean {
  if (!/cq/i.test(value)) return false;
  return CQ_UNIT_RE.test(value);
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

/** Balanced component values are required before deferring var() to cascade. */
export function isValidVarSubstitutionSyntax(source: string): boolean {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (--depth < 0) return false;
    }
  }
  if (quote || depth !== 0) return false;

  const tokens = tokenizeCss(source);
  const nonWhitespace = tokens.filter(token => token.type !== 'whitespace' && token.type !== 'eof');
  for (let index = 0; index < nonWhitespace.length; index++) {
    const token = nonWhitespace[index];
    if (token.type !== 'function' || token.value.toLowerCase() !== 'var') continue;
    if (nonWhitespace[index + 1]?.type !== 'parenOpen') return false;
    const argument = nonWhitespace[index + 2];
    if (argument?.type !== 'ident' || !/^--[-_a-zA-Z0-9\u0080-\uFFFF]/.test(argument.value)) return false;
    const afterName = nonWhitespace[index + 3];
    if (afterName?.type !== 'comma' && afterName?.type !== 'parenClose') return false;
  }
  return true;
}

const sizingProperties = new Set([
  'width', 'height', 'inline-size', 'block-size',
  'min-width', 'min-height', 'min-inline-size', 'min-block-size',
  'max-width', 'max-height', 'max-inline-size', 'max-block-size',
]);

/** Whether a property uses the existing physical/logical sizing grammar. */
export function isSizingProperty(property: string): boolean {
  return sizingProperties.has(property.trim().toLowerCase());
}

/** Validate the sizing grammar already implemented by Aurora's style engine. */
export function acceptsSizingValue(property: string, source: string): boolean {
  const name = property.trim().toLowerCase();
  if (!sizingProperties.has(name)) return false;
  const value = source.trim().toLowerCase();
  // parseLengthValue intentionally treats unitless numbers as pixels for a
  // number of internal consumers. CSS sizing accepts the unitless zero only.
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number(value) !== 0) return false;
  const parsed = parseLengthValue(value);
  let nonNegativeLengthPercentage = false;
  if (parsed && (parsed.type === 'length' || parsed.type === 'percent')) nonNegativeLengthPercentage = parsed.num >= 0;
  else if (parsed?.type === 'calc') nonNegativeLengthPercentage = true;
  else if (parsed?.type === 'number') nonNegativeLengthPercentage = parsed.num === 0;
  const intrinsic = /^(min-content|max-content|fit-content)$/.test(value);
  if (name.startsWith('max-')) {
    return value === 'none' || intrinsic || nonNegativeLengthPercentage;
  }
  return value === 'auto' || intrinsic || nonNegativeLengthPercentage;
}

const physicalBoxLonghands = new Set([
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'top', 'right', 'bottom', 'left',
]);

const borderSides = ['top', 'right', 'bottom', 'left'] as const;
const borderStyles = new Set(['none', 'hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset']);
const borderImageResetLonghands = [
  'border-image-source', 'border-image-slice', 'border-image-width', 'border-image-outset', 'border-image-repeat',
] as const;
const physicalBorderProperties = new Set([
  'border', 'border-width', 'border-style', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  ...borderSides.flatMap(side => [
    `border-${side}-width`, `border-${side}-style`, `border-${side}-color`,
  ]),
]);

/** Whether a property belongs to the existing physical border family. */
export function isPhysicalBorderProperty(property: string): boolean {
  return physicalBorderProperties.has(property.trim().toLowerCase());
}

function acceptsBorderWidthToken(source: string): boolean {
  const value = source.trim().toLowerCase();
  if (value === 'thin' || value === 'medium' || value === 'thick') return true;
  const parsed = parseLengthValue(value);
  if (!parsed) return false;
  if (parsed.type === 'number') return parsed.num === 0;
  if (parsed.type === 'length') return parsed.num >= 0;
  return parsed.type === 'calc' && calcDimension(parsed.expr) === 'length';
}

function acceptsBorderStyleToken(source: string): boolean {
  return borderStyles.has(source.trim().toLowerCase());
}

function acceptsBorderColorToken(source: string): boolean {
  const value = source.trim();
  return /^currentcolor$/i.test(value) || parseColor(value) !== null;
}

/**
 * Validate and expand an already-supported physical border declaration.
 * `null` means that the concrete token sequence is invalid. A value that
 * still contains var() is accepted by validation but intentionally left for
 * cascade-time substitution before expansion.
 */
export function expandPhysicalBorderValue(property: string, source: string): Array<[string, string]> | null {
  const name = property.trim().toLowerCase();
  if (!physicalBorderProperties.has(name)) return null;
  const value = source.trim();
  if (!value) return null;
  if (/^(inherit|initial|unset|revert|revert-layer)$/i.test(value)) {
    const properties = name === 'border'
      ? [...borderSides.flatMap(side => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]), ...borderImageResetLonghands]
      : name === 'border-width' || name === 'border-style' || name === 'border-color'
        ? borderSides.map(side => `border-${side}-${name.slice('border-'.length)}`)
        : /^border-(top|right|bottom|left)$/.test(name)
          ? [`${name}-width`, `${name}-style`, `${name}-color`]
          : [name];
    return properties.map(propertyName => [propertyName, value]);
  }
  if (/\bvar\s*\(/i.test(value)) return null;

  const componentKind = name === 'border-width' ? 'width'
    : name === 'border-style' ? 'style'
      : name === 'border-color' ? 'color'
        : /-width$/.test(name) ? 'width'
          : /-style$/.test(name) ? 'style'
            : /-color$/.test(name) ? 'color' : null;
  const parts = splitWhitespaceTopLevel(value);
  if (!parts.length) return null;
  if (componentKind) {
    const shorthand = name === 'border-width' || name === 'border-style' || name === 'border-color';
    const max = shorthand ? 4 : 1;
    if (parts.length > max) return null;
    const accepts = componentKind === 'width' ? acceptsBorderWidthToken
      : componentKind === 'style' ? acceptsBorderStyleToken : acceptsBorderColorToken;
    if (!parts.every(accepts)) return null;
    if (!shorthand) return [[name, parts[0]]];
    const expanded = parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]]
      : parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]]
        : parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]] : parts;
    return borderSides.map((side, index) => [`border-${side}-${componentKind}`, expanded[index]]);
  }

  const isAllSides = name === 'border';
  const sideMatch = name.match(/^border-(top|right|bottom|left)$/);
  if (!isAllSides && !sideMatch) return null;
  let width = 'medium', style = 'none', color = 'currentColor';
  let sawWidth = false, sawStyle = false, sawColor = false;
  for (const part of parts) {
    let kind: 'width' | 'style' | 'color' | null = null;
    if (acceptsBorderWidthToken(part)) kind = 'width';
    else if (acceptsBorderStyleToken(part)) kind = 'style';
    else if (acceptsBorderColorToken(part)) kind = 'color';
    if (!kind) return null;
    if (kind === 'width') {
      if (sawWidth) return null;
      sawWidth = true; width = part;
    } else if (kind === 'style') {
      if (sawStyle) return null;
      sawStyle = true; style = part;
    } else {
      if (sawColor) return null;
      sawColor = true; color = part;
    }
  }
  const sides = isAllSides ? borderSides : [sideMatch![1] as typeof borderSides[number]];
  const out: Array<[string, string]> = sides.flatMap(side => [
    [`border-${side}-width`, width] as [string, string],
    [`border-${side}-style`, style] as [string, string],
    [`border-${side}-color`, color] as [string, string],
  ]);
  if (isAllSides) for (const reset of borderImageResetLonghands) out.push([reset, reset === 'border-image-source' ? 'none'
    : reset === 'border-image-slice' ? '100%' : reset === 'border-image-width' ? '1'
      : reset === 'border-image-outset' ? '0' : 'stretch']);
  return out;
}

/** Validate the selected physical border grammar and its component count. */
export function acceptsPhysicalBorderValue(property: string, source: string): boolean {
  const name = property.trim().toLowerCase();
  if (!physicalBorderProperties.has(name)) return false;
  const value = source.trim();
  if (/^(inherit|initial|unset|revert|revert-layer)$/i.test(value)) return true;
  if (/\bvar\s*\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  return expandPhysicalBorderValue(name, value) !== null;
}

/** Validate the existing physical margin, padding, and inset grammars. */
export function acceptsPhysicalBoxValue(property: string, source: string): boolean {
  const name = property.trim().toLowerCase();
  if (name !== 'margin' && name !== 'padding' && name !== 'inset' && !physicalBoxLonghands.has(name)) return false;
  const value = source.trim();
  if (!value) return false;
  if (/^(inherit|initial|unset|revert|revert-layer)$/i.test(value)) return true;
  if (/\bvar\s*\(/i.test(value)) return isValidVarSubstitutionSyntax(value);
  const shorthand = name === 'margin' || name === 'padding' || name === 'inset';
  const parts = splitWhitespaceTopLevel(value);
  if (parts.length < 1 || parts.length > (shorthand ? 4 : 1)) return false;
  const kind = name.startsWith('margin') || name === 'margin' ? 'margin'
    : name.startsWith('padding') || name === 'padding' ? 'padding' : 'inset';
  return parts.every(part => {
    const token = part.trim();
    if ((kind === 'margin' || kind === 'inset') && /^auto$/i.test(token)) return true;
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(token) && Number(token) !== 0) return false;
    const parsed = parseLengthValue(token);
    if (!parsed) return false;
    if (parsed.type === 'keyword') return false;
    if (parsed.type === 'number') return parsed.num === 0;
    if (parsed.type === 'calc') {
      const dimension = calcDimension(parsed.expr);
      return dimension === 'length' || dimension === 'percentage' || dimension === 'length-percentage';
    }
    return kind !== 'padding' || parsed.num >= 0;
  });
}

function parseLengthValueUncached(raw: string): LengthNode | null {
  const s = raw.trim();
  if (s === '') return null;
  if (s === '0') return { type: 'length', num: 0, unit: 'px' };
  if (/^auto$/i.test(s)) return { type: 'keyword', value: 'auto' };
  if (/^none$/i.test(s)) return { type: 'keyword', value: 'none' };
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(px|em|rem|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|dvw|dvh|dvi|dvb|dvmin|dvmax|vw|vh|vmin|vmax|cqw|cqh|cqi|cqb|cqmin|cqmax|%|ex|ch|pt|cm|mm|in|pc|q)?$/i.test(s)) {
    const m = s.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(.*)$/)!;
    const unit = (m[2] || 'px').toLowerCase();
    if (unit === '%') return { type: 'percent', num: parseFloat(m[1]) };
    return { type: 'length', num: parseFloat(m[1]), unit };
  }
  if (/^(min-content|max-content|fit-content|fit-content\(.+\)|intrinsic)$/i.test(s)) {
    return { type: 'keyword', value: s.replace(/\s+/g, '').toLowerCase() };
  }
  if (/^(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)\(/i.test(s)) {
    const expr = parseCalcExpression(s);
    return expr ? { type: 'calc', expr } : null;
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
        // The renderer's viewport is the complete CSS layout viewport; it has
        // no browser chrome or independently-sized visual viewport. The small,
        // large and dynamic variants therefore share these viewport dimensions.
        case 'svw': case 'lvw': case 'dvw': case 'svi': case 'lvi': case 'dvi':
          return node.num * ctx.viewportW / 100;
        case 'svh': case 'lvh': case 'dvh': case 'svb': case 'lvb': case 'dvb':
          return node.num * ctx.viewportH / 100;
        case 'svmin': case 'lvmin': case 'dvmin':
          return node.num * Math.min(ctx.viewportW, ctx.viewportH) / 100;
        case 'svmax': case 'lvmax': case 'dvmax':
          return node.num * Math.max(ctx.viewportW, ctx.viewportH) / 100;
        case 'cqw': return node.num * (ctx.queryContainerW ?? ctx.viewportW) / 100;
        case 'cqh': return node.num * (ctx.queryContainerH ?? ctx.viewportH) / 100;
        case 'cqi': return node.num * (ctx.queryContainerI ?? ctx.queryContainerW ?? ctx.viewportW) / 100;
        case 'cqb': return node.num * (ctx.queryContainerB ?? ctx.queryContainerH ?? ctx.viewportH) / 100;
        case 'cqmin': return node.num * Math.min(
          ctx.queryContainerI ?? ctx.queryContainerW ?? ctx.viewportW,
          ctx.queryContainerB ?? ctx.queryContainerH ?? ctx.viewportH,
        ) / 100;
        case 'cqmax': return node.num * Math.max(
          ctx.queryContainerI ?? ctx.queryContainerW ?? ctx.viewportW,
          ctx.queryContainerB ?? ctx.queryContainerH ?? ctx.viewportH,
        ) / 100;
        case 'ex': return node.num * ctx.fontSize * 0.5;
        case 'ch': return node.num * ctx.fontSize * 0.5;
        case 'pt': return node.num * 96 / 72;
        case 'cm': return node.num * 96 / 2.54;
        case 'mm': return node.num * 96 / 25.4;
        case 'in': return node.num * 96;
        case 'pc': return node.num * 16;
        case 'q': return node.num * 96 / 25.4 / 4;
        case 'deg': return node.num;
        case 'rad': return node.num * 180 / Math.PI;
        case 'grad': return node.num * 0.9;
        case 'turn': return node.num * 360;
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
      if (node.kind === 'clamp') {
        const [mn, v, mx] = vals;
        return Math.max(mn, Math.min(v, mx));
      }
      const [a = 0, b = 0] = vals;
      switch (node.kind) {
        case 'round': {
          const step = Math.abs(b);
          if (step === 0) return a;
          const ratio = a / step;
          const rounded = node.strategy === 'up' ? Math.ceil(ratio)
            : node.strategy === 'down' ? Math.floor(ratio)
              : node.strategy === 'to-zero' ? Math.trunc(ratio) : Math.floor(ratio + 0.5);
          return rounded * step;
        }
        case 'mod': return b === 0 ? 0 : ((a % b) + b) % b;
        case 'rem': return b === 0 ? 0 : a % b;
        case 'abs': return Math.abs(a);
        case 'sign': return Math.sign(a);
        case 'sin': return Math.sin(resolveCalcAngle(node.args[0], vals[0], ctx, axis));
        case 'cos': return Math.cos(resolveCalcAngle(node.args[0], vals[0], ctx, axis));
        case 'tan': return Math.tan(resolveCalcAngle(node.args[0], vals[0], ctx, axis));
        case 'asin': return Math.asin(a) * 180 / Math.PI;
        case 'acos': return Math.acos(a) * 180 / Math.PI;
        case 'atan': return Math.atan(a) * 180 / Math.PI;
        case 'atan2': return Math.atan2(a, b) * 180 / Math.PI;
        case 'pow': return Math.pow(a, b);
        case 'sqrt': return Math.sqrt(a);
        case 'hypot': return Math.hypot(...vals);
        case 'log': return node.args.length === 1 ? Math.log(a) : Math.log(a) / Math.log(b);
        case 'exp': return Math.exp(a);
      }
      return 0;
    }
  }
}

function resolveCalcAngle(node: CalcNode | undefined, value: number, ctx: ResolveContext, axis: 'x' | 'y'): number {
  return isCalcAngle(node) ? value * Math.PI / 180 : value;
}

function isCalcAngle(node: CalcNode | undefined): boolean {
  if (!node) return false;
  if (node.t === 'len') return ['deg', 'rad', 'grad', 'turn'].includes(node.unit);
  if (node.t === 'bin') return isCalcAngle(node.l) || isCalcAngle(node.r);
  if (node.t !== 'fn') return false;
  if (['asin', 'acos', 'atan', 'atan2'].includes(node.kind)) return true;
  if (['min', 'max', 'clamp', 'round', 'mod', 'rem', 'abs', 'hypot'].includes(node.kind)) {
    return node.args.some(isCalcAngle);
  }
  return false;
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
      const name = t.value.toLowerCase();
      next();
      if (next()?.type !== 'parenOpen') return null;
      if (name === 'calc') {
        const expression = parseAddSub();
        return expression && next()?.type === 'parenClose' ? expression : null;
      }
      const supported = new Set([
        'min', 'max', 'clamp', 'round', 'mod', 'rem', 'abs', 'sign', 'sin', 'cos', 'tan',
        'asin', 'acos', 'atan', 'atan2', 'pow', 'sqrt', 'hypot', 'log', 'exp',
      ]);
      if (!supported.has(name)) return null;
      let strategy: 'nearest' | 'up' | 'down' | 'to-zero' | undefined;
      if (name === 'round' && peek()?.type === 'ident' && ['nearest', 'up', 'down', 'to-zero'].includes(peek()!.value.toLowerCase())) {
        strategy = next()!.value.toLowerCase() as typeof strategy;
        if (next()?.type !== 'comma') return null;
      }
      const args: CalcNode[] = [];
      while (peek() && peek()?.type !== 'parenClose') {
        const argument = parseAddSub();
        if (!argument) return null;
        args.push(argument);
        if (peek()?.type === 'comma') { next(); continue; }
        break;
      }
      if (next()?.type !== 'parenClose') return null;
      const validCount = name === 'min' || name === 'max' || name === 'hypot'
        ? args.length >= 1
        : name === 'clamp' ? args.length === 3
          : name === 'round' || name === 'mod' || name === 'rem' || name === 'atan2' || name === 'pow'
          ? args.length === 2
          : name === 'log' ? args.length === 1 || args.length === 2 : args.length === 1;
      return validCount
        ? { t: 'fn', kind: name as Extract<CalcNode, { t: 'fn' }>['kind'], args, strategy }
        : null;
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
  return result && pos === tokens.length ? result : null;
}

// ---------------------------------------------------------------------------
// Colores
// ---------------------------------------------------------------------------
export interface Color {
  r: number; g: number; b: number; a: number;
  /** Unclipped CSS Color 4 coordinates retained until the final sRGB paint. */
  xyzD65?: [number, number, number];
  kind?: 'currentColor' | 'system';
  /** Original CSS Color 4 space and components authored as `none`. */
  sourceSpace?: string;
  missingComponents?: [boolean, boolean, boolean];
  missingAlpha?: boolean;
}

const srgbGamutMappingCache = new WeakMap<Color, [number, number, number]>();

const NAMED_COLORS: Record<string, string> = {
  antiquewhite: '#faebd7',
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
  darkorchid: '#9932cc', thistle: '#d8bfd8',
  darkblue: '#00008b', darkcyan: '#008b8b', darkmagenta: '#8b008b', darkolivegreen: '#556b2f',
  darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b', darkslategrey: '#2f4f4f',
  dimgrey: '#696969', firebrick: '#b22222', gainsboro: '#dcdcdc', greenyellow: '#adff2f',
  lavenderblush: '#fff0f5', lemonchiffon: '#fffacd', lightgoldenrodyellow: '#fafad2',
  lightsalmon: '#ffa07a', lightseagreen: '#20b2aa', lightskyblue: '#87cefa',
  lightslategray: '#778899', lightslategrey: '#778899', lightyellow: '#ffffe0',
  mediumaquamarine: '#66cdaa', mediumblue: '#0000cd', mediumorchid: '#ba55d3',
  mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a', mediumvioletred: '#c71585',
  mistyrose: '#ffe4e1', olivedrab: '#6b8e23', orangered: '#ff4500', palegoldenrod: '#eee8aa',
  palevioletred: '#db7093', saddlebrown: '#8b4513', slateblue: '#6a5acd', slategrey: '#708090',
};

const colorParseCache = new Map<string, Color | null>();
const CSS_COLOR_SPACES = new Set(['srgb', 'srgb-linear', 'display-p3', 'a98-rgb', 'prophoto-rgb', 'rec2020', 'xyz', 'xyz-d50', 'xyz-d65']);
const COLOR_MIX_SPACES = new Set([
  'srgb', 'srgb-linear', 'display-p3', 'a98-rgb', 'prophoto-rgb', 'rec2020',
  'xyz', 'xyz-d50', 'xyz-d65', 'lab', 'lch', 'oklab', 'oklch', 'hsl', 'hwb',
]);
const POLAR_COLOR_SPACES = new Set(['hsl', 'hwb', 'lch', 'oklch']);
const CSS_SYSTEM_COLOR_NAMES = new Set([
  'accentcolor', 'accentcolortext', 'activetext', 'buttonborder', 'buttonface', 'buttontext',
  'canvas', 'canvastext', 'field', 'fieldtext', 'graytext', 'highlight', 'highlighttext',
  'linktext', 'mark', 'marktext', 'selecteditem', 'selecteditemtext', 'visitedtext',
]);
const CSS_APPEARANCE_COMPAT_VALUES = new Set([
  'button', 'checkbox', 'listbox', 'menulist', 'meter', 'progress-bar',
  'radio', 'searchfield', 'textarea', 'textfield', 'menulist-button',
]);
const CSS_SYSTEM_COLOR_PATTERN = /\b(?:accentcolor|accentcolortext|activetext|buttonborder|buttonface|buttontext|canvas|canvastext|field|fieldtext|graytext|highlight|highlighttext|linktext|mark|marktext|selecteditem|selecteditemtext|visitedtext)\b/i;
const CSS_SYSTEM_COLOR_FALLBACKS: Record<string, [string, string]> = {
  accentcolor: ['#0b65c2', '#4c9aff'], accentcolortext: ['#ffffff', '#000000'],
  activetext: ['#ee0000', '#ff6b6b'], buttonborder: ['#767676', '#8c8c8c'],
  buttonface: ['#efefef', '#2b2b2b'], buttontext: ['#000000', '#ffffff'],
  canvas: ['#ffffff', '#1b1b1b'], canvastext: ['#000000', '#ffffff'],
  field: ['#ffffff', '#242424'], fieldtext: ['#000000', '#ffffff'],
  graytext: ['#6d6d6d', '#a0a0a0'], highlight: ['#0067c0', '#3b82f6'],
  highlighttext: ['#ffffff', '#ffffff'], linktext: ['#0000ee', '#8ab4f8'],
  mark: ['#ffff00', '#ffff00'], marktext: ['#000000', '#000000'],
  selecteditem: ['#0067c0', '#3b82f6'], selecteditemtext: ['#ffffff', '#ffffff'],
  visitedtext: ['#551a8b', '#c58af9'],
};
const cssSystemColorCache = new Map<string, Color>();
let cssSystemColorPreferenceListenerInstalled = false;

export function isDarkColorScheme(colorScheme: string): boolean {
  const scheme = colorScheme.trim().toLowerCase();
  const names = scheme.split(/\s+/);
  const dark = names.includes('dark');
  const light = names.includes('light');
  if (dark && !light) return true;
  if (light && !dark) return false;
  if (scheme !== 'normal' && !(dark && light)) return false;
  try { return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches; }
  catch { return false; }
}

export function parseColor(raw: string, currentColor?: Color, colorScheme = 'normal', colorProperty = 'color'): Color | null {
  const normalized = raw.trim().toLowerCase();
  if (CSS_SYSTEM_COLOR_NAMES.has(normalized)) return resolveSystemColor(normalized, colorScheme, colorProperty);
  // `currentColor` depende del elemento que calcula el valor, por eso estas
  // llamadas no pueden usar la caché global de colores.
  if (currentColor && /\bcurrentcolor\b/i.test(raw) || CSS_SYSTEM_COLOR_PATTERN.test(raw) || /\blight-dark\s*\(/i.test(raw)) {
    return parseColorUncached(raw, currentColor, colorScheme, colorProperty);
  }
  // caché pura: los mismos valores de color se re-parsean en cada layout/pintura
  const hit = colorParseCache.get(raw);
  if (hit !== undefined) return hit;
  const c = parseColorUncached(raw);
  if (colorParseCache.size > 4000) colorParseCache.clear();
  colorParseCache.set(raw, c);
  return c;
}

export function normalizeColorScheme(raw: string): string | null {
  const tokens = tokenizeCss(raw).filter(token => token.type !== 'whitespace' && token.type !== 'eof');
  if (!tokens.length || tokens.some(token => token.type !== 'ident')) return null;
  const names = tokens.map(token => token.value);
  const lowered = names.map(name => name.toLowerCase());
  if (lowered.length === 1 && lowered[0] === 'normal') return 'normal';
  if (lowered.includes('normal') || lowered.filter(name => name === 'only').length > 1) return null;
  const schemes = lowered.filter(name => name !== 'only');
  if (!schemes.length || names.some(name => /^(?:inherit|initial|unset|revert|revert-layer|default)$/i.test(name))) return null;
  return names.map((name, index) => {
    const keyword = lowered[index];
    if (keyword === 'only' || keyword === 'light' || keyword === 'dark') return keyword;
    return serializeCssIdent(name);
  }).join(' ');
}

export function normalizeAppearance(raw: string): string | null {
  const tokens = tokenizeCss(raw).filter(token => token.type !== 'whitespace' && token.type !== 'eof');
  if (tokens.length !== 1 || tokens[0].type !== 'ident') return null;
  const value = tokens[0].value.toLowerCase();
  return value === 'auto' || value === 'none' || value === 'base' || value === 'base-select' ||
    CSS_APPEARANCE_COMPAT_VALUES.has(value) ? value : null;
}

function serializeCssIdent(value: string): string {
  const chars = [...value];
  return chars.map((char, index) => {
    const code = char.codePointAt(0)!;
    if (code === 0) return '\\fffd ';
    if (code <= 0x1f || code === 0x7f || index === 0 && /[0-9]/.test(char) ||
        index === 1 && /[0-9]/.test(char) && chars[0] === '-') return `\\${code.toString(16)} `;
    if (index === 0 && char === '-' && chars.length === 1) return '\\-';
    if (code >= 0x80 || /[-_a-zA-Z0-9]/.test(char)) return char;
    return `\\${char}`;
  }).join('');
}

function parseColorUncached(raw: string, currentColor?: Color, colorScheme = 'normal', colorProperty = 'color'): Color | null {
  const s = raw.trim().toLowerCase();
  if (s.startsWith('light-dark(') && s.endsWith(')')) {
    const colors = splitTopLevel(s.slice('light-dark('.length, -1), ',');
    if (colors.length !== 2) return null;
    return parseColor(colors[isDarkColorScheme(colorScheme) ? 1 : 0], currentColor, colorScheme, colorProperty);
  }
  if (s.startsWith('color-mix(') && s.endsWith(')')) {
    return parseColorMix(s.slice('color-mix('.length, -1), currentColor, colorScheme, colorProperty);
  }
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (s === 'currentcolor') return currentColor ?? { r: 0, g: 0, b: 0, a: 1, kind: 'currentColor' };
  if (CSS_SYSTEM_COLOR_NAMES.has(s)) return resolveSystemColor(s, colorScheme, colorProperty);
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
    let componentTokens: string[] = [];
    let alphaToken: string | null = null;
    let alpha = 1;
    if (parts.length >= 3) {
      // sintaxis clásica
      componentTokens = parts.slice(0, 3).map(p => p.trim());
      alphaToken = parts[3]?.trim() ?? null;
      if (componentTokens.includes('none') || alphaToken === 'none') return null;
      nums = componentTokens.map((p, i) => fn.startsWith('hsl') ? parseHslComponent(p, i === 0) : parseColorComponent(p, false));
      if (alphaToken !== null) alpha = parseAlpha(alphaToken);
    } else {
      // sintaxis moderna "1 2 3 / 0.5"
      const slash = argText.indexOf('/');
      const main = slash >= 0 ? argText.slice(0, slash).trim() : argText.trim();
      componentTokens = main.split(/\s+/).slice(0, 3);
      alphaToken = slash >= 0 ? argText.slice(slash + 1).trim() : null;
      nums = componentTokens.map((p, i) => fn.startsWith('hsl') ? parseHslComponent(p, i === 0) : parseColorComponent(p, false));
      if (alphaToken !== null) alpha = parseAlpha(alphaToken);
    }
    if (nums.length !== 3 || nums.some(n => !Number.isFinite(n))) return null;
    if (alphaToken !== null && alphaToken !== 'none' && !Number.isFinite(alpha)) return null;
    const missingComponents = componentTokens.map(component => component === 'none') as [boolean, boolean, boolean];
    const missingAlpha = alphaToken === 'none';
    if (fn.startsWith('rgb')) {
      const color: Color = { r: clamp255(nums[0]), g: clamp255(nums[1]), b: clamp255(nums[2]), a: clamp01(alpha) };
      if (missingComponents.some(Boolean) || missingAlpha) {
        color.sourceSpace = 'srgb';
        color.missingComponents = missingComponents;
        color.missingAlpha = missingAlpha;
      }
      return color;
    }
    // hsl
    const h = nums[0], sn = nums[1] / 100, ln = nums[2] / 100;
    const rgb = hslToRgb(h, sn, ln);
    const color: Color = { r: rgb[0], g: rgb[1], b: rgb[2], a: clamp01(alpha) };
    if (missingComponents.some(Boolean) || missingAlpha) {
      color.sourceSpace = 'hsl';
      color.missingComponents = missingComponents;
      color.missingAlpha = missingAlpha;
    }
    return color;
  }
  const colorFunction = s.match(/^color\((.*)\)$/);
  if (colorFunction) return parseColorFunction(colorFunction[1]);
  const modern = s.match(/^(lab|lch|oklab|oklch)\((.*)\)$/);
  if (modern) {
    const kind = modern[1];
    const slash = modern[2].indexOf('/');
    const components = (slash < 0 ? modern[2] : modern[2].slice(0, slash)).trim().split(/\s+/);
    if (components.length !== 3) return null;
    const alphaToken = slash < 0 ? null : modern[2].slice(slash + 1).trim();
    const alpha = alphaToken === null ? 1 : parseAlpha(alphaToken);
    const number = (v: string, pctScale: number) => v === 'none' ? 0
      : v.endsWith('%') ? parseFloat(v) * pctScale / 100 : parseFloat(v);
    const hue = (v: string) => {
      if (v === 'none') return 0;
      const n = parseFloat(v);
      if (!Number.isFinite(n)) return NaN;
      if (v.endsWith('turn')) return n * 360;
      if (v.endsWith('rad')) return n * 180 / Math.PI;
      if (v.endsWith('grad')) return n * 0.9;
      return n;
    };
    let xyz: [number, number, number] | null = null;
    if (kind === 'oklab' || kind === 'oklch') {
      const L = number(components[0], 1);
      let a: number, b: number;
      if (kind === 'oklab') {
        a = number(components[1], 0.4);
        b = number(components[2], 0.4);
      } else {
        const C = number(components[1], 0.4);
        const H = hue(components[2]) * Math.PI / 180;
        a = C * Math.cos(H); b = C * Math.sin(H);
      }
      if (![L, a, b].every(Number.isFinite)) return null;
      const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
      const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
      const q = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
      const linearSrgb: [number, number, number] = [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * q,
      ];
      xyz = srgbLinearToXyzD65(...linearSrgb);
    } else {
      const L = number(components[0], 100);
      let a: number, b: number;
      if (kind === 'lab') {
        a = number(components[1], 125); b = number(components[2], 125);
      } else {
        const C = number(components[1], 150);
        const H = hue(components[2]) * Math.PI / 180;
        a = C * Math.cos(H); b = C * Math.sin(H);
      }
      if (![L, a, b].every(Number.isFinite)) return null;
      xyz = xyzD50ToD65(...labToXyzD50(L, a, b));
    }
    if (!xyz) return null;
    const color = xyzD65ToColor(...xyz, alpha);
    const missingComponents = components.map(component => component === 'none') as [boolean, boolean, boolean];
    if (missingComponents.some(Boolean) || alphaToken === 'none') {
      color.sourceSpace = kind;
      color.missingComponents = missingComponents;
      color.missingAlpha = alphaToken === 'none';
    }
    return color;
  }
  return null;
}

function resolveSystemColor(name: string, colorScheme: string, colorProperty = 'color'): Color {
  const scheme = colorScheme.trim().toLowerCase() || 'normal';
  const isColorProperty = colorProperty === 'color' || colorProperty === 'background-color' ||
    colorProperty === 'fill' || colorProperty === 'stroke' || colorProperty === 'stop-color' ||
    colorProperty === 'flood-color' || colorProperty === 'lighting-color' || colorProperty.endsWith('-color');
  const property = colorProperty === 'background-image' || colorProperty === 'mask-image' ||
    colorProperty === 'shape-outside' || colorProperty === 'border-image-source'
    ? 'background-color' : isColorProperty ? colorProperty : 'color';
  const key = `${scheme}:${property}:${name}`;
  const cached = cssSystemColorCache.get(key);
  if (cached) return cached;
  if (!cssSystemColorPreferenceListenerInstalled && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    cssSystemColorPreferenceListenerInstalled = true;
    try {
      const preference = window.matchMedia('(prefers-color-scheme: dark)');
      preference.addEventListener?.('change', () => cssSystemColorCache.clear());
    } catch { /* Some embedded hosts do not expose media-query listeners. */ }
  }

  let resolved: Color | null = null;
  try {
    if (typeof document !== 'undefined' && typeof getComputedStyle === 'function') {
      const probe = document.createElement('div');
      // `normal` must override the host document's inherited scheme too.
      probe.style.setProperty('color-scheme', colorScheme);
      probe.style.setProperty(property, name);
      const root = document.body ?? document.documentElement;
      root?.appendChild(probe);
      try {
        const cssColor = getComputedStyle(probe).getPropertyValue(property);
        if (cssColor && cssColor.toLowerCase() !== name) resolved = parseColorUncached(cssColor);
      } finally {
        probe.remove();
      }
    }
  } catch { /* Use the standard fallback palette in non-browser hosts. */ }

  if (!resolved) {
    const preferredDark = isDarkColorScheme(scheme);
    const fallback = CSS_SYSTEM_COLOR_FALLBACKS[name]?.[preferredDark ? 1 : 0] ?? '#000000';
    resolved = parseColorUncached(fallback) ?? { r: 0, g: 0, b: 0, a: 1 };
  }
  cssSystemColorCache.set(key, resolved);
  return resolved;
}

/** Converts CSS Color 4's predefined RGB and XYZ spaces to the renderer's
 * sRGB canvas. Values stay unclamped until after the conversion so wide-gamut
 * colors are clipped only at the final sRGB boundary. */
function parseColorFunction(body: string): Color | null {
  const slash = body.indexOf('/');
  if (slash >= 0 && body.indexOf('/', slash + 1) >= 0) return null;
  const channels = (slash < 0 ? body : body.slice(0, slash)).trim().split(/\s+/);
  if (channels.length !== 4) return null;
  const space = channels[0].toLowerCase();
  if (!CSS_COLOR_SPACES.has(space)) return null;
  const numberToken = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i;
  const component = (raw: string): number | null => {
    if (raw === 'none') return 0;
    if (!numberToken.test(raw)) return null;
    const value = parseFloat(raw);
    return Number.isFinite(value) ? (raw.endsWith('%') ? value / 100 : value) : null;
  };
  const rgb = channels.slice(1).map(component);
  if (rgb.some(value => value === null)) return null;
  let alpha = 1;
  if (slash >= 0) {
    const rawAlpha = body.slice(slash + 1).trim();
    if (rawAlpha !== 'none' && !numberToken.test(rawAlpha)) return null;
    const parsed = rawAlpha === 'none' ? 0 : parseFloat(rawAlpha);
    if (!Number.isFinite(parsed)) return null;
    alpha = rawAlpha.endsWith('%') ? parsed / 100 : parsed;
  }

  const [c1, c2, c3] = rgb as [number, number, number];
  if (space.startsWith('xyz')) {
    let xyz: [number, number, number] = [c1, c2, c3];
    if (space === 'xyz-d50') xyz = xyzD50ToD65(...xyz);
    const color = xyzD65ToColor(...xyz, alpha);
    const missingComponents = channels.slice(1).map(channel => channel === 'none') as [boolean, boolean, boolean];
    if (missingComponents.some(Boolean) || rawAlphaIsNone(body, slash)) {
      color.sourceSpace = space;
      color.missingComponents = missingComponents;
      color.missingAlpha = rawAlphaIsNone(body, slash);
    }
    return color;
  }

  const decode = space === 'srgb-linear' ? (v: number) => v
    : space === 'a98-rgb' ? (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 563 / 256)
      : space === 'prophoto-rgb' ? (v: number) => Math.abs(v) < 1 / 32 ? v / 16 : Math.sign(v) * Math.pow(Math.abs(v), 1.8)
        : space === 'rec2020' ? decodeRec2020
          : decodeSrgb;
  const [r, g, b] = [decode(c1), decode(c2), decode(c3)];
  let xyz: [number, number, number];
  switch (space) {
    case 'display-p3':
      xyz = [
        0.4865709486 * r + 0.2656676932 * g + 0.1982172852 * b,
        0.2289745641 * r + 0.6917385218 * g + 0.0792869141 * b,
        0.0000000000 * r + 0.0451133819 * g + 1.0439443689 * b,
      ];
      break;
    case 'a98-rgb':
      xyz = [
        0.5767309 * r + 0.1855540 * g + 0.1881852 * b,
        0.2973769 * r + 0.6273491 * g + 0.0752741 * b,
        0.0270343 * r + 0.0706872 * g + 0.9911085 * b,
      ];
      break;
    case 'prophoto-rgb': {
      const d50: [number, number, number] = [
        0.7977666449 * r + 0.1351812974 * g + 0.0313477341 * b,
        0.2880748288 * r + 0.7118352342 * g + 0.0000899369 * b,
        0.0000000000 * r + 0.0000000000 * g + 0.8251046025 * b,
      ];
      xyz = xyzD50ToD65(...d50);
      break;
    }
    case 'rec2020':
      xyz = [
        0.6369580483 * r + 0.1446169036 * g + 0.1688809752 * b,
        0.2627002120 * r + 0.6779980715 * g + 0.0593017165 * b,
        0.0000000000 * r + 0.0280726930 * g + 1.0609850577 * b,
      ];
      break;
    default: // srgb and srgb-linear
      xyz = [
        0.4123907993 * r + 0.3575843394 * g + 0.1804807884 * b,
        0.2126390059 * r + 0.7151686788 * g + 0.0721923154 * b,
        0.0193308187 * r + 0.1191947798 * g + 0.9505321522 * b,
      ];
  }
  const color = xyzD65ToColor(...xyz, alpha);
  const missingComponents = channels.slice(1).map(channel => channel === 'none') as [boolean, boolean, boolean];
  if (missingComponents.some(Boolean) || rawAlphaIsNone(body, slash)) {
    color.sourceSpace = space;
    color.missingComponents = missingComponents;
    color.missingAlpha = rawAlphaIsNone(body, slash);
  }
  return color;
}

function rawAlphaIsNone(body: string, slash: number): boolean {
  return slash >= 0 && body.slice(slash + 1).trim() === 'none';
}

function decodeSrgb(v: number): number {
  const a = Math.abs(v);
  return Math.sign(v) * (a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4));
}

function decodeRec2020(v: number): number {
  const a = Math.abs(v);
  const beta = 0.018053968510807;
  const alpha = 1.09929682680944;
  return Math.sign(v) * (a < beta * 4.5 ? a / 4.5 : Math.pow((a + alpha - 1) / alpha, 1 / 0.45));
}

function xyzD50ToD65(x: number, y: number, z: number): [number, number, number] {
  return [
    0.9555766 * x - 0.0230393 * y + 0.0631636 * z,
    -0.0282895 * x + 1.0099416 * y + 0.0210077 * z,
    0.0122982 * x - 0.0204830 * y + 1.3299098 * z,
  ];
}

function xyzD65ToColor(x: number, y: number, z: number, alpha: number): Color {
  const [r, g, b] = linearRgbToSrgb(
    3.2409699419 * x - 1.5373831776 * y - 0.4986107603 * z,
    -0.9692436363 * x + 1.8759675015 * y + 0.0415550574 * z,
    0.0556300797 * x - 0.2039769589 * y + 1.0569715142 * z,
  );
  return { r, g, b, a: clamp01(alpha), xyzD65: [x, y, z] };
}

/** Convierte un color sRGB a los canales del espacio CSS usado por color-mix(). */
function colorToMixSpace(color: Color, space: string): [number, number, number] {
  const clippedEncoded: [number, number, number] = [color.r / 255, color.g / 255, color.b / 255];
  const xyz = color.xyzD65 ?? srgbLinearToXyzD65(...clippedEncoded.map(decodeSrgb) as [number, number, number]);
  const linear = xyzD65ToLinearSrgb(...xyz);
  const encoded = linear.map(encodeSrgb) as [number, number, number];
  switch (space) {
    case 'srgb': return encoded;
    case 'srgb-linear': return linear;
    case 'display-p3': return xyzD65ToDisplayP3(...xyz).map(encodeSrgb) as [number, number, number];
    case 'a98-rgb': return xyzD65ToA98(...xyz).map(encodeA98) as [number, number, number];
    case 'prophoto-rgb': return xyzD50ToProphoto(...xyzD65ToD50(...xyz)).map(encodeProphoto) as [number, number, number];
    case 'rec2020': return xyzD65ToRec2020(...xyz).map(encodeRec2020) as [number, number, number];
    case 'xyz': case 'xyz-d65': return xyz;
    case 'xyz-d50': return xyzD65ToD50(...xyz);
    case 'lab': return xyzD50ToLab(...xyzD65ToD50(...xyz));
    case 'lch': {
      const [L, a, b] = xyzD50ToLab(...xyzD65ToD50(...xyz));
      return [L, Math.hypot(a, b), normalizeHue(Math.atan2(b, a) * 180 / Math.PI)];
    }
    case 'oklab': return srgbToOklab(color);
    case 'oklch': {
      const [L, a, b] = srgbToOklab(color);
      return [L, Math.hypot(a, b), normalizeHue(Math.atan2(b, a) * 180 / Math.PI)];
    }
    case 'hsl': return srgbToHsl(color);
    case 'hwb': {
      const [h] = srgbToHsl(color);
      return [h, Math.min(...encoded), 1 - Math.max(...encoded)];
    }
    default: return encoded;
  }
}

/** Converts channels from a CSS color interpolation space back to sRGB. */
function colorFromMixSpace(channels: [number, number, number], space: string, alpha: number): Color {
  const [c1, c2, c3] = channels;
  switch (space) {
    case 'srgb': return colorFromSrgbEncoded(c1, c2, c3, alpha);
    case 'srgb-linear': return xyzD65ToColor(...srgbLinearToXyzD65(c1, c2, c3), alpha);
    case 'display-p3': return xyzD65ToColor(...displayP3ToXyzD65(...channels.map(decodeSrgb) as [number, number, number]), alpha);
    case 'a98-rgb': return xyzD65ToColor(...a98ToXyzD65(...channels.map(decodeA98) as [number, number, number]), alpha);
    case 'prophoto-rgb': return xyzD65ToColor(...xyzD50ToD65(...prophotoToXyzD50(...channels.map(decodeProphoto) as [number, number, number])), alpha);
    case 'rec2020': return xyzD65ToColor(...rec2020ToXyzD65(...channels.map(decodeRec2020) as [number, number, number]), alpha);
    case 'xyz': case 'xyz-d65': return xyzD65ToColor(c1, c2, c3, alpha);
    case 'xyz-d50': return xyzD65ToColor(...xyzD50ToD65(c1, c2, c3), alpha);
    case 'lab': return xyzD65ToColor(...xyzD50ToD65(...labToXyzD50(c1, c2, c3)), alpha);
    case 'lch': {
      const hue = c3 * Math.PI / 180;
      return xyzD65ToColor(...xyzD50ToD65(...labToXyzD50(c1, c2 * Math.cos(hue), c2 * Math.sin(hue))), alpha);
    }
    case 'oklab': {
      return xyzD65ToColor(...oklabToXyzD65(c1, c2, c3), alpha);
    }
    case 'oklch': {
      const hue = c3 * Math.PI / 180;
      return xyzD65ToColor(...oklabToXyzD65(c1, c2 * Math.cos(hue), c2 * Math.sin(hue)), alpha);
    }
    case 'hsl': {
      const [r, g, b] = hslToRgb(c1, c2, c3);
      return colorFromSrgbEncoded(r / 255, g / 255, b / 255, alpha);
    }
    case 'hwb': {
      const whiteness = clamp01(c2), blackness = clamp01(c3);
      let rgb: [number, number, number];
      if (whiteness + blackness >= 1) {
        const gray = whiteness / (whiteness + blackness);
        rgb = [gray * 255, gray * 255, gray * 255];
      } else {
        const base = hslToRgb(c1, 1, 0.5).map(value => value / 255);
        const scale = 1 - whiteness - blackness;
        rgb = base.map(value => (value * scale + whiteness) * 255) as [number, number, number];
      }
      return colorFromSrgbEncoded(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, alpha);
    }
    default: return { r: clamp255(c1 * 255), g: clamp255(c2 * 255), b: clamp255(c3 * 255), a: clamp01(alpha) };
  }
}

function parsePercentageWeight(raw: string): number | null {
  const node = parseLengthValue(raw);
  if (node?.type === 'percent') return node.num;
  if (node?.type !== 'calc' || calcDimension(node.expr) !== 'percentage') return null;
  const value = resolveLength(node, {
    fontSize: 16, rootFontSize: 16, viewportW: 1280, viewportH: 800, containerW: 100,
  }, 'x');
  return value !== null && Number.isFinite(value) ? value : null;
}

/** Implements color-mix() with CSS Color 4 rectangular and polar spaces. */
function parseColorMix(body: string, currentColor?: Color, colorScheme = 'normal', colorProperty = 'color'): Color | null {
  const parts = splitTopLevel(body, ',');
  if (parts.length !== 3) return null;
  const method = parts[0].trim().toLowerCase().match(/^in\s+([a-z0-9-]+)(?:\s+(shorter|longer|increasing|decreasing)\s+hue)?$/);
  if (!method || !COLOR_MIX_SPACES.has(method[1])) return null;
  const space = method[1];
  if (method[2] && !POLAR_COLOR_SPACES.has(space)) return null;
  const hueMethod = method[2] ?? 'shorter';

  const parseWeighted = (raw: string): { color: Color; weight: number | null } | null => {
    const tokens = splitWhitespaceTopLevel(raw.trim());
    const weight = tokens.length > 1 ? parsePercentageWeight(tokens.at(-1)!) : null;
    const color = parseColor(weight === null ? raw : tokens.slice(0, -1).join(' '), currentColor, colorScheme, colorProperty);
    if (!color) return null;
    if (weight !== null && (!Number.isFinite(weight) || weight < 0)) return null;
    return { color, weight };
  };

  const first = parseWeighted(parts[1]);
  const second = parseWeighted(parts[2]);
  if (!first || !second) return null;
  let w1 = first.weight, w2 = second.weight;
  if (w1 === null && w2 === null) { w1 = 50; w2 = 50; }
  else if (w1 === null) w1 = 100 - w2!;
  else if (w2 === null) w2 = 100 - w1;
  const sum = w1! + w2!;
  if (sum <= 0) return null;
  const n1 = w1! / sum, n2 = w2! / sum;
  let alpha1 = first.color.a, alpha2 = second.color.a;
  if (first.color.missingAlpha && !second.color.missingAlpha) alpha1 = alpha2;
  else if (!first.color.missingAlpha && second.color.missingAlpha) alpha2 = alpha1;
  const alphaMix = alpha1 * n1 + alpha2 * n2;
  const alpha = alphaMix * Math.min(1, sum / 100);
  if (alphaMix <= 0) return { r: 0, g: 0, b: 0, a: 0 };

  let channels1 = colorToMixSpace(first.color, space);
  let channels2 = colorToMixSpace(second.color, space);
  const missing1 = missingComponentsInMixSpace(first.color, space);
  const missing2 = missingComponentsInMixSpace(second.color, space);
  for (let i = 0; i < 3; i++) {
    if (missing1[i] && !missing2[i]) channels1[i] = channels2[i];
    else if (!missing1[i] && missing2[i]) channels2[i] = channels1[i];
    else if (missing1[i] && missing2[i]) channels1[i] = channels2[i] = 0;
  }
  const finish = (channels: [number, number, number]) => {
    const color = colorFromMixSpace(channels, space, alpha);
    const missing: [boolean, boolean, boolean] = [
      missing1[0] && missing2[0], missing1[1] && missing2[1], missing1[2] && missing2[2],
    ];
    if (missing.some(Boolean) || (first.color.missingAlpha && second.color.missingAlpha)) {
      color.sourceSpace = space;
      color.missingComponents = missing;
      color.missingAlpha = !!first.color.missingAlpha && !!second.color.missingAlpha;
    }
    return color;
  };
  if (POLAR_COLOR_SPACES.has(space)) {
    const hueIndex = space === 'lch' || space === 'oklch' ? 2 : 0;
    const neutral1 = space === 'hwb' ? channels1[1] + channels1[2] >= 1 - 1e-6 : channels1[1] < 1e-6;
    const neutral2 = space === 'hwb' ? channels2[1] + channels2[2] >= 1 - 1e-6 : channels2[1] < 1e-6;
    if (neutral1 && !missing1[hueIndex]) channels1[hueIndex] = channels2[hueIndex];
    if (neutral2 && !missing2[hueIndex]) channels2[hueIndex] = channels1[hueIndex];
    let delta = ((channels2[hueIndex] - channels1[hueIndex]) % 360 + 360) % 360;
    if (hueMethod === 'shorter') {
      if (delta > 180) delta -= 360;
    } else if (hueMethod === 'longer') {
      if (delta === 0) delta = 360;
      else if (delta < 180) delta -= 360;
    } else if (hueMethod === 'decreasing' && delta > 0) delta -= 360;
    const hueProgress = (alpha2 * n2) / alphaMix;
    const mixedHue = missing1[hueIndex] && missing2[hueIndex]
      ? 0 : normalizeHue(channels1[hueIndex] + delta * hueProgress);
    const mixed = channels1.map((value, index) => index === hueIndex ? mixedHue
      : (value * alpha1 * n1 + channels2[index] * alpha2 * n2) / alphaMix) as [number, number, number];
    return finish(mixed);
  }

  const mixed = channels1.map((value, index) =>
    (value * alpha1 * n1 + channels2[index] * alpha2 * n2) / alphaMix,
  ) as [number, number, number];
  return finish(mixed);
}

function normalizeHue(value: number): number {
  return ((value % 360) + 360) % 360;
}

function colorSpaceComponents(space: string): [string | null, string | null, string | null] {
  if (space === 'hsl') return ['hue', 'colorfulness', 'lightness'];
  if (space === 'hwb') return ['hue', null, null];
  if (space === 'lab' || space === 'oklab') return ['lightness', 'opponent-a', 'opponent-b'];
  if (space === 'lch' || space === 'oklch') return ['lightness', 'colorfulness', 'hue'];
  // CSS Color 4 treats XYZ coordinates as analogous to the RGB primaries.
  if (space.startsWith('xyz') || ['srgb', 'srgb-linear', 'display-p3', 'a98-rgb', 'prophoto-rgb', 'rec2020'].includes(space)) {
    return ['red', 'green', 'blue'];
  }
  return [null, null, null];
}

function missingComponentsInMixSpace(color: Color, targetSpace: string): [boolean, boolean, boolean] {
  const sourceMissing = color.missingComponents;
  if (!sourceMissing || !color.sourceSpace) return [false, false, false];
  const sourceComponents = colorSpaceComponents(color.sourceSpace);
  const targetComponents = colorSpaceComponents(targetSpace);
  const targetMissing: [boolean, boolean, boolean] = [false, false, false];
  const matchedSource = new Set<number>(), matchedTarget = new Set<number>();
  for (let sourceIndex = 0; sourceIndex < 3; sourceIndex++) {
    const component = sourceComponents[sourceIndex];
    if (!component) continue;
    const targetIndex = targetComponents.indexOf(component);
    if (targetIndex < 0) continue;
    matchedSource.add(sourceIndex);
    matchedTarget.add(targetIndex);
    targetMissing[targetIndex] = sourceMissing[sourceIndex];
  }

  const remainingSource = [0, 1, 2].filter(index => !matchedSource.has(index));
  const remainingTarget = [0, 1, 2].filter(index => !matchedTarget.has(index));
  if (remainingSource.length > 0 && remainingTarget.length > 0 && remainingSource.every(index => sourceMissing[index])) {
    for (const index of remainingTarget) targetMissing[index] = true;
  }
  return targetMissing;
}

function srgbLinearToXyzD65(r: number, g: number, b: number): [number, number, number] {
  return [
    0.4123907993 * r + 0.3575843394 * g + 0.1804807884 * b,
    0.2126390059 * r + 0.7151686788 * g + 0.0721923154 * b,
    0.0193308187 * r + 0.1191947798 * g + 0.9505321522 * b,
  ];
}

function xyzD65ToLinearSrgb(x: number, y: number, z: number): [number, number, number] {
  return [3.2409699419 * x - 1.5373831776 * y - 0.4986107603 * z,
    -0.9692436363 * x + 1.8759675015 * y + 0.0415550574 * z,
    0.0556300797 * x - 0.2039769589 * y + 1.0569715142 * z];
}

function oklabToXyzD65(L: number, a: number, b: number): [number, number, number] {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
  const [r, g, blue] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
  return srgbLinearToXyzD65(r, g, blue);
}

function colorFromSrgbEncoded(r: number, g: number, b: number, alpha: number): Color {
  return xyzD65ToColor(...srgbLinearToXyzD65(decodeSrgb(r), decodeSrgb(g), decodeSrgb(b)), alpha);
}

function xyzD65ToD50(x: number, y: number, z: number): [number, number, number] {
  return [
    1.0478112 * x + 0.0228866 * y - 0.0501270 * z,
    0.0295424 * x + 0.9904844 * y - 0.0170491 * z,
    -0.0092345 * x + 0.0150436 * y + 0.7521316 * z,
  ];
}

function xyzD65ToDisplayP3(x: number, y: number, z: number): [number, number, number] {
  return [2.4934969119 * x - 0.9313836179 * y - 0.4027107845 * z,
    -0.8294889696 * x + 1.7626640603 * y + 0.0236246858 * z,
    0.0358458302 * x - 0.0761723893 * y + 0.9568845240 * z];
}

function displayP3ToXyzD65(r: number, g: number, b: number): [number, number, number] {
  return [0.4865709486 * r + 0.2656676932 * g + 0.1982172852 * b,
    0.2289745641 * r + 0.6917385218 * g + 0.0792869141 * b,
    0.0451133819 * g + 1.0439443689 * b];
}

function xyzD65ToA98(x: number, y: number, z: number): [number, number, number] {
  return [2.0415879038 * x - 0.5650069743 * y - 0.3447313508 * z,
    -0.9692436363 * x + 1.8759675015 * y + 0.0415550574 * z,
    0.0134442806 * x - 0.1183623922 * y + 1.0151749944 * z];
}

function a98ToXyzD65(r: number, g: number, b: number): [number, number, number] {
  return [0.5767309 * r + 0.1855540 * g + 0.1881852 * b,
    0.2973769 * r + 0.6273491 * g + 0.0752741 * b,
    0.0270343 * r + 0.0706872 * g + 0.9911085 * b];
}

function xyzD50ToProphoto(x: number, y: number, z: number): [number, number, number] {
  return [1.3457868816 * x - 0.2555720874 * y - 0.0511018649 * z,
    -0.5446307051 * x + 1.5082477428 * y + 0.0205274474 * z,
    0.0000000000 * x + 0.0000000000 * y + 1.2119675456 * z];
}

function prophotoToXyzD50(r: number, g: number, b: number): [number, number, number] {
  return [0.7977666449 * r + 0.1351812974 * g + 0.0313477341 * b,
    0.2880748288 * r + 0.7118352342 * g + 0.0000899369 * b,
    0.0000000000 * r + 0.0000000000 * g + 0.8251046025 * b];
}

function xyzD65ToRec2020(x: number, y: number, z: number): [number, number, number] {
  return [1.7166511880 * x - 0.3556707838 * y - 0.2533662814 * z,
    -0.6666843518 * x + 1.6164812366 * y + 0.0157685458 * z,
    0.0176398574 * x - 0.0427706133 * y + 0.9421031212 * z];
}

function rec2020ToXyzD65(r: number, g: number, b: number): [number, number, number] {
  return [0.6369580483 * r + 0.1446169036 * g + 0.1688809752 * b,
    0.2627002120 * r + 0.6779980715 * g + 0.0593017165 * b,
    0.0280726930 * g + 1.0609850577 * b];
}

function decodeA98(value: number): number { return Math.sign(value) * Math.pow(Math.abs(value), 563 / 256); }
function encodeA98(value: number): number { return Math.sign(value) * Math.pow(Math.abs(value), 256 / 563); }
function decodeProphoto(value: number): number { return Math.abs(value) < 16 / 512 ? value / 16 : Math.sign(value) * Math.pow(Math.abs(value), 1.8); }
function encodeProphoto(value: number): number { return Math.abs(value) < 1 / 512 ? value * 16 : Math.sign(value) * Math.pow(Math.abs(value), 1 / 1.8); }
function encodeSrgb(value: number): number {
  const absolute = Math.abs(value);
  return Math.sign(value) * (absolute <= 0.0031308 ? 12.92 * absolute : 1.055 * Math.pow(absolute, 1 / 2.4) - 0.055);
}
function encodeRec2020(value: number): number {
  const alpha = 1.09929682680944, beta = 0.018053968510807;
  const absolute = Math.abs(value);
  return Math.sign(value) * (absolute < beta ? absolute * 4.5 : alpha * Math.pow(absolute, 0.45) - (alpha - 1));
}

function xyzD50ToLab(x: number, y: number, z: number): [number, number, number] {
  const f = (value: number) => value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116;
  const fx = f(x / 0.96422), fy = f(y), fz = f(z / 0.82521);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labToXyzD50(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const fInv = (value: number) => {
    const cube = value * value * value;
    return cube > 216 / 24389 ? cube : (116 * value - 16) / (24389 / 27);
  };
  return [0.96422 * fInv(fx), fInv(fy), 0.82521 * fInv(fz)];
}

function colorFromLinearSrgb(r: number, g: number, b: number, alpha: number): Color {
  const [red, green, blue] = linearRgbToSrgb(r, g, b);
  return { r: red, g: green, b: blue, a: clamp01(alpha) };
}

function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  v = Math.max(0, Math.min(1, v));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function srgbToOklab(color: Color): [number, number, number] {
  const [R, G, B] = color.xyzD65
    ? xyzD65ToLinearSrgb(...color.xyzD65)
    : [srgbToLinear(color.r / 255), srgbToLinear(color.g / 255), srgbToLinear(color.b / 255)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
  return [
    clamp255(linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) * 255),
    clamp255(linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) * 255),
    clamp255(linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s) * 255),
  ];
}

function srgbToHsl(color: Color): [number, number, number] {
  const r = color.r / 255, g = color.g / 255, b = color.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  const l = (max + min) / 2;
  if (delta === 0) return [0, 0, l];
  const s = delta / (1 - Math.abs(2 * l - 1));
  let h = max === r ? 60 * (((g - b) / delta) % 6)
    : max === g ? 60 * ((b - r) / delta + 2)
    : 60 * ((r - g) / delta + 4);
  if (h < 0) h += 360;
  return [h, s, l];
}

function parseHslComponent(p: string, hue: boolean): number {
  if (p === 'none') return 0;
  if (hue) {
    const n = parseFloat(p);
    if (!Number.isFinite(n)) return NaN;
    if (p.endsWith('turn')) return n * 360;
    if (p.endsWith('rad')) return n * 180 / Math.PI;
    if (p.endsWith('grad')) return n * 0.9;
    return n;
  }
  const n = parseFloat(p);
  return p.endsWith('%') ? n : n * 100;
}

function linearRgbToSrgb(r: number, g: number, b: number): [number, number, number] {
  const encode = (v: number) => {
    v = Math.max(0, Math.min(1, v));
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
  };
  return [encode(r), encode(g), encode(b)];
}

function labD50ToSrgb(L: number, a: number, b: number): [number, number, number] {
  const f = (t: number) => t > 6 / 29 ? t * t * t : 3 * Math.pow(6 / 29, 2) * (t - 4 / 29);
  const fy = (L + 16) / 116;
  const X50 = 0.96422 * f(fy + a / 500);
  const Y50 = f(fy);
  const Z50 = 0.82521 * f(fy - b / 200);
  const X = 0.9555766 * X50 - 0.0230393 * Y50 + 0.0631636 * Z50;
  const Y = -0.0282895 * X50 + 1.0099416 * Y50 + 0.0210077 * Z50;
  const Z = 0.0122982 * X50 - 0.0204830 * Y50 + 1.3299098 * Z50;
  return linearRgbToSrgb(
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  );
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
  const [r, g, b] = colorChannelsInSrgb(c);
  if (c.a >= 1) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${c.a})`;
}

function colorChannelsInSrgb(color: Color): [number, number, number] {
  return color.xyzD65 ? mapXyzD65ToSrgb(color) : [color.r, color.g, color.b];
}

/** CSS Color 4 local-MINDE gamut mapping from the retained XYZ color to sRGB. */
function mapXyzD65ToSrgb(color: Color): [number, number, number] {
  const cached = srgbGamutMappingCache.get(color);
  if (cached) return cached;
  const xyz = color.xyzD65!;
  const linear = xyzD65ToLinearSrgb(...xyz);
  if (linear.every(channel => channel >= -1e-7 && channel <= 1 + 1e-7)) {
    // Keep the existing 8-bit result for in-gamut colors to avoid changing
    // ordinary sRGB paint due only to matrix round-off.
    const result: [number, number, number] = [color.r, color.g, color.b];
    srgbGamutMappingCache.set(color, result);
    return result;
  }

  const [L, a, b] = srgbToOklab(color);
  if (L >= 1) {
    const result: [number, number, number] = [255, 255, 255];
    srgbGamutMappingCache.set(color, result);
    return result;
  }
  if (L <= 0) {
    const result: [number, number, number] = [0, 0, 0];
    srgbGamutMappingCache.set(color, result);
    return result;
  }

  const chroma = Math.hypot(a, b);
  const hue = Math.atan2(b, a);
  const clip = (channels: [number, number, number]): [number, number, number] =>
    channels.map(channel => Math.max(0, Math.min(1, channel))) as [number, number, number];
  const encoded = (channels: [number, number, number]): [number, number, number] =>
    channels.map(channel => Math.round(255 * (channel <= 0.0031308
      ? 12.92 * channel
      : 1.055 * Math.pow(channel, 1 / 2.4) - 0.055))) as [number, number, number];
  const clippedLab = (channels: [number, number, number]): [number, number, number] =>
    srgbToOklab({ r: 0, g: 0, b: 0, a: 1, xyzD65: srgbLinearToXyzD65(...channels) });
  const deltaE = (one: [number, number, number], two: [number, number, number]): number =>
    Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]);

  let clipped = clip(linear);
  if (deltaE([L, a, b], clippedLab(clipped)) < 0.02) {
    const result = encoded(clipped);
    srgbGamutMappingCache.set(color, result);
    return result;
  }

  let min = 0;
  let max = chroma;
  let minInGamut = true;
  while (max - min > 0.0001) {
    const currentChroma = (min + max) / 2;
    const currentA = currentChroma * Math.cos(hue);
    const currentB = currentChroma * Math.sin(hue);
    const currentLinear = xyzD65ToLinearSrgb(...oklabToXyzD65(L, currentA, currentB));
    if (minInGamut && currentLinear.every(channel => channel >= -1e-7 && channel <= 1 + 1e-7)) {
      min = currentChroma;
      continue;
    }

    clipped = clip(currentLinear);
    const difference = deltaE([L, currentA, currentB], clippedLab(clipped));
    if (difference < 0.02) {
      if (0.02 - difference < 0.0001) {
        const result = encoded(clipped);
        srgbGamutMappingCache.set(color, result);
        return result;
      }
      minInGamut = false;
      min = currentChroma;
    } else {
      max = currentChroma;
    }
  }
  const result = encoded(clipped);
  srgbGamutMappingCache.set(color, result);
  return result;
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
export interface GradientStop { color: Color; pos: number | null; length?: number; lengthUnit?: string }
export type GradientImage =
  | { type: 'linear'; angle: number; stops: GradientStop[]; repeating?: boolean }
  | { type: 'radial'; shape: 'circle' | 'ellipse'; size: string; posX: number; posY: number; stops: GradientStop[]; repeating?: boolean }
  | { type: 'conic'; from: number; posX: number; posY: number; stops: GradientStop[]; repeating?: boolean };

export function parseGradient(raw: string, currentColor?: Color, colorScheme = 'normal', colorProperty = 'background-color'): GradientImage | null {
  const s = raw.trim();
  const solidImage = s.match(/^image\(([\s\S]*)\)$/i);
  if (solidImage) {
    const color = parseColor(solidImage[1].trim(), currentColor, colorScheme, colorProperty);
    if (!color) return null;
    // CSS Images 4 image(<color>) is a solid-color image without natural
    // dimensions. A constant two-stop gradient uses the existing image sizing,
    // painting, masking, and alpha-sampling paths without changing its pixels.
    return { type: 'linear', angle: 180, stops: [{ color, pos: 0 }, { color, pos: 1 }] };
  }
  const m = s.match(/^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/i);
  if (!m) return null;
  const repeating = !!m[1];
  const kind = m[2].toLowerCase();
  const body = m[3];
  const parts = splitTopLevel(body, ',');
  if (parts.length < 2) return null;
  let stops: GradientStop[] = [];
  let angle = 180;
  let from = 0;
  let shape: 'circle' | 'ellipse' = 'ellipse';
  let size = 'farthest-corner';
  let posX = 50, posY = 50;
  let startIdx = 0;
  const first = parts[0].trim().toLowerCase();
  if (kind === 'linear') {
    if (first.startsWith('to ')) {
      angle = angleFromKeywords(first);
      startIdx = 1;
    } else if (/^[-\d.]+deg\b/.test(first) || /^[-\d.]+rad\b/.test(first) || /^[-\d.]+turn\b/.test(first) || /^[-\d.]+grad\b/.test(first)) {
      const num = parseFloat(first);
      const unit = first.replace(/^[-\d.]+/, '');
      angle = unit === 'rad' ? num * 180 / Math.PI : unit === 'turn' ? num * 360 : unit === 'grad' ? num * 0.9 : num;
      startIdx = 1;
    }
  } else if (kind === 'radial') {
    // Puede llevar "shape size at position". Los radios explícitos conservan
    // sus unidades para resolver vw/vh/% con el viewport y tile reales al pintar.
    const shapeMatch = first.match(/^(circle|ellipse)\b/);
    if (shapeMatch) shape = shapeMatch[1] as any;
    const atMatch = first.match(/\bat\s+(.+)$/);
    if (atMatch) {
      const posParts = splitWhitespaceTopLevel(atMatch[1].trim());
      posX = parsePosPercent(posParts[0]) ?? 50;
      posY = parsePosPercent(posParts[1] ?? posParts[0]) ?? 50;
      startIdx = 1;
    }
    const prelude = (atMatch ? first.slice(0, atMatch.index) : first)
      .replace(/^(circle|ellipse)\b/, '').trim();
    const sizeMatch = prelude.match(/\b(closest-side|closest-corner|farthest-side|farthest-corner)\b/);
    if (sizeMatch) {
      size = sizeMatch[1];
      startIdx = 1;
    } else if (prelude) {
      const radii = splitWhitespaceTopLevel(prelude);
      const lengthToken = (value: string) => parseLengthValue(value)?.type !== 'keyword' && parseLengthValue(value) !== null;
      if (radii.length <= 2 && radii.every(lengthToken)) {
        if (radii.length === 1 && (!shapeMatch || shape === 'circle')) {
          shape = 'circle';
        } else if (radii.length === 1 || (shape === 'circle' && radii.length === 2)) {
          return null;
        }
        size = radii.join(' ');
        startIdx = 1;
      } else if (shapeMatch || atMatch) {
        return null;
      }
    }
    if (startIdx === 0 && parseColor(parts[0], currentColor, colorScheme, colorProperty) === null) {
      // Una preposición de posición sola (p.ej. `at center`) empieza en stops
      // solo si no fue reconocida como parte de la cabecera.
      if (shapeMatch || atMatch || sizeMatch) startIdx = 1;
    }
  } else if (kind === 'conic') {
    const fromMatch = first.match(/\bfrom\s+([-+]?(?:\d*\.)?\d+)(deg|rad|turn|grad)\b/);
    const atMatch = first.match(/\bat\s+(.+)$/);
    if (fromMatch) {
      const value = parseFloat(fromMatch[1]);
      from = fromMatch[2] === 'rad' ? value * 180 / Math.PI
        : fromMatch[2] === 'turn' ? value * 360
        : fromMatch[2] === 'grad' ? value * 0.9 : value;
      startIdx = 1;
    }
    if (atMatch) {
      const posParts = atMatch[1].trim().split(/\s+/);
      posX = parsePosPercent(posParts[0]) ?? 50;
      posY = parsePosPercent(posParts[1] ?? posParts[0]) ?? 50;
      startIdx = 1;
    }
  }
  for (let i = startIdx; i < parts.length; i++) {
    const p = parts[i].trim();
    const colorMatch = p.match(/^(.*?)(?:\s+([-+]?(?:\d*\.)?\d+(?:%|(?:px|em|rem|vw|vh|vmin|vmax|cqw|cqh|cqi|cqb|cqmin|cqmax|pt|pc|in|cm|mm|q)|deg|rad|turn|grad)))?$/);
    const zeroStop = kind === 'conic' ? null : p.match(/^(.*?)\s+[-+]?(?:0+|0*\.0+)$/);
    const color = parseColor((zeroStop?.[1] ?? colorMatch![1]) || p, currentColor, colorScheme, colorProperty);
    if (!color) continue;
    const posRaw = colorMatch![2];
    let pos: number | null = zeroStop ? 0 : null;
    let length: number | undefined;
    let lengthUnit: string | undefined;
    if (posRaw) {
      if (posRaw.endsWith('%')) pos = parseFloat(posRaw) / 100;
      else if (kind === 'conic' && /(?:deg|rad|turn|grad)$/.test(posRaw)) {
        const value = parseFloat(posRaw);
        const degrees = posRaw.endsWith('rad') ? value * 180 / Math.PI
          : posRaw.endsWith('turn') ? value * 360
          : posRaw.endsWith('grad') ? value * 0.9 : value;
        pos = degrees / 360;
      } else {
        const lengthNode = parseLengthValue(posRaw);
        if (lengthNode?.type === 'length') {
          length = lengthNode.num;
          lengthUnit = lengthNode.unit;
        }
      }
    }
    stops.push({ color, pos, length, lengthUnit });
  }
  if (stops.length === 0) return null;
  // Los stops en px dependen del tamaño del tile del gradiente, así que su
  // conversión a porcentaje se hace en el pintor, cuando ese tamaño se conoce.
  if (kind === 'linear') {
    return { type: 'linear', angle, stops, repeating };
  }
  if (kind === 'conic') return { type: 'conic', from, posX, posY, stops, repeating };
  return { type: 'radial', shape, size, posX, posY, stops, repeating };
}


export interface GradientResolveStyle {
  fontSizePx?: number;
  rootFontSizeRef?: number | null;
  viewportRef?: { width: number; height: number } | null;
  queryContainerSizes?: { width?: number; height?: number; inline?: number; block?: number } | null;
}

export function normalizedGradientStops(stops: GradientStop[], lineLength: number, style?: GradientResolveStyle, repeating = false): Array<{ color: Color; pos: number }> {
  const positions: Array<number | null> = stops.map(stop => {
    if (stop.pos !== null) return stop.pos;
    if (stop.length === undefined) return null;
    const node = parseLengthValue(`${stop.length}${stop.lengthUnit ?? 'px'}`);
    const length = node ? resolveLength(node, {
      fontSize: style?.fontSizePx ?? 16,
      rootFontSize: style?.rootFontSizeRef ?? 16,
      viewportW: style?.viewportRef?.width ?? 1280,
      viewportH: style?.viewportRef?.height ?? 800,
      queryContainerW: style?.queryContainerSizes?.width,
      queryContainerH: style?.queryContainerSizes?.height,
      queryContainerI: style?.queryContainerSizes?.inline,
      queryContainerB: style?.queryContainerSizes?.block,
    }, 'x') : null;
    return length === null ? null : length / Math.max(lineLength, 0.001);
  });
  if (positions.length === 0) return [];
  if (positions[0] === null) positions[0] = 0;
  if (positions[positions.length - 1] === null) positions[positions.length - 1] = 1;

  // CSS clamps later stops that precede an earlier explicit stop.
  let previous = -Infinity;
  for (let i = 0; i < positions.length; i++) {
    if (positions[i] !== null) {
      positions[i] = Math.max(previous, positions[i]!);
      previous = positions[i]!;
    }
  }
  // Evenly place omitted stops between their nearest explicit neighbors.
  for (let i = 0; i < positions.length; i++) {
    if (positions[i] !== null) continue;
    let end = i + 1;
    while (end < positions.length && positions[end] === null) end++;
    const startPos = positions[i - 1] ?? 0;
    const endPos = positions[end] ?? 1;
    const count = end - i + 1;
    for (let j = i; j < end; j++) positions[j] = startPos + (endPos - startPos) * (j - i + 1) / count;
    i = end - 1;
  }
  const base = stops.map((stop, i) => ({ color: stop.color, pos: positions[i] ?? 0 }));
  if (!repeating) {
    for (const stop of base) stop.pos = Math.max(0, Math.min(1, stop.pos));
    return base;
  }

  const first = base[0].pos;
  const last = base[base.length - 1].pos;
  const period = last - first;
  if (period <= 1e-12) {
    const color = base[base.length - 1].color;
    return [{ color, pos: 0 }, { color, pos: 1 }];
  }

  const firstCycle = Math.floor(-first / period) - 1;
  const lastCycle = Math.ceil((1 - first) / period) + 1;
  const cycleCount = lastCycle - firstCycle + 1;
  if (cycleCount * base.length > 16384) {
    // Collapse extremely dense repetitions to their exact premultiplied
    // area-average in the sRGB paint space, matching gradient compositing.
    let premulR = 0, premulG = 0, premulB = 0, totalAlpha = 0, totalWidth = 0;
    for (let i = 0; i + 1 < base.length; i++) {
      const width = Math.max(0, base[i + 1].pos - base[i].pos);
      if (!width) continue;
      const firstChannels = colorChannelsInSrgb(base[i].color);
      const secondChannels = colorChannelsInSrgb(base[i + 1].color);
      const firstAlpha = clamp01(base[i].color.a);
      const secondAlpha = clamp01(base[i + 1].color.a);
      const alphaAverage = (firstAlpha + secondAlpha) / 2;
      premulR += (firstChannels[0] * firstAlpha + secondChannels[0] * secondAlpha) * width / 2;
      premulG += (firstChannels[1] * firstAlpha + secondChannels[1] * secondAlpha) * width / 2;
      premulB += (firstChannels[2] * firstAlpha + secondChannels[2] * secondAlpha) * width / 2;
      totalAlpha += alphaAverage * width;
      totalWidth += width;
    }
    const color = totalWidth > 0
      ? {
        r: totalAlpha > 0 ? premulR / totalAlpha : 0,
        g: totalAlpha > 0 ? premulG / totalAlpha : 0,
        b: totalAlpha > 0 ? premulB / totalAlpha : 0,
        a: totalAlpha / totalWidth,
      }
      : base.at(-1)!.color;
    return [{ color, pos: 0 }, { color, pos: 1 }];
  }

  const repeated: Array<{ color: Color; pos: number }> = [];
  for (let cycle = firstCycle; cycle <= lastCycle; cycle++) {
    for (const stop of base) repeated.push({ color: stop.color, pos: stop.pos + cycle * period });
  }
  const sampleAt = (position: number): Color => {
    let before: { color: Color; pos: number } | null = null;
    let after: { color: Color; pos: number } | null = null;
    for (const stop of repeated) {
      if (stop.pos <= position) before = stop;
      else { after = stop; break; }
    }
    if (!before) return repeated[0]?.color ?? base[0].color;
    if (!after || after.pos <= before.pos) return before.color;
    return mixColors(before.color, after.color, (position - before.pos) / (after.pos - before.pos));
  };
  const atPosition = (position: number) => repeated.filter(stop => Math.abs(stop.pos - position) <= 1e-12);
  const output: Array<{ color: Color; pos: number }> = [];
  const atZeroCandidates = atPosition(0);
  const atZero = atZeroCandidates.map(stop => ({ ...stop, pos: 0 }));
  if (atZero.length) output.push(...atZero);
  else output.push({ color: sampleAt(0), pos: 0 });
  const atOneCandidates = atPosition(1);
  const atOne = atOneCandidates.map(stop => ({ ...stop, pos: 1 }));
  const endpointStops = new Set([...atZeroCandidates, ...atOneCandidates]);
  for (const stop of repeated) if (!endpointStops.has(stop) && stop.pos > 0 && stop.pos < 1) output.push(stop);
  if (atOne.length) output.push(...atOne);
  else output.push({ color: sampleAt(1), pos: 1 });
  return output;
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

/** CSS 4×4 transform matrix in column-major order, matching DOMMatrix. */
export type Matrix4 = [number, number, number, number, number, number, number, number,
  number, number, number, number, number, number, number, number];
export const IDENTITY4: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function matrix4Multiply(left: Matrix4, right: Matrix4): Matrix4 {
  const result = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
    for (let k = 0; k < 4; k++) result[column * 4 + row] += left[k * 4 + row] * right[column * 4 + k];
  }
  return result as Matrix4;
}

export function matrix4Translation(x: number, y: number, z: number): Matrix4 {
  const matrix = [...IDENTITY4] as Matrix4;
  matrix[12] = x; matrix[13] = y; matrix[14] = z;
  return matrix;
}

export function matrix4Scale(x: number, y: number, z: number): Matrix4 {
  const matrix = [...IDENTITY4] as Matrix4;
  matrix[0] = x; matrix[5] = y; matrix[10] = z;
  return matrix;
}

export function matrix4Rotation(x: number, y: number, z: number, angle: number): Matrix4 {
  const length = Math.hypot(x, y, z);
  if (!length || !Number.isFinite(length)) return [...IDENTITY4];
  x /= length; y /= length; z /= length;
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [
    x * x * t + c, y * x * t + z * s, z * x * t - y * s, 0,
    x * y * t - z * s, y * y * t + c, z * y * t + x * s, 0,
    x * z * t + y * s, y * z * t - x * s, z * z * t + c, 0,
    0, 0, 0, 1,
  ];
}

type Quaternion = [number, number, number, number];
interface DecomposedMatrix4 {
  translation: [number, number, number];
  scale: [number, number, number];
  skew: [number, number, number];
  rotation: Quaternion;
  perspective: [number, number, number, number];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length3(v: [number, number, number]): number { return Math.hypot(v[0], v[1], v[2]); }

function normalize3(v: [number, number, number]): [number, number, number] {
  const length = length3(v);
  return length > 1e-12 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 0];
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function quaternionFromColumns(x: [number, number, number], y: [number, number, number], z: [number, number, number]): Quaternion {
  const r00 = x[0], r01 = y[0], r02 = z[0];
  const r10 = x[1], r11 = y[1], r12 = z[1];
  const r20 = x[2], r21 = y[2], r22 = z[2];
  const trace = r00 + r11 + r22;
  let q: Quaternion;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(r21 - r12) / s, (r02 - r20) / s, (r10 - r01) / s, s / 4];
  } else if (r00 > r11 && r00 > r22) {
    const s = Math.sqrt(1 + r00 - r11 - r22) * 2;
    q = [s / 4, (r01 + r10) / s, (r02 + r20) / s, (r21 - r12) / s];
  } else if (r11 > r22) {
    const s = Math.sqrt(1 + r11 - r00 - r22) * 2;
    q = [(r01 + r10) / s, s / 4, (r12 + r21) / s, (r02 - r20) / s];
  } else {
    const s = Math.sqrt(1 + r22 - r00 - r11) * 2;
    q = [(r02 + r20) / s, (r12 + r21) / s, s / 4, (r10 - r01) / s];
  }
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

function decomposeMatrix4(matrix: Matrix4): DecomposedMatrix4 | null {
  const normalized = [...matrix] as Matrix4;
  const m15 = normalized[15];
  if (!Number.isFinite(m15) || Math.abs(m15) < 1e-12) return null;
  for (let i = 0; i < 16; i++) normalized[i] /= m15;
  let x: [number, number, number] = [normalized[0], normalized[1], normalized[2]];
  let y: [number, number, number] = [normalized[4], normalized[5], normalized[6]];
  let z: [number, number, number] = [normalized[8], normalized[9], normalized[10]];
  const scaleX = length3(x);
  if (scaleX < 1e-12) return null;
  x = normalize3(x);
  let skewXY = dot3(x, y);
  y = [y[0] - x[0] * skewXY, y[1] - x[1] * skewXY, y[2] - x[2] * skewXY];
  const scaleY = length3(y);
  if (scaleY < 1e-12) return null;
  y = normalize3(y); skewXY /= scaleY;
  let skewXZ = dot3(x, z);
  z = [z[0] - x[0] * skewXZ, z[1] - x[1] * skewXZ, z[2] - x[2] * skewXZ];
  let skewYZ = dot3(y, z);
  z = [z[0] - y[0] * skewYZ, z[1] - y[1] * skewYZ, z[2] - y[2] * skewYZ];
  const scaleZ = length3(z);
  if (scaleZ < 1e-12) return null;
  z = normalize3(z); skewXZ /= scaleZ; skewYZ /= scaleZ;
  let scale: [number, number, number] = [scaleX, scaleY, scaleZ];
  if (dot3(x, cross3(y, z)) < 0) {
    scale = [-scaleX, -scaleY, -scaleZ];
    x = [-x[0], -x[1], -x[2]];
    y = [-y[0], -y[1], -y[2]];
    z = [-z[0], -z[1], -z[2]];
  }
  return {
    translation: [normalized[12], normalized[13], normalized[14]],
    scale,
    skew: [skewXY, skewXZ, skewYZ],
    rotation: quaternionFromColumns(x, y, z),
    perspective: [normalized[3], normalized[7], normalized[11], normalized[15]],
  };
}

function slerpQuaternion(from: Quaternion, to: Quaternion, t: number): Quaternion {
  let b: Quaternion = [...to];
  let dot = from[0] * b[0] + from[1] * b[1] + from[2] * b[2] + from[3] * b[3];
  if (dot < 0) { dot = -dot; b = [-b[0], -b[1], -b[2], -b[3]]; }
  if (dot > 0.9995) {
    const q: Quaternion = [from[0] + (b[0] - from[0]) * t, from[1] + (b[1] - from[1]) * t,
      from[2] + (b[2] - from[2]) * t, from[3] + (b[3] - from[3]) * t];
    const length = Math.hypot(...q) || 1;
    return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta = Math.sin(theta);
  const aWeight = Math.sin((1 - t) * theta) / sinTheta;
  const bWeight = Math.sin(t * theta) / sinTheta;
  return [from[0] * aWeight + b[0] * bWeight, from[1] * aWeight + b[1] * bWeight,
    from[2] * aWeight + b[2] * bWeight, from[3] * aWeight + b[3] * bWeight];
}

/** Interpolate transform matrices by translation, scale, skew, and quaternion rotation. */
export function interpolateMatrix4(from: Matrix4, to: Matrix4, t: number): Matrix4 {
  const a = decomposeMatrix4(from), b = decomposeMatrix4(to);
  if (!a || !b) return from.map((value, i) => value + (to[i] - value) * t) as Matrix4;
  const mix = (x: number, y: number) => x + (y - x) * t;
  const q = slerpQuaternion(a.rotation, b.rotation, t);
  const [qx, qy, qz, qw] = q;
  const rotation: Matrix4 = [
    1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw), 0,
    2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw), 0,
    2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy), 0,
    0, 0, 0, 1,
  ];
  const skewXY = mix(a.skew[0], b.skew[0]), skewXZ = mix(a.skew[1], b.skew[1]), skewYZ = mix(a.skew[2], b.skew[2]);
  const sx = mix(a.scale[0], b.scale[0]), sy = mix(a.scale[1], b.scale[1]), sz = mix(a.scale[2], b.scale[2]);
  const col0: [number, number, number] = [rotation[0] * sx, rotation[1] * sx, rotation[2] * sx];
  const col1: [number, number, number] = [
    (rotation[0] * skewXY + rotation[4]) * sy,
    (rotation[1] * skewXY + rotation[5]) * sy,
    (rotation[2] * skewXY + rotation[6]) * sy,
  ];
  const col2: [number, number, number] = [
    (rotation[0] * skewXZ + rotation[4] * skewYZ + rotation[8]) * sz,
    (rotation[1] * skewXZ + rotation[5] * skewYZ + rotation[9]) * sz,
    (rotation[2] * skewXZ + rotation[6] * skewYZ + rotation[10]) * sz,
  ];
  const result: Matrix4 = [...IDENTITY4];
  result[0] = col0[0]; result[1] = col0[1]; result[2] = col0[2];
  result[4] = col1[0]; result[5] = col1[1]; result[6] = col1[2];
  result[8] = col2[0]; result[9] = col2[1]; result[10] = col2[2];
  result[12] = mix(a.translation[0], b.translation[0]);
  result[13] = mix(a.translation[1], b.translation[1]);
  result[14] = mix(a.translation[2], b.translation[2]);
  result[3] = mix(a.perspective[0], b.perspective[0]);
  result[7] = mix(a.perspective[1], b.perspective[1]);
  result[11] = mix(a.perspective[2], b.perspective[2]);
  result[15] = mix(a.perspective[3], b.perspective[3]);
  return result;
}

function splitTransformFunctions(source: string): Array<{ name: string; body: string }> | null {
  const functions: Array<{ name: string; body: string }> = [];
  let index = 0;
  while (index < source.length) {
    while (/\s/.test(source[index] ?? '')) index++;
    if (index >= source.length) break;
    const nameStart = index;
    while (/[a-zA-Z0-9_-]/.test(source[index] ?? '')) index++;
    if (index === nameStart) return null;
    const name = source.slice(nameStart, index).toLowerCase();
    while (/\s/.test(source[index] ?? '')) index++;
    if (source[index] !== '(') return null;
    const bodyStart = ++index;
    let depth = 1;
    let quote = '';
    while (index < source.length && depth > 0) {
      const character = source[index];
      if (quote) {
        if (character === '\\') index++;
        else if (character === quote) quote = '';
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '(') depth++;
      else if (character === ')') depth--;
      index++;
    }
    if (depth !== 0) return null;
    functions.push({ name, body: source.slice(bodyStart, index - 1).trim() });
  }
  return functions.length ? functions : null;
}

function transformArguments(body: string): string[] {
  const commaParts = splitTopLevel(body, ',');
  if (commaParts.length > 1) {
    if (commaParts.some(part => !part.trim())) return [];
    return commaParts.map(part => part.trim());
  }
  return splitWhitespaceTopLevel(body);
}

type MathDimension = 'number' | 'length' | 'percentage' | 'length-percentage' | 'angle' | 'invalid';

export function calcDimension(node: CalcNode): MathDimension {
  if (node.t === 'num') return 'number';
  if (node.t === 'pct') return 'percentage';
  if (node.t === 'len') return ['deg', 'rad', 'grad', 'turn'].includes(node.unit) ? 'angle' : 'length';
  if (node.t === 'bin') {
    const left = calcDimension(node.l), right = calcDimension(node.r);
    if (left === 'invalid' || right === 'invalid') return 'invalid';
    if (node.op === '+' || node.op === '-') {
      if (left === right) return left;
      if (['length', 'percentage', 'length-percentage'].includes(left) &&
          ['length', 'percentage', 'length-percentage'].includes(right)) return 'length-percentage';
      return 'invalid';
    }
    if (node.op === '*') {
      if (left === 'number') return right;
      if (right === 'number') return left;
      return 'invalid';
    }
    if (right === 'number') return left;
    if (left === right && ['length', 'angle', 'percentage'].includes(left)) return 'number';
    return 'invalid';
  }
  const kinds = node.args.map(calcDimension);
  if (kinds.some(kind => kind === 'invalid')) return 'invalid';
  if (['sin', 'cos', 'tan'].includes(node.kind)) return kinds[0] === 'angle' || kinds[0] === 'number' ? 'number' : 'invalid';
  if (['asin', 'acos', 'atan', 'atan2'].includes(node.kind)) return kinds.every(kind => kind === 'number') ? 'angle' : 'invalid';
  if (node.kind === 'sign') return kinds.length === 1 && kinds[0] !== 'invalid' ? 'number' : 'invalid';
  if (['sqrt', 'pow', 'log', 'exp'].includes(node.kind)) return kinds.every(kind => kind === 'number') ? 'number' : 'invalid';
  if (node.kind === 'hypot') return kinds.length > 0 && kinds.every(kind => kind === kinds[0]) ? kinds[0] : 'invalid';
  if (node.kind === 'abs') return kinds.length === 1 ? kinds[0] : 'invalid';
  if (['min', 'max', 'clamp', 'round', 'mod', 'rem'].includes(node.kind)) {
    const first = kinds[0];
    return first !== undefined && kinds.every(kind => kind === first) ? first : 'invalid';
  }
  return 'invalid';
}

type PositionEdge = 'left' | 'right' | 'top' | 'bottom';
type PositionCoordinate =
  | { kind: 'center' }
  | { kind: 'value'; value: string }
  | { kind: 'edge'; edge: PositionEdge; offset?: string };

function positionLength(raw: string): boolean {
  const value = parseLengthValue(raw);
  if (!value) return false;
  if (value.type === 'length' || value.type === 'percent') return true;
  if (value.type === 'number') return value.num === 0;
  return value.type === 'calc' && ['length', 'percentage', 'length-percentage'].includes(calcDimension(value.expr));
}

function positionKeyword(raw: string): PositionEdge | 'center' | null {
  const value = raw.toLowerCase();
  return value === 'left' || value === 'right' || value === 'top' || value === 'bottom' || value === 'center'
    ? value : null;
}

function parseCssPosition(raw: string, allowBackgroundThreeValue = false): [PositionCoordinate, PositionCoordinate] | null {
  const parts = splitWhitespaceTopLevel(raw.trim());
  if (parts.length < 1 || parts.length > 4) return null;
  const first = positionKeyword(parts[0]);
  const xSide = (value: string | null): value is 'left' | 'right' => value === 'left' || value === 'right';
  const ySide = (value: string | null): value is 'top' | 'bottom' => value === 'top' || value === 'bottom';
  const center: PositionCoordinate = { kind: 'center' };
  const value = (token: string): PositionCoordinate => ({ kind: 'value', value: token });
  const edge = (side: 'left' | 'right' | 'top' | 'bottom', offset?: string): PositionCoordinate =>
    offset === undefined ? { kind: 'edge', edge: side } : { kind: 'edge', edge: side, offset };
  if (parts.length === 1) {
    if (first === 'center') return [center, center];
    if (xSide(first)) return [edge(first), center];
    if (ySide(first)) return [center, edge(first)];
    return positionLength(parts[0]) ? [value(parts[0]), center] : null;
  }
  if (parts.length === 2) {
    const second = positionKeyword(parts[1]);
    if (xSide(first) && ySide(second)) return [edge(first), edge(second)];
    if (ySide(first) && xSide(second)) return [edge(second), edge(first)];
    if (first === 'center' && second === 'center') return [center, center];
    if (first === 'center' && xSide(second)) return [edge(second), center];
    if (first === 'center' && ySide(second)) return [center, edge(second)];
    if (xSide(first) && second === 'center') return [edge(first), center];
    if (ySide(first) && second === 'center') return [center, edge(first)];
    if (xSide(first) && positionLength(parts[1])) return [edge(first), value(parts[1])];
    if (positionLength(parts[0]) && ySide(second)) return [value(parts[0]), edge(second)];
    if (positionLength(parts[0]) && positionLength(parts[1])) return [value(parts[0]), value(parts[1])];
    if (positionLength(parts[0]) && second === 'center') return [value(parts[0]), center];
    if (first === 'center' && positionLength(parts[1])) return [center, value(parts[1])];
    return null;
  }
  if (parts.length === 3) {
    if (!allowBackgroundThreeValue) return null;
    const secondIsLength = positionLength(parts[1]);
    const second = positionKeyword(parts[1]);
    const third = positionKeyword(parts[2]);
    if (xSide(first) && ySide(second) && positionLength(parts[2])) {
      return [edge(first), edge(second, parts[2])];
    }
    if (ySide(first) && xSide(second) && positionLength(parts[2])) {
      return [edge(second, parts[2]), edge(first)];
    }
    if (xSide(first) && secondIsLength && (ySide(third) || third === 'center')) {
      return [edge(first, parts[1]), third === 'center' ? center : edge(third)];
    }
    if (ySide(first) && secondIsLength && (xSide(third) || third === 'center')) {
      return [third === 'center' ? center : edge(third), edge(first, parts[1])];
    }
    if (first === 'center' && secondIsLength) return null;
    if (first === 'center' && xSide(positionKeyword(parts[1])) && positionLength(parts[2])) {
      return [edge(positionKeyword(parts[1]) as 'left' | 'right', parts[2]), center];
    }
    if (first === 'center' && ySide(positionKeyword(parts[1])) && positionLength(parts[2])) {
      return [center, edge(positionKeyword(parts[1]) as 'top' | 'bottom', parts[2])];
    }
    return null;
  }
  if (parts.length !== 4 || !positionLength(parts[1]) || !positionLength(parts[3])) return null;
  const third = positionKeyword(parts[2]);
  if (xSide(first) && ySide(third)) return [edge(first, parts[1]), edge(third, parts[3])];
  if (ySide(first) && xSide(third)) return [edge(third, parts[3]), edge(first, parts[1])];
  return null;
}

/** Parse the CSS <position> grammar and resolve it against a reference box. */
export function resolveCssPosition(
  raw: string, width: number, height: number, context: ResolveContext, allowThreeValue = false,
): { x: number; y: number } | null {
  const coordinates = parseCssPosition(raw, allowThreeValue);
  if (!coordinates) return null;
  const resolveCoordinate = (coordinate: PositionCoordinate, axis: 'x' | 'y', size: number): number | null => {
    if (coordinate.kind === 'center') return size / 2;
    let offset = 0;
    if (coordinate.kind === 'value' || coordinate.offset !== undefined) {
      const rawValue = coordinate.kind === 'value' ? coordinate.value : coordinate.offset!;
      const node = parseLengthValue(rawValue);
      if (!node || !positionLength(rawValue)) return null;
      offset = resolveLength(node, { ...context, containerW: width, containerH: height }, axis) ?? 0;
    }
    if (coordinate.kind === 'value') return offset;
    return coordinate.edge === 'right' || coordinate.edge === 'bottom' ? size - offset : offset;
  };
  const x = resolveCoordinate(coordinates[0], 'x', width);
  const y = resolveCoordinate(coordinates[1], 'y', height);
  return x === null || y === null ? null : { x, y };
}

function transformOriginComponents(raw: string): { position: string; z: string } | null {
  const parts = splitWhitespaceTopLevel(raw.trim());
  if (parts.length < 1 || parts.length > 3) return null;
  let positionParts = parts, z = '0px';
  if (parts.length === 3) {
    positionParts = parts.slice(0, 2);
    z = parts[2];
  }
  const zValue = parseLengthValue(z);
  const validZ = zValue && !/%/.test(z) && (
    zValue.type === 'length' || zValue.type === 'number' && zValue.num === 0 ||
    zValue.type === 'calc' && calcDimension(zValue.expr) === 'length'
  );
  if (!validZ || !parseCssPosition(positionParts.join(' '))) return null;
  return { position: positionParts.join(' '), z };
}

/** CSS transform-origin as a resolved point in its reference box. */
export function resolveCssTransformOrigin(
  raw: string, width: number, height: number, context: ResolveContext,
): { x: number; y: number; z: number } | null {
  const components = transformOriginComponents(raw);
  if (!components) return null;
  const position = resolveCssPosition(components.position, width, height, context);
  const zValue = parseLengthValue(components.z);
  if (!position || !zValue) return null;
  const z = resolveLength(zValue, { ...context, containerW: width, containerH: height }, 'x');
  return z === null ? null : { ...position, z };
}

export function isCssTransformOrigin(raw: string): boolean {
  return transformOriginComponents(raw) !== null;
}

export function isCssPosition(raw: string, allowBackgroundThreeValue = false): boolean {
  return parseCssPosition(raw, allowBackgroundThreeValue) !== null;
}

function defaultTransformLength(raw: string, referenceWidth = 0, referenceHeight = 0): number | null {
  const value = raw.trim();
  if (value === '0' || value === '+0' || value === '-0') return 0;
  const parsed = parseLengthValue(value);
  if (!parsed || parsed.type === 'number' || parsed.type === 'keyword') return null;
  return resolveLength(parsed, {
    fontSize: 16, rootFontSize: 16, viewportW: 1280, viewportH: 800,
    containerW: referenceWidth, containerH: referenceHeight,
  });
}

function transformLength(
  raw: string, axis: 'x' | 'y' | 'z', referenceWidth: number, referenceHeight: number,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y' | 'z') => number | null,
): number | null {
  const value = raw.trim();
  const unitlessZero = /^[+-]?0(?:\.0*)?$/.test(value);
  const parsed = parseLengthValue(value);
  if (!parsed || parsed.type === 'number' || parsed.type === 'keyword') return null;
  if (axis === 'z' && /%/.test(value)) return null;
  if (!unitlessZero && parsed.type === 'length' && !/(?:px|em|rem|ex|ch|vw|vh|vmin|vmax|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|dvw|dvh|dvi|dvb|dvmin|dvmax|cqw|cqh|cqi|cqb|cqmin|cqmax|pt|pc|in|cm|mm|q)$/i.test(value)) return null;
  if (parsed.type === 'calc') {
    const dimension = calcDimension(parsed.expr);
    if (!['length', 'percentage', 'length-percentage'].includes(dimension)) return null;
    if (axis === 'z' && dimension !== 'length') return null;
  }
  const resolved = resolveLengthUnit?.(value, axis);
  if (resolved !== null && resolved !== undefined) return resolved;
  if (parsed.type === 'percent') return axis === 'z' ? null : parsed.num * (axis === 'x' ? referenceWidth : referenceHeight) / 100;
  return defaultTransformLength(value, referenceWidth, referenceHeight);
}

function transformAngle(raw: string): number | null {
  const value = raw.trim().toLowerCase();
  if (value === '0' || value === '+0' || value === '-0') return 0;
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:deg|grad|rad|turn)$/.test(value)) return parseAngleRadians(value);
  const parsed = parseLengthValue(value);
  if (parsed?.type === 'calc' && calcDimension(parsed.expr) === 'angle' && isCalcAngle(parsed.expr)) {
    const degrees = resolveLength(parsed, { fontSize: 16, rootFontSize: 16, viewportW: 1280, viewportH: 800 }, 'x');
    return degrees === null ? null : degrees * Math.PI / 180;
  }
  return null;
}

/** Parse the complete 2D/3D CSS transform-function list into a 4×4 matrix. */
export function parseTransformMatrix4(
  raw: string,
  referenceWidth = 0,
  referenceHeight = 0,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y' | 'z') => number | null,
): Matrix4 | null {
  const source = raw.trim();
  if (!source || source.toLowerCase() === 'none') return null;
  const functions = splitTransformFunctions(source);
  if (!functions) return null;
  let result: Matrix4 = [...IDENTITY4];
  for (const { name, body } of functions) {
    const commaSeparated = splitTopLevel(body, ',').length > 1;
    const args = transformArguments(body);
    if (args.length > 1 && !commaSeparated) return null;
    if (['matrix', 'matrix3d', 'rotate3d'].includes(name) && !commaSeparated) return null;
    const number = (index: number, fallback?: number): number | null => {
      if (args[index] === undefined) return fallback ?? null;
      const value = Number(args[index]);
      return Number.isFinite(value) ? value : null;
    };
    const angle = (index: number): number | null => args[index] === undefined ? null : transformAngle(args[index]);
    const length = (index: number, axis: 'x' | 'y' | 'z'): number | null =>
      args[index] === undefined ? null : transformLength(args[index], axis, referenceWidth, referenceHeight, resolveLengthUnit);
    let matrix: Matrix4 = [...IDENTITY4];
    switch (name) {
      case 'matrix': {
        if (args.length !== 6) return null;
        const values = args.map(value => Number(value));
        if (!values.every(Number.isFinite)) return null;
        matrix = [values[0], values[1], 0, 0, values[2], values[3], 0, 0, 0, 0, 1, 0, values[4], values[5], 0, 1];
        break;
      }
      case 'matrix3d': {
        if (args.length !== 16) return null;
        const values = args.map(value => Number(value));
        if (!values.every(Number.isFinite)) return null;
        matrix = values as Matrix4;
        break;
      }
      case 'translate': case 'translate3d': {
        if (args.length < 1 || args.length > (name === 'translate' ? 2 : 3)) return null;
        const x = length(0, 'x'), y = args.length > 1 ? length(1, 'y') : 0;
        const z = name === 'translate3d' && args.length > 2 ? length(2, 'z') : 0;
        if (x === null || y === null || z === null) return null;
        matrix = matrix4Translation(x, y, z);
        break;
      }
      case 'translatex': case 'translatey': case 'translatez': {
        if (args.length !== 1) return null;
        const axis = name === 'translatex' ? 'x' : name === 'translatey' ? 'y' : 'z';
        const offset = length(0, axis);
        if (offset === null) return null;
        matrix = matrix4Translation(axis === 'x' ? offset : 0, axis === 'y' ? offset : 0, axis === 'z' ? offset : 0);
        break;
      }
      case 'scale': case 'scale3d': {
        if (args.length < 1 || args.length > (name === 'scale' ? 2 : 3)) return null;
        const x = number(0), y = number(1, x ?? undefined), z = name === 'scale3d' ? number(2) : 1;
        if (x === null || y === null || z === null) return null;
        matrix = matrix4Scale(x, y, z);
        break;
      }
      case 'scalex': case 'scaley': case 'scalez': {
        if (args.length !== 1) return null;
        const scale = number(0);
        if (scale === null) return null;
        matrix = matrix4Scale(name === 'scalex' ? scale : 1, name === 'scaley' ? scale : 1, name === 'scalez' ? scale : 1);
        break;
      }
      case 'rotate': case 'rotatez': case 'rotatex': case 'rotatey': {
        if (args.length !== 1) return null;
        const radians = angle(0);
        if (radians === null) return null;
        matrix = matrix4Rotation(name === 'rotatex' ? 1 : 0, name === 'rotatey' ? 1 : 0,
          name === 'rotate' || name === 'rotatez' ? 1 : 0, radians);
        break;
      }
      case 'rotate3d': {
        if (args.length !== 4) return null;
        const x = number(0), y = number(1), z = number(2), radians = angle(3);
        if (x === null || y === null || z === null || radians === null || Math.hypot(x, y, z) === 0) return null;
        matrix = matrix4Rotation(x, y, z, radians);
        break;
      }
      case 'skew': case 'skewx': case 'skewy': {
        const max = name === 'skew' ? 2 : 1;
        if (args.length < 1 || args.length > max) return null;
        const x = name === 'skewy' ? 0 : angle(0);
        const y = name === 'skewy' ? angle(0) : name === 'skew' && args.length > 1 ? angle(1) : 0;
        if (x === null || y === null) return null;
        matrix[4] = Math.tan(x); matrix[1] = Math.tan(y);
        break;
      }
      case 'perspective': {
        if (args.length !== 1) return null;
        const distance = length(0, 'z');
        if (distance === null || distance <= 0) return null;
        matrix[11] = -1 / distance;
        break;
      }
      default: return null;
    }
    result = matrix4Multiply(result, matrix);
  }
  return result;
}

function interpolateTransformFunctionMatrix4(
  a: { name: string; body: string }, b: { name: string; body: string }, progress: number,
  referenceWidth: number, referenceHeight: number,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y' | 'z') => number | null,
): Matrix4 | null {
  if (a.name !== b.name) return null;
  const mix = (a: number, b: number) => a + (b - a) * progress;
  const resolveLength = (raw: string, axis: 'x' | 'y' | 'z') =>
    transformLength(raw, axis, referenceWidth, referenceHeight, resolveLengthUnit);
  const resolveAngle = (raw: string) => transformAngle(raw);
  const argsA = transformArguments(a.body), argsB = transformArguments(b.body);
  if (argsA.length !== argsB.length || !argsA.length) return null;
  let interpolated: string[];
  const name = a.name;
  if (name === 'translate' || name === 'translate3d' || name === 'translatex' ||
      name === 'translatey' || name === 'translatez') {
    const axes: Array<'x' | 'y' | 'z'> = name === 'translatex' ? ['x'] : name === 'translatey' ? ['y'] :
      name === 'translatez' ? ['z'] : name === 'translate3d' ? ['x', 'y', 'z'] : ['x', 'y'];
    interpolated = [];
    for (let i = 0; i < argsA.length; i++) {
      const axis = axes[i];
      if (!axis) return null;
      const av = resolveLength(argsA[i], axis), bv = resolveLength(argsB[i], axis);
      if (av === null || bv === null) return null;
      interpolated.push(`${mix(av, bv)}px`);
    }
  } else if (name === 'scale' || name === 'scale3d' || name === 'scalex' ||
      name === 'scaley' || name === 'scalez') {
    interpolated = [];
    for (let i = 0; i < argsA.length; i++) {
      const av = Number(argsA[i]), bv = Number(argsB[i]);
      if (!Number.isFinite(av) || !Number.isFinite(bv)) return null;
      interpolated.push(String(mix(av, bv)));
    }
  } else if (name === 'rotate' || name === 'rotatex' || name === 'rotatey' || name === 'rotatez') {
    if (argsA.length !== 1) return null;
    const av = resolveAngle(argsA[0]), bv = resolveAngle(argsB[0]);
    if (av === null || bv === null) return null;
    interpolated = [`${mix(av, bv)}rad`];
  } else if (name === 'rotate3d') {
    if (argsA.length !== 4) return null;
    const axisA = argsA.slice(0, 3).map(Number), axisB = argsB.slice(0, 3).map(Number);
    if (![...axisA, ...axisB].every(Number.isFinite)) return null;
    const lengthA = Math.hypot(...axisA), lengthB = Math.hypot(...axisB);
    if (!lengthA || !lengthB) return null;
    const normalizedA = axisA.map(value => value / lengthA), normalizedB = axisB.map(value => value / lengthB);
    if (normalizedA.some((value, i) => Math.abs(value - normalizedB[i]) > 1e-8)) return null;
    const av = resolveAngle(argsA[3]), bv = resolveAngle(argsB[3]);
    if (av === null || bv === null) return null;
    interpolated = [...normalizedA.map(String), `${mix(av, bv)}rad`];
  } else if (name === 'skew' || name === 'skewx' || name === 'skewy') {
    interpolated = [];
    for (let i = 0; i < argsA.length; i++) {
      const av = resolveAngle(argsA[i]), bv = resolveAngle(argsB[i]);
      if (av === null || bv === null) return null;
      interpolated.push(`${mix(av, bv)}rad`);
    }
  } else if (name === 'perspective') {
    if (argsA.length !== 1) return null;
    const av = resolveLength(argsA[0], 'z'), bv = resolveLength(argsB[0], 'z');
    if (av === null || bv === null || av <= 0 || bv <= 0) return null;
    const inverseDistance = mix(1 / av, 1 / bv);
    if (inverseDistance <= 0) return null;
    interpolated = [`${1 / inverseDistance}px`];
  } else {
    return null;
  }

  return parseTransformMatrix4(`${name}(${interpolated.join(', ')})`,
    referenceWidth, referenceHeight, resolveLengthUnit);
}

/**
 * Interpolate matching transform functions from left to right. At the first
 * incompatible pair, interpolate the remaining suffixes as decomposed matrices.
 */
export function interpolateTransformMatrix4(
  from: string,
  to: string,
  progress: number,
  referenceWidth = 0,
  referenceHeight = 0,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y' | 'z') => number | null,
): Matrix4 | null {
  const parseList = (value: string) => value.trim().toLowerCase() === 'none'
    ? [] : splitTransformFunctions(value);
  const fromFunctions = parseList(from), toFunctions = parseList(to);
  if (!fromFunctions || !toFunctions || !fromFunctions.length) return null;
  const prefix: Matrix4 = [...IDENTITY4];
  const commonLimit = Math.min(fromFunctions.length, toFunctions.length);
  let common = 0;
  for (; common < commonLimit; common++) {
    const matrix = interpolateTransformFunctionMatrix4(fromFunctions[common], toFunctions[common], progress,
      referenceWidth, referenceHeight, resolveLengthUnit);
    if (!matrix) break;
    const composed = matrix4Multiply(prefix, matrix);
    for (let index = 0; index < 16; index++) prefix[index] = composed[index];
  }
  if (common === 0) return null;
  if (common === fromFunctions.length && common === toFunctions.length) return prefix;
  const suffix = (functions: Array<{ name: string; body: string }>) =>
    functions.slice(common).map(fn => `${fn.name}(${fn.body})`).join(' ');
  const suffixFrom = suffix(fromFunctions), suffixTo = suffix(toFunctions);
  const matrixFrom = suffixFrom ? parseTransformMatrix4(suffixFrom, referenceWidth, referenceHeight, resolveLengthUnit) : null;
  const matrixTo = suffixTo ? parseTransformMatrix4(suffixTo, referenceWidth, referenceHeight, resolveLengthUnit) : null;
  const interpolatedSuffix = interpolateMatrix4(matrixFrom ?? [...IDENTITY4], matrixTo ?? [...IDENTITY4], progress);
  return matrix4Multiply(prefix, interpolatedSuffix);
}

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

export function parseTransform(
  raw: string,
  referenceWidth = 0,
  referenceHeight = 0,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y') => number | null,
): Matrix2D | null {
  const s = raw.trim();
  if (!s || s === 'none') return null;
  let result: Matrix2D = { ...IDENTITY };
  // Dividir en funciones
  const fns = s.match(/(\w+)\(([^)]*)\)/g);
  if (!fns) return null;
  for (const fn of fns) {
    const m = fn.match(/(\w+)\(([^)]*)\)/)!;
    const name = m[1].toLowerCase();
    const rawArgs = m[2].split(/[,\s]+/).filter(a => a !== '');
    const args = rawArgs.map(a => {
      if (a.endsWith('deg')) return parseFloat(a) * Math.PI / 180;
      if (a.endsWith('rad')) return parseFloat(a);
      if (a.endsWith('turn')) return parseFloat(a) * Math.PI * 2;
      if (a.endsWith('%')) return 0;
      const v = parseFloat(a);
      return isNaN(v) ? 0 : v;
    });
    const translateLength = (i: number, basis: number, axis: 'x' | 'y') => {
      const raw = rawArgs[i] ?? '';
      if (!raw.endsWith('%')) {
        const resolved = resolveLengthUnit?.(raw, axis);
        if (resolved !== null && resolved !== undefined) return resolved;
      }
      return raw.endsWith('%') ? parseFloat(raw) * basis / 100 : args[i] ?? 0;
    };
    let mat: Matrix2D = { ...IDENTITY };
    switch (name) {
      case 'translate': {
        const tx = translateLength(0, referenceWidth, 'x'), ty = translateLength(1, referenceHeight, 'y');
        mat = { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
        break;
      }
      case 'translatex': mat = { a: 1, b: 0, c: 0, d: 1, e: translateLength(0, referenceWidth, 'x'), f: 0 }; break;
      case 'translatey': mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: translateLength(0, referenceHeight, 'y') }; break;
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
        const tx = name === 'translatez' ? 0 : translateLength(0, referenceWidth, 'x');
        const ty = name === 'translatez' ? 0 : translateLength(1, referenceHeight, 'y');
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

/** Compose the independent CSS transform properties before `transform`.
 * The 2D projection preserves rotation about the X/Y axes when no perspective
 * is present; Z translation/scale has no visible effect in a 2D rendering
 * context. */
export function parseTransformProperties(
  transform: string,
  translate: string,
  rotate: string,
  scale: string,
  referenceWidth = 0,
  referenceHeight = 0,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y') => number | null,
): Matrix2D {
  const translation = parseIndependentTranslate(translate, referenceWidth, referenceHeight, resolveLengthUnit);
  const rotation = parseIndependentRotate(rotate);
  const scaling = parseIndependentScale(scale);
  const transformMatrix = parseTransform(transform, referenceWidth, referenceHeight, resolveLengthUnit) ?? { ...IDENTITY };
  return matrixMultiply(translation, matrixMultiply(rotation, matrixMultiply(scaling, transformMatrix)));
}

/** Compose individual transform properties in their CSS order, preserving Z. */
export function parseTransformProperties4D(
  transform: string,
  translate: string,
  rotate: string,
  scale: string,
  referenceWidth = 0,
  referenceHeight = 0,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y' | 'z') => number | null,
): Matrix4 {
  const translateParts = splitWhitespaceTopLevel(translate.trim());
  let translation = [...IDENTITY4] as Matrix4;
  if (translateParts.length && translateParts[0].toLowerCase() !== 'none') {
    if (translateParts.length <= 3) {
      const x = transformLength(translateParts[0], 'x', referenceWidth, referenceHeight, resolveLengthUnit);
      const y = translateParts[1] === undefined ? 0 : transformLength(translateParts[1], 'y', referenceWidth, referenceHeight, resolveLengthUnit);
      const z = translateParts[2] === undefined ? 0 : transformLength(translateParts[2], 'z', referenceWidth, referenceHeight, resolveLengthUnit);
      if (x !== null && y !== null && z !== null) translation = matrix4Translation(x, y, z);
    }
  }

  const rotateParts = splitWhitespaceTopLevel(rotate.trim());
  let rotation = [...IDENTITY4] as Matrix4;
  if (rotateParts.length && rotateParts[0].toLowerCase() !== 'none') {
    let axis = [0, 0, 1], angleRaw = rotateParts[0];
    if (/^[xyz]$/i.test(rotateParts[0]) && rotateParts.length === 2) {
      axis = rotateParts[0].toLowerCase() === 'x' ? [1, 0, 0] : rotateParts[0].toLowerCase() === 'y' ? [0, 1, 0] : [0, 0, 1];
      angleRaw = rotateParts[1];
    } else if (rotateParts.length === 4) {
      axis = rotateParts.slice(0, 3).map(Number);
      angleRaw = rotateParts[3];
    } else if (rotateParts.length !== 1) axis = [0, 0, 0];
    const radians = transformAngle(angleRaw);
    if (radians !== null && axis.every(Number.isFinite)) rotation = matrix4Rotation(axis[0], axis[1], axis[2], radians);
  }

  const scaleParts = splitWhitespaceTopLevel(scale.trim());
  let scaling = [...IDENTITY4] as Matrix4;
  if (scaleParts.length && scaleParts[0].toLowerCase() !== 'none' && scaleParts.length <= 3) {
    const values = scaleParts.map(Number);
    if (values.every(Number.isFinite)) scaling = matrix4Scale(values[0], values[1] ?? values[0], values[2] ?? 1);
  }
  const transformMatrix = parseTransformMatrix4(transform, referenceWidth, referenceHeight, resolveLengthUnit) ?? [...IDENTITY4];
  return matrix4Multiply(translation, matrix4Multiply(rotation, matrix4Multiply(scaling, transformMatrix)));
}

function parseIndependentTranslate(
  raw: string,
  width: number,
  height: number,
  resolveLengthUnit?: (raw: string, axis: 'x' | 'y') => number | null,
): Matrix2D {
  const values = splitWhitespaceTopLevel(raw.trim());
  if (!values.length || values[0].toLowerCase() === 'none') return { ...IDENTITY };
  const resolve = (value: string, basis: number, axis: 'x' | 'y') => {
    if (value.endsWith('%')) return (parseFloat(value) || 0) * basis / 100;
    return resolveLengthUnit?.(value, axis) ?? (parseFloat(value) || 0);
  };
  return { ...IDENTITY, e: resolve(values[0], width, 'x'), f: values[1] ? resolve(values[1], height, 'y') : 0 };
}

function parseIndependentRotate(raw: string): Matrix2D {
  const values = splitWhitespaceTopLevel(raw.trim());
  if (!values.length || values[0].toLowerCase() === 'none') return { ...IDENTITY };
  let axis = [0, 0, 1];
  let angleRaw = values[0];
  if (/^[xyz]$/i.test(values[0])) {
    axis = values[0].toLowerCase() === 'x' ? [1, 0, 0] : values[0].toLowerCase() === 'y' ? [0, 1, 0] : [0, 0, 1];
    angleRaw = values[1] ?? '0';
  } else if (values.length >= 4) {
    axis = values.slice(0, 3).map(value => Number(value));
    angleRaw = values[3];
  }
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  if (!length || !Number.isFinite(length)) return { ...IDENTITY };
  const [x, y, z] = axis.map(value => value / length);
  const angle = parseAngleRadians(angleRaw);
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return {
    a: c + x * x * t,
    b: x * y * t + z * s,
    c: x * y * t - z * s,
    d: c + y * y * t,
    e: 0,
    f: 0,
  };
}

function parseIndependentScale(raw: string): Matrix2D {
  const values = splitWhitespaceTopLevel(raw.trim());
  if (!values.length || values[0].toLowerCase() === 'none') return { ...IDENTITY };
  const x = Number(values[0]);
  const y = values[1] === undefined ? x : Number(values[1]);
  return { a: Number.isFinite(x) ? x : 1, b: 0, c: 0, d: Number.isFinite(y) ? y : 1, e: 0, f: 0 };
}

function parseAngleRadians(raw: string): number {
  const value = raw.trim().toLowerCase();
  const number = parseFloat(value);
  if (!Number.isFinite(number)) return 0;
  if (value.endsWith('turn')) return number * Math.PI * 2;
  if (value.endsWith('rad')) return number;
  if (value.endsWith('grad')) return number * Math.PI / 200;
  return number * Math.PI / 180;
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
export function splitTopLevel(text: string, sep: string, keepEmpty = false): string[] {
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
  if (keepEmpty || buf.trim() !== '') out.push(buf);
  const parts = out.map(s => s.trim());
  return keepEmpty ? parts : parts.filter(s => s !== '');
}

export function splitWhitespaceTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote && text[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (/\s/.test(ch) && depth === 0) {
      const token = text.slice(start, i).trim();
      if (token) out.push(token);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}
