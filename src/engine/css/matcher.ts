// Matcher de selectores — determina si un elemento coincide con un selector,
// con soporte de pseudoclases de estado, estructurales y de negación.

import { Element } from '../dom/nodes';
import {
  parseSelectorList, parseNth, parseNthSelectorArgument,
  SelectorList, Complex, SimpleSelector, NamespaceBindings,
} from './selector';
import { strongBidiDirection } from './unicode-bidi';
import { canonicalizeLanguageTag, languageRangeMatches, parseCssLanguageRanges } from './language';
export { parseSelectorList };

export const MAX_DOM_SELECTOR_LENGTH = 4_096;
export const MAX_DOM_SELECTOR_RESULTS = 4_096;
export const MAX_DOM_SELECTOR_MATCH_WORK = 1_048_576;
export interface SelectorMatchBudget {
  readonly maxWork: number;
  remaining: number;
  readonly parent?: SelectorMatchBudget;
  exceeded: boolean;
}

export class SelectorMatchBudgetExceededError extends Error {
  constructor(maxWork: number) {
    super(`CSS selector matching exceeds the ${maxWork}-work limit`);
  }
}

export function createSelectorMatchBudget(maxWork: number, parent?: SelectorMatchBudget): SelectorMatchBudget {
  const limit = Math.max(0, Math.floor(maxWork));
  return { maxWork: limit, remaining: limit, parent, exceeded: false };
}

const matchWorkProfile = { chargeCalls: 0, defaultUnit: 0, hasParent: 0, deepParent: 0, normalizedOther: 0, matchForStyle: 0, rightmostSimples: 0, multiRightmost: 0, pseudoRightmost: 0, compounds: 0, simpleChecks: 0 };
(globalThis as any).__auroraMatcherProfile = matchWorkProfile;

export function chargeSelectorMatchBudget(budget?: SelectorMatchBudget, work = 1): void {
  matchWorkProfile.chargeCalls++;
  if (work === 1) matchWorkProfile.defaultUnit++; else matchWorkProfile.normalizedOther++;
  if (budget?.parent) { matchWorkProfile.hasParent++; if (budget.parent.parent) matchWorkProfile.deepParent++; }
  if (!budget) return;
  const cost = Math.max(0, Math.ceil(work));
  if (budget.parent) chargeSelectorMatchBudget(budget.parent, cost);
  if (budget.exceeded) throw new SelectorMatchBudgetExceededError(budget.maxWork);
  if (budget.remaining < cost) {
    budget.exceeded = true;
    throw new SelectorMatchBudgetExceededError(budget.maxWork);
  }
  budget.remaining -= cost;
}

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
  modal?: boolean;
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

function nthChildMatches(
  el: Element,
  arg: string | null,
  scopeRoot: Element,
  fromEnd = false,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): boolean {
  if (!arg) return false;
  const nth = parseNthSelectorArgument(arg);
  if (!nth || !parseNth(nth.formula)) return false;
  if (!nth.selectors) {
    return nthMatches(fromEnd ? childIndexReverse(el) : childIndex(el), nth.formula);
  }
  const selectorList = parseSelectorList(nth.selectors);
  const parent = el.parentElement;
  if (!selectorList || !parent) return false;
  const matchingSiblings: Element[] = [];
  for (const sibling of parent.children) {
    chargeSelectorMatchBudget(budget);
    if (selectorList.some(selector => matchesComplex(sibling, selector, scopeRoot, false, namespaces, budget))) {
      matchingSiblings.push(sibling);
    }
  }
  const position = matchingSiblings.indexOf(el);
  if (position < 0) return false;
  const index = fromEnd ? matchingSiblings.length - position : position + 1;
  return nthMatches(index, nth.formula);
}

function inheritedLanguage(el: Element, budget?: SelectorMatchBudget): { value: string | null; tagged: boolean } {
  let current: Element | null = el;
  while (current) {
    chargeSelectorMatchBudget(budget);
    const language = current.getAttribute('lang') ?? current.getAttribute('xml:lang');
    if (language !== null) {
      const value = language.trim();
      return value ? { value: canonicalizeLanguageTag(value), tagged: true } : { value: null, tagged: false };
    }
    current = current.parentElement;
  }
  return { value: null, tagged: false };
}

function firstStrongDirection(text: string): 'ltr' | 'rtl' | null {
  for (const char of text) {
    const direction = strongBidiDirection(char.codePointAt(0)!);
    if (direction) return direction;
  }
  return null;
}

