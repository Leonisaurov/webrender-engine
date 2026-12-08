// Matcher de selectores — determina si un elemento coincide con un selector,
// con soporte de pseudoclases de estado, estructurales y de negación.

import { ELEMENT_NODE, Element } from '../dom/nodes';
import { MAX_DOM_NODE_SEQUENCE_LENGTH } from '../dom/limits';
import {
  parseSelectorList, parseNth, parseNthSelectorArgument,
  SelectorList, Complex, SimpleSelector, NamespaceBindings,
} from './selector';
import { strongBidiDirection } from './unicode-bidi';
import { canonicalizeLanguageTag, languageRangeMatches, parseCssLanguageRanges } from './language';
export { parseSelectorList };

export const MAX_DOM_SELECTOR_LENGTH = 4_096;
export const MAX_DOM_SELECTOR_RESULTS = MAX_DOM_NODE_SEQUENCE_LENGTH;
export const MAX_DOM_SELECTOR_MATCH_WORK = 1_048_576;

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

export interface SelectorMatchBudget {
  readonly maxWork: number;
  remaining: number;
  readonly parent?: SelectorMatchBudget;
  exceeded: boolean;
}

/** Work allowed across all selector checks in one complete CSS recascade. */
export const MAX_CSS_RECASCADE_SELECTOR_MATCH_WORK = 16_777_216;

export class SelectorMatchBudgetExceededError extends Error {
  constructor(maxWork: number) {
    super(`CSS selector matching exceeds the ${maxWork}-work limit`);
  }
}

export function createSelectorMatchBudget(maxWork: number, parent?: SelectorMatchBudget): SelectorMatchBudget {
  const limit = Math.max(0, Math.floor(maxWork));
  return { maxWork: limit, remaining: limit, parent, exceeded: false };
}

