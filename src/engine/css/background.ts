import { parseBorderImageCrossFade } from './image-functions';
import { parseImageSet } from './image-set';
import { calcDimension, isCssPosition, isValidVarSubstitutionSyntax, parseColor, parseGradient, parseLengthValue, splitWhitespaceTopLevel } from './values';
import { tokenizeCss } from './tokenizer';

export type BackgroundLonghand = 'background-color' | 'background-image' | 'background-position' |
  'background-size' | 'background-repeat' | 'background-attachment' | 'background-origin' | 'background-clip';

export type BackgroundExpansion = Array<[BackgroundLonghand, string]>;

const cssWide = /^(?:inherit|initial|unset|revert|revert-layer)$/i;
const repeatWords = new Set(['repeat', 'no-repeat', 'space', 'round']);
const attachments = new Set(['scroll', 'fixed', 'local']);
const visualBoxes = new Set(['border-box', 'padding-box', 'content-box']);

function balanced(source: string): boolean {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') { if (--depth < 0) return false; }
  }
  return depth === 0 && !quote;
}

/** Split one layer at top-level whitespace and `/`, preserving nested tokens. */
function splitLayerTokens(source: string): string[] {
  const out: string[] = [];
  let start = -1;
  let depth = 0;
  let quote = '';
  const flush = (end: number) => {
    if (start >= 0) out.push(source.slice(start, end));
    start = -1;
  };
  for (let index = 0; index < source.length; index++) {
    const ch = source[index];
    if (ch === '\\') {
      if (start < 0) start = index;
      index++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (start < 0) start = index;
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[') {
      if (start < 0) start = index;
      depth++;
      continue;
    }
    if (ch === ')' || ch === ']') {
      depth--;
      continue;
    }
    if (depth === 0 && ch === '/') {
      flush(index);
      out.push('/');
      continue;
    }
    if (depth === 0 && /\s/.test(ch)) {
      flush(index);
      continue;
    }
    if (start < 0) start = index;
  }
  flush(source.length);
  return out;
}

function splitBackgroundLayers(source: string, keepEmpty = false): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < source.length; index++) {
    const ch = source[index];
    if (ch === '\\') { index++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') { depth++; continue; }
    if (ch === ')' || ch === ']') { depth--; continue; }
    if (ch === ',' && depth === 0) {
      const part = source.slice(start, index).trim();
      if (keepEmpty || part) out.push(part);
      start = index + 1;
    }
  }
  const tail = source.slice(start).trim();
  if (keepEmpty || tail) out.push(tail);
  return out;
}

export function containsBackgroundVarFunction(value: string): boolean {
  return tokenizeCss(value).some(token => token.type === 'function' && token.value.toLowerCase() === 'var');
}

function isImage(value: string): boolean {
  const source = value.trim();
  return source.toLowerCase() === 'none' ||
    /^url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s()][^)]*)\s*\)$/is.test(source) ||
    parseGradient(source) !== null || parseImageSet(source) !== null || parseBorderImageCrossFade(source) !== null;
}

function isColor(value: string): boolean {
  const source = value.trim();
  return /^(?:currentcolor|transparent)$/i.test(source) || parseColor(source) !== null;
}

function isSize(value: string): boolean {
  if (/^(?:auto|cover|contain)$/i.test(value)) return true;
  const parsed = parseLengthValue(value);
  return !!parsed && (parsed.type === 'calc' && ['length', 'percentage', 'length-percentage'].includes(calcDimension(parsed.expr)) || parsed.type === 'length' && parsed.num >= 0 ||
    parsed.type === 'percent' && parsed.num >= 0 || parsed.type === 'number' && parsed.num === 0);
}

