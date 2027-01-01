import type { FontMetrics, FontStyle, TextBackend } from '../../src/engine/text/metrics';

type NativeTextMeasure = (requestJson: string) => string;

interface NativeTextMetrics {
  ascent: number;
  descent: number;
  lineHeight: number;
  xHeight: number;
  tabularDigitAdvance: number;
  digitWidths: number[];
}

type NativeMeasurement = { kind: 'font' } & NativeTextMetrics | { kind: 'measure'; width: number };

interface AndroidTextBackendLimits {
  /** Exposed for deterministic boundary tests; production uses the fixed default. */
  maxNativeCalls?: number;
  /** Diagnostic-only cumulative counters; no text/request content retained. */
  profile?: Record<string,number>;
}

const MAX_NATIVE_CALLS = 16_384;
const MAX_CACHE_ENTRIES = 2_048;
const MAX_CACHE_KEY_CHARS = 256 * 1024;
const MAX_TEXT_CHARS = 4_096;
const MAX_REQUEST_UTF8_BYTES = 16 * 1024;

function validSize(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 512;
}

function fallbackWidth(text: string, style: FontStyle): number {
  const size = validSize(style.size) ? style.size : 16;
  const widthOf = (character: string) => {
    if (/\s/.test(character)) return size * 0.29;
    if (/[ilI.,'`!:;|]/.test(character)) return size * 0.29;
    if (/[MW@#%&]/.test(character)) return size * 0.86;
    if (/[\u2e80-\u9fff\uf900-\ufaff]/.test(character)) return size;
    return size * (style.weight >= 600 ? 0.59 : 0.54);
  };
  const characters = Array.from(text);
  const glyphWidth = characters.reduce((sum, character) => sum + widthOf(character), 0);
  return glyphWidth + Math.max(0, characters.length - 1) * (style.letterSpacing ?? 0);
}

function styleRequest(style: FontStyle, kind: 'font' | 'measure', text = ''): string {
  return JSON.stringify({
    kind,
    text,
    family: style.family,
    size: style.size,
    weight: style.weight,
    style: style.style,
    letterSpacing: kind === 'font' ? 0 : style.letterSpacing ?? 0,
    fontStretch: style.fontStretch ?? 'normal',
    tabular: kind === 'measure' && (style.fontVariantNumeric?.includes('tabular-nums') ?? false),
  });
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length &&
        value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

function isMeasurement(value: unknown, kind: 'font' | 'measure'): value is NativeMeasurement {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  if (kind === 'measure') {
    return Number.isFinite(result.width) && (result.width as number) >= 0;
  }
  const metrics = result as unknown as NativeTextMetrics;
  return [metrics.ascent, metrics.descent, metrics.lineHeight,
    metrics.xHeight, metrics.tabularDigitAdvance].every(Number.isFinite) &&
    metrics.ascent >= 0 && metrics.descent >= 0 && metrics.lineHeight >= 0 &&
    metrics.xHeight >= 0 && metrics.tabularDigitAdvance >= 0 &&
    Array.isArray(metrics.digitWidths) && metrics.digitWidths.length === 10 &&
    metrics.digitWidths.every(value => Number.isFinite(value) && value >= 0);
}

/**
 * Creates the Android adapter used by one RenderEngine. The Java measurement
 * call is synchronous on the QuickJS owner thread and has bounded JSON traffic;
 * malformed, oversized, unavailable, or saturated replies use the legacy estimate.
 */
export function createAndroidTextBackend(
  nativeMeasure?: NativeTextMeasure,
  limits: AndroidTextBackendLimits = {},
): TextBackend & { invalidateCache(): void } {
  const profile=limits.profile;
  const add=(key:string,value=1)=>{if(profile)profile[key]=(profile[key]??0)+value;};
  const cacheState=()=>{if(profile){profile.textJsCacheEntries=cache.size;profile.textJsCacheKeyChars=cacheKeyChars;profile.textJsPeakEntries=Math.max(profile.textJsPeakEntries??0,cache.size);profile.textJsPeakKeyChars=Math.max(profile.textJsPeakKeyChars??0,cacheKeyChars);}};
  const maxNativeCalls = Math.max(0, Math.min(MAX_NATIVE_CALLS, limits.maxNativeCalls ?? MAX_NATIVE_CALLS));
  const cache = new Map<string, NativeMeasurement | null>();
  let cacheKeyChars = 0;
  let nativeCalls = 0;
  let bridgeUnavailable = typeof nativeMeasure !== 'function';

  const remember = (key: string, result: NativeMeasurement | null): void => {
    if (key.length > MAX_CACHE_KEY_CHARS) return;
    const existing = cache.get(key);
    if (existing !== undefined || cache.has(key)) {
      cache.delete(key);
      cacheKeyChars -= key.length;
    }
    cache.set(key, result);
    cacheKeyChars += key.length;
    while (cache.size > MAX_CACHE_ENTRIES || cacheKeyChars > MAX_CACHE_KEY_CHARS) {
      const oldestKey = cache.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
      cacheKeyChars -= oldestKey.length;
      add('textJsEvictions');
    }
    cacheState();
  };

  const measure = (request: string): NativeMeasurement | null => {
    add('textJsQueries');
    const cached = cache.get(request);
    if (cached !== undefined || cache.has(request)) {
      cache.delete(request);
      cache.set(request, cached ?? null);
      add('textJsHits');
      return cached ?? null;
    }

    add('textJsMisses');
    let result: NativeMeasurement | null = null;
    if (!bridgeUnavailable && nativeMeasure && request.length <= MAX_REQUEST_UTF8_BYTES &&
        utf8Length(request) <= MAX_REQUEST_UTF8_BYTES && nativeCalls < maxNativeCalls) {
      nativeCalls++;
      add('textNativeCalls');
      add('textNativeRequestChars',request.length);
      const started=profile?performance.now():0;
      try {
        const response = nativeMeasure(request);
        if(typeof response==='string')add('textNativeResponseChars',response.length);
        if (typeof response === 'string' && response.length <= 512) {
          const parsed: unknown = JSON.parse(response);
          const kind = JSON.parse(request).kind as 'font' | 'measure';
          if ((kind === 'font' || kind === 'measure') && isMeasurement(parsed, kind)) {
            result = { ...parsed, kind } as NativeMeasurement;
          }
        }
      } catch {
        // Fall through to an estimate. A bridge failure disables further JNI traffic.
      }
      if(profile)add('textNativeRoundtripMs',performance.now()-started);
      if (result === null) {bridgeUnavailable = true;add('textNativeFailures');}
    }
    if(result===null)add('textJsFallbacks');
    remember(request, result);
    return result;
  };

  const nativeFont = (style: FontStyle): NativeMeasurement | null => {
    if (style.family.length > 512 || !validSize(style.size)) return null;
      return measure(styleRequest(style, 'font')) as ({ kind: 'font' } & NativeTextMetrics) | null;
  };

  const fallbackMetrics = (style: FontStyle): FontMetrics => {
    const size = validSize(style.size) ? style.size : 16;
    return { ascent: size * 0.8, descent: size * 0.2, lineHeight: size * 1.2, xHeight: size * 0.5 };
  };

  const backend: TextBackend = {
    measureText(text, style) {
      if (text === '') return 0;
      if (text.length > MAX_TEXT_CHARS || style.family.length > 512 ||
          !validSize(style.size)) return fallbackWidth(text, style);
      const result = measure(styleRequest(style, 'measure', text));
      if (!result || result.kind !== 'measure') return fallbackWidth(text, style);
      let width = result.width;
      if (style.fontVariantNumeric?.includes('tabular-nums') && /\d/.test(text)) {
        const metrics = nativeFont(style);
        if (!metrics) return fallbackWidth(text, style);
        for (const digit of text.match(/\d/g) ?? []) {
          width += metrics.tabularDigitAdvance - metrics.digitWidths[digit.charCodeAt(0) - 48];
        }
      }
      return Number.isFinite(width) && width >= 0 ? width : fallbackWidth(text, style);
    },
    fontMetrics(style) {
      const result = nativeFont(style);
      return result
        ? { ascent: result.ascent, descent: result.descent, lineHeight: result.lineHeight, xHeight: result.xHeight }
        : fallbackMetrics(style);
    },
    tabularDigitAdvance(style) {
      const result = nativeFont(style);
      return result?.tabularDigitAdvance ?? (validSize(style.size) ? style.size * 0.58 : 9.28);
    },
    inlineLineAdvance() { return null; },
    lineStrutMetrics() { return null; },
    alignedBaselineShift(parent, child, align) {
      return align === 'super' ? -parent.size * 0.35 : child.size * 0.2;
    },
    invalidateCache() {
      cache.clear();
      cacheKeyChars = 0;
      add('textJsInvalidations');cacheState();
    },
  };
  return Object.freeze(backend);
}
