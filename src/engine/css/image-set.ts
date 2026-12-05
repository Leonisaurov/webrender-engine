import { GradientImage, parseGradient, splitTopLevel, splitWhitespaceTopLevel } from './values';

export type ImageSetCandidate =
  | { kind: 'url'; source: string; url: string; resolution: number; type?: string }
  | { kind: 'gradient'; source: string; gradient: GradientImage; resolution: number; type?: string };

function parseUrl(source: string): string | null {
  const match = source.trim().match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s()][^)]*))\s*\)$/i);
  if (!match) return null;
  return decodeCssEscapes(match[1] ?? match[2] ?? match[3] ?? '').trim();
}

function decodeCssEscapes(value: string): string {
  return value.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([^\r\n\f])/g, (_match, hex: string | undefined, escaped: string | undefined) => {
    if (hex) {
      let codePoint = Number.parseInt(hex, 16);
      if (!codePoint || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) codePoint = 0xfffd;
      return String.fromCodePoint(codePoint);
    }
    return escaped ?? '';
  });
}

function parseStringUrl(source: string): string | null {
  const value = source.trim();
  const match = value.match(/^"((?:[^"\\\r\n\f]|\\(?:[0-9a-fA-F]{1,6}\s?|[^\r\n\f]))*)"$|^'((?:[^'\\\r\n\f]|\\(?:[0-9a-fA-F]{1,6}\s?|[^\r\n\f]))*)'$/);
  if (!match) return null;
  return decodeCssEscapes(match[1] ?? match[2] ?? '');
}

function parseResolution(value: string): number | null {
  const match = value.match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+))(x|dppx|dpi|dpcm)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!(amount > 0 && Number.isFinite(amount))) return null;
  switch (match[2].toLowerCase()) {
    case 'x': case 'dppx': return amount;
    case 'dpi': return amount / 96;
    case 'dpcm': return amount * 2.54 / 96;
    default: return null;
  }
}

/** Parses URL and gradient image sources in image-set(). */
export function parseImageSet(source: string): ImageSetCandidate[] | null {
  const match = source.trim().match(/^(?:-webkit-)?image-set\(([\s\S]*)\)$/i);
  if (!match) return null;
  const options = splitTopLevel(match[1], ',');
  if (!options.length) return null;
  const candidates: ImageSetCandidate[] = [];
  for (const option of options) {
    const tokens = splitWhitespaceTopLevel(option.trim());
    if (!tokens.length) return null;
    const url = parseUrl(tokens[0]) ?? parseStringUrl(tokens[0]);
    const gradient = url === null ? parseGradient(tokens[0]) : null;
    if (url === null && !gradient) return null;
    let resolution = 1, sawResolution = false, type: string | undefined;
    for (const token of tokens.slice(1)) {
      const density = parseResolution(token);
      if (density !== null && !sawResolution) {
        resolution = density;
        sawResolution = true;
        continue;
      }
      const typeMatch = token.match(/^type\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*\)$/i);
      if (typeMatch && type === undefined) {
        type = (typeMatch[1] ?? typeMatch[2] ?? '').replace(/\\(.)/g, '$1').trim().toLowerCase();
        continue;
      }
      return null;
    }
    candidates.push(url !== null
      ? { kind: 'url', source: tokens[0], url, resolution, type }
      : { kind: 'gradient', source: tokens[0], gradient: gradient!, resolution, type });
  }
  return candidates;
}

const supportedImageTypes = new Set([
  'image/avif', 'image/bmp', 'image/gif', 'image/jpeg', 'image/png', 'image/svg+xml',
  'image/vnd.microsoft.icon', 'image/webp', 'image/x-icon',
]);

function orderedByDensity<T extends { resolution: number; type?: string }>(candidates: T[], devicePixelRatio: number): T[] {
  const usable = candidates.filter(candidate => !candidate.type || supportedImageTypes.has(candidate.type));
  if (!usable.length) return [];
  const target = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const above = usable.filter(candidate => candidate.resolution >= target)
    .sort((a, b) => a.resolution - b.resolution);
  const below = usable.filter(candidate => candidate.resolution < target)
    .sort((a, b) => b.resolution - a.resolution);
  return [...above, ...below];
}

export function orderImageSetImages(
  candidates: ImageSetCandidate[], devicePixelRatio: number,
): ImageSetCandidate[] {
  return orderedByDensity(candidates, devicePixelRatio);
}
