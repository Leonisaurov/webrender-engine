import { tokenizeCss } from './tokenizer';

/** Canonical lookup key for an env() identifier and its optional array indices. */
export function environmentKey(source: string): string | null {
  const [name, ...indices] = tokenizeCss(source).filter(token => token.type !== 'whitespace' && token.type !== 'eof');
  if (name?.type !== 'ident') return null;
  if (indices.some(token => token.type !== 'number' || !/^[+-]?\d+$/.test(token.value) || (token.number ?? -1) < 0)) {
    return null;
  }
  return [name.value, ...indices.map(token => token.value.replace(/^[+-]?0*/, '') || '0')].join(' ');
}

/** Finds unquoted env() functions while preserving the complete fallback token sequence. */
export function* environmentFunctions(source: string, includeFallbacks = false) {
  let quote = '';
  for (let start = 0; start < source.length; start++) {
    const char = source[start];
    if (char === '\\') { start++; continue; }
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (start && /[-_a-zA-Z0-9\u0080-\uFFFF]/.test(source[start - 1])) continue;
    if (source.slice(start, start + 4).toLowerCase() !== 'env(') continue;

    const argumentStart = start + 4;
    let depth = 1, end = argumentStart, comma = -1, innerQuote = '';
    for (; end < source.length; end++) {
      const token = source[end];
      if (token === '\\') { end++; continue; }
      if (innerQuote) {
        if (token === innerQuote) innerQuote = '';
      } else if (token === '"' || token === "'") {
        innerQuote = token;
      } else if (token === '(' || token === '[' || token === '{') {
        depth++;
      } else if (token === ')' || token === ']' || token === '}') {
        if (--depth === 0) break;
      } else if (token === ',' && depth === 1 && comma < 0) {
        comma = end;
      }
    }
    const key = source[end] === ')' ? environmentKey(source.slice(argumentStart, comma < 0 ? end : comma)) : null;
    yield { start, end: end + 1, key, fallback: comma < 0 ? null : source.slice(comma + 1, end).trim() };
    start = includeFallbacks && comma >= 0 ? comma : end;
  }
}

export function environmentSyntax(source: string): 'absent' | 'valid' | 'invalid' {
  if (!/env\(/i.test(source)) return 'absent';
  let found = false;
  for (const call of environmentFunctions(source, true)) {
    if (!call.key) return 'invalid';
    found = true;
  }
  return found ? 'valid' : 'absent';
}
