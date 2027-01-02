import { acceptsSizingValue, parseLengthValue, splitWhitespaceTopLevel } from './values';

const overflowValues = new Set(['visible', 'hidden', 'clip', 'scroll', 'auto']);
const directionValues = new Set(['row', 'row-reverse', 'column', 'column-reverse']);
const wrapValues = new Set(['nowrap', 'wrap', 'wrap-reverse']);
const numberValue = /^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const cssWide = /^(inherit|initial|unset|revert|revert-layer)$/i;
const layoutLonghandNames = new Set(['overflow-x','overflow-y','flex-grow','flex-shrink','flex-basis',
  'flex-direction','flex-wrap','column-width','column-count','column-height','column-wrap']);

function acceptsColumnWidth(value: string): boolean {
  if (value === 'auto') return true;
  const length = parseLengthValue(value);
  return !!length && (length.type === 'calc' || length.type === 'length' && length.num > 0);
}

function acceptsColumnHeight(value: string): boolean {
  if (value === 'auto') return true;
  const length = parseLengthValue(value);
  return !!length && !value.includes('%') && (length.type === 'calc' ||
    length.type === 'length' && length.num >= 0 || length.type === 'number' && length.num === 0);
}

export type LayoutShorthand = 'overflow' | 'flex' | 'flex-flow' | 'columns';

export function layoutShorthandLonghands(property: string): string[] | null {
  switch (property) {
    case 'overflow': return ['overflow-x', 'overflow-y'];
    case 'flex': return ['flex-grow', 'flex-shrink', 'flex-basis'];
    case 'flex-flow': return ['flex-direction', 'flex-wrap'];
    case 'columns': return ['column-width', 'column-count', 'column-height', 'column-wrap'];
    default: return null;
  }
}

export function isLayoutDeclarationProperty(property: string): boolean {
  return layoutShorthandLonghands(property) !== null || layoutLonghandNames.has(property);
}

export function expandLayoutShorthand(property: string, source: string): Array<[string, string]> | null {
  const raw = source.trim();
  const value = raw.toLowerCase();
  const wide = value.match(cssWide)?.[1]?.toLowerCase();
  const longhands = layoutShorthandLonghands(property);
  if (!longhands) return null;
  if (wide) return longhands.map((name): [string, string] => [name, wide]);
  if (property === 'overflow') {
    const parts = splitWhitespaceTopLevel(value);
    if (parts.length < 1 || parts.length > 2 || !parts.every(part => overflowValues.has(part))) return null;
    return [['overflow-x', parts[0]], ['overflow-y', parts[1] ?? parts[0]]];
  }
  if (property === 'flex-flow') {
    const tokens = splitWhitespaceTopLevel(value);
    if (!tokens.length || tokens.length > 2) return null;
    let direction: string | undefined, wrap: string | undefined;
    for (const token of tokens) {
      if (directionValues.has(token) && direction === undefined) direction = token;
      else if (wrapValues.has(token) && wrap === undefined) wrap = token;
      else return null;
    }
    return [['flex-direction', direction ?? 'row'], ['flex-wrap', wrap ?? 'nowrap']];
  }
  if (property === 'columns') {
    const tokens = splitWhitespaceTopLevel(value);
    if (tokens.length < 1 || tokens.length > 2) return null;
    let count = 'auto', width = 'auto';
    if (!(tokens.length === 1 && tokens[0] === 'auto')) {
      for (const token of tokens) {
        if (token === 'auto') continue;
        if (/^[1-9]\d*$/.test(token)) {
          if (count !== 'auto') return null;
          count = token;
        } else if (acceptsColumnWidth(token)) {
          if (width !== 'auto') return null;
          width = token;
        } else return null;
      }
    }
    return [['column-width', width], ['column-count', count], ['column-height', 'auto'], ['column-wrap', 'auto']];
  }

  if (value === 'none') return [['flex-grow', '0'], ['flex-shrink', '0'], ['flex-basis', 'auto']];
  if (value === 'auto') return [['flex-grow', '1'], ['flex-shrink', '1'], ['flex-basis', 'auto']];
  const tokens = splitWhitespaceTopLevel(value);
  if (!tokens.length || tokens.length > 3) return null;
  let grow: string | undefined, shrink: string | undefined, basis: string | undefined;
  for (const token of tokens) {
    if (numberValue.test(token)) {
      if (grow === undefined) grow = token;
      else if (shrink === undefined) shrink = token;
      else return null;
    } else if (basis === undefined && (token === 'content' || acceptsSizingValue('flex-basis', token))) basis = token;
    else return null;
  }
  if (grow === undefined && shrink !== undefined) return null;
  if (grow === undefined && basis === undefined) return null;
  const resolvedGrow = grow ?? '1';
  const resolvedShrink = shrink ?? '1';
  const resolvedBasis = basis ?? '0px';
  if (!Number.isFinite(Number(resolvedGrow)) || Number(resolvedGrow) < 0 ||
      !Number.isFinite(Number(resolvedShrink)) || Number(resolvedShrink) < 0) return null;
  return [['flex-grow', resolvedGrow], ['flex-shrink', resolvedShrink], ['flex-basis', resolvedBasis]];
}

export function acceptsLayoutShorthand(property: string, source: string): boolean {
  return expandLayoutShorthand(property, source) !== null;
}

export function acceptsLayoutDeclaration(property: string, source: string): boolean {
  const value = source.trim().toLowerCase();
  if (/^(inherit|initial|unset|revert|revert-layer)$/.test(value)) return true;
  if (property === 'overflow-x' || property === 'overflow-y') return overflowValues.has(value);
  if (property === 'flex-grow' || property === 'flex-shrink') {
    return numberValue.test(value) && Number.isFinite(Number(value)) && Number(value) >= 0;
  }
  if (property === 'flex-basis') return value === 'content' || acceptsSizingValue(property, value);
  if (property === 'flex-direction') return directionValues.has(value);
  if (property === 'flex-wrap') return wrapValues.has(value);
  if (property === 'column-count') return value === 'auto' || /^[1-9]\d*$/.test(value);
  if (property === 'column-width') return acceptsColumnWidth(value);
  if (property === 'column-height') return acceptsColumnHeight(value);
  if (property === 'column-wrap') return /^(auto|nowrap|wrap)$/.test(value);
  return false;
}

export function serializeLayoutShorthand(
  property: string,
  get: (longhand: string) => string | undefined,
): string | undefined {
  const longhands = layoutShorthandLonghands(property);
  if (!longhands) return undefined;
  const values = longhands.map(get);
  if (values.some(value => value === undefined)) return undefined;
  const raw = values as string[];
  const priorities = raw.map(value => /!\s*important\s*$/i.test(value));
  if (priorities.some(value => value !== priorities[0])) return undefined;
  const clean = raw.map(value => value.replace(/\s*!\s*important\s*$/i, '').trim());
  const wide = clean[0].toLowerCase();
  if (cssWide.test(wide)) return clean.every(value => value.toLowerCase() === wide) ? clean[0] : undefined;
  let serialized: string;
  if (property === 'overflow') serialized = clean[0] === clean[1] ? clean[0] : `${clean[0]} ${clean[1]}`;
  else if (property === 'flex') serialized = clean.join(' ');
  else if (property === 'flex-flow') serialized = `${clean[0]} ${clean[1]}`;
  else {
    if (clean[2] !== 'auto' || clean[3] !== 'auto') return undefined;
    serialized = clean[0] === 'auto' ? clean[1]
      : clean[1] === 'auto' ? clean[0] : `${clean[0]} ${clean[1]}`;
  }
  return serialized + (priorities[0] ? ' !important' : '');
}
