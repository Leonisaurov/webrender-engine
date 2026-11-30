const IDENTIFIER_START = /[a-zA-Z_\\-]/;
const IDENTIFIER_CHAR = /[a-zA-Z0-9_\\-]/;

export function splitTopLevel(input, delimiter = ',') {
  const result = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (escaped) { escaped = false; continue; }
    if (character === '\\') { escaped = true; continue; }
    if (quote) { if (character === quote) quote = null; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth--;
    else if ((typeof delimiter === 'string' && character === delimiter) || (delimiter instanceof RegExp && delimiter.test(character)) && depth === 0) {
      result.push(input.slice(start, index).trim());
      start = index + 1;
    }
  }
  result.push(input.slice(start).trim());
  return result.filter(Boolean);
}

export function parseSelectorList(input) {
  return splitTopLevel(input).map(parseSelector).filter(Boolean);
}

export function parseSelector(input) {
  let source = input.trim();
  let pseudoElement = null;
  let depth = 0;
  let quote = null;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quote) { if (character === quote && source[index - 1] !== '\\') quote = null; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth--;
    else if (character === ':' && depth === 0 && source[index + 1] === ':') {
      const parsed = readPseudo(source, index + 1);
      pseudoElement = parsed.name;
      source = source.slice(0, index).trim();
      break;
    }
  }
  const compounds = [];
  const combinators = [];
  let index = 0;
  let compoundStart = 0;
  depth = 0;
  quote = null;
  let escaped = false;
  while (index <= source.length) {
    const character = source[index];
    if (escaped) { escaped = false; index++; continue; }
    if (character === '\\') { escaped = true; index++; continue; }
    if (quote) { if (character === quote) quote = null; index++; continue; }
    if (character === '"' || character === "'") { quote = character; index++; continue; }
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth--;
    const atEnd = index === source.length;
    if (depth === 0 && (atEnd || /\s|\+|>|~/.test(character || ''))) {
      const compound = parseCompound(source.slice(compoundStart, index).trim());
      if (compound.tests.length || compound.tag) compounds.push(compound);
      if (atEnd) break;
      index++;
      while (index < source.length && /\s/.test(source[index])) index++;
      let combinator = ' ';
      if (/[>+~]/.test(source[index] || '')) {
        combinator = source[index++];
        while (index < source.length && /\s/.test(source[index])) index++;
      }
      combinators.push(combinator);
      compoundStart = index;
      continue;
    }
    index++;
  }
  if (!compounds.length) return null;
  let ids = 0;
  let classes = 0;
  let types = 0;
  for (const compound of compounds) {
    ids += compound.specificity[0];
    classes += compound.specificity[1];
    types += compound.specificity[2];
    if (compound.tag && compound.tag !== '*') types++;
  }
  if (pseudoElement) types++;
  return { compounds, combinators, pseudoElement, specificity: [ids, classes, types], source: input.trim() };
}

function parseCompound(source) {
  const tests = [];
  let tag = null;
  let index = 0;
  if (source[index] === '*') { tag = '*'; index++; }
  else if (IDENTIFIER_START.test(source[index] || '')) {
    const start = index;
    index = readIdentifier(source, index);
    tag = unescapeIdentifier(source.slice(start, index)).toLowerCase();
  }
  while (index < source.length) {
    const character = source[index];
    if (character === '#' || character === '.') {
      index++;
      const start = index;
      index = readIdentifier(source, index);
      tests.push({ type: character === '#' ? 'id' : 'class', value: unescapeIdentifier(source.slice(start, index)) });
    } else if (character === '[') {
      const parsed = readAttribute(source, index);
      tests.push(parsed.test);
      index = parsed.end;
    } else if (character === ':') {
      const parsed = readPseudo(source, index);
      tests.push(parsed.test);
      index = parsed.end;
    } else {
      index++;
    }
  }
  const specificity = [0, 0, 0];
  for (const test of tests) {
    if (test.type === 'id') specificity[0]++;
    else if (['class', 'attribute', 'pseudo-class'].includes(test.type)) specificity[1]++;
  }
  return { tag, tests, specificity };
}

