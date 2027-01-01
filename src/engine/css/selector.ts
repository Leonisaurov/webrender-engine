// Selector CSS — AST y parser de selectores (selectores complejos con
// combinadores, atributos, pseudoclases con argumentos, pseudoelementos).

export type Combinator = 'descendant' | 'child' | 'sibling' | 'nextSibling';

export type SimpleSelector =
  | { kind: 'type'; name: string; namespacePrefix?: string | null }
  | { kind: 'universal'; namespacePrefix?: string | null }
  | { kind: 'id'; name: string }
  | { kind: 'class'; name: string }
  | { kind: 'attr'; name: string; namespacePrefix?: string | null; op: null | '=' | '^=' | '$=' | '*=' | '~=' | '|='; value: string | null; flag: 'i' | 's' | null }
  | { kind: 'pseudoClass'; name: string; args: string | null }
  | { kind: 'pseudoElement'; name: string; args: string | null };

export interface Compound { simples: SimpleSelector[] }
export interface Complex { compounds: Compound[]; combinators: Combinator[] }
export type SelectorList = Complex[];

/** Namespace resolution attached to a stylesheet's selector matching context. */
export interface NamespaceBindings {
  /** Undefined means no default namespace was declared. */
  defaultNamespace?: string;
  prefixes: Record<string, string>;
}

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

export function parseNthSelectorArgument(input: string): { formula: string; selectors: string | null } | null {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < input.length - 1; i++) {
    const ch = input[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') { depth++; continue; }
    if (ch === ')' || ch === ']') { depth--; continue; }
    if (depth === 0 && input.slice(i, i + 2).toLowerCase() === 'of' &&
        i > 0 && /\s/.test(input[i - 1]) && i + 2 < input.length && /\s/.test(input[i + 2])) {
      const formula = input.slice(0, i).trim();
      const selectors = input.slice(i + 2).trim();
      return formula && selectors ? { formula, selectors } : null;
    }
  }
  const formula = input.trim();
  return formula ? { formula, selectors: null } : null;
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
    if (ch === '\\') {
      buf += ch;
      if (i + 1 < input.length) buf += input[++i];
      continue;
    }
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
    if (ch === '*' || ch === '|' || /[-_\w\u00A0-\uFFFF\\]/.test(ch)) {
      const qualified = readQualifiedName(input, i, true);
      if (!qualified) return null;
      if (qualified.name === '*') simples.push({ kind: 'universal', namespacePrefix: qualified.namespacePrefix });
      else simples.push({ kind: 'type', name: qualified.name, namespacePrefix: qualified.namespacePrefix });
      i = qualified.next;
      matchedAny = true;
      continue;
    }
    if (ch === '.') {
      const ident = readIdentifier(input, i + 1);
      if (!ident) return null;
      simples.push({ kind: 'class', name: ident.value });
      i = ident.next;
      matchedAny = true;
      continue;
    }
    if (ch === '#') {
      const ident = readIdentifier(input, i + 1);
      if (!ident) return null;
      simples.push({ kind: 'id', name: ident.value });
      i = ident.next;
      matchedAny = true;
      continue;
    }
    if (ch === '[') {
      const close = findAttributeClose(input, i);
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
      const ident = readIdentifier(input, i);
      if (!ident) return null;
      const name = ident.value.toLowerCase();
      i = ident.next;
      let args: string | null = null;
      if (input[i] === '(') {
        // Encontrar el paréntesis de cierre correspondiente
        let depth = 1;
        let j = i + 1;
        while (j < input.length && depth > 0) {
          if (input[j] === '\\') { j += Math.min(2, input.length - j); continue; }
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
    break; // espacio o combinador: fin del compuesto
  }
  if (!matchedAny) return null;
  return { compound: { simples }, next: i };
}

function readCssEscape(input: string, start: number): { value: string; next: number } | null {
  if (input[start] !== '\\' || start + 1 >= input.length || /[\r\n\f]/.test(input[start + 1])) return null;
  const hex = input.slice(start + 1).match(/^[0-9a-fA-F]{1,6}/)?.[0];
  if (!hex) return { value: input[start + 1], next: start + 2 };
  let codePoint = Number.parseInt(hex, 16);
  if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) codePoint = 0xfffd;
  let next = start + 1 + hex.length;
  if (next < input.length && /[ \t\r\n\f]/.test(input[next])) {
    if (input[next] === '\r' && input[next + 1] === '\n') next += 2;
    else next++;
  }
  return { value: String.fromCodePoint(codePoint), next };
}

function readIdentifier(input: string, start: number): { value: string; next: number } | null {
  let value = '';
  let i = start;
  while (i < input.length) {
    const ch = input[i];
    if (/[-_\w\u00A0-\uFFFF]/.test(ch)) { value += ch; i++; continue; }
    if (ch !== '\\') break;
    const escape = readCssEscape(input, i);
    if (!escape) return null;
    value += escape.value;
    i = escape.next;
  }
  return value ? { value, next: i } : null;
}

/** Reads E, *, prefix|E, prefix|*, |E or |*. */
function readQualifiedName(
  input: string,
  start: number,
  allowUniversalLocal: boolean,
): { name: string; namespacePrefix?: string | null; next: number } | null {
  let prefix: string | undefined;
  let localStart = start;
  if (input[start] === '|') {
    prefix = '';
    localStart = start + 1;
  } else if (input[start] === '*') {
    if (input[start + 1] !== '|') return { name: '*', next: start + 1 };
    prefix = '*';
    localStart = start + 2;
  } else {
    const first = readIdentifier(input, start);
    if (!first) return null;
    if (input[first.next] !== '|') return { name: first.value, next: first.next };
    if (input[first.next + 1] === '|') return null;
    prefix = first.value;
    localStart = first.next + 1;
  }
  if (allowUniversalLocal && input[localStart] === '*') {
    return { name: '*', namespacePrefix: prefix, next: localStart + 1 };
  }
  const local = readIdentifier(input, localStart);
  return local ? { name: local.value, namespacePrefix: prefix, next: local.next } : null;
}

function findAttributeClose(input: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < input.length; i++) {
    if (input[i] === '\\') { i++; continue; }
    if (quote) { if (input[i] === quote) quote = ''; continue; }
    if (input[i] === '"' || input[i] === "'") { quote = input[i]; continue; }
    if (input[i] === ']') return i;
  }
  return -1;
}

