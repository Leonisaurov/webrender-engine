export interface CssLanguageRange {
  value: string;
  isString: boolean;
}

import {
  EXTLANG_PREFIXES, GRANDFATHERED_TAGS, LANGUAGE_PREFERRED_VALUES,
  REGION_PREFERRED_VALUES, SCRIPT_PREFERRED_VALUES,
  TAG_PREFERRED_VALUES, VARIANT_PREFERRED_VALUES,
} from './language-registry';

/** Parses the CSS string-or-ident list accepted by :lang(). */
export function parseCssLanguageRanges(input: string): CssLanguageRange[] | null {
  const parts: string[] = [];
  let quote = '';
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '\\') { i++; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === ',') { parts.push(input.slice(start, i).trim()); start = i + 1; }
  }
  if (quote) return null;
  parts.push(input.slice(start).trim());
  if (!parts.length || parts.some(part => !part)) return null;

  const ranges: CssLanguageRange[] = [];
  for (const part of parts) {
    const isString = part[0] === '"' || part[0] === "'";
    if (isString && (part.length < 2 || part[part.length - 1] !== part[0])) return null;
    if (!isString && !isCssIdentifierToken(part)) return null;
    const source = isString ? part.slice(1, -1) : part;
    const value = decodeCssString(source, isString ? part[0] : null);
    if (value === null) return null;
    ranges.push({ value, isString });
  }
  return ranges;
}

/** Validates the decoded BCP 47 extended language-range syntax. */
export function isValidLanguageRange(range: string): boolean {
  return range === '' || canonicalLanguageRange(range) !== null;
}

/** RFC 4647 section 3.3.2 extended filtering after BCP 47 extlang conversion. */
export function languageRangeMatches(language: string, range: string): boolean {
  const normalizedRange = canonicalLanguageRange(range);
  if (!normalizedRange || normalizedRange.length === 0) return false;
  if (!isValidLanguageTag(language)) return false;
  const tagParts = canonicalizeLanguageTag(language).toLowerCase().split('-');
  const rangeParts = normalizedRange.toLowerCase().split('-');
  const matches = (r: string, t: string) => r === '*' || r === t;
  if (!matches(rangeParts[0], tagParts[0])) return false;
  let ri = 1;
  let ti = 1;
  while (ri < rangeParts.length) {
    if (rangeParts[ri] === '*') { ri++; continue; }
    if (ti >= tagParts.length) return false;
    if (matches(rangeParts[ri], tagParts[ti])) { ri++; ti++; continue; }
    // Extended filtering never skips an extension or private-use singleton.
    if (tagParts[ti].length === 1) return false;
    ti++;
  }
  return true;
}

function isCssIdentifierToken(value: string): boolean {
  const escape = String.raw`\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[\t\n\r\f ])?|[^\r\n\f0-9a-fA-F])`;
  const start = String.raw`(?:[_a-zA-Z\u0080-\uFFFF]|${escape})`;
  const continuation = String.raw`(?:[-_a-zA-Z0-9\u0080-\uFFFF]|${escape})`;
  return new RegExp(String.raw`^-?(?:${start})(?:${continuation})*$`, 'u').test(value);
}

function decodeCssString(value: string, quote: string | null): string | null {
  let decoded = '';
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') {
      if (i + 1 >= value.length) return null;
      if (/[\r\n\f]/.test(value[i + 1])) {
        if (value[i + 1] === '\r' && value[i + 2] === '\n') i++;
        i++;
        continue;
      }
      const hex = value.slice(i + 1).match(/^[0-9a-fA-F]{1,6}/)?.[0];
      if (hex) {
        let codePoint = Number.parseInt(hex, 16);
        if (codePoint === 0 || codePoint > 0x10ffff ||
            (codePoint >= 0xd800 && codePoint <= 0xdfff)) codePoint = 0xfffd;
        decoded += String.fromCodePoint(codePoint);
        i += hex.length;
        if (/[\t\n\r\f ]/.test(value[i + 1] ?? '')) {
          if (value[i + 1] === '\r' && value[i + 2] === '\n') i++;
          i++;
        }
      } else decoded += value[++i];
      continue;
    }
    if ((quote && char === quote) || /[\r\n\f]/.test(char)) return null;
    if (!quote && /\s/.test(char)) return null;
    decoded += char;
  }
  return decoded;
}

function canonicalLanguageRange(range: string): string | null {
  const value = range.trim();
  if (value === '') return '';
  if (value === '*') return '*';
  const parts = value.split('-');
  if (!parts.length || !/^(?:\*|[a-z]{1,8})$/i.test(parts[0]) ||
      parts.slice(1).some(part => !/^(?:\*|[a-z0-9]{1,8})$/i.test(part))) return null;
  return parts.includes('*') ? canonicalizeLanguageRangeParts(parts) : canonicalizeLanguageTag(value);
}

