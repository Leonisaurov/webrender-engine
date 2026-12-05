import { parseUrlImageSet, UrlImageSetCandidate } from './image-set';
import { GradientImage, parseGradient, splitTopLevel, splitWhitespaceTopLevel } from './values';

export type BorderImageComponent =
  | { kind: 'url'; url: string }
  | { kind: 'gradient'; gradient: GradientImage }
  | { kind: 'image-set'; candidates: UrlImageSetCandidate[] };

export interface CrossFadeInput {
  image: BorderImageComponent;
  weight: number;
}

function parseUrl(source: string): string | null {
  const match = source.trim().match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s()][^)]*))\s*\)$/i);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\(.)/g, '$1').trim();
}

export function parseBorderImageComponent(source: string): BorderImageComponent | null {
  const value = source.trim();
  const url = parseUrl(value);
  if (url !== null) return { kind: 'url', url };
  const candidates = parseUrlImageSet(value);
  if (candidates) return { kind: 'image-set', candidates };
  const gradient = parseGradient(value);
  return gradient ? { kind: 'gradient', gradient } : null;
}

function parsePercentage(source: string): number | null {
  const match = source.trim().match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+))%$/);
  if (!match) return null;
  const value = Number(match[1]) / 100;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Parses standard cross-fade() and the legacy -webkit-cross-fade() form. */
export function parseBorderImageCrossFade(source: string): CrossFadeInput[] | null {
  const match = source.trim().match(/^(-webkit-)?cross-fade\(([\s\S]*)\)$/i);
  if (!match) return null;
  const legacy = !!match[1];
  const options = splitTopLevel(match[2], ',');
  if (options.length < 2) return null;

  if (legacy || options.length === 3 && parsePercentage(options[2]) !== null) {
    if (options.length !== 3) return null;
    const first = parseBorderImageComponent(options[0]);
    const second = parseBorderImageComponent(options[1]);
    const secondWeight = parsePercentage(options[2]);
    if (!first || !second || secondWeight === null) return null;
    const clampedSecondWeight = Math.min(1, secondWeight);
    return [{ image: first, weight: 1 - clampedSecondWeight }, { image: second, weight: clampedSecondWeight }];
  }

  const inputs: Array<{ image: BorderImageComponent; weight: number | null }> = [];
  for (const option of options) {
    const tokens = splitWhitespaceTopLevel(option.trim());
    if (!tokens.length || tokens.length > 2) return null;
    const image = parseBorderImageComponent(tokens[0]);
    const weight = tokens.length === 2 ? parsePercentage(tokens[1]) : null;
    if (!image || tokens.length === 2 && weight === null) return null;
    inputs.push({ image, weight });
  }

  const specifiedTotal = inputs.reduce((sum, input) => sum + (input.weight ?? 0), 0);
  const unspecifiedCount = inputs.filter(input => input.weight === null).length;
  const implicitWeight = unspecifiedCount ? Math.max(0, 1 - specifiedTotal) / unspecifiedCount : 0;
  let weights = inputs.map(input => input.weight ?? implicitWeight);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total > 1) weights = weights.map(weight => weight / total);
  return inputs.map((input, index) => ({ image: input.image, weight: weights[index] }));
}
