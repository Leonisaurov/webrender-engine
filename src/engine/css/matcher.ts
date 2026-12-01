// Matcher de selectores — determina si un elemento coincide con un selector,
// con soporte de pseudoclases de estado, estructurales y de negación.

import { Element } from '../dom/nodes';
import {
  parseSelectorList, parseNth,
  SelectorList, Complex, SimpleSelector,
} from './selector';
export { parseSelectorList };

export interface ElementState {
  hover?: boolean;
  active?: boolean;
  focus?: boolean;
  focusVisible?: boolean;
  checked?: boolean;
  disabled?: boolean;
  valid?: boolean;
  invalid?: boolean;
  required?: boolean;
  optional?: boolean;
  readOnly?: boolean;
  placeholderShown?: boolean;
}

function nthMatches(index: number, arg: string | null): boolean {
  if (!arg) return false;
  const parsed = parseNth(arg);
  if (!parsed) return false;
  const { a, b } = parsed;
  if (a === 0) return index === b;
  // index (1-based) = a*k + b para algún k >= 0
  const diff = index - b;
  if (diff % a !== 0) return false;
  return diff / a >= 0;
}

function childIndex(el: Element): number {
  let idx = 1;
  let n = el.previousElementSibling;
  while (n) { idx++; n = n.previousElementSibling; }
  return idx;
}
function childIndexReverse(el: Element): number {
  let idx = 1;
  let n = el.nextElementSibling;
  while (n) { idx++; n = n.nextElementSibling; }
  return idx;
}
function typeIndex(el: Element): number {
  let idx = 1;
  let n = el.previousElementSibling;
  while (n) {
    if (n.tagName === el.tagName) idx++;
    n = n.previousElementSibling;
  }
  return idx;
}
function typeIndexReverse(el: Element): number {
  let idx = 1;
  let n = el.nextElementSibling;
  while (n) {
    if (n.tagName === el.tagName) idx++;
    n = n.nextElementSibling;
  }
  return idx;
}
function typeCount(el: Element): number {
  let count = 0;
  for (const c of el.parentElement?.children ?? []) {
    if (c.tagName === el.tagName) count++;
  }
  return count;
}

function attrValue(el: Element, name: string): string | null {
  return el.getAttribute(name);
}

