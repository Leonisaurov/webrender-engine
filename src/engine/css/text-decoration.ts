import { calcDimension, parseColor, parseLengthValue, splitWhitespaceTopLevel } from './values';

export interface ParsedTextDecoration {
  line: string;
  style: string;
  color: string;
  thickness: string;
}

const lineKeywords = new Set(['underline', 'overline', 'line-through']);
const styleKeywords = new Set(['solid', 'double', 'dotted', 'dashed', 'wavy']);

export function acceptsTextDecorationThickness(value: string): boolean {
  if (/^(auto|from-font)$/i.test(value)) return true;
  const parsed = parseLengthValue(value);
  if (!parsed || parsed.type === 'keyword') return false;
  if (parsed.type === 'number') return parsed.num === 0;
  if (parsed.type === 'length' || parsed.type === 'percent') return true;
  const dimension = calcDimension(parsed.expr);
  return dimension === 'length' || dimension === 'percentage' || dimension === 'length-percentage';
}

export function acceptsTextDecorationColor(value: string): boolean {
  return value.toLowerCase() === 'currentcolor' || parseColor(value) !== null;
}

/** Parse the supported text-decoration shorthand components without losing token boundaries. */
export function parseTextDecorationShorthand(source: string): ParsedTextDecoration | null {
  const tokens = splitWhitespaceTopLevel(source.trim());
  if (!tokens.length) return null;
  const lines: string[] = [];
  let hasNone = false;
  let style = 'solid';
  let color = 'currentColor';
  let thickness = 'auto';
  let seenStyle = false;
  let seenColor = false;
  let seenThickness = false;

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === 'none' || lineKeywords.has(lower)) {
      if (lower === 'none') {
        if (hasNone || lines.length) return null;
        hasNone = true;
      } else {
        if (hasNone || lines.includes(lower)) return null;
        lines.push(lower);
      }
      continue;
    }
    if (styleKeywords.has(lower)) {
      if (seenStyle) return null;
      seenStyle = true;
      style = lower;
      continue;
    }
    if (acceptsTextDecorationThickness(token)) {
      if (seenThickness) return null;
      seenThickness = true;
      thickness = token;
      continue;
    }
    if (acceptsTextDecorationColor(token)) {
      if (seenColor) return null;
      seenColor = true;
      color = token;
      continue;
    }
    return null;
  }

  return { line: hasNone || !lines.length ? 'none' : lines.join(' '), style, color, thickness };
}

export function acceptsTextDecorationShorthand(source: string): boolean {
  return parseTextDecorationShorthand(source) !== null;
}

export function acceptsTextDecorationLine(source: string): boolean {
  const tokens = splitWhitespaceTopLevel(source.trim());
  if (tokens.length === 1 && tokens[0].toLowerCase() === 'none') return true;
  return tokens.length > 0 && new Set(tokens).size === tokens.length &&
    tokens.every(token => lineKeywords.has(token.toLowerCase()));
}

export function acceptsTextDecorationStyle(source: string): boolean {
  return styleKeywords.has(source.trim().toLowerCase());
}

export function serializeTextDecoration(line: string, style: string, color: string, thickness: string, currentColor: string): string {
  const values = [line || 'none'];
  if (thickness !== 'auto') values.push(thickness);
  if (style !== 'solid') values.push(style);
  if (color !== currentColor) values.push(color);
  return values.join(' ');
}
