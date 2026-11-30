export function splitSpaceTopLevel(value) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (quote) { if (character === quote && value[index - 1] !== '\\') quote = null; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth--;
    else if (/\s/.test(character) && depth === 0) {
      if (start !== index) parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  if (start < value.length) parts.push(value.slice(start));
  return parts;
}

export function splitTopLevel(value, delimiter) {
  const result = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (quote) { if (character === quote && value[index - 1] !== '\\') quote = null; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth--;
    else if (depth === 0 && ((typeof delimiter === 'string' && character === delimiter) || (delimiter instanceof RegExp && delimiter.test(character)))) { result.push(value.slice(start, index)); start = index + 1; }
  }
  result.push(value.slice(start));
  return result;
}

export function parseLength(value, context = {}) {
  if (value == null) return null;
  const input = String(value).trim().toLowerCase();
  if (!input || input === 'auto' || input === 'none' || input === 'normal' || input === 'max-content' || input === 'min-content' || input === 'fit-content') return null;
  const fontSize = context.fontSize ?? 16;
  const rootFontSize = context.rootFontSize ?? 16;
  const percentBase = context.percentBase ?? 0;
  const viewportWidth = context.viewportWidth ?? 0;
  const viewportHeight = context.viewportHeight ?? 0;
  const units = {
    px: 1, '': 1, rem: rootFontSize, em: fontSize, ex: fontSize * 0.5, ch: fontSize * 0.55,
    pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6,
    vw: viewportWidth / 100, vh: viewportHeight / 100, vmin: Math.min(viewportWidth, viewportHeight) / 100,
    vmax: Math.max(viewportWidth, viewportHeight) / 100, '%': percentBase / 100,
  };
  const expression = evaluateMathExpression(input, { fontSize, rootFontSize, percentBase, viewportWidth, viewportHeight });
  if (expression !== null && Number.isFinite(expression)) return expression;
  const match = /^([+-]?(?:\d*\.)?\d+)([a-z%]*)$/.exec(input);
  if (!match) return null;
  const factor = units[match[2] ?? ''];
  if (factor === undefined) return null;
  return Number(match[1]) * factor;
}

export function parseNumber(value, fallback = 0) {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : fallback;
}

export function parseOpacity(value, fallback = 1) {
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return fallback;
  return value.includes('%') ? number / 100 : number;
}

const NAMED_COLORS = {
  transparent: [0, 0, 0, 0], black: [0, 0, 0, 1], white: [255, 255, 255, 1], red: [255, 0, 0, 1],
  green: [0, 128, 0, 1], blue: [0, 0, 255, 1], yellow: [255, 255, 0, 1], gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1], silver: [192, 192, 192, 1], maroon: [128, 0, 0, 1], purple: [128, 0, 128, 1],
  fuchsia: [255, 0, 255, 1], lime: [0, 255, 0, 1], olive: [128, 128, 0, 1], navy: [0, 0, 128, 1],
  teal: [0, 128, 128, 1], aqua: [0, 255, 255, 1], orange: [255, 165, 0, 1], aliceblue: [240, 248, 255, 1],
  rebeccapurple: [102, 51, 153, 1], currentcolor: [0, 0, 0, 1],
};

export function parseColor(value, fallback = null) {
  if (value == null) return fallback;
  const input = String(value).trim().toLowerCase();
  if (NAMED_COLORS[input]) return NAMED_COLORS[input];
  if (/^#([0-9a-f]{3,8})$/.test(input)) {
    let hex = input.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map((character) => character + character).join('');
    if (hex.length !== 6 && hex.length !== 8) return fallback;
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1];
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(input);
  if (rgb) {
    const parts = splitTopLevel(rgb[1], /[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return fallback;
    const channel = (part) => part.endsWith('%') ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part);
    const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3]);
    return [channel(parts[0]), channel(parts[1]), channel(parts[2]), alpha];
  }
  const hsl = /^hsla?\(([^)]+)\)$/.exec(input);
  if (hsl) {
    const parts = splitTopLevel(hsl[1], /[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return fallback;
    const hue = Number.parseFloat(parts[0]);
    const saturation = Number.parseFloat(parts[1]) / 100;
    const lightness = Number.parseFloat(parts[2]) / 100;
    const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3]);
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lightness - chroma / 2;
    let rgbValue;
    if (hue < 60) rgbValue = [chroma, x, 0];
    else if (hue < 120) rgbValue = [x, chroma, 0];
    else if (hue < 180) rgbValue = [0, chroma, x];
    else if (hue < 240) rgbValue = [0, x, chroma];
    else if (hue < 300) rgbValue = [x, 0, chroma];
    else rgbValue = [chroma, 0, x];
    return rgbValue.map((channel) => (channel + m) * 255).concat(alpha);
  }
  return fallback;
}