/** Separa una lista de selectores por comas de nivel superior. */
function splitTopLevel(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/** Candidatos de un selector relativo para :has(rel). */
function candidatesFor(el: Element, combinator: '' | '>' | '+' | '~'): Element[] {
  const out: Element[] = [];
  if (combinator === '' || combinator === '>') {
    for (const d of el.querySelectorAll('*')) out.push(d);
    if (combinator === '>') {
      return out.filter((c) => c.parentElement === el);
    }
    return out;
  }
  let sibling = el.nextElementSibling;
  while (sibling) {
    out.push(sibling);
    if (combinator === '+') break;
    sibling = sibling.nextElementSibling;
  }
  return out;
}

function isFormControl(el: Element): boolean {
  const tag = el.tagName;
  return tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' ||
         tag === 'form' || tag === 'fieldset' || tag === 'option' || tag === 'optgroup';
}

/** ¿Coincide un selector simple con el elemento? */
export function matchesSimple(el: Element, s: SimpleSelector): boolean {
  switch (s.kind) {
    case 'universal': return true;
    case 'type': return el.tagName === s.name;
    case 'id': return el.getAttribute('id') === s.name;
    case 'class': return el.classList.contains(s.name);
    case 'attr': {
      const value = attrValue(el, s.name);
      if (value === null) return false;
      if (s.op === null || s.value === null) return true;
      switch (s.op) {
        case '=': return value === s.value;
        case '^=': return s.value !== '' && value.startsWith(s.value);
        case '$=': return s.value !== '' && value.endsWith(s.value);
        case '*=': return s.value !== '' && value.includes(s.value);
        case '~=': return value.split(/\s+/).includes(s.value);
        case '|=': return value === s.value || value.startsWith(s.value + '-');
      }
      return false;
    }
    case 'pseudoElement': return false; // los pseudoelementos se gestionan en la cascada
    case 'pseudoClass': {
      const name = s.name;
      const st = el._state as ElementState;
      switch (name) {
        case 'root': return el === (el.ownerDocument as any)?.documentElement;
        case 'hover': return !!st.hover;
        case 'focus-within': {
          const active = (el.ownerDocument as any)?.activeElement ?? null;
          if (!active) return false;
          return active === el || el.contains(active);
        }
        // <dialog open> cuenta como modal abierto; no hay capa de top-layer real.
        case 'modal': return el.tagName === 'DIALOG' && el.hasAttribute('open');
        case 'defined': return true;
        case 'user-invalid': return isFormControl(el) ? !el.checkValidity() : false;
        case 'active': return !!st.active;
        case 'focus': return !!st.focus;
        case 'focus-visible': return !!st.focusVisible;
        case 'checked': return !!el.checked;
        case 'disabled': return !!el.disabled;
        case 'enabled': return isFormControl(el) ? !el.disabled : false;
        case 'valid': return isFormControl(el) ? el.checkValidity() : false;
        case 'invalid': return isFormControl(el) ? !el.checkValidity() : false;
        case 'required': return isFormControl(el) ? el.required : false;
        case 'optional': return isFormControl(el) ? !el.required : false;
        case 'read-only': return isFormControl(el) ? (el.readOnly || el.disabled) : true;
        case 'read-write': return isFormControl(el) ? !(el.readOnly || el.disabled) : false;
        case 'placeholder-shown': {
          if (!isFormControl(el)) return false;
          const tag = el.tagName;
          if (tag !== 'input' && tag !== 'textarea') return false;
          const type = tag === 'input' ? el.type : 'text';
          if (tag === 'input' && ['checkbox', 'radio', 'file', 'color', 'range', 'button', 'submit', 'reset', 'image'].includes(type)) return false;
          return el.hasAttribute('placeholder') && (el.value ?? '') === '';
        }
        case 'empty': {
          return el.childNodes.every(n => {
            if (n.nodeType === 3) return (n as any).data.trim() === '';
            return false;
          });
        }
        case 'first-child': return el.previousElementSibling === null && !!el.parentElement;
        case 'last-child': return el.nextElementSibling === null && !!el.parentElement;
        case 'only-child': return el.previousElementSibling === null && el.nextElementSibling === null && !!el.parentElement;
        case 'first-of-type': return typeIndex(el) === 1;
        case 'last-of-type': return typeIndexReverse(el) === 1;
        case 'only-of-type': return typeCount(el) === 1;
        case 'nth-child': return nthMatches(childIndex(el), s.args);
        case 'nth-last-child': return nthMatches(childIndexReverse(el), s.args);
        case 'nth-of-type': return nthMatches(typeIndex(el), s.args);
        case 'nth-last-of-type': return nthMatches(typeIndexReverse(el), s.args);
        case 'not': {
          if (!s.args) return false;
          const inner = parseSelectorList(s.args);
          if (!inner) return false;
          return !inner.some(c => matchesComplex(el, c));
        }
        case 'is': case 'where': {
          if (!s.args) return false;
          const inner = parseSelectorList(s.args);
          if (!inner) return false;
          return inner.some(c => matchesComplex(el, c));
        }
        case 'has': {
          // :has(rel) — verdadero si existe un descendiente/secuencial que
          // coincide con el selector relativo a partir de este elemento.
          if (!s.args) return false;
          const rel = s.args.trim();
          if (!rel) return false;
          // Cada rama de la lista puede llevar su propio combinador.
          const branches = splitTopLevel(rel);
          return branches.some((branch) => {
            let combinator: '' | '>' | '+' | '~' = '';
            let rest = branch.trim();
            if (rest.startsWith('>')) { combinator = '>'; rest = rest.slice(1).trim(); }
            else if (rest.startsWith('+')) { combinator = '+'; rest = rest.slice(1).trim(); }
            else if (rest.startsWith('~')) { combinator = '~'; rest = rest.slice(1).trim(); }
            if (!rest) return false;
            const list = parseSelectorList(rest);
            if (!list) return false;
            return candidatesFor(el, combinator).some((candidate) =>
              list.some((complex) => matchesComplex(candidate, complex)));
          });
        }
        case 'link': return (el.tagName === 'a' || el.tagName === 'area') && el.hasAttribute('href');
        case 'visited': return false; // privacidad: nunca coincide
        case 'any-link': return (el.tagName === 'a' || el.tagName === 'area') && el.hasAttribute('href');
        case 'target': return false;
        case 'default': return false;
        case 'lang': return false;
        case 'scope': return el === (el.ownerDocument as any)?.documentElement;
        case 'indeterminate': return false;
        case 'fullscreen': return false;
        case 'dir': case 'host': case 'host-context': return false;
        default: return false;
      }
    }
  }
}

/** ¿Coincide un selector complejo con el elemento? (matcheo derecha→izquierda) */
export function matchesComplex(el: Element, complex: Complex): boolean {
  const { compounds, combinators } = complex;
  const last = compounds.length - 1;
  if (!matchesCompound(el, compounds[last])) return false;
  return matchRest(el, compounds, combinators, last - 1);
}

function matchRest(el: Element, compounds: Complex['compounds'], combinators: Complex['combinators'], idx: number): boolean {
  if (idx < 0) return true;
  const comb = combinators[idx];
  const compound = compounds[idx];
  switch (comb) {
    case 'descendant': {
      let p = el.parentElement;
      while (p) {
        if (matchesCompound(p, compound) && matchRest(p, compounds, combinators, idx - 1)) return true;
        p = p.parentElement;
      }
      return false;
    }
    case 'child': {
      const p = el.parentElement;
      return !!p && matchesCompound(p, compound) && matchRest(p, compounds, combinators, idx - 1);
    }
    case 'nextSibling': {
      const prev = el.previousElementSibling;
      if (prev && matchesCompound(prev, compound)) {
        return matchRest(prev, compounds, combinators, idx - 1);
      }
      return false;
    }
    case 'sibling': {
      let prev = el.previousElementSibling;
      while (prev) {
        if (matchesCompound(prev, compound) && matchRest(prev, compounds, combinators, idx - 1)) return true;
        prev = prev.previousElementSibling;
      }
      return false;
    }
  }
}

export function matchesCompound(el: Element, compound: { simples: SimpleSelector[] }): boolean {
  for (const s of compound.simples) {
    if (s.kind === 'pseudoElement') continue;
    if (!matchesSimple(el, s)) return false;
  }
  return true;
}

/** API pública: ¿coincide el elemento con el selector (lista)? */
export function matchesSelector(el: Element, selector: string, ast?: SelectorList | null): boolean {
  const list = ast ?? parseSelectorList(selector);
  if (!list) return false;
  return list.some(c => matchesComplex(el, c));
}

/**
 * Versión para el motor de estilos: permite pseudoelementos
 * (::before/::after). Devuelve el pseudoelemento si el selector lo apunta.
 */
export function matchForStyle(el: Element, complex: Complex): string | null | false {
  // false = no coincide; null = coincide sin pseudoelemento; 'before'/'after' = pseudoelemento
  const last = complex.compounds[complex.compounds.length - 1];
  const peSimple = last.simples.find(s => s.kind === 'pseudoElement');
  const compoundWithoutPe = { simples: last.simples.filter(s => s.kind !== 'pseudoElement') };
  if (compoundWithoutPe.simples.length === 0 && complex.compounds.length === 1) {
    // Solo pseudoelemento, p.ej. ::before
    return peSimple?.name ?? null;
  }
  if (!matchesCompound(el, compoundWithoutPe)) return false;
  if (!matchRest(el, complex.compounds.map(c => c === last ? compoundWithoutPe : c), complex.combinators, complex.compounds.length - 2)) {
    return false;
  }
  return peSimple?.name ?? null;
}