function parseAttr(inner: string): SimpleSelector | null {
  // [nombre], [nombre op valor] y su modificador i/s opcional.
  let i = 0;
  while (i < inner.length && /\s/.test(inner[i])) i++;
  const attrName = readQualifiedName(inner, i, false);
  if (!attrName) return null;
  if (attrName.name === '*') return null;
  const name = attrName.name;
  i = attrName.next;
  while (i < inner.length && /\s/.test(inner[i])) i++;
  const operator = (inner.slice(i).match(/^(~=|\|=|\^=|\$=|\*=|=)/)?.[0] ?? null) as
    null | '=' | '^=' | '$=' | '*=' | '~=' | '|=';
  let flag: 'i' | 's' | null = null;
  let value: string | null = null;
  if (operator) {
    i += operator.length;
    while (i < inner.length && /\s/.test(inner[i])) i++;
    if (inner[i] === '"' || inner[i] === "'") {
      const quote = inner[i++];
      let decoded = '';
      let closed = false;
      while (i < inner.length) {
        if (inner[i] === quote) { i++; closed = true; break; }
        if (inner[i] === '\\') {
          const escape = readCssEscape(inner, i);
          if (!escape) return null;
          decoded += escape.value;
          i = escape.next;
        } else {
          if (/[\r\n\f]/.test(inner[i])) return null;
          decoded += inner[i++];
        }
      }
      if (!closed) return null;
      value = decoded;
    } else {
      const attrValue = readIdentifier(inner, i);
      if (!attrValue) return null;
      value = attrValue.value;
      i = attrValue.next;
    }
    while (i < inner.length && /\s/.test(inner[i])) i++;
    if (i < inner.length && /^[is]$/i.test(inner[i])) {
      flag = inner[i++].toLowerCase() as 'i' | 's';
      while (i < inner.length && /\s/.test(inner[i])) i++;
    }
  }
  if (i !== inner.length) return null;
  return { kind: 'attr', name, namespacePrefix: attrName.namespacePrefix, op: operator, value, flag };
}

export function selectorSpecificity(complex: Complex): [number, number, number] {
  let ids = 0, classes = 0, types = 0;
  for (const compound of complex.compounds) {
    for (const s of compound.simples) {
      switch (s.kind) {
        case 'id': ids++; break;
        case 'class': case 'attr': classes++; break;
        case 'pseudoClass':
          if (s.name === 'nth-child' || s.name === 'nth-last-child') {
            classes++;
            const nth = s.args ? parseNthSelectorArgument(s.args) : null;
            const inner = nth?.selectors ? parseSelectorList(nth.selectors) : null;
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
            break;
          }
          if (s.name === 'not' || s.name === 'is' || s.name === 'where' || s.name === 'has') {
            // Selectors Level 4 replaces :where() and its arguments with zero
            // specificity; :is(), :not(), and :has() use the strongest argument.
            if (s.name === 'where') break;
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
        case 'type': out += `${serializeNamespacePrefix(s.namespacePrefix)}${s.name}`; break;
        case 'universal': out += `${serializeNamespacePrefix(s.namespacePrefix)}*`; break;
        case 'id': out += `#${s.name}`; break;
        case 'class': out += `.${s.name}`; break;
        case 'attr': out += `[${serializeNamespacePrefix(s.namespacePrefix)}${s.name}${s.op ?? ''}${s.value !== null ? `"${s.value}"` : ''}${s.flag ? ` ${s.flag}` : ''}]`; break;
        case 'pseudoClass': out += `:${s.name}${s.args ? `(${s.args})` : ''}`; break;
        case 'pseudoElement': out += `::${s.name}${s.args ? `(${s.args})` : ''}`; break;
      }
    }
  }
  return out;
}

function serializeNamespacePrefix(prefix: string | null | undefined): string {
  if (prefix === undefined || prefix === null) return '';
  return `${prefix}|`;
}