function autoDirection(el: Element): 'ltr' | 'rtl' {
  if (el.tagName === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'tel') return 'ltr';
    return firstStrongDirection(String((el as any).value ?? '')) ?? 'ltr';
  }
  if (el.tagName === 'textarea' && (el as any)._value !== null) {
    return firstStrongDirection(String((el as any).value ?? '')) ?? 'ltr';
  }

  const stack = [...el.childNodes].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (node.nodeType === 3) {
      const direction = firstStrongDirection(node.textContent ?? '');
      if (direction) return direction;
      continue;
    }
    if (node.nodeType !== 1) continue;
    const child = node as Element;
    if (child.hasAttribute('dir') || child.tagName === 'bdi' ||
        child.tagName === 'script' || child.tagName === 'style' || child.tagName === 'template') continue;
    for (let i = child.childNodes.length - 1; i >= 0; i--) stack.push(child.childNodes[i]);
  }
  return 'ltr';
}

function directionFor(el: Element): 'ltr' | 'rtl' {
  let current: Element | null = el;
  while (current) {
    const raw = (current.getAttribute('dir') ?? (current.tagName === 'bdi' ? 'auto' : null))?.trim().toLowerCase();
    if (raw === 'ltr' || raw === 'rtl') return raw;
    if (raw === 'auto') return autoDirection(current);
    current = current.parentElement;
  }
  return 'ltr';
}

function isTarget(el: Element): boolean {
  const doc = el.ownerDocument;
  const engine = (doc as any)?._engine;
  const href = String(engine?.currentUrl ?? (doc as any)?._location?.href ?? '');
  const hash = href.indexOf('#');
  if (hash < 0 || hash === href.length - 1) return false;
  const encodedFragment = href.slice(hash + 1);
  if (!encodedFragment) return false;
  let fragment = encodedFragment;
  try { fragment = decodeURIComponent(encodedFragment); } catch { /* conserva fragmentos malformados */ }

  const hasMatchingId = el.getAttribute('id') === fragment;
  const hasMatchingName = el.tagName === 'a' && el.getAttribute('name') === fragment;
  if (!hasMatchingId && !hasMatchingName) return false;
  const idTarget = doc?.getElementById(fragment) ?? null;
  if (idTarget) return idTarget === el;
  // HTML conserva el destino por <a name> cuando no hay ningún id coincidente.
  return hasMatchingName && doc?.getElementsByTagName('a').find(anchor => anchor.getAttribute('name') === fragment) === el;
}

// Structural selectors previously followed previous/nextElementSibling. Each
// step looked up the current node in its parent's array again. One direct
// walk preserves the same element ordering and ignores text/comment nodes.
function siblingOrdinal(el: Element, reverse: boolean, sameType: boolean): number {
  const siblings = el.parentNode?.childNodes;
  if (!siblings) return 1;
  const at = siblings.indexOf(el);
  if (at < 0) return 1;
  let ordinal = 1;
  const step = reverse ? 1 : -1;
  for (let i=at+step;i>=0 && i<siblings.length;i+=step) {
    const node = siblings[i];
    if (node.nodeType === 1 && (!sameType || (node as Element).tagName === el.tagName)) ordinal++;
  }
  return ordinal;
}
function childIndex(el: Element): number { return siblingOrdinal(el, false, false); }
function childIndexReverse(el: Element): number { return siblingOrdinal(el, true, false); }
function typeIndex(el: Element): number { return siblingOrdinal(el, false, true); }
function typeIndexReverse(el: Element): number { return siblingOrdinal(el, true, true); }

function typeCount(el: Element): number {
  let count = 0;
  for (const c of el.parentElement?.children ?? []) {
    if (c.tagName === el.tagName) count++;
  }
  return count;
}