export function chargeSelectorMatchBudget(budget?: SelectorMatchBudget, work = 1): void {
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

function nthMatches(index: number, arg: string | null, budget?: SelectorMatchBudget): boolean {
  if (!arg) return false;
  chargeSelectorMatchBudget(budget, arg.length);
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
  chargeSelectorMatchBudget(budget, arg.length);
  const nth = parseNthSelectorArgument(arg);
  if (!nth || !parseNth(nth.formula)) return false;
  if (!nth.selectors) {
    return nthMatches(fromEnd ? childIndexReverse(el, budget) : childIndex(el, budget), nth.formula, budget);
  }
  const selectorList = parseSelectorList(nth.selectors);
  const parent = el.parentElement;
  if (!selectorList || !parent) return false;
  const matchingSiblings: Element[] = [];
  for (const node of parent.childNodes) {
    chargeSelectorMatchBudget(budget);
    if (node.nodeType !== ELEMENT_NODE) continue;
    const sibling = node as Element;
    if (selectorList.some(selector => matchesComplex(sibling, selector, scopeRoot, false, namespaces, budget))) {
      matchingSiblings.push(sibling);
    }
  }
  const position = matchingSiblings.indexOf(el);
  if (position < 0) return false;
  const index = fromEnd ? matchingSiblings.length - position : position + 1;
  return nthMatches(index, nth.formula, budget);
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

function firstStrongDirection(text: string, budget?: SelectorMatchBudget): 'ltr' | 'rtl' | null {
  for (const char of text) {
    chargeSelectorMatchBudget(budget);
    const direction = strongBidiDirection(char.codePointAt(0)!);
    if (direction) return direction;
  }
  return null;
}

function autoDirection(el: Element, budget?: SelectorMatchBudget): 'ltr' | 'rtl' {
  if (el.tagName === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'tel') return 'ltr';
    return firstStrongDirection(String((el as any).value ?? ''), budget) ?? 'ltr';
  }
  if (el.tagName === 'textarea' && (el as any)._value !== null) {
    return firstStrongDirection(String((el as any).value ?? ''), budget) ?? 'ltr';
  }

  const stack: Array<{ parent: Element; index: number }> = [{ parent: el, index: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.parent.childNodes.length) {
      stack.pop();
      continue;
    }
    const node = frame.parent.childNodes[frame.index++];
    chargeSelectorMatchBudget(budget);
    if (node.nodeType === 3) {
      const direction = firstStrongDirection(node.textContent ?? '', budget);
      if (direction) return direction;
      continue;
    }
    if (node.nodeType !== 1) continue;
    const child = node as Element;
    if (child.hasAttribute('dir') || child.tagName === 'bdi' ||
        child.tagName === 'script' || child.tagName === 'style' || child.tagName === 'template') continue;
    stack.push({ parent: child, index: 0 });
  }
  return 'ltr';
}

function directionFor(el: Element, budget?: SelectorMatchBudget): 'ltr' | 'rtl' {
  let current: Element | null = el;
  while (current) {
    chargeSelectorMatchBudget(budget);
    const raw = (current.getAttribute('dir') ?? (current.tagName === 'bdi' ? 'auto' : null))?.trim().toLowerCase();
    if (raw === 'ltr' || raw === 'rtl') return raw;
    if (raw === 'auto') return autoDirection(current, budget);
    current = current.parentElement;
  }
  return 'ltr';
}

function isTarget(el: Element, budget?: SelectorMatchBudget): boolean {
  const doc = el.ownerDocument;
  const engine = (doc as any)?._engine;
  const href = String(engine?.currentUrl ?? (doc as any)?._location?.href ?? '');
  const hash = href.indexOf('#');
  if (hash < 0 || hash === href.length - 1) return false;
  chargeSelectorMatchBudget(budget, href.length - hash - 1);
  const encodedFragment = href.slice(hash + 1);
  if (!encodedFragment) return false;
  let fragment = encodedFragment;
  try { fragment = decodeURIComponent(encodedFragment); } catch { /* conserva fragmentos malformados */ }

  const hasMatchingId = el.getAttribute('id') === fragment;
  const hasMatchingName = el.tagName === 'a' && el.getAttribute('name') === fragment;
  if (!hasMatchingId && !hasMatchingName) return false;
  let idTarget: Element | null = null;
  if (doc) {
    for (const node of doc.descendants()) {
      chargeSelectorMatchBudget(budget);
      if (node.nodeType === ELEMENT_NODE && (node as Element).getAttribute('id') === fragment) {
        idTarget = node as Element;
        break;
      }
    }
  }
  if (idTarget) return idTarget === el;
  // HTML conserva el destino por <a name> cuando no hay ningún id coincidente.
  if (!hasMatchingName || !doc) return false;
  for (const node of doc.descendants()) {
    chargeSelectorMatchBudget(budget);
    if (node.nodeType === ELEMENT_NODE && (node as Element).tagName === 'a'
      && (node as Element).getAttribute('name') === fragment) {
      return node === el;
    }
  }
  return false;
}

function childIndex(el: Element, budget?: SelectorMatchBudget): number {
  const parent = el.parentNode;
  if (!parent) return 0;
  let index = 0;
  for (const child of parent.childNodes) {
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === ELEMENT_NODE && ++index && child === el) return index;
  }
  return 0;
}
function childIndexReverse(el: Element, budget?: SelectorMatchBudget): number {
  const parent = el.parentNode;
  if (!parent) return 0;
  let index = 0;
  for (let cursor = parent.childNodes.length - 1; cursor >= 0; cursor--) {
    const child = parent.childNodes[cursor];
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === ELEMENT_NODE && ++index && child === el) return index;
  }
  return 0;
}
function typeIndex(el: Element, budget?: SelectorMatchBudget): number {
  const parent = el.parentNode;
  if (!parent) return 0;
  let index = 0;
  for (const child of parent.childNodes) {
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === ELEMENT_NODE && (child as Element).tagName === el.tagName) index++;
    if (child === el) return index;
  }
  return 0;
}
function typeIndexReverse(el: Element, budget?: SelectorMatchBudget): number {
  const parent = el.parentNode;
  if (!parent) return 0;
  let index = 0;
  for (let cursor = parent.childNodes.length - 1; cursor >= 0; cursor--) {
    const child = parent.childNodes[cursor];
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === ELEMENT_NODE && (child as Element).tagName === el.tagName) index++;
    if (child === el) return index;
  }
  return 0;
}
function typeCount(el: Element, budget?: SelectorMatchBudget): number {
  let count = 0;
  for (const child of el.parentNode?.childNodes ?? []) {
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === ELEMENT_NODE && (child as Element).tagName === el.tagName) count++;
  }
  return count;
}

function* previousElementSiblings(el: Element, budget?: SelectorMatchBudget): Generator<Element> {
  const parent = el.parentNode;
  if (!parent) return;
  let elementIndex = -1;
  for (let cursor = 0; cursor < parent.childNodes.length; cursor++) {
    const child = parent.childNodes[cursor];
    chargeSelectorMatchBudget(budget);
    if (child === el) { elementIndex = cursor; break; }
  }
  for (let cursor = elementIndex - 1; cursor >= 0; cursor--) {
    const child = parent.childNodes[cursor];
    chargeSelectorMatchBudget(budget);
    if (child.nodeType === ELEMENT_NODE) yield child as Element;
  }
}

