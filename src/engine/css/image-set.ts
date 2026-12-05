import { splitTopLevel, splitWhitespaceTopLevel } from './values';

export interface UrlImageSetCandidate {
  url: string;
  resolution: number;
  type?: string;
}

function parseUrl(source: string): string | null {
  const match = source.trim().match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s()][^)]*))\s*\)$/i);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\(.)/g, '$1').trim();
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

/** Parses the URL candidate subset used by image-set() CSS image sources. */
export function parseUrlImageSet(source: string): UrlImageSetCandidate[] | null {
  const match = source.trim().match(/^(?:-webkit-)?image-set\(([\s\S]*)\)$/i);
  if (!match) return null;
  const options = splitTopLevel(match[1], ',');
  if (!options.length) return null;
  const candidates: UrlImageSetCandidate[] = [];
  for (const option of options) {
    const tokens = splitWhitespaceTopLevel(option.trim());
    if (!tokens.length) return null;
    const url = parseUrl(tokens[0]);
    if (url === null) return null;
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
    candidates.push({ url, resolution, type });
  }
  return candidates;
}

const supportedImageTypes = new Set([
  'image/avif', 'image/bmp', 'image/gif', 'image/jpeg', 'image/png', 'image/svg+xml',
  'image/vnd.microsoft.icon', 'image/webp', 'image/x-icon',
]);

/** Best CSS density first, with lower-resolution candidates as load fallbacks. */
export function orderImageSetCandidates(
  candidates: UrlImageSetCandidate[], devicePixelRatio: number,
): UrlImageSetCandidate[] {
  const usable = candidates.filter(candidate => !candidate.type || supportedImageTypes.has(candidate.type));
  if (!usable.length) return [];
  const target = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const above = usable.filter(candidate => candidate.resolution >= target)
    .sort((a, b) => a.resolution - b.resolution);
  const below = usable.filter(candidate => candidate.resolution < target)
    .sort((a, b) => b.resolution - a.resolution);
  return [...above, ...below];
}