// For a fully bounded dense child array, use native indexOf and charge the
// exact number of visited positions in a single budget operation. A short
// remaining budget keeps the original incremental failure boundary.
function selectorSiblingIndex(el: Element, nodes: Element['childNodes'], budget?: SelectorMatchBudget): number {
  let native = true;
  for (let current = budget; current; current = current.parent) {
    if (current.exceeded || current.remaining < nodes.length) { native = false; break; }
  }
  if (native) {
    const index = nodes.indexOf(el);
    chargeSelectorMatchBudget(budget, index < 0 ? nodes.length : index + 1);
    return index;
  }
  for (let cursor = 0; cursor < nodes.length; cursor++) {
    const child = nodes[cursor];
    chargeSelectorMatchBudget(budget);
    if (child === el) return cursor;
  }
  return -1;
}
function* previousElementSiblings(el: Element, budget?: SelectorMatchBudget): Generator<Element> {
  const parent = el.parentNode;
  if (!parent) return;
  const elementIndex = selectorSiblingIndex(el, parent.childNodes, budget);
  for (let cursor = elementIndex - 1; cursor >= 0; cursor--) {
    const child = parent.childNodes[cursor];
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === 1) yield child as Element;
  }
}
function* nextElementSiblings(el: Element, budget?: SelectorMatchBudget): Generator<Element> {
  const parent = el.parentNode;
  if (!parent) return;
  const children = parent.childNodes;
  const index = selectorSiblingIndex(el, children, budget);
  if (index < 0) return;
  for (let cursor=index+1;cursor<children.length;cursor++) {
    const child = children[cursor];
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === 1) yield child as Element;
  }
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
function* candidatesFor(
  el: Element,
  combinator: '' | '>' | '+' | '~',
  budget?: SelectorMatchBudget,
): Generator<Element> {
  if (combinator === '>') {
    for (const child of el.childNodes) {
      chargeSelectorMatchBudget(budget);
      if (child.nodeType === 1) yield child as Element;
    }
    return;
  }
  if (combinator === '') {
    for (const node of el.descendants()) {
      chargeSelectorMatchBudget(budget);
      if (node.nodeType === 1) yield node as Element;
    }
    return;
  }
  for (const sibling of nextElementSiblings(el, budget)) {
    yield sibling;
    if (combinator === '+') return;
  }
}

function isFormControl(el: Element): boolean {
  const tag = el.tagName;
  return tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' ||
         tag === 'form' || tag === 'fieldset' || tag === 'option' || tag === 'optgroup';
}

/** ¿Coincide un selector simple con el elemento? */
function namespaceMatches(
  el: Element,
  prefix: string | null | undefined,
  namespaces: NamespaceBindings | undefined,
): boolean {
  if (prefix === '*') return true;
  if (prefix === '') return el.namespaceURI === null;
  if (prefix !== undefined && prefix !== null) {
    const uri = namespaces?.prefixes[prefix];
    return uri !== undefined && el.namespaceURI === (uri || null);
  }
  const defaultNamespace = namespaces?.defaultNamespace;
  return defaultNamespace === undefined || el.namespaceURI === (defaultNamespace || null);
}

function namespaceForAttribute(
  prefix: string | null | undefined,
  namespaces: NamespaceBindings | undefined,
): string | null | undefined {
  if (prefix === undefined || prefix === null || prefix === '') return null;
  if (prefix === '*') return undefined; // all namespaces: checked by scanning attributes
  return namespaces?.prefixes[prefix];
}