function readPseudo(source, start) {
  let index = start + 1;
  if (source[index] === ':') index++;
  const nameStart = index;
  index = readIdentifier(source, index);
  const name = source.slice(nameStart, index).toLowerCase();
  let argument = null;
  if (source[index] === '(') {
    const parsed = readParenthesized(source, index);
    argument = parsed.value.trim();
    index = parsed.end;
  }
  return { name, argument, end: index, test: { type: 'pseudo-class', name, argument } };
}

function readAttribute(source, start) {
  let index = start + 1;
  while (/\s/.test(source[index] || '')) index++;
  const nameStart = index;
  index = readIdentifier(source, index);
  const name = unescapeIdentifier(source.slice(nameStart, index)).toLowerCase();
  while (/\s/.test(source[index] || '')) index++;
  let operator = null;
  let value = null;
  let flag = null;
  if (source[index] === ']') return { test: { type: 'attribute', name, operator: null }, end: index + 1 };
  for (const candidate of ['~=', '|=', '^=', '$=', '*=', '=']) {
    if (source.startsWith(candidate, index)) { operator = candidate; index += candidate.length; break; }
  }
  if (!operator) throw new Error(`Invalid attribute selector near ${source.slice(start)}`);
  while (/\s/.test(source[index] || '')) index++;
  if (source[index] === '"' || source[index] === "'") {
    const quote = source[index++];
    const valueStart = index;
    while (index < source.length && source[index] !== quote) index++;
    value = unescapeIdentifier(source.slice(valueStart, index));
    index++;
  } else {
    const valueStart = index;
    while (index < source.length && source[index] !== ']' && !/\s/.test(source[index])) index++;
    value = unescapeIdentifier(source.slice(valueStart, index));
  }
  while (/\s/.test(source[index] || '')) index++;
  if (/[a-zA-Z]/.test(source[index] || '')) {
    const flagStart = index;
    index = readIdentifier(source, index);
    flag = source.slice(flagStart, index).toLowerCase();
  }
  while (source[index] !== ']' && index < source.length) index++;
  return { test: { type: 'attribute', name, operator, value, flag }, end: index + 1 };
}

function readParenthesized(source, start) {
  let depth = 1;
  let quote = null;
  let index = start + 1;
  const valueStart = index;
  while (index < source.length && depth) {
    const character = source[index];
    if (quote) { if (character === quote && source[index - 1] !== '\\') quote = null; }
    else if (character === '"' || character === "'") quote = character;
    else if (character === '(') depth++;
    else if (character === ')') depth--;
    index++;
  }
  return { value: source.slice(valueStart, index - 1), end: index };
}

function readIdentifier(source, start) {
  let index = start;
  while (index < source.length && (IDENTIFIER_CHAR.test(source[index]) || source[index] === '\\')) {
    if (source[index] === '\\' && /[0-9a-fA-F]/.test(source[index + 1] || '')) {
      index++;
      while (/[0-9a-fA-F]/.test(source[index] || '') || (/\s/.test(source[index] || '') && /\s/.test(source[index + 1] || ''))) index++;
    } else index++;
  }
  return index;
}

function unescapeIdentifier(value) {
  return value.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex, character) => hex ? String.fromCodePoint(parseInt(hex, 16)) : character);
}

export function matchesSelector(element, selectorList) {
  if (element.nodeType !== 1) return false;
  const selectors = typeof selectorList === 'string' ? parseSelectorList(selectorList) : Array.isArray(selectorList) ? selectorList : [selectorList];
  return selectors.some((selector) => selector && matchesParsed(element, selector));
}