function isValidLanguageTag(tag: string): boolean {
  const normalized = tag.toLowerCase();
  if (GRANDFATHERED_TAGS.has(normalized)) return true;
  if (/^x(?:-[a-z0-9]{1,8})+$/i.test(normalized)) return true;
  if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(normalized)) return false;
  const parts = normalized.split('-');
  let i = 1;
  if (parts[0].length <= 3) {
    let extlangs = 0;
    let prefix = parts[0];
    while (i < parts.length && /^[a-z]{3}$/.test(parts[i]) && EXTLANG_PREFIXES.has(parts[i])) {
      if (!EXTLANG_PREFIXES.get(parts[i])!.split(',').includes(prefix) || extlangs === 3) return false;
      prefix = parts[i++];
      extlangs++;
    }
    if (i < parts.length && /^[a-z]{3}$/.test(parts[i])) return false;
  }
  if (i < parts.length && /^[a-z]{4}$/.test(parts[i])) i++;
  if (i < parts.length && /^(?:[a-z]{2}|\d{3})$/.test(parts[i])) i++;
  while (i < parts.length && /^(?:[a-z0-9]{5,8}|\d[a-z0-9]{3})$/.test(parts[i])) i++;
  while (i < parts.length && /^[0-9a-wy-z]$/.test(parts[i]) && i + 1 < parts.length &&
      /^[a-z0-9]{2,8}$/.test(parts[i + 1])) {
    i++;
    while (i < parts.length && /^[a-z0-9]{2,8}$/.test(parts[i])) i++;
  }
  if (i < parts.length && parts[i] === 'x') {
    i++;
    if (i === parts.length) return false;
    while (i < parts.length && /^[a-z0-9]{1,8}$/.test(parts[i])) i++;
  }
  return i === parts.length;
}

export function canonicalizeLanguageTag(tag: string): string {
  const normalized = tag.toLowerCase();
  const wholeTagPreferred = TAG_PREFERRED_VALUES.get(normalized);
  if (wholeTagPreferred) return canonicalizeLanguageTag(wholeTagPreferred);
  const parts = normalized.split('-');
  if (parts[0] === 'x') return normalized;

  let language = parts[0];
  let index = 1;
  if (language.length <= 3 && /^[a-z]{2,3}$/.test(language)) {
    let extlangCount = 0;
    while (index < parts.length && EXTLANG_PREFIXES.has(parts[index]) &&
        EXTLANG_PREFIXES.get(parts[index])!.split(',').includes(language) && extlangCount < 3) {
      language = parts[index++];
      extlangCount++;
    }
  }

  const languageAlias = LANGUAGE_PREFERRED_VALUES.get(language);
  const prefix = (languageAlias ?? language).split('-');
  const output = [...prefix, ...parts.slice(index)];
  let i = prefix.length;
  if (i < output.length && /^[a-z]{4}$/.test(output[i])) {
    output[i] = SCRIPT_PREFERRED_VALUES.get(output[i]) ?? output[i];
    i++;
  }
  if (i < output.length && /^(?:[a-z]{2}|\d{3})$/.test(output[i])) {
    output[i] = REGION_PREFERRED_VALUES.get(output[i]) ?? output[i];
    i++;
  }
  while (i < output.length && /^(?:[a-z0-9]{5,8}|\d[a-z0-9]{3})$/.test(output[i])) {
    output[i] = VARIANT_PREFERRED_VALUES.get(output[i]) ?? output[i];
    i++;
  }
  return output.join('-');
}

function canonicalizeLanguageRangeParts(input: string[]): string {
  const parts = input.map(part => part.toLowerCase());
  if (parts[0] !== '*') {
    const alias = LANGUAGE_PREFERRED_VALUES.get(parts[0]);
    if (alias) parts.splice(0, 1, ...alias.split('-'));
  }
  let index = 1;
  if (parts[0] !== '*' && parts[0].length <= 3 && parts[index] && EXTLANG_PREFIXES.has(parts[index]) &&
      EXTLANG_PREFIXES.get(parts[index])!.split(',').includes(parts[0])) {
    parts.splice(0, 1);
    index = 1;
  }
  if (parts[index] && parts[index] !== '*' && /^[a-z]{4}$/.test(parts[index])) {
    parts[index] = SCRIPT_PREFERRED_VALUES.get(parts[index]) ?? parts[index];
    index++;
  }
  if (parts[index] && parts[index] !== '*' && /^(?:[a-z]{2}|\d{3})$/.test(parts[index])) {
    parts[index] = REGION_PREFERRED_VALUES.get(parts[index]) ?? parts[index];
    index++;
  }
  for (let i = index; i < parts.length; i++) {
    if (parts[i] !== '*') parts[i] = VARIANT_PREFERRED_VALUES.get(parts[i]) ?? parts[i];
  }
  return parts.join('-');
}