export function matchesSimple(
  el: Element,
  s: SimpleSelector,
  scopeRoot: Element = el,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): boolean {
  matchWorkProfile.simpleChecks++;
  chargeSelectorMatchBudget(budget);
  switch (s.kind) {
    case 'universal': return namespaceMatches(el, s.namespacePrefix, namespaces);
    case 'type': {
      if (!namespaceMatches(el, s.namespacePrefix, namespaces)) return false;
      return el.namespaceURI === 'http://www.w3.org/1999/xhtml'
        ? el.tagName.toLowerCase() === s.name.toLowerCase()
        : el.tagName === s.name;
    }
    case 'id': return el.getAttribute('id') === s.name;
    case 'class': {
      chargeSelectorMatchBudget(budget, el.className.length + s.name.length);
      return el.classList.contains(s.name);
    }
    case 'attr': {
      const attributeNamespace = namespaceForAttribute(s.namespacePrefix, namespaces);
      const values: string[] = [];
      if (s.namespacePrefix === '*') {
        for (const name of el.getAttributeNames()) {
          chargeSelectorMatchBudget(budget, name.length + s.name.length + 1);
          const colon = name.indexOf(':');
          const localName = colon < 0 ? name : name.slice(colon + 1);
          if ((el.namespaceURI === 'http://www.w3.org/1999/xhtml' ? localName.toLowerCase() === s.name.toLowerCase() : localName === s.name)) {
            const value = el.getAttribute(name);
            if (value !== null) values.push(value);
          }
        }
      } else if (attributeNamespace !== undefined) {
        const value = el.getAttributeNS(attributeNamespace, s.name);
        if (value !== null) values.push(value);
      }
      if (values.length === 0) return false;
      if (s.op === null || s.value === null) return true;
      return values.some(value => {
        const actual = s.flag === 'i' ? value.toLowerCase() : value;
        const expected = s.flag === 'i' ? s.value!.toLowerCase() : s.value!;
        switch (s.op) {
          case '=': return actual === expected;
          case '^=': return expected !== '' && actual.startsWith(expected);
          case '$=': return expected !== '' && actual.endsWith(expected);
          case '*=': return expected !== '' && actual.includes(expected);
          case '~=': return actual.split(/\s+/).includes(expected);
          case '|=': return actual === expected || actual.startsWith(expected + '-');
        }
        return false;
      });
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
        // El atributo open también admite diálogos no modales; :modal depende
        // del estado establecido por showModal().
        case 'modal': return el.tagName === 'dialog' && !!st.modal && el.hasAttribute('open');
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
            if (n.nodeType === 1) return false;
            if (n.nodeType === 3) return (n as any).data.length === 0;
            return true;
          });
        }
        case 'first-child': return el.previousElementSibling === null && !!el.parentElement;
        case 'last-child': return el.nextElementSibling === null && !!el.parentElement;
        case 'only-child': return el.previousElementSibling === null && el.nextElementSibling === null && !!el.parentElement;
        case 'first-of-type': return typeIndex(el) === 1;
        case 'last-of-type': return typeIndexReverse(el) === 1;
        case 'only-of-type': return typeCount(el) === 1;
        case 'nth-child': return nthChildMatches(el, s.args, scopeRoot, false, namespaces, budget);
        case 'nth-last-child': return nthChildMatches(el, s.args, scopeRoot, true, namespaces, budget);
        case 'nth-of-type': return nthMatches(typeIndex(el), s.args);
        case 'nth-last-of-type': return nthMatches(typeIndexReverse(el), s.args);
        case 'not': {
          if (!s.args) return false;
          const inner = parseSelectorList(s.args);
          if (!inner) return false;
          return !inner.some(c => matchesComplex(el, c, scopeRoot, false, namespaces, budget));
        }
        case 'is': case 'where': {
          if (!s.args) return false;
          const inner = parseSelectorList(s.args);
          if (!inner) return false;
          return inner.some(c => matchesComplex(el, c, scopeRoot, false, namespaces, budget));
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
            for (const candidate of candidatesFor(el, combinator, budget)) {
              if (list.some((complex) => matchesComplex(candidate, complex, el, false, namespaces, budget))) return true;
            }
            return false;
          });
        }
        case 'link': return (el.tagName === 'a' || el.tagName === 'area') && el.hasAttribute('href');
        case 'visited': return false; // privacidad: nunca coincide
        case 'any-link': return (el.tagName === 'a' || el.tagName === 'area') && el.hasAttribute('href');
        case 'target': return isTarget(el);
        case 'default': return false;
        case 'lang': {
          if (!s.args) return false;
          chargeSelectorMatchBudget(budget, s.args.length);
          const language = inheritedLanguage(el, budget);
          const ranges = parseCssLanguageRanges(s.args);
          if (!ranges) return false;
          return ranges.some(range => range.value === '' ? range.isString && !language.tagged
            : language.tagged && language.value !== null && languageRangeMatches(language.value, range.value));
        }
        case 'scope': return el === scopeRoot;
        case 'indeterminate': return false;
        case 'fullscreen': return false;
        case 'dir': return /^(ltr|rtl)$/i.test(s.args ?? '') && directionFor(el) === s.args!.toLowerCase();
        case 'host': case 'host-context': return false;
        default: return false;
      }
    }
  }
}

/** ¿Coincide un selector complejo con el elemento? (matcheo derecha→izquierda) */
export function matchesComplex(
  el: Element,
  complex: Complex,
  scopeRoot: Element = el,
  enforceScopeBoundary = false,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): boolean {
  chargeSelectorMatchBudget(budget);
  const { compounds, combinators } = complex;
  const last = compounds.length - 1;
  if (!matchesCompound(el, compounds[last], scopeRoot, namespaces, budget)) return false;
  return matchRest(el, compounds, combinators, last - 1, scopeRoot, enforceScopeBoundary, namespaces, budget);
}

