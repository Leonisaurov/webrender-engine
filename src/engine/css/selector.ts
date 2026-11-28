// Selector CSS — AST y parser de selectores (selectores complejos con
// combinadores, atributos, pseudoclases con argumentos, pseudoelementos).

export type Combinator = 'descendant' | 'child' | 'sibling' | 'nextSibling';

export type SimpleSelector =
  | { kind: 'type'; name: string }
  | { kind: 'universal' }
  | { kind: 'id'; name: string }
  | { kind: 'class'; name: string }
  | { kind: 'attr'; name: string; op: null | '=' | '^=' | '$=' | '*=' | '~=' | '|='; value: string | null }
  | { kind: 'pseudoClass'; name: string; args: string | null }
  | { kind: 'pseudoElement'; name: string; args: string | null };

export interface Compound { simples: SimpleSelector[] }
export interface Complex { compounds: Compound[]; combinators: Combinator[] }
export type SelectorList = Complex[];

export interface ParsedNth { a: number; b: number }
export function parseNth(arg: string): ParsedNth | null {
  const s = arg.trim().toLowerCase();
  if (s === 'odd') return { a: 2, b: 1 };
  if (s === 'even') return { a: 2, b: 0 };
  const m = s.match(/^([+-]?\d*)n\s*([+-]\s*\d+)?$/);
  if (m) {
    const aStr = m[1];
    const a = aStr === '' || aStr === '+' ? 1 : aStr === '-' ? -1 : parseInt(aStr, 10);
    const b = m[2] ? parseInt(m[2].replace(/\s+/g, ''), 10) : 0;
    return { a, b };
  }
  const only = s.match(/^([+-]?\d+)$/);
  if (only) return { a: 0, b: parseInt(only[1], 10) };
  return null;
}

const PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter', 'placeholder', 'selection', 'marker', 'backdrop']);
const COMPOUND_SPLIT = /(?=[.:#\[>~+])|(?<=[>\~+])\s+/;

export function parseSelectorList(input: string): SelectorList | null {
  const cache = (parseSelectorList as any)._cache as Map<string, SelectorList | null> ?? new Map();
  (parseSelectorList as any)._cache = cache;
  const cachedSel = cache.get(input);
  if (cachedSel !== undefined) return cachedSel;
  const result = parseSelectorListUncached(input);
  cache.set(input, result);
  return result ?? null;
}

function parseSelectorListUncached(input: string): SelectorList | null {
  // Dividir por comas a nivel superior
  const parts: string[] = [];
  let depth = 0;
  let buf = '';
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) { buf += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(buf); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf);
  const out: SelectorList = [];
  for (const part of parts) {
    const complex = parseComplex(part.trim());
    if (!complex) return null;
    out.push(complex);
  }
  return out;
}

function parseComplex(input: string): Complex | null {
  // Tokenizar combinadores y compuestos
  const compounds: Compound[] = [];
  const combinators: Combinator[] = [];
  let i = 0;
  const n = input.length;
  let lastWasSpace = false;
  while (i < n) {
    // saltar espacios
    while (i < n && /\s/.test(input[i])) { lastWasSpace = true; i++; }
    if (i >= n) break;
    // combinador explícito
    if (input[i] === '>') { combinators.push('child'); i++; lastWasSpace = false; continue; }
    if (input[i] === '+') { combinators.push('nextSibling'); i++; lastWasSpace = false; continue; }
    if (input[i] === '~') { combinators.push('sibling'); i++; lastWasSpace = false; continue; }
    // combinador descendiente implícito (espacios entre compuestos)
    if (compounds.length > 0 && combinators.length === compounds.length - 1 && lastWasSpace) {
      combinators.push('descendant');
    }
    const compound = parseCompound(input, i);
    if (!compound) return null;
    compounds.push(compound.compound);
    i = compound.next;
    lastWasSpace = false;
  }
  if (compounds.length === 0) return null;
  if (combinators.length !== compounds.length - 1) return null;
  return { compounds, combinators };
}

function parseCompound(input: string, start: number): { compound: Compound; next: number } | null {
  const simples: SimpleSelector[] = [];
  let i = start;
  const n = input.length;
  let matchedAny = false;
  while (i < n) {
    const ch = input[i];
    if (ch === '*') { simples.push({ kind: 'universal' }); i++; matchedAny = true; continue; }
    if (ch === '.') {
      const m = input.slice(i + 1).match(/^[-\w\u00A0-\uFFFF]+/);
      if (!m) return null;
      simples.push({ kind: 'class', name: m[0] });
      i += 1 + m[0].length;
      matchedAny = true;
      continue;
    }
    if (ch === '#') {
      const m = input.slice(i + 1).match(/^[-\w\u00A0-\uFFFF]+/);
      if (!m) return null;
      simples.push({ kind: 'id', name: m[0] });
      i += 1 + m[0].length;
      matchedAny = true;
      continue;
    }
    if (ch === '[') {
      const close = input.indexOf(']', i);
      if (close < 0) return null;
      const inner = input.slice(i + 1, close).trim();
      const attr = parseAttr(inner);
      if (!attr) return null;
      simples.push(attr);
      i = close + 1;
      matchedAny = true;
      continue;
    }
    if (ch === ':') {
      let doubleColon = false;
      if (input[i + 1] === ':') { doubleColon = true; i++; }
      i++;
      const m = input.slice(i).match(/^[-\w]+/);
      if (!m) return null;
      const name = m[0].toLowerCase();
      i += m[0].length;
      let args: string | null = null;
      if (input[i] === '(') {
        // Encontrar el paréntesis de cierre correspondiente
        let depth = 1;
        let j = i + 1;
        while (j < input.length && depth > 0) {
          if (input[j] === '(') depth++;
          if (input[j] === ')') depth--;
          j++;
        }
        if (depth !== 0) return null;
        args = input.slice(i + 1, j - 1).trim();
        i = j;
      }
      if (doubleColon || PSEUDO_ELEMENTS.has(name)) {
        simples.push({ kind: 'pseudoElement', name, args });
      } else {
        simples.push({ kind: 'pseudoClass', name, args });
      }
      matchedAny = true;
      continue;
    }
    if (/[-\w\u00A0-\uFFFF]/.test(ch)) {
      const m = input.slice(i).match(/^[-\w\u00A0-\uFFFF]+/);
      simples.push({ kind: 'type', name: m![0].toLowerCase() });
      i += m![0].length;
      matchedAny = true;
      continue;
    }
    break; // espacio o combinador: fin del compuesto
  }
  if (!matchedAny) return null;
  return { compound: { simples }, next: i };
}

function parseAttr(inner: string): SimpleSelector | null {
  // nombre, [op valor]
  const m = inner.match(/^([-\w]+)\s*(?:([~^$*|]?=)\s*(.*))?$/);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const op = (m[2] ?? null) as any;
  let value: string | null = null;
  if (m[3] !== undefined) {
    value = m[3].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
  }
  if (op && value === null) return null;
  if (!op && value !== null) return null;
  return { kind: 'attr', name, op, value };
}

export function selectorSpecificity(complex: Complex): [number, number, number] {
  let ids = 0, classes = 0, types = 0;
  for (const compound of complex.compounds) {
    for (const s of compound.simples) {
      switch (s.kind) {
        case 'id': ids++; break;
        case 'class': case 'attr': classes++; break;
        case 'pseudoClass':
          if (s.name === 'not' || s.name === 'is' || s.name === 'where' || s.name === 'has') {
            // La especificidad de :not/:is es la del argumento más específico
            if (s.args) {
              const inner = parseSelectorList(s.args);
              if (inner) {
                let best: [number, number, number] = [0, 0, 0];
                for (const c of inner) {
                  const sp = selectorSpecificity(c);
                  if (sp[0] > best[0] || (sp[0] === best[0] && (sp[1] > best[1] || (sp[1] === best[1] && sp[2] > best[2])))) {
                    best = sp;
                  }
                }
                ids += best[0]; classes += best[1]; types += best[2];
              }
            }
            break;
          }
          classes++;
          break;
        case 'pseudoElement': types++; break;
        case 'type': types++; break;
      }
    }
  }
  return [ids, classes, types];
}

export function complexToText(complex: Complex): string {
  let out = '';
  for (let i = 0; i < complex.compounds.length; i++) {
    if (i > 0) {
      switch (complex.combinators[i - 1]) {
        case 'descendant': out += ' '; break;
        case 'child': out += ' > '; break;
        case 'nextSibling': out += ' + '; break;
        case 'sibling': out += ' ~ '; break;
      }
    }
    for (const s of complex.compounds[i].simples) {
      switch (s.kind) {
        case 'type': out += s.name; break;
        case 'universal': out += '*'; break;
        case 'id': out += `#${s.name}`; break;
        case 'class': out += `.${s.name}`; break;
        case 'attr': out += `[${s.name}${s.op ?? ''}${s.value !== null ? `"${s.value}"` : ''}]`; break;
        case 'pseudoClass': out += `:${s.name}${s.args ? `(${s.args})` : ''}`; break;
        case 'pseudoElement': out += `::${s.name}${s.args ? `(${s.args})` : ''}`; break;
      }
    }
  }
  return out;
}
