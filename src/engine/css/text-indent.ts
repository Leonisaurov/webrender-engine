import { calcDimension, parseLengthValue, splitWhitespaceTopLevel } from './values';

export interface ParsedTextIndent {
  length: string;
  hanging: boolean;
  eachLine: boolean;
}

function isLengthPercentage(value: string): boolean {
  const parsed = parseLengthValue(value);
  if (!parsed) return false;
  if (parsed.type === 'length' || parsed.type === 'percent') return true;
  if (parsed.type === 'number') return parsed.num === 0;
  return parsed.type === 'calc' &&
    ['length', 'percentage', 'length-percentage'].includes(calcDimension(parsed.expr));
}

/** Parse the existing length-percentage and flag grammar without losing token boundaries. */
export function parseTextIndentValue(source: string): ParsedTextIndent | null {
  const tokens = splitWhitespaceTopLevel(source.trim());
  if (!tokens.length) return null;
  let length: string | null = null;
  let hanging = false;
  let eachLine = false;
  for (const token of tokens) {
    const keyword = token.toLowerCase();
    if (keyword === 'hanging') {
      if (hanging) return null;
      hanging = true;
      continue;
    }
    if (keyword === 'each-line') {
      if (eachLine) return null;
      eachLine = true;
      continue;
    }
    if (length !== null || !isLengthPercentage(token)) return null;
    length = token;
  }
  return length === null ? null : { length, hanging, eachLine };
}

export function serializeTextIndentValue(value: ParsedTextIndent, length = value.length): string {
  const output = [length];
  if (value.hanging) output.push('hanging');
  if (value.eachLine) output.push('each-line');
  return output.join(' ');
}

/** Canonical specified-value serialization for a concrete text-indent value. */
export function canonicalTextIndentValue(source: string): string | null {
  const value = parseTextIndentValue(source);
  if (!value) return null;
  const length = parseLengthValue(value.length);
  const serializedLength = length?.type === 'number' && length.num === 0 ? '0px' : value.length;
  return serializeTextIndentValue(value, serializedLength);
}

export function acceptsTextIndentValue(source: string): boolean {
  return parseTextIndentValue(source) !== null;
}