function matchRest(
  el: Element,
  compounds: Complex['compounds'],
  combinators: Complex['combinators'],
  idx: number,
  scopeRoot: Element,
  enforceScopeBoundary = false,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): boolean {
  chargeSelectorMatchBudget(budget);
  if (idx < 0) return true;
  // A scoped selector may use the scope root as its leftmost compound, but it
  // cannot continue matching through ancestors outside that root.
  if (enforceScopeBoundary && el === scopeRoot) return false;
  const comb = combinators[idx];
  const compound = compounds[idx];
  switch (comb) {
    case 'descendant': {
      let p = el.parentElement;
      while (p) {
        chargeSelectorMatchBudget(budget);
        if (matchesCompound(p, compound, scopeRoot, namespaces, budget) && matchRest(p, compounds, combinators, idx - 1, scopeRoot, enforceScopeBoundary, namespaces, budget)) return true;
        if (enforceScopeBoundary && p === scopeRoot) break;
        p = p.parentElement;
      }
      return false;
    }
    case 'child': {
      const p = el.parentElement;
      return !!p && matchesCompound(p, compound, scopeRoot, namespaces, budget) && matchRest(p, compounds, combinators, idx - 1, scopeRoot, enforceScopeBoundary, namespaces, budget);
    }
    case 'nextSibling': {
      if (enforceScopeBoundary && el === scopeRoot) return false;
      const previous = previousElementSiblings(el, budget).next();
      const prev = previous.done ? null : previous.value;
      if (prev && matchesCompound(prev, compound, scopeRoot, namespaces, budget)) {
        return matchRest(prev, compounds, combinators, idx - 1, scopeRoot, enforceScopeBoundary, namespaces, budget);
      }
      return false;
    }
    case 'sibling': {
      if (enforceScopeBoundary && el === scopeRoot) return false;
      for (const prev of previousElementSiblings(el, budget)) {
        if (matchesCompound(prev, compound, scopeRoot, namespaces, budget)
          && matchRest(prev, compounds, combinators, idx - 1, scopeRoot, enforceScopeBoundary, namespaces, budget)) return true;
      }
      return false;
    }
  }
}

export function matchesCompound(
  el: Element,
  compound: { simples: SimpleSelector[] },
  scopeRoot: Element = el,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): boolean {
  matchWorkProfile.compounds++;
  chargeSelectorMatchBudget(budget);
  for (const s of compound.simples) {
    if (s.kind === 'pseudoElement') continue;
    if (!matchesSimple(el, s, scopeRoot, namespaces, budget)) return false;
  }
  return true;
}

/** API pública: ¿coincide el elemento con el selector (lista)? */
export function matchesSelector(
  el: Element,
  selector: string,
  ast?: SelectorList | null,
  scopeRoot: Element = el,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): boolean {
  if (!ast) chargeSelectorMatchBudget(budget, selector.length);
  const list = ast ?? parseSelectorList(selector);
  if (!list) return false;
  return list.some(c => matchesComplex(el, c, scopeRoot, false, namespaces, budget));
}

/**
 * Versión para el motor de estilos: permite pseudoelementos
 * (::before/::after). Devuelve el pseudoelemento si el selector lo apunta.
 */
export function matchForStyle(
  el: Element,
  complex: Complex,
  scopeRoot: Element = (el.ownerDocument as any)?.documentElement ?? el,
  enforceScopeBoundary = false,
  namespaces?: NamespaceBindings,
  budget?: SelectorMatchBudget,
): string | null | false {
  const matchBudget = budget ?? createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK);
  // false = no coincide; null = coincide sin pseudoelemento; 'before'/'after' = pseudoelemento
  matchWorkProfile.matchForStyle++;
  const last = complex.compounds[complex.compounds.length - 1];
  matchWorkProfile.rightmostSimples += last.simples.length;
  if (last.simples.length > 1) matchWorkProfile.multiRightmost++;
  let peSimple: Extract<SimpleSelector, { kind: 'pseudoElement' }> | undefined;
  let nonPseudoCount = 0;
  for (const simple of last.simples) {
    chargeSelectorMatchBudget(matchBudget);
    if (simple.kind === 'pseudoElement') peSimple = simple;
    else nonPseudoCount++;
  }
  if (nonPseudoCount !== last.simples.length) matchWorkProfile.pseudoRightmost++;
  const compoundWithoutPe = nonPseudoCount === last.simples.length
    ? last : { simples: last.simples.filter(simple => simple.kind !== 'pseudoElement') };
  if (compoundWithoutPe.simples.length === 0 && complex.compounds.length === 1) {
    // Solo pseudoelemento, p.ej. ::before
    return peSimple?.name ?? null;
  }
  if (!matchesCompound(el, compoundWithoutPe, scopeRoot, namespaces, matchBudget)) return false;
  if (!matchRest(el, complex.compounds, complex.combinators,
    complex.compounds.length - 2, scopeRoot, enforceScopeBoundary, namespaces, matchBudget)) {
    return false;
  }
  return peSimple?.name ?? null;
}