function matchesParsed(element, selector) {
  if (!matchesCompound(element, selector.compounds.at(-1))) return false;
  let current = element;
  for (let index = selector.compounds.length - 2; index >= 0; index--) {
    const combinator = selector.combinators[index];
    const expected = selector.compounds[index];
    if (combinator === '>') {
      current = current.parentElement;
      if (!current || !matchesCompound(current, expected)) return false;
    } else if (combinator === '+') {
      current = current.previousElementSibling;
      if (!current || !matchesCompound(current, expected)) return false;
    } else if (combinator === '~') {
      current = current.previousElementSibling;
      while (current && !matchesCompound(current, expected)) current = current.previousElementSibling;
      if (!current) return false;
    } else {
      current = current.parentElement;
      while (current && !matchesCompound(current, expected)) current = current.parentElement;
      if (!current) return false;
    }
  }
  return true;
}

function matchesCompound(element, compound) {
  if (compound.tag && compound.tag !== '*' && element.localName !== compound.tag) return false;
  return compound.tests.every((test) => matchesTest(element, test));
}

function matchesTest(element, test) {
  switch (test.type) {
    case 'id': return element.id === test.value;
    case 'class': return element.classList.contains(test.value);
    case 'attribute': {
      const actual = element.getAttribute(test.name);
      if (actual === null) return false;
      if (!test.operator) return true;
      const insensitive = test.flag === 'i';
      const left = insensitive ? actual.toLowerCase() : actual;
      const right = insensitive ? test.value.toLowerCase() : test.value;
      switch (test.operator) {
        case '=': return left === right;
        case '~=': return left.split(/\s+/).includes(right);
        case '|=': return left === right || left.startsWith(`${right}-`);
        case '^=': return left.startsWith(right);
        case '$=': return left.endsWith(right);
        case '*=': return left.includes(right);
        default: return false;
      }
    }
    case 'pseudo-class': return matchesPseudoClass(element, test);
    default: return false;
  }
}

function matchesPseudoClass(element, test) {
  const name = test.name;
  const parent = element.parentElement;
  const siblings = parent?.children || [];
  const index = siblings.indexOf(element);
  switch (name) {
    case 'root': return element === element.ownerDocument.documentElement;
    case 'scope': return element === element.ownerDocument._queryScope || element.ownerDocument.documentElement;
    case 'first-child': return index === 0;
    case 'last-child': return index === siblings.length - 1;
    case 'only-child': return siblings.length === 1;
    case 'first-of-type': return siblings.filter((sibling) => sibling.localName === element.localName)[0] === element;
    case 'last-of-type': return siblings.filter((sibling) => sibling.localName === element.localName).at(-1) === element;
    case 'only-of-type': return siblings.filter((sibling) => sibling.localName === element.localName).length === 1;
    case 'nth-child': return matchesNth(index + 1, test.argument);
    case 'nth-last-child': return matchesNth(siblings.length - index, test.argument);
    case 'nth-of-type': return matchesNth(siblings.slice(0, index).filter((sibling) => sibling.localName === element.localName).length + 1, test.argument);
    case 'nth-last-of-type': return matchesNth(siblings.slice(index + 1).filter((sibling) => sibling.localName === element.localName).length + 1, test.argument);
    case 'empty': return !element.childNodes.some((node) => node.nodeType === 1 || (node.nodeType === 3 && node.data.length));
    case 'not': return !parseSelectorList(test.argument).some((selector) => matchesParsed(element, selector));
    case 'is': case 'where': return parseSelectorList(test.argument).some((selector) => matchesParsed(element, selector));
    case 'has': return matchesHas(element, test.argument);
    case 'hover': return element._pseudoState?.hover === true;
    case 'active': return element._pseudoState?.active === true;
    case 'focus': return element.ownerDocument?.activeElement === element;
    case 'focus-visible': return element.ownerDocument?.activeElement === element && element.ownerDocument._keyboardModality !== false;
    case 'focus-within': {
      let current = element;
      while (current) { if (current.ownerDocument?.activeElement === current) return true; current = current.children.length === 1 ? current.children[0] : null; }
      return element.contains?.(element.ownerDocument?.activeElement) || false;
    }
    case 'checked': return element.checked === true || element.hasAttribute('checked') || element.hasAttribute('selected');
    case 'disabled': return element.hasAttribute('disabled') || element.closest('fieldset[disabled]') !== null;
    case 'enabled': return !element.hasAttribute('disabled') && ['input', 'button', 'select', 'textarea', 'option'].includes(element.localName);
    case 'required': return element.hasAttribute('required');
    case 'optional': return !element.hasAttribute('required');
    case 'valid': return element.getAttribute('aria-invalid') !== 'true';
    case 'invalid': case 'user-invalid': return element.getAttribute('aria-invalid') === 'true';
    case 'read-only': return element.hasAttribute('readonly');
    case 'read-write': return !element.hasAttribute('readonly') && !element.hasAttribute('disabled');
    case 'link': case 'any-link': return ['a', 'area'].includes(element.localName) && element.hasAttribute('href');
    case 'visited': return false;
    case 'target': return element.ownerDocument?._locationHash === `#${element.id}`;
    case 'lang': return (element.getAttribute('lang') || element.closest('[lang]')?.getAttribute('lang') || '').toLowerCase().startsWith(test.argument.toLowerCase());
    case 'defined': return true;
    case 'modal': return element.localName === 'dialog' && element.hasAttribute('open');
    case 'fullscreen': return false;
    case 'placeholder-shown': return ['input', 'textarea'].includes(element.localName) && !element.value && element.hasAttribute('placeholder');
    default: return false;
  }
}

