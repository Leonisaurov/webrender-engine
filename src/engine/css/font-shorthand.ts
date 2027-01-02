import { calcDimension, parseLengthValue, splitTopLevel, splitWhitespaceTopLevel } from './values';

export interface ParsedFontShorthand {
  style: string;
  weight: string;
  stretch: string;
  variantCaps: string;
  size: string;
  lineHeight: string;
  family: string;
}

const styles = new Set(['normal', 'italic', 'oblique']);
const weights = new Set(['normal', 'bold', 'bolder', 'lighter', '100', '200', '300', '400', '500', '600', '700', '800', '900']);
const stretches = new Set(['ultra-condensed', 'extra-condensed', 'condensed', 'semi-condensed', 'normal', 'semi-expanded', 'expanded', 'extra-expanded', 'ultra-expanded']);
const caps = new Set(['normal', 'small-caps']);
const fontSizeKeywords = new Set(['xx-small', 'x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large', 'smaller', 'larger']);

function validFontSize(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (fontSizeKeywords.has(normalized)) return true;
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return Number(normalized) === 0;
  const parsed = parseLengthValue(normalized);
  if (!parsed) return false;
  if (parsed.type === 'length' || parsed.type === 'percent') return parsed.num >= 0;
  if (parsed.type === 'number') return parsed.num === 0;
  return parsed.type === 'calc' && ['length', 'percentage', 'length-percentage'].includes(calcDimension(parsed.expr));
}

function validFamily(source: string): boolean {
  const families = splitTopLevel(source, ',');
  if (!families.length) return false;
  return families.every(raw => {
    const family = raw.trim();
    if (!family) return false;
    if (family[0] === '"' || family[0] === "'") {
      const quote = family[0];
      let escaped = false;
      for (let index = 1; index < family.length; index++) {
        const char = family[index];
        if (escaped) { escaped = false; continue; }
        if (char === '\\') { escaped = true; continue; }
        if (char === quote) return index === family.length - 1;
      }
      return false;
    }
    return splitWhitespaceTopLevel(family).every(token =>
      /^(?:[-_a-zA-Z]|\\[\s\S])(?:[-_a-zA-Z0-9]|\\[\s\S])*$/u.test(token));
  });
}

function validLineHeight(value: string): boolean {
  if (value.toLowerCase() === 'normal') return true;
  const parsed = parseLengthValue(value);
  if (!parsed) return false;
  if (parsed.type === 'length' || parsed.type === 'percent' || parsed.type === 'number') return parsed.num >= 0;
  return parsed.type === 'calc' && ['number', 'length', 'percentage', 'length-percentage'].includes(calcDimension(parsed.expr));
}

function splitSizeAndLineHeight(token: string): [string, string] | null {
  const pieces = splitTopLevel(token, '/', true);
  if (pieces.length > 2) return null;
  const size = pieces[0].trim();
  if (!size || !validFontSize(size)) return null;
  if (pieces.length === 1) return [size, 'normal'];
  const lineHeight = pieces[1].trim();
  return lineHeight && validLineHeight(lineHeight) ? [size, lineHeight] : null;
}

export function parseFontShorthand(value: string): ParsedFontShorthand | null {
  const tokens = splitWhitespaceTopLevel(value.trim());
  if (!tokens.length) return null;

  let style: string | null = null;
  let weight: string | null = null;
  let stretch: string | null = null;
  let variantCaps: string | null = null;
  let size: string | null = null;
  let lineHeight = 'normal';
  let familyStart = -1;

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const lower = token.toLowerCase();
    const sizeParts = splitTopLevel(token, '/', true);
    const maybeSize = sizeParts.length <= 2 && validFontSize(sizeParts[0]?.trim() ?? '');
    if (maybeSize) {
      if (sizeParts.length === 2 && !sizeParts[1].trim()) {
        const separateLineHeight = tokens[index + 1];
        if (!separateLineHeight || !validLineHeight(separateLineHeight)) return null;
        size = sizeParts[0].trim();
        lineHeight = separateLineHeight;
        familyStart = index + 2;
      } else {
        const parsed = splitSizeAndLineHeight(token);
        if (!parsed) return null;
        [size, lineHeight] = parsed;
        familyStart = index + 1;
      }
      if (sizeParts.length === 1 && tokens[index + 1]?.startsWith('/')) {
        const slashToken = tokens[index + 1];
        const inlineLineHeight = slashToken.slice(1);
        if (inlineLineHeight) {
          if (!validLineHeight(inlineLineHeight)) return null;
          lineHeight = inlineLineHeight;
          familyStart = index + 2;
        } else {
          const separateLineHeight = tokens[index + 2];
          if (!separateLineHeight || !validLineHeight(separateLineHeight)) return null;
          lineHeight = separateLineHeight;
          familyStart = index + 3;
        }
      }
      break;
    }
    if (token === '/') return null;

    if (styles.has(lower) && lower !== 'normal') {
      if (style !== null && style !== 'normal') return null;
      style = lower;
    } else if (weights.has(lower) && lower !== 'normal') {
      if (weight !== null && weight !== 'normal') return null;
      weight = lower === 'bold' ? '700' : lower;
    } else if (stretches.has(lower) && lower !== 'normal') {
      if (stretch !== null && stretch !== 'normal') return null;
      stretch = lower;
    } else if (/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(lower)) {
      if (stretch !== null && stretch !== 'normal') return null;
      const amount = Number.parseFloat(lower);
      if (amount < 50 || amount > 200) return null;
      stretch = lower;
    } else if (caps.has(lower) && lower !== 'normal') {
      if (variantCaps !== null && variantCaps !== 'normal') return null;
      variantCaps = lower;
    } else if (lower === 'normal') {
      if (style === null) style = 'normal';
      else if (weight === null) weight = 'normal';
      else if (stretch === null) stretch = 'normal';
      else if (variantCaps === null) variantCaps = 'normal';
      else return null;
    } else {
      return null;
    }
  }

  if (familyStart < 0 || size === null) return null;
  const family = tokens.slice(familyStart).join(' ');
  if (!validFamily(family)) return null;
  return {
    style: style ?? 'normal',
    weight: weight === null || weight === 'normal' ? '400' : weight,
    stretch: stretch ?? 'normal',
    variantCaps: variantCaps ?? 'normal',
    size,
    lineHeight,
    family,
  };
}

export function acceptsFontShorthand(value: string): boolean {
  return parseFontShorthand(value) !== null;
}
