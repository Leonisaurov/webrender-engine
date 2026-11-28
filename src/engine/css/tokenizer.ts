// Tokenizer CSS — tokenización básica (identificadores, números, funciones,
// cadenas, delimitadores, at-rules). Suficiente para parser de reglas real.

export type CssTokenType =
  | 'ident' | 'number' | 'dimension' | 'percentage' | 'string' | 'function'
  | 'hash' | 'delim' | 'whitespace' | 'colon' | 'semicolon' | 'comma'
  | 'bracketOpen' | 'bracketClose' | 'parenOpen' | 'parenClose'
  | 'atKeyword' | 'cdo' | 'cdc' | 'eof';

export interface CssToken {
  type: CssTokenType;
  value: string;
  unit?: string;
  number?: number;
}

export function tokenizeCss(input: string): CssToken[] {
  const tokens: CssToken[] = [];
  let i = 0;
  const n = input.length;
  const push = (t: CssToken) => tokens.push(t);

  const readIdentChars = (): string => {
    let s = '';
    while (i < n) {
      const c = input[i];
      if (/[-a-zA-Z0-9_\u00A0-\uFFFF]/.test(c) || c === '\\') {
        if (c === '\\') {
          // escape
          if (i + 1 < n && input[i + 1] === '\n') { i += 2; continue; }
          let hex = '';
          let j = i + 1;
          while (j < n && /[0-9a-fA-F]/.test(input[j]) && hex.length < 6) { hex += input[j]; j++; }
          if (hex) {
            s += String.fromCodePoint(parseInt(hex, 16));
            i = j;
            if (i < n && /\s/.test(input[i])) i++;
            continue;
          }
          s += input[i + 1] ?? '';
          i += 2;
          continue;
        }
        s += c;
        i++;
      } else break;
    }
    return s;
  };

  while (i < n) {
    const ch = input[i];
    // Whitespace
    if (/\s/.test(ch)) {
      let ws = '';
      while (i < n && /\s/.test(input[i])) { ws += input[i]; i++; }
      push({ type: 'whitespace', value: ws });
      continue;
    }
    // Comentarios
    if (ch === '/' && input[i + 1] === '*') {
      const end = input.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    // Comillas
    if (ch === '"' || ch === "'") {
      const q = ch;
      let s = '';
      i++;
      while (i < n && input[i] !== q) {
        if (input[i] === '\\' && i + 1 < n) { s += input[i + 1]; i += 2; continue; }
        s += input[i]; i++;
      }
      i++; // cerrar comilla
      push({ type: 'string', value: s });
      continue;
    }
    // Números / dimensiones / porcentajes
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] ?? '')) ||
        ((ch === '+' || ch === '-') && (/[0-9]/.test(input[i + 1] ?? '') ||
         (input[i + 1] === '.' && /[0-9]/.test(input[i + 2] ?? ''))))) {
      let num = '';
      if (ch === '+' || ch === '-') { num += ch; i++; }
      while (i < n && /[0-9]/.test(input[i])) { num += input[i]; i++; }
      if (i < n && input[i] === '.') { num += '.'; i++; while (i < n && /[0-9]/.test(input[i])) { num += input[i]; i++; } }
      if (i < n && (input[i] === 'e' || input[i] === 'E')) {
        const save = i;
        let exp = 'e';
        i++;
        if (i < n && (input[i] === '+' || input[i] === '-')) { exp += input[i]; i++; }
        if (i < n && /[0-9]/.test(input[i])) {
          while (i < n && /[0-9]/.test(input[i])) { exp += input[i]; i++; }
          num += exp;
        } else {
          i = save;
        }
      }
      const value = parseFloat(num);
      if (i < n && input[i] === '%') { i++; push({ type: 'percentage', value: num, number: value, unit: '%' }); continue; }
      const unit = readIdentChars();
      if (unit) push({ type: 'dimension', value: num, number: value, unit });
      else push({ type: 'number', value: num, number: value });
      continue;
    }
    // at-keyword
    if (ch === '@') {
      i++;
      const name = readIdentChars();
      push({ type: 'atKeyword', value: name });
      continue;
    }
    // hash
    if (ch === '#') {
      i++;
      const name = readIdentChars();
      push({ type: 'hash', value: name });
      continue;
    }
    // función / ident
    if (/[-a-zA-Z_\u00A0-\uFFFF\\]/.test(ch)) {
      // un '-' NO seguido de char de ident (espacio, paréntesis, fin…)
      // es un delimitador: operador de resta en calc (CSS Syntax §4.3.10)
      if (ch === '-' && !/[-a-zA-Z0-9_\u00A0-\uFFFF]/.test(input[i + 1] ?? '')) {
        push({ type: 'delim', value: '-' });
        i++;
        continue;
      }
      const name = readIdentChars();
      // ¿función? '(' inmediatamente después
      if (input[i] === '(') {
        i++;
        push({ type: 'function', value: name });
        push({ type: 'parenOpen', value: '(' });
        continue;
      }
      push({ type: 'ident', value: name });
      continue;
    }
    // Delimitadores simples
    switch (ch) {
      case ':': push({ type: 'colon', value: ':' }); i++; continue;
      case ';': push({ type: 'semicolon', value: ';' }); i++; continue;
      case ',': push({ type: 'comma', value: ',' }); i++; continue;
      case '[': push({ type: 'bracketOpen', value: '[' }); i++; continue;
      case ']': push({ type: 'bracketClose', value: ']' }); i++; continue;
      case '(': push({ type: 'parenOpen', value: '(' }); i++; continue;
      case ')': push({ type: 'parenClose', value: ')' }); i++; continue;
      case '<':
        if (input.startsWith('<!--', i)) { push({ type: 'cdo', value: '<!--' }); i += 4; continue; }
        break;
      case '-':
        if (input.startsWith('-->', i)) { push({ type: 'cdc', value: '-->' }); i += 3; continue; }
        break;
    }
    push({ type: 'delim', value: ch });
    i++;
  }
  push({ type: 'eof', value: '' });
  return tokens;
}