function* nextElementSiblings(el: Element, budget?: SelectorMatchBudget): Generator<Element> {
  const parent = el.parentNode;
  if (!parent) return;
  let found = false;
  for (const child of parent.childNodes) {
    chargeSelectorMatchBudget(budget);
    if (child === el) { found = true; continue; }
    if (found && child.nodeType === ELEMENT_NODE) yield child as Element;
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

/** Candidatos perezosos de un selector relativo para :has(rel). */
function* candidatesFor(
  el: Element,
  combinator: '' | '>' | '+' | '~',
  budget?: SelectorMatchBudget,
): Generator<Element> {
  if (combinator === '>') {
    for (const child of el.childNodes) {
      chargeSelectorMatchBudget(budget);
      if (child.nodeType === ELEMENT_NODE) yield child as Element;
    }
    return;
  }
  if (combinator === '') {
    for (const node of el.descendants()) {
      chargeSelectorMatchBudget(budget);
      if (node.nodeType === ELEMENT_NODE) yield node as Element;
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

function checkValidity(el: Element, budget?: SelectorMatchBudget): boolean {
  const value = String((el as any).value ?? '');
  const pattern = el.getAttribute('pattern') ?? '';
  chargeSelectorMatchBudget(budget, value.length + pattern.length);
  return el.checkValidity();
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
  chargeSelectorMatchBudget(budget);
  switch (s.kind) {
    case 'universal': return namespaceMatches(el, s.namespacePrefix, namespaces);
    case 'type': {
      chargeSelectorMatchBudget(budget, el.tagName.length + s.name.length);
      if (!namespaceMatches(el, s.namespacePrefix, namespaces)) return false;
      return el.namespaceURI === 'http://www.w3.org/1999/xhtml'
        ? el.tagName.toLowerCase() === s.name.toLowerCase()
        : el.tagName === s.name;
    }
    case 'id': {
      const id = el.getAttribute('id') ?? '';
      chargeSelectorMatchBudget(budget, id.length);
      return id === s.name;
    }
    case 'class': {
      chargeSelectorMatchBudget(budget, el.className.length + s.name.length);
      return el.classList.contains(s.name);
    }
    case 'attr': {
      const attributeNamespace = namespaceForAttribute(s.namespacePrefix, namespaces);
      if (attributeNamespace === undefined && s.namespacePrefix !== '*') return false;
      const html = el.namespaceURI === 'http://www.w3.org/1999/xhtml';
      const matchesValue = (value: string): boolean => {
        if (s.op === null || s.value === null) return true;
        chargeSelectorMatchBudget(budget, value.length + s.value.length);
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
      };

      for (const [qualifiedName, value] of el._attrs) {
        chargeSelectorMatchBudget(budget, qualifiedName.length + s.name.length + 1);
        const colon = qualifiedName.indexOf(':');
        const localName = colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
        const localMatches = html
          ? localName.toLowerCase() === s.name.toLowerCase()
          : localName === s.name;
        if (!localMatches) continue;
        const namespace = el._attributeNamespaces.get(qualifiedName) ?? null;
        if (s.namespacePrefix !== '*' && namespace !== attributeNamespace) continue;
        if (matchesValue(value)) return true;
        if (s.namespacePrefix !== '*') return false;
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
          let current: Element | null = active;
          while (current) {
            chargeSelectorMatchBudget(budget);
            if (current === el) return true;
            current = current.parentElement;
          }
          return false;
        }
        // El atributo open también admite diálogos no modales; :modal depende
        // del estado establecido por showModal().
        case 'modal': return el.tagName === 'dialog' && !!st.modal && el.hasAttribute('open');
        case 'defined': return true;
        case 'user-invalid': return isFormControl(el) ? !checkValidity(el, budget) : false;
        case 'active': return !!st.active;
        case 'focus': return !!st.focus;
        case 'focus-visible': return !!st.focusVisible;
        case 'checked': return !!el.checked;
        case 'disabled': return !!el.disabled;
        case 'enabled': return isFormControl(el) ? !el.disabled : false;
        case 'valid': return isFormControl(el) ? checkValidity(el, budget) : false;
        case 'invalid': return isFormControl(el) ? !checkValidity(el, budget) : false;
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
          const value = el.value ?? '';
          chargeSelectorMatchBudget(budget, value.length);
          return el.hasAttribute('placeholder') && value === '';
        }
        case 'empty': {
          for (const node of el.childNodes) {
            chargeSelectorMatchBudget(budget);
            if (node.nodeType === ELEMENT_NODE) return false;
            if (node.nodeType === 3 && (node as any).data.length > 0) return false;
          }
          return true;
        }
        case 'first-child': return childIndex(el, budget) === 1 && !!el.parentElement;
        case 'last-child': return childIndexReverse(el, budget) === 1 && !!el.parentElement;
        case 'only-child': return childIndex(el, budget) === 1 && childIndexReverse(el, budget) === 1 && !!el.parentElement;
        case 'first-of-type': return typeIndex(el, budget) === 1;
        case 'last-of-type': return typeIndexReverse(el, budget) === 1;
        case 'only-of-type': return typeCount(el, budget) === 1;
        case 'nth-child': return nthChildMatches(el, s.args, scopeRoot, false, namespaces, budget);
        case 'nth-last-child': return nthChildMatches(el, s.args, scopeRoot, true, namespaces, budget);
        case 'nth-of-type': return nthMatches(typeIndex(el, budget), s.args);
        case 'nth-last-of-type': return nthMatches(typeIndexReverse(el, budget), s.args);
        case 'not': {
          if (!s.args) return false;
          chargeSelectorMatchBudget(budget, s.args.length);
          const inner = parseSelectorList(s.args);
          if (!inner) return false;
          return !inner.some(c => matchesComplex(el, c, scopeRoot, false, namespaces, budget));
        }
        case 'is': case 'where': {
          if (!s.args) return false;
          chargeSelectorMatchBudget(budget, s.args.length);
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
          chargeSelectorMatchBudget(budget, rel.length);
          // Cada rama de la lista puede llevar su propio combinador.
          const branches = splitTopLevel(rel);
          for (const branch of branches) {
            let combinator: '' | '>' | '+' | '~' = '';
            let rest = branch.trim();
            if (rest.startsWith('>')) { combinator = '>'; rest = rest.slice(1).trim(); }
            else if (rest.startsWith('+')) { combinator = '+'; rest = rest.slice(1).trim(); }
            else if (rest.startsWith('~')) { combinator = '~'; rest = rest.slice(1).trim(); }
            if (!rest) continue;
            const list = parseSelectorList(rest);
            if (!list) continue;
            for (const candidate of candidatesFor(el, combinator, budget)) {
              if (list.some((complex) => matchesComplex(candidate, complex, el, false, namespaces, budget))) return true;
            }
          }
          return false;
        }
        case 'link': return (el.tagName === 'a' || el.tagName === 'area') && el.hasAttribute('href');
        case 'visited': return false; // privacidad: nunca coincide
        case 'any-link': return (el.tagName === 'a' || el.tagName === 'area') && el.hasAttribute('href');
        case 'target': return isTarget(el, budget);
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
        case 'dir': {
          chargeSelectorMatchBudget(budget, s.args?.length ?? 0);
          return /^(ltr|rtl)$/i.test(s.args ?? '') && directionFor(el, budget) === s.args!.toLowerCase();
        }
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
        if (matchesCompound(p, compound, scopeRoot, namespaces, budget)
          && matchRest(p, compounds, combinators, idx - 1, scopeRoot, enforceScopeBoundary, namespaces, budget)) return true;
        if (enforceScopeBoundary && p === scopeRoot) break;
        p = p.parentElement;
      }
      return false;
    }
    case 'child': {
      const p = el.parentElement;
      return !!p && matchesCompound(p, compound, scopeRoot, namespaces, budget)
        && matchRest(p, compounds, combinators, idx - 1, scopeRoot, enforceScopeBoundary, namespaces, budget);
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
  const last = complex.compounds[complex.compounds.length - 1];
  let peSimple: Extract<SimpleSelector, { kind: 'pseudoElement' }> | undefined;
  let hasNonPseudoElementSimple = false;
  for (const simple of last.simples) {
    chargeSelectorMatchBudget(matchBudget);
    if (simple.kind === 'pseudoElement') peSimple = simple;
    else hasNonPseudoElementSimple = true;
  }
  if (!hasNonPseudoElementSimple && complex.compounds.length === 1) {
    // Solo pseudoelemento, p.ej. ::before
    return peSimple?.name ?? null;
  }
  if (!matchesCompound(el, last, scopeRoot, namespaces, matchBudget)) return false;
  if (!matchRest(el, complex.compounds, complex.combinators,
    complex.compounds.length - 2, scopeRoot, enforceScopeBoundary, namespaces, matchBudget)) {
    return false;
  }
  return peSimple?.name ?? null;
}
