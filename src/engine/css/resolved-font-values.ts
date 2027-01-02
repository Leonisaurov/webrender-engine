import { calcDimension, parseLengthValue, resolveLength } from './values';

/** CSSOM resolved values for the supported font property subset. */
interface FontValueStyle {
  get(property: string): string;
  /** Used line-height in CSS pixels, with null representing `normal`. */
  readonly lineHeight: number | null;
}

const FONT_STRETCH_PERCENT: Record<string, number> = {
  'ultra-condensed': 50,
  'extra-condensed': 62.5,
  condensed: 75,
  'semi-condensed': 87.5,
  normal: 100,
  'semi-expanded': 112.5,
  expanded: 125,
  'extra-expanded': 150,
  'ultra-expanded': 200,
};

/** Resolve the supported font-stretch grammar to its computed percentage. */
export function computedFontStretchValue(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  const keyword = FONT_STRETCH_PERCENT[normalized];
  if (keyword !== undefined) return `${keyword}%`;
  const parsed = parseLengthValue(normalized);
  if (parsed?.type === 'percent') return parsed.num < 0 ? null : `${parsed.num}%`;
  if (parsed?.type !== 'calc' || calcDimension(parsed.expr) !== 'percentage') return null;
  const percentage = resolveLength(parsed, {
    fontSize: 16, rootFontSize: 16, viewportW: 0, viewportH: 0, containerW: 100,
  }, 'x');
  return percentage === null || !Number.isFinite(percentage)
    ? null
    : `${Math.max(0, percentage)}%`;
}

export function acceptsFontStretchValue(value: string): boolean {
  return computedFontStretchValue(value) !== null;
}

/**
 * CSSOM serializes the computed font stretch as a percentage. For line-height,
 * CSSOM exposes `normal` or the used value; the ComputedStyle getter retains
 * the unitless multiplier for inheritance and resolves its used length here.
 */
export function resolvedFontCssomValue(style: FontValueStyle, property: string): string | null {
  const name = property.trim().toLowerCase();
  if (name === 'font-stretch') {
    const value = style.get(name);
    return computedFontStretchValue(value) ?? value;
  }
  if (name === 'line-height') {
    const used = style.lineHeight;
    return used === null || !Number.isFinite(used) ? 'normal' : `${Object.is(used, -0) ? 0 : used}px`;
  }
  return null;
}