function matchesHas(element, argument) {
  for (const selectorText of splitTopLevel(argument)) {
    let selector = selectorText.trim();
    let combinator = ' ';
    if (/^[>+~]/.test(selector)) { combinator = selector[0]; selector = selector.slice(1).trim(); }
    const parsed = parseSelector(selector);
    if (!parsed) continue;
    const candidates = [...traverseElements(element)];
    for (const candidate of candidates) {
      if (combinator === '>' && candidate.parentElement !== element) continue;
      if (combinator === '+' && candidate.previousElementSibling !== element) continue;
      if (combinator === '~' && !isFollowingSibling(element, candidate)) continue;
      if (matchesParsed(candidate, parsed)) return true;
    }
  }
  return false;
}

function isFollowingSibling(first, second) {
  for (let node = first.nextElementSibling; node; node = node.nextElementSibling) if (node === second) return true;
  return false;
}

function matchesNth(index, expression = '') {
  const value = expression.trim().toLowerCase().replace(/\s+/g, '');
  if (value === 'odd') return index % 2 === 1;
  if (value === 'even') return index % 2 === 0;
  if (/^[+-]?\d+$/.test(value)) return index === Number(value);
  const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(value);
  if (!match) return false;
  const coefficient = match[1] === '' || match[1] === '+' ? 1 : match[1] === '-' ? -1 : Number(match[1]);
  const offset = Number(match[2] || 0);
  if (coefficient === 0) return index === offset;
  return (index - offset) / coefficient >= 0 && Number.isInteger((index - offset) / coefficient);
}

function traverseElements(root) {
  const result = [];
  const visit = (node) => {
    for (const child of node.children || []) { result.push(child); visit(child); }
  };
  visit(root);
  return result;
}

export function querySelectorAll(root, selectorList, all) {
  const selectors = typeof selectorList === 'string' ? parseSelectorList(selectorList) : Array.isArray(selectorList) ? selectorList : [selectorList];
  const previousScope = root.ownerDocument?._queryScope;
  if (root.ownerDocument) root.ownerDocument._queryScope = root;
  const result = [];
  const visit = (node) => {
    for (const child of node.children || []) {
      if (matchesSelector(child, selectors)) {
        result.push(child);
        if (!all) break;
      }
      if (!all && result.length) break;
      visit(child);
    }
  };
  visit(root);
  if (root.ownerDocument) root.ownerDocument._queryScope = previousScope;
  return result;
}

export function compareSpecificity(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}