function parseLayer(source: string, finalLayer: boolean): {
  image: string; position: string; size: string; repeat: string; attachment: string; origin: string; clip: string; color?: string;
} | null {
  const tokens = splitLayerTokens(source);
  if (!tokens.length) return null;
  let image = 'none';
  let positionTokens: string[] = [];
  let position: string | null = null;
  let sizeTokens: string[] = [];
  let size: string | null = null;
  let repeatTokens: string[] = [];
  let repeat: string | null = null;
  let attachment = 'scroll';
  let attachmentSeen = false;
  const boxes: string[] = [];
  let color: string | undefined;
  let slash = false;
  let imageSeen = false;
  let colorSeen = false;

  for (const token of tokens) {
    if (token === '/') {
      if (slash || positionTokens.length === 0 || position !== null) return null;
      position = positionTokens.join(' ');
      if (!isCssPosition(position, true)) return null;
      positionTokens = [];
      slash = true;
      continue;
    }
    if (slash && size === null && isSize(token)) {
      sizeTokens.push(token);
      if (sizeTokens.length > 2 || sizeTokens.some(item => /^(cover|contain)$/i.test(item)) && sizeTokens.length > 1) return null;
      continue;
    }
    if (slash) {
      if (!sizeTokens.length) return null;
      size = sizeTokens.join(' ');
      slash = false;
    }

    if (isImage(token)) {
      if (imageSeen) return null;
      image = token;
      imageSeen = true;
    } else if (/^(?:repeat-x|repeat-y)$/i.test(token)) {
      if (repeatTokens.length || repeat !== null) return null;
      repeat = token.toLowerCase();
    } else if (repeatWords.has(token.toLowerCase())) {
      if (repeat !== null) return null;
      repeatTokens.push(token.toLowerCase());
      if (repeatTokens.length > 2) return null;
    } else if (attachments.has(token.toLowerCase())) {
      if (attachmentSeen) return null;
      attachment = token.toLowerCase();
      attachmentSeen = true;
    } else if (visualBoxes.has(token.toLowerCase())) {
      boxes.push(token.toLowerCase());
      if (boxes.length > 2) return null;
    } else if (finalLayer && isColor(token)) {
      if (colorSeen) return null;
      color = token;
      colorSeen = true;
    } else {
      const parsed = parseLengthValue(token);
      if (parsed && (parsed.type === 'length' || parsed.type === 'percent' || parsed.type === 'calc') ||
          /^(?:left|right|top|bottom|center)$/i.test(token)) {
        if (position !== null) return null;
        positionTokens.push(token);
        if (positionTokens.length > 4) return null;
      } else return null;
    }
  }
  if (slash) {
    if (!sizeTokens.length) return null;
    size = sizeTokens.join(' ');
  }
  if (position === null) {
    position = positionTokens.join(' ') || '0% 0%';
    if (!isCssPosition(position, true)) return null;
  } else if (positionTokens.length) return null;
  if (sizeTokens.length && !sizeTokens.every(isSize)) return null;
  if (repeatTokens.length) repeat = repeatTokens.join(' ');
  const origin = boxes[0] ?? 'padding-box';
  const clip = boxes[1] ?? boxes[0] ?? 'border-box';
  return { image, position, size: size ?? 'auto', repeat: repeat ?? 'repeat', attachment, origin, clip, color };
}

/** Parse and atomically expand the currently supported background shorthand grammar. */
export function expandBackgroundShorthand(raw: string): BackgroundExpansion | null {
  const source = raw.trim();
  if (!source || !balanced(source)) return null;
  if (cssWide.test(source)) {
    const value = source.toLowerCase();
    return [['background-color', value], ['background-image', value], ['background-position', value],
      ['background-size', value], ['background-repeat', value], ['background-attachment', value],
      ['background-origin', value], ['background-clip', value]];
  }
  const layers = splitBackgroundLayers(source, true);
  if (!layers.length || layers.some(layer => !layer)) return null;
  const parsed = layers.map((layer, index) => parseLayer(layer, index === layers.length - 1));
  if (parsed.some(layer => layer === null)) return null;
  const values = parsed as NonNullable<(typeof parsed)[number]>[];
  return [
    ['background-color', values.at(-1)?.color ?? 'rgba(0, 0, 0, 0)'],
    ['background-image', values.map(layer => layer.image).join(', ')],
    ['background-position', values.map(layer => layer.position).join(', ')],
    ['background-size', values.map(layer => layer.size).join(', ')],
    ['background-repeat', values.map(layer => layer.repeat).join(', ')],
    ['background-attachment', values.map(layer => layer.attachment).join(', ')],
    ['background-origin', values.map(layer => layer.origin).join(', ')],
    ['background-clip', values.map(layer => layer.clip).join(', ')],
  ];
}