export function colorToCSS(color) {
  if (!color) return 'transparent';
  return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${color[3]})`;
}

export function interpolateColor(left, right, progress) {
  return left.map((channel, index) => channel + (right[index] - channel) * progress);
}

export function parseTransform(value) {
  const transforms = [];
  const pattern = /([a-zA-Z]+)\(([^)]*)\)/g;
  let match;
  while ((match = pattern.exec(value || ''))) {
    const name = match[1].toLowerCase();
    const args = splitTopLevel(match[2], /[\s,]+/).filter(Boolean).map((part) => Number.parseFloat(part));
    if (name === 'matrix' && args.length === 6) transforms.push({ name, args });
    else if (name === 'translate' || name === 'translatex' || name === 'translatey') transforms.push({ name, args });
    else if (name === 'scale' || name === 'scalex' || name === 'scaley') transforms.push({ name, args });
    else if (name === 'rotate') transforms.push({ name, args: [(args[0] || 0) * Math.PI / 180] });
    else if (name === 'skew' || name === 'skewx' || name === 'skewy') transforms.push({ name, args: args.map((angle) => angle * Math.PI / 180) });
  }
  return transforms;
}

export function multiplyMatrices(left, right) {
  const [a, b, c, d, e, f] = left;
  const [g, h, i, j, k, l] = right;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

export function transformToMatrix(transforms) {
  let matrix = [1, 0, 0, 1, 0, 0];
  for (const transform of transforms) {
    let next;
    const { name, args } = transform;
    if (name === 'matrix') next = args;
    else if (name === 'translate') next = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
    else if (name === 'translatex') next = [1, 0, 0, 1, args[0] || 0, 0];
    else if (name === 'translatey') next = [1, 0, 0, 1, 0, args[0] || 0];
    else if (name === 'scale') next = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
    else if (name === 'scalex') next = [args[0] ?? 1, 0, 0, 1, 0, 0];
    else if (name === 'scaley') next = [1, 0, 0, args[0] ?? 1, 0, 0];
    else if (name === 'rotate') next = [Math.cos(args[0]), Math.sin(args[0]), -Math.sin(args[0]), Math.cos(args[0]), 0, 0];
    else if (name === 'skewx') next = [1, 0, Math.tan(args[0]), 1, 0, 0];
    else if (name === 'skewy') next = [1, Math.tan(args[0]), 0, 1, 0, 0];
    else continue;
    matrix = multiplyMatrices(matrix, next);
  }
  return matrix;
}

function evaluateMathExpression(input, context) {
  const source = input.replace(/\s+/g, '');
  if (!/calc\(|min\(|max\(|clamp\(/.test(source)) return null;
  let index = 0;
  const parseValue = () => {
    if (source.startsWith('calc(', index)) { index += 5; const value = parseExpression(); expect(')'); return value; }
    for (const name of ['min', 'max', 'clamp']) {
      if (source.startsWith(`${name}(`, index)) {
        index += name.length + 1;
        const args = [];
        while (index < source.length && source[index] !== ')') {
          args.push(parseValue());
          if (source[index] === ',') index++;
        }
        expect(')');
        if (name === 'min') return Math.min(...args);
        if (name === 'max') return Math.max(...args);
        return Math.max(args[0] || 0, Math.min(args[1] ?? Infinity, args.at(-1) ?? Infinity));
      }
    }
    const match = /^([+-]?(?:\d*\.)?\d+)(px|rem|em|vh|vw|vmin|vmax|%|pt)?/.exec(source.slice(index));
    if (!match) { index++; return 0; }
    index += match[0].length;
    return parseLength(match[0], context) ?? Number(match[1]);
  };
  const parseProduct = () => {
    let value = parseValue();
    while (source[index] === '*' || source[index] === '/') {
      const operator = source[index++];
      const right = parseValue();
      value = operator === '*' ? value * right : value / right;
    }
    return value;
  };
  const parseExpression = () => {
    let value = parseProduct();
    while (source[index] === '+' || source[index] === '-') {
      const operator = source[index++];
      const right = parseProduct();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  };
  const expect = (character) => { if (source[index] !== character) throw new Error(`Invalid CSS math: ${input}`); index++; };
  try {
    const result = parseExpression();
    return index >= source.length - 1 ? result : null;
  } catch { return null; }
}

export function cubicBezierProgress(progress, values = [0.25, 0.1, 0.25, 1]) {
  const [x1, y1, x2, y2] = values;
  const sample = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 12; iteration++) {
    const middle = (low + high) / 2;
    if (sample(middle, x1, x2) < progress) low = middle;
    else high = middle;
  }
  return sample((low + high) / 2, 0, y1, y2);
}