export function acceptsBackgroundValue(property: string, raw: string): boolean {
  const value = raw.trim();
  if (!value || !balanced(value)) return false;
  if (cssWide.test(value)) return true;
  if (containsBackgroundVarFunction(value)) return isValidVarSubstitutionSyntax(value);
  if (property === 'background') return expandBackgroundShorthand(value) !== null;
  const entries = splitBackgroundLayers(value, true);
  if (!entries.length || entries.some(entry => !entry)) return false;
  switch (property) {
    case 'background-color': return entries.length === 1 && isColor(entries[0]);
    case 'background-image': return entries.every(isImage);
    case 'background-position': return entries.every(entry => isCssPosition(entry, true));
    case 'background-size': return entries.every(entry => {
      const tokens = splitWhitespaceTopLevel(entry);
      return tokens.length >= 1 && tokens.length <= 2 && tokens.every(isSize) &&
        !(tokens.some(token => /^(cover|contain)$/i.test(token)) && tokens.length > 1);
    });
    case 'background-repeat': return entries.every(entry => {
      const tokens = splitWhitespaceTopLevel(entry);
      return tokens.length >= 1 && tokens.length <= 2 && tokens.every(token => repeatWords.has(token.toLowerCase())) ||
        /^(repeat-x|repeat-y)$/i.test(entry);
    });
    case 'background-attachment': return entries.every(entry => attachments.has(entry.toLowerCase()));
    case 'background-origin': return entries.every(entry => visualBoxes.has(entry.toLowerCase()));
    case 'background-clip': return entries.every(entry => visualBoxes.has(entry.toLowerCase()) || entry.toLowerCase() === 'text');
    default: return false;
  }
}

export function serializeBackgroundShorthand(values: Record<BackgroundLonghand, string>): string | null {
  if (Object.values(values).some(value => !value || cssWide.test(value) || containsBackgroundVarFunction(value))) return null;
  const listProperties: Array<Exclude<BackgroundLonghand, 'background-color'>> = ['background-image', 'background-position', 'background-size', 'background-repeat',
    'background-attachment', 'background-origin', 'background-clip'];
  const lists = Object.fromEntries(listProperties.map(property => [property, splitBackgroundLayers(values[property], true)])) as
    Record<Exclude<BackgroundLonghand, 'background-color'>, string[]>;
  const count = lists['background-image'].length;
  if (!count || listProperties.some(property => lists[property].length !== count || lists[property].some(value => !value))) return null;
  const layers: string[] = [];
  for (let index = 0; index < count; index++) {
    const image = lists['background-image'][index];
    const position = lists['background-position'][index];
    const size = lists['background-size'][index];
    const repeat = lists['background-repeat'][index];
    const attachment = lists['background-attachment'][index];
    const origin = lists['background-origin'][index];
    const clip = lists['background-clip'][index];
    const parts: string[] = [];
    if (count > 1 || image !== 'none') parts.push(image);
    if (position !== '0% 0%' || size !== 'auto') parts.push(position);
    if (size !== 'auto') parts.push('/', size);
    if (repeat !== 'repeat') parts.push(repeat);
    if (attachment !== 'scroll') parts.push(attachment);
    if (origin !== 'padding-box' || clip !== 'border-box') {
      parts.push(origin);
      if (clip !== origin) parts.push(clip);
    }
    layers.push(parts.join(' ').trim() || 'none');
  }
  const color = values['background-color'];
  if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') layers[layers.length - 1] += ` ${color}`;
  return layers.join(', ');
}
