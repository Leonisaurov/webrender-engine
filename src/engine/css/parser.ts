import { supportsCondition } from './supports';
// Parser CSS — convierte texto de hoja de estilos en reglas estructuradas:
// reglas de estilo con selectores parseados, @media (condiciones evaluables),
// @keyframes, @font-face, @import. Maneja comentarios y errores de sintaxis.

import { tokenizeCss } from './tokenizer';
import { parseSelectorList, selectorSpecificity, complexToText, SelectorList, NamespaceBindings } from './selector';
import { isValidDeclarationValue, splitDeclarations } from './styledecl';
import { CounterStyleDefinition, parseCounterStyleRule } from './counter-styles';
import { canonicalGapProperty } from './gap-rules';

export interface Declaration {
  prop: string;         // nombre en kebab-case
  value: string;        // valor crudo
  important: boolean;
}

export type MediaFeature = { name: string; value: string };
export type MediaComparison = { operator: '<' | '<=' | '=' | '>=' | '>'; value: string };
export type MediaCondition =
  | { kind: 'and'; of: MediaCondition[] }
  | { kind: 'or'; of: MediaCondition[] }
  | { kind: 'not'; of: MediaCondition | null }
  | { kind: 'feature'; feature: MediaFeature }
  | { kind: 'range'; feature: string; comparisons: MediaComparison[] }
  | { kind: 'mediaType'; type: string }
  | { kind: 'invalid' }
  | { kind: 'unknown' }
  | { kind: 'always' };

export type ContainerCondition =
  | { kind: 'query'; name: string | null; query: string }
  | { kind: 'and'; of: ContainerCondition[] };

export interface ScopeCondition {
  /** Selector list que identifica la raíz más cercana; null usa el elemento raíz del documento. */
  start: SelectorList | null;
  /** Selector list que detiene el alcance antes de incluir el elemento coincidente. */
  limit: SelectorList | null;
  namespaces?: NamespaceBindings;
}

export interface KeyframesRule {
  name: string;
  media: MediaCondition | null;
  /** offset (0-1) → declaraciones */
  frames: Array<{ offset: number; declarations: Declaration[] }>;
}

export interface FontFaceRule {
  family: string;
  src: string;
  weight: string;       // 'normal' | 'bold' | '100 900' (rango variable)
  style: string;
  display: string;
  stretch?: string;
  unicodeRange?: string;
  variant?: string;
  featureSettings?: string;
  variationSettings?: string;
  ascentOverride?: string;
  descentOverride?: string;
  lineGapOverride?: string;
  sizeAdjust?: string;
  sourceUrl?: string;   // URL resuelta
  sourceBaseUrl?: string | null; // hoja que contiene el @font-face
  media: MediaCondition | null;
}

export interface PropertyRule {
  type: 'property';
  name: string;
  syntax: string;
  inherits: boolean;
  initialValue: string | null;
  media: MediaCondition | null;
}

export interface CounterStyleRule extends CounterStyleDefinition {
  type: 'counter-style';
  media: MediaCondition | null;
}

export interface ImportRule {
  type: 'import';
  url: string;
  media: MediaCondition | null;
  layerOrderIndex: number;
  layerName: string | null;
}

export interface StyleRule {
  selectorText: string;
  selectors: SelectorList;
  namespaces: NamespaceBindings;
  specificities: Array<[number, number, number]>;
  declarations: Declaration[];
  media: MediaCondition | null;
  container: ContainerCondition | null;
  scopes: ScopeCondition[];
  order: number;               // orden global en la hoja
  sheetUrl: string | null;
  pseudoTarget?: string | null; // ::before / ::after si aplica (por selector)
  /** null significa que la regla no está dentro de una @layer. */
  layerName: string | null;
  /** Índice global asignado por StyleEngine al ordenar las hojas. */
  layerOrder?: number | null;
  /** Orden de fuente entre hojas, asignado por StyleEngine. */
  cascadeOrder?: number;
  /** Regla de origen usada como estilo inicial de una transición. */
  startingStyle?: boolean;
}

export type CssRule = StyleRule | KeyframesRule | FontFaceRule | PropertyRule | CounterStyleRule | ImportRule;

export interface StyleSheetOwnerNode {
  tagName: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export interface StyleSheet {
  rules: CssRule[];
  url: string | null;
  /** Owning <style>/<link> element when the sheet belongs to a document. */
  ownerNode?: StyleSheetOwnerNode;
  /** CSSOM disabled state and owner-level media list. */
  disabled?: boolean;
  mediaText?: string;
  /** Capas nombradas en orden de primera declaración dentro de la hoja. */
  layerOrder: string[];
  /** First-effective-order layer registrations, including global media guards. */
  layerRegistrations?: Array<{ name: string; media: MediaCondition | null }>;
}

interface ParseState {
  layerOrder: string[];
  layerRegistrations?: Array<{ name: string; media: MediaCondition | null }>;
}

let anonymousLayerSequence = 0;

function stripComments(css: string): string {
  let output = '', quote = '';
  for (let index = 0; index < css.length; index++) {
    const character = css[index];
    if (quote) {
      output += character;
      if (character === '\\' && index + 1 < css.length) output += css[++index];
      else if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'") { quote = character; output += character; continue; }
    if (character === '\\' && index + 1 < css.length) { output += character + css[++index]; continue; }
    if (character === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2);
      output += ' ';
      index = end < 0 ? css.length : end + 1;
      continue;
    }
    output += character;
  }
  return output;
}

function cloneNamespaces(namespaces: NamespaceBindings): NamespaceBindings {
  return {
    ...(namespaces.defaultNamespace !== undefined ? { defaultNamespace: namespaces.defaultNamespace } : {}),
    prefixes: Object.assign(Object.create(null), namespaces.prefixes),
  };
}

/** Expand a nested selector using the parent selector list as :is(). */
function expandNestedSelectors(parent: string, child: string): string {
  const parentGroup = `:is(${parent})`;
  const selectors: string[] = [];
  let start = 0, depth = 0, quote = '';
  for (let index = 0; index < child.length; index++) {
    const character = child[index];
    if (character === '\\') { index++; continue; }
    if (quote) {
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth = Math.max(0, depth - 1);
    else if (character === ',' && depth === 0) {
      selectors.push(child.slice(start, index).trim());
      start = index + 1;
    }
  }
  selectors.push(child.slice(start).trim());

  return selectors.filter(Boolean).map(selector => {
    let quote = '', brackets = 0, foundNestingSelector = false, expanded = '';
    for (let index = 0; index < selector.length; index++) {
      const character = selector[index];
      if (character === '\\' && index + 1 < selector.length) {
        expanded += character + selector[++index];
        continue;
      }
      if (quote) {
        expanded += character;
        if (character === quote) quote = '';
        continue;
      }
      if (character === '"' || character === "'") { quote = character; expanded += character; continue; }
      if (character === '[') brackets++;
      else if (character === ']') brackets = Math.max(0, brackets - 1);
      if (character === '&' && brackets === 0) {
        expanded += parentGroup;
        foundNestingSelector = true;
      } else expanded += character;
    }
    if (foundNestingSelector) return expanded;
    return `${parentGroup} ${selector}`;
  }).join(', ');
}

function isCustomPropertyValuePrelude(prelude: string): boolean {
  const colon = prelude.indexOf(':');
  if (colon < 0) return false;
  const name = prelude.slice(0, colon).trim();
  return /^--(?:\\.|[^\s:])+$/.test(name) && prelude.slice(colon + 1).trim() === '';
}

function decodeCssEscapes(value: string): string {
  return value.replace(/\\(?:\r\n|[\n\r\f])|\\([0-9a-fA-F]{1,6})(?:\r\n|[\t\n\r\f ])?|\\([^\r\n\f])/g,
    (_match, hex: string | undefined, escaped: string | undefined) => {
    if (hex) {
      let codePoint = Number.parseInt(hex, 16);
      if (!codePoint || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) codePoint = 0xfffd;
      return String.fromCodePoint(codePoint);
    }
    return escaped ?? '';
  });
}

function consumeCssString(source: string, start = 0): { value: string; end: number } | null {
  const quote = source[start];
  if (quote !== '"' && quote !== "'") return null;
  let raw = '';
  for (let index = start + 1; index < source.length; index++) {
    const character = source[index];
    if (character === quote) return { value: decodeCssEscapes(raw), end: index + 1 };
    if (character === '\n' || character === '\r' || character === '\f') return null;
    if (character === '\\') {
      const next = source[index + 1];
      if (next === '\r' && source[index + 2] === '\n') { index += 2; continue; }
      if (next === '\n' || next === '\r' || next === '\f') { index++; continue; }
      if (next === undefined) return null;
      raw += character + next; index++;
      continue;
    }
    raw += character;
  }
  return null;
}

function consumeImportUrl(source: string, start: number): { value: string; end: number } | null {
  if (source.slice(start, start + 4).toLowerCase() !== 'url(') return null;
  let index = start + 4;
  while (/[\t\n\r\f ]/.test(source[index] ?? '')) index++;
  if (source[index] === '"' || source[index] === "'") {
    const parsed = consumeCssString(source, index);
    if (!parsed) return null;
    index = parsed.end;
    while (/[\t\n\r\f ]/.test(source[index] ?? '')) index++;
    return source[index] === ')' ? { value: parsed.value, end: index + 1 } : null;
  }
  let raw = '', trailingWhitespace = false;
  while (index < source.length && source[index] !== ')') {
    const character = source[index];
    if (character === '\\') {
      const next = source[index + 1];
      if (next === undefined || next === '\n' || next === '\r' || next === '\f') return null;
      if (trailingWhitespace) return null;
      raw += character + next; index += 2;
      continue;
    }
    if (/[\t\n\r\f ]/.test(character)) { trailingWhitespace = true; index++; continue; }
    if (trailingWhitespace || character === '"' || character === "'" || character === '(' ||
      /[\0-\x08\x0B\x0E-\x1F\x7F]/.test(character)) return null;
    raw += character; index++;
  }
  if (source[index] !== ')') return null;
  return { value: decodeCssEscapes(raw), end: index + 1 };
}

function consumeImportSpecifier(source: string): { value: string; rest: string } | null {
  let start = 0;
  while (/[\t\n\r\f ]/.test(source[start] ?? '')) start++;
  const parsed = source[start] === '"' || source[start] === "'"
    ? consumeCssString(source, start) : consumeImportUrl(source, start);
  return parsed ? { value: parsed.value, rest: source.slice(parsed.end).trim() } : null;
}

function matchingParen(source: string, open: number): number {
  let depth = 0, quote = '';
  for (let index = open; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') depth++;
    else if (character === ')' && --depth === 0) return index;
  }
  return -1;
}

function matchingBrace(source: string, open: number): number {
  let depth = 0, quote = '';
  for (let index = open; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '{') depth++;
    else if (character === '}' && --depth === 0) return index;
  }
  return -1;
}

function findRuleBoundary(source: string, start: number): { open: number; semi: number } {
  let parens = 0, brackets = 0, quote = '';
  for (let index = start; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') parens++;
    else if (character === ')') parens = Math.max(0, parens - 1);
    else if (character === '[') brackets++;
    else if (character === ']') brackets = Math.max(0, brackets - 1);
    else if (parens === 0 && brackets === 0 && character === '{') return { open: index, semi: -1 };
    else if (parens === 0 && brackets === 0 && character === ';') return { open: -1, semi: index };
    else if (parens === 0 && brackets === 0 && character === '}') return { open: -1, semi: -1 };
  }
  return { open: -1, semi: -1 };
}

function findTopLevelSemicolon(source: string, start: number): number {
  let parens = 0, brackets = 0, braces = 0, quote = '';
  for (let index = start; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') parens++;
    else if (character === ')') parens = Math.max(0, parens - 1);
    else if (character === '[') brackets++;
    else if (character === ']') brackets = Math.max(0, brackets - 1);
    else if (character === '{') braces++;
    else if (character === '}') braces = Math.max(0, braces - 1);
    else if (character === ';' && parens === 0 && brackets === 0 && braces === 0) return index;
  }
  return -1;
}

function parseNamespaceStatement(statement: string, baseUrl: string | null): { prefix: string; uri: string } | null {
  const match = statement.match(/^@namespace\s+([\s\S]+)$/i);
  if (!match) return null;
  const tail = match[1].trim();
  let prefix = '';
  let source = tail;
  if (!/^(?:url\s*\(|"|')/i.test(source)) {
    const prefixed = source.match(/^([^\s]+)\s+([\s\S]+)$/);
    if (!prefixed) return null;
    prefix = prefixed[1];
    source = prefixed[2].trim();
  }
  const uriToken = /^(?:url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|((?:\\.|[^)])*))\s*\)|"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')$/i.exec(source);
  if (!uriToken) return null;
  const uriPart = uriToken[1] ?? uriToken[2] ?? uriToken[3] ?? uriToken[4] ?? uriToken[5];
  if (uriPart === undefined) return null;
  if (prefix && !/^[-_a-zA-Z\u0080-\uFFFF][\w-\u0080-\uFFFF]*$/.test(prefix)) return null;
  let uri = decodeCssEscapes(uriPart.trim());
  if (baseUrl) {
    try { uri = new URL(uri, baseUrl).href; } catch { /* Mantiene URI no resoluble como token literal. */ }
  }
  return { prefix, uri };
}

function splitMediaTop(source: string, separator: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') depth++;
    else if (character === ')') depth--;
    if (depth === 0 && source.startsWith(separator, index)) {
      out.push(source.slice(start, index).trim());
      index += separator.length - 1;
      start = index + 1;
    }
  }
  out.push(source.slice(start).trim());
  return out.filter(Boolean);
}

function unwrapMediaGroup(source: string): string | null {
  if (!source.startsWith('(') || !source.endsWith(')')) return null;
  let depth = 0, quote = '';
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') depth++;
    else if (character === ')' && --depth === 0 && index !== source.length - 1) return null;
  }
  return depth === 0 ? source.slice(1, -1).trim() : null;
}

function parseMediaRange(source: string): MediaCondition | null {
  const operators: Array<{ index: number; length: number; operator: MediaComparison['operator'] }> = [];
  let depth = 0, quote = '';
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') { depth++; continue; }
    if (character === ')') { depth--; continue; }
    if (depth !== 0 || !'<=>'.includes(character)) continue;
    const pair = source.slice(index, index + 2);
    const operator = (pair === '<=' || pair === '>=' ? pair : character) as MediaComparison['operator'];
    operators.push({ index, length: operator.length, operator });
    index += operator.length - 1;
  }
  if (operators.length < 1 || operators.length > 2) return null;
  const operands: string[] = [];
  let start = 0;
  for (const item of operators) {
    operands.push(source.slice(start, item.index).trim());
    start = item.index + item.length;
  }
  operands.push(source.slice(start).trim());
  const isFeature = (value: string) => /^[a-z][\w-]*$/i.test(value);
  const inverse: Record<MediaComparison['operator'], MediaComparison['operator']> = {
    '<': '>', '<=': '>=', '=': '=', '>=': '<=', '>': '<',
  };
  const invert = (operator: MediaComparison['operator']) => inverse[operator];
  if (operators.length === 1) {
    const [left, right] = operands;
    if (isFeature(left) && right) {
      return { kind: 'range', feature: left.toLowerCase(), comparisons: [{ operator: operators[0].operator, value: right }] };
    }
    if (isFeature(right) && left) {
      return { kind: 'range', feature: right.toLowerCase(), comparisons: [{ operator: invert(operators[0].operator), value: left }] };
    }
    return null;
  }
  const [left, feature, right] = operands;
  if (!isFeature(feature) || !left || !right) return null;
  return {
    kind: 'range', feature: feature.toLowerCase(),
    comparisons: [
      { operator: invert(operators[0].operator), value: left },
      { operator: operators[1].operator, value: right },
    ],
  };
}

/** Parses comma lists, boolean media conditions and Media Queries Level 4 ranges. */
export function parseMediaCondition(condition: string): MediaCondition {
  let source = condition.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!source) return { kind: 'always' };
  if (source.startsWith('only ')) source = source.slice(5).trim();
  const grouped = unwrapMediaGroup(source);
  if (grouped !== null) return parseMediaCondition(grouped);
  const commaParts = splitMediaTop(source, ',');
  if (commaParts.length > 1) {
    const of = commaParts.map(parseMediaCondition);
    return of.some(condition => condition.kind === 'invalid') ? { kind: 'invalid' } : { kind: 'or', of };
  }
  if (source.startsWith('not(') || source.startsWith('not ')) {
    const inner = parseMediaCondition(source.startsWith('not(') ? source.slice(4, -1) : source.slice(4));
    return inner.kind === 'invalid' ? { kind: 'invalid' } : { kind: 'not', of: inner };
  }
  const orParts = splitMediaTop(source, ' or ');
  const andParts = splitMediaTop(source, ' and ');
  if (orParts.length > 1 && andParts.length > 1) return { kind: 'invalid' };
  if (orParts.length > 1) {
    const of = orParts.map(parseMediaCondition);
    return of.some(condition => condition.kind === 'invalid') ? { kind: 'invalid' } : { kind: 'or', of };
  }
  if (andParts.length > 1) {
    const of = andParts.map(parseMediaCondition);
    return of.some(condition => condition.kind === 'invalid') ? { kind: 'invalid' } : { kind: 'and', of };
  }
  const range = parseMediaRange(source);
  if (range) return range;
  const feature = source.match(/^([\w-]+)(?::\s*([\s\S]+))?$/);
  if (feature) {
    const name = feature[1].trim();
    const value = (feature[2] ?? '').trim();
    if (!value && !source.includes(':')) {
      return name === 'all' || name === 'screen' ? { kind: 'always' } : { kind: 'mediaType', type: name };
    }
    if (!value) return { kind: 'invalid' };
    if (!isKnownMediaFeature(name)) return { kind: 'unknown' };
    return { kind: 'feature', feature: { name, value } };
  }
  return { kind: 'invalid' };
}

function isKnownMediaFeature(name: string): boolean {
  return /^(?:width|height|device-width|device-height|min-width|max-width|min-height|max-height|min-device-width|max-device-width|min-device-height|max-device-height|aspect-ratio|resolution|min-resolution|max-resolution|color|color-index|monochrome|orientation|prefers-color-scheme|hover|any-hover|pointer|any-pointer|display-mode|prefers-reduced-motion|prefers-contrast|forced-colors|inverted-colors|update|scripting)$/.test(name);
}

export function parseStylesheet(
  cssText: string,
  url: string | null = null,
  state: ParseState = { layerOrder: [] },
  currentLayer: string | null = null,
  currentContainer: ContainerCondition | null = null,
  currentScopes: ScopeCondition[] = [],
  allowImports = true,
  namespaces: NamespaceBindings = { prefixes: Object.create(null) },
  allowNamespaceRules = true,
  parentSelectorText: string | null = null,
  currentMedia: MediaCondition | null = null,
): StyleSheet {
  const rules: CssRule[] = [];
  let order = 0;
  let importsAllowed = allowImports;
  let namespaceRulesAllowed = allowNamespaceRules;
  const text = stripComments(cssText);

  function parseBlock(start: number): { content: string; end: number } {
    // Asume que text[start] === '{'
    const close = matchingBrace(text, start);
    return close < 0
      ? { content: text.slice(start + 1), end: text.length }
      : { content: text.slice(start + 1, close), end: close + 1 };
  }

  function parseDeclarations(block: string): Declaration[] {
    const decls: Declaration[] = [];
    for (const raw of splitDeclarations(block)) {
      const idx = raw.indexOf(':');
      if (idx <= 0) continue;
      const rawProperty = raw.slice(0, idx).trim();
      const prop = canonicalGapProperty(rawProperty.startsWith('--') ? rawProperty : rawProperty.toLowerCase());
      let value = raw.slice(idx + 1).trim();
      let important = false;
      const impMatch = value.match(/!\s*important\s*$/i);
      if (impMatch) {
        important = true;
        value = value.slice(0, impMatch.index).trim();
      }
      if (prop && (value || prop.startsWith('--')) && isValidDeclarationValue(prop, value)) decls.push({ prop, value, important });
    }
    return decls;
  }

  function addStyleRule(selectorText: string, declarationBlock: string): void {
    const selectors = parseSelectorList(selectorText);
    if (!selectors) return;
    const declarations = parseDeclarations(declarationBlock);
    if (declarations.length === 0) return;
    rules.push({
      selectorText,
      selectors,
      namespaces: cloneNamespaces(namespaces),
      specificities: selectors.map(selectorSpecificity),
      declarations,
      media: null,
      container: currentContainer,
      scopes: currentScopes,
      order: order++,
      sheetUrl: url,
      layerName: currentLayer,
    });
  }

  function parseNestedBlock(selectorText: string, block: string): void {
    let cursor = 0;
    let declarationBuffer = '';
    const flushDeclarations = () => {
      if (declarationBuffer.trim()) addStyleRule(selectorText, declarationBuffer);
      declarationBuffer = '';
    };

    while (cursor < block.length) {
      let open = -1, semi = -1;
      let parens = 0, brackets = 0, quote = '';
      for (let index = cursor; index < block.length; index++) {
        const character = block[index];
        if (character === '\\') { index++; continue; }
        if (quote) {
          if (character === quote) quote = '';
          continue;
        }
        if (character === '"' || character === "'") { quote = character; continue; }
        if (character === '(') parens++;
        else if (character === ')') parens = Math.max(0, parens - 1);
        else if (character === '[') brackets++;
        else if (character === ']') brackets = Math.max(0, brackets - 1);
        else if (parens === 0 && brackets === 0 && character === '{') { open = index; break; }
        else if (parens === 0 && brackets === 0 && character === ';') { semi = index; break; }
      }

      if (semi >= 0 && (open < 0 || semi < open)) {
        declarationBuffer += block.slice(cursor, semi + 1);
        cursor = semi + 1;
        continue;
      }
      if (open >= 0) {
        const rawPrelude = block.slice(cursor, open);
        if (isCustomPropertyValuePrelude(rawPrelude)) {
          const valueBlock = parseBlockAt(block, open);
          const valueSemicolon = findTopLevelSemicolon(block, valueBlock.end);
          const end = valueSemicolon >= 0 ? valueSemicolon + 1 : valueBlock.end;
          declarationBuffer += block.slice(cursor, end);
          cursor = end;
          continue;
        }
        const prelude = block.slice(cursor, open).trim();
        const nested = parseBlockAt(block, open);
        flushDeclarations();
        if (prelude.startsWith('@')) {
          const nestedSheet = parseStylesheet(`${prelude}{${nested.content}}`, url, state, currentLayer,
            currentContainer, currentScopes, false, cloneNamespaces(namespaces), false, selectorText, currentMedia);
          for (const rule of nestedSheet.rules) {
            if ('selectorText' in rule) rule.order = order++;
            rules.push(rule);
          }
        } else if (prelude) {
          const nestedSelectors = expandNestedSelectors(selectorText, prelude);
          if (parseSelectorList(nestedSelectors)) parseNestedBlock(nestedSelectors, nested.content);
        }
        cursor = nested.end;
        continue;
      }
      declarationBuffer += block.slice(cursor);
      cursor = block.length;
    }
    flushDeclarations();
  }

  function parseKeyframes(name: string, block: string): KeyframesRule {
    const frames: KeyframesRule['frames'] = [];
    let i = 0;
    while (i < block.length) {
      // Buscar prelude {
      const open = block.indexOf('{', i);
      if (open < 0) break;
      const prelude = block.slice(i, open).trim();
      const { content, end } = parseBlockAt(block, open);
      const offsets: number[] = [];
      for (const part of prelude.split(',')) {
        const p = part.trim().toLowerCase();
        if (p === 'from' || p === '0%') offsets.push(0);
        else if (p === 'to' || p === '100%') offsets.push(1);
        else if (p.endsWith('%')) offsets.push(parseFloat(p) / 100);
      }
      const decls = parseDeclarations(content);
      for (const off of offsets) frames.push({ offset: off, declarations: decls });
      i = end;
    }
    return { name, frames, media: null };
  }

  function parseBlockAt(text: string, open: number): { content: string; end: number } {
    const close = matchingBrace(text, open);
    return close < 0
      ? { content: text.slice(open + 1), end: text.length }
      : { content: text.slice(open + 1, close), end: close + 1 };
  }

  function parseFontFace(block: string): FontFaceRule | null {
    const decls = parseDeclarations(block);
    let family = '', src = '', weight = 'normal', style = 'normal', display = 'swap';
    let stretch: string | undefined, unicodeRange: string | undefined, variant: string | undefined;
    let featureSettings: string | undefined, variationSettings: string | undefined;
    let ascentOverride: string | undefined, descentOverride: string | undefined;
    let lineGapOverride: string | undefined, sizeAdjust: string | undefined;
    for (const d of decls) {
      switch (d.prop) {
        case 'font-family': family = d.value.replace(/["']/g, '').trim(); break;
        case 'src': src = d.value; break;
        case 'font-weight': weight = d.value; break;
        case 'font-style': style = d.value; break;
        case 'font-display': display = d.value; break;
        case 'font-stretch': stretch = d.value; break;
        case 'unicode-range': unicodeRange = d.value; break;
        case 'font-variant': variant = d.value; break;
        case 'font-feature-settings': featureSettings = d.value; break;
        case 'font-variation-settings': variationSettings = d.value; break;
        case 'ascent-override': ascentOverride = d.value; break;
        case 'descent-override': descentOverride = d.value; break;
        case 'line-gap-override': lineGapOverride = d.value; break;
        case 'size-adjust': sizeAdjust = d.value; break;
      }
    }
    if (!family || !src) return null;
    const ff: FontFaceRule = {
      family, src, weight, style, display, stretch, unicodeRange, variant, featureSettings,
      variationSettings, ascentOverride, descentOverride, lineGapOverride, sizeAdjust,
      sourceBaseUrl: url, media: null,
    };
    const urlMatch = src.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
    if (urlMatch) ff.sourceUrl = urlMatch[1];
    return ff;
  }

  function parsePropertyRule(name: string, block: string): PropertyRule | null {
    if (!/^--[-\w]+$/.test(name)) return null;
    const values = new Map(parseDeclarations(block).map(d => [d.prop, d.value]));
    const rawSyntax = values.get('syntax');
    const rawInherits = values.get('inherits')?.trim().toLowerCase();
    if (!rawSyntax || (rawInherits !== 'true' && rawInherits !== 'false')) return null;
    const syntaxToken = rawSyntax.trim();
    const quote = syntaxToken[0];
    if ((quote !== '"' && quote !== "'") || syntaxToken.at(-1) !== quote) return null;
    const syntaxTokens = tokenizeCss(syntaxToken).filter(token => token.type !== 'whitespace' && token.type !== 'eof');
    if (syntaxTokens.length !== 1 || syntaxTokens[0].type !== 'string') return null;
    const syntax = syntaxTokens[0].value.trim();
    const types = new Set([
      'length', 'number', 'percentage', 'length-percentage', 'color', 'image', 'url', 'string',
      'integer', 'angle', 'time', 'resolution', 'transform-function', 'transform-list', 'custom-ident',
    ]);
    const validSyntax = syntax === '*' || /^<[-\w]+>(?:\s*[+#]?)?(?:\s*\|\s*<[-\w]+>(?:\s*[+#]?)?)*$/.test(syntax) &&
      [...syntax.matchAll(/<([-\w]+)>/g)].every(match => types.has(match[1]));
    if (!validSyntax) return null;
    const initialValue = values.get('initial-value') ?? null;
    if (syntax !== '*' && initialValue === null) return null;
    return { type: 'property', name, syntax, inherits: rawInherits === 'true', initialValue, media: null };
  }

  function registerLayer(name: string): string {
    const path = currentLayer ? `${currentLayer}.${name}` : name;
    const parts = path.split('.');
    for (let i = 0; i < parts.length; i++) {
      const prefix = parts.slice(0, i + 1).join('.');
      if (!state.layerOrder.includes(prefix)) state.layerOrder.push(prefix);
      const registrations = state.layerRegistrations ?? (state.layerRegistrations = []);
      if (!registrations.some(registration => registration.name === prefix && registration.media === currentMedia)) {
        registrations.push({ name: prefix, media: currentMedia });
      }
    }
    return path;
  }

  function registerLayerStatement(statement: string): void {
    const match = statement.match(/^@layer\s+([\s\S]+)$/i);
    if (!match) return;
    for (const rawName of match[1].split(',')) {
      const name = rawName.trim();
      if (name && /^[\w-]+(?:\.[\w-]+)*$/.test(name)) registerLayer(name);
    }
  }

  function parseImportRule(statement: string): ImportRule | null {
    const match = statement.match(/^@import\b([\s\S]*)$/i);
    if (!match) return null;
    const specifier = consumeImportSpecifier(match[1]);
    if (!specifier?.value) return null;
    let mediaText = specifier.rest;
    let layerName: string | null = null;
    if (/^layer\(/i.test(mediaText)) {
      const close = matchingParen(mediaText, 5);
      if (close < 0) return null;
      const name = mediaText.slice(6, close).trim();
      if (!/^[-_a-zA-Z][\w-]*(?:\.[-_a-zA-Z][\w-]*)*$/.test(name)) return null;
      layerName = name;
      mediaText = mediaText.slice(close + 1).trim();
    } else if (/^layer(?:\s|$)/i.test(mediaText)) {
      const layer = mediaText.match(/^layer(?:\s+|$)/i)![0];
      if (layer) {
        layerName = `__anonymous_import_${anonymousLayerSequence++}`;
      }
      mediaText = mediaText.slice(layer.length).trim();
    }
    if (/^supports\(/i.test(mediaText)) {
      const close = matchingParen(mediaText, 8);
      if (close < 0) return null;
      const condition = mediaText.slice(9, close).trim();
      const supportsInput = /^(?:not\s|\(|selector\s*\()/i.test(condition)
        ? condition : `(${condition})`;
      if (!supportsCondition(supportsInput, namespaces)) return null;
      mediaText = mediaText.slice(close + 1).trim();
    }
    if (/^(?:layer(?:\(|\s|$)|supports(?:\(|\s|$))/i.test(mediaText)) return null;
    return {
      type: 'import', url: specifier.value,
      media: mediaText ? parseMediaCondition(mediaText) : null,
      layerOrderIndex: state.layerOrder.length,
      layerName,
    };
  }

  let i = 0;
  while (i < text.length) {
    const { open, semi } = findRuleBoundary(text, i);
    if (semi >= 0 && (open < 0 || semi < open)) {
      const statement = text.slice(i, semi).trim();
      registerLayerStatement(statement);
      if (parentSelectorText && statement && !statement.startsWith('@')) {
        addStyleRule(parentSelectorText, `${statement};`);
        importsAllowed = false;
        i = semi + 1;
        continue;
      }
      if (/^@import\b/i.test(statement) && importsAllowed) {
        const imported = parseImportRule(statement);
        if (imported) rules.push(imported);
      } else if (/^@namespace\s/i.test(statement)) {
        const parsedNamespace = namespaceRulesAllowed
          ? parseNamespaceStatement(statement, url)
          : null;
        if (parsedNamespace) {
          if (parsedNamespace.prefix) namespaces.prefixes[parsedNamespace.prefix] = parsedNamespace.uri;
          else namespaces.defaultNamespace = parsedNamespace.uri;
          importsAllowed = false;
        }
      } else if (!/^@(?:charset\b|layer\b)/i.test(statement)) {
        importsAllowed = false;
      }
      if (/^@layer\b/i.test(statement)) namespaceRulesAllowed = false;
      i = semi + 1;
      continue;
    }
    if (open < 0) break;
    if (parentSelectorText) {
      const rawPrelude = text.slice(i, open);
      if (isCustomPropertyValuePrelude(rawPrelude)) {
        const valueBlock = parseBlock(open);
        const valueSemicolon = findTopLevelSemicolon(text, valueBlock.end);
        const end = valueSemicolon >= 0 ? valueSemicolon + 1 : valueBlock.end;
        addStyleRule(parentSelectorText, text.slice(i, end));
        i = end;
        importsAllowed = false;
        continue;
      }
    }
    const prelude = text.slice(i, open).trim();
    const { content, end } = parseBlock(open);
    i = end;
    importsAllowed = false;
    namespaceRulesAllowed = false;

    if (prelude.startsWith('@')) {
      // CSS admite ambas formas: `@media (min-width:640px)` y
      // `@media(min-width:640px)`. Separar el identificador del prelude sin
      // exigir espacio evita tratar `media(min-width:640px)` como un nombre
      // de regla desconocido.
      const atMatch = prelude.match(/^@([\w-]+)\s*([\s\S]*)$/);
      const atName = atMatch?.[1].toLowerCase() ?? '';
      const atArgs = atMatch?.[2].trim() ?? '';
      if (atName === 'media') {
        // Recursivo: parsear el bloque interno como hoja con condición de medio.
        // IMPORTANTE: renumerar el orden para que las reglas de @media conserven
        // su posición relativa dentro del documento (cascada correcta).
        const media = parseMediaCondition(atArgs);
        const combinedMedia = currentMedia ? { kind: 'and' as const, of: [currentMedia, media] } : media;
        const inner = parseStylesheet(content, url, state, currentLayer, currentContainer, currentScopes, false,
          cloneNamespaces(namespaces), false, parentSelectorText, combinedMedia);
        for (const r of inner.rules) {
          if ('media' in r) {
            r.media = r.media ? { kind: 'and', of: [media, r.media] } : media;
          }
          if ('selectorText' in r) r.order = order++;
          rules.push(r);
        }
      } else if (atName === 'keyframes' || atName === '-webkit-keyframes') {
        const name = atArgs.trim();
        rules.push(parseKeyframes(name, content));
      } else if (atName === 'font-face') {
        const ff = parseFontFace(content);
        if (ff) rules.push(ff);
      } else if (atName === 'property') {
        const registration = parsePropertyRule(atArgs, content);
        if (registration) rules.push(registration);
      } else if (atName === 'counter-style') {
        const definition = parseCounterStyleRule(atArgs, parseDeclarations(content));
        if (definition) rules.push({ ...definition, type: 'counter-style', media: null });
      } else if (atName === 'supports') {
        if (supportsCondition(atArgs, namespaces)) {
          for (const rule of parseStylesheet(content, url, state, currentLayer, currentContainer, currentScopes, false,
            cloneNamespaces(namespaces), false, parentSelectorText, currentMedia).rules) {
            if ('selectorText' in rule) rule.order = order++;
            rules.push(rule);
          }
        }
      } else if (atName === 'starting-style') {
        for (const rule of parseStylesheet(content, url, state, currentLayer, currentContainer, currentScopes, false,
          cloneNamespaces(namespaces), false, parentSelectorText).rules) {
          if ('selectorText' in rule) {
            rule.startingStyle = true;
            rule.order = order++;
          }
          rules.push(rule);
        }
      } else if (atName === 'layer') {
        const name = atArgs || `__anonymous_${anonymousLayerSequence++}`;
        const layer = registerLayer(name);
        for (const rule of parseStylesheet(content, url, state, layer, currentContainer, currentScopes, false,
          cloneNamespaces(namespaces), false, parentSelectorText, currentMedia).rules) {
          if ('selectorText' in rule) rule.order = order++;
          rules.push(rule);
        }
      } else if (atName === 'container') {
        let name: string | null = null;
        let query = atArgs;
        if (!/^(?:not\s*\(|\()/i.test(atArgs)) {
          const named = atArgs.match(/^([_a-zA-Z][\w-]*)\s+([\s\S]+)$/);
          if (named) { name = named[1]; query = named[2]; }
        }
        query = query.trim();
        if (!query) continue;
        const condition: ContainerCondition = { kind: 'query', name, query };
        const combined = currentContainer
          ? { kind: 'and' as const, of: [currentContainer, condition] }
          : condition;
        for (const rule of parseStylesheet(content, url, state, currentLayer, combined, currentScopes, false,
          cloneNamespaces(namespaces), false, parentSelectorText, currentMedia).rules) {
          if ('selectorText' in rule) rule.order = order++;
          rules.push(rule);
        }
      } else if (atName === 'scope') {
        const scope = parseScopePrelude(atArgs, cloneNamespaces(namespaces));
        if (!scope) continue;
        for (const rule of parseStylesheet(content, url, state, currentLayer, currentContainer,
          [...currentScopes, scope], false, cloneNamespaces(namespaces), false, parentSelectorText, currentMedia).rules) {
          if ('selectorText' in rule) rule.order = order++;
          rules.push(rule);
        }
      }
      continue;
    }

    // Regla normal o anidada; el bloque separa declaraciones y reglas hijas
    // para conservar el orden de la cascada entre ambas.
    const selectorText = parentSelectorText ? expandNestedSelectors(parentSelectorText, prelude) : prelude;
    if (!parseSelectorList(selectorText)) continue;
    parseNestedBlock(selectorText, content);
  }

  return { rules, url, layerOrder: state.layerOrder, layerRegistrations: state.layerRegistrations };
}

/** Parse the optional start selector and `to (limit)` in an @scope prelude. */
function parseScopePrelude(source: string, namespaces: NamespaceBindings): ScopeCondition | null {
  let rest = source.trim();
  let start: SelectorList | null = null;
  let limit: SelectorList | null = null;
  if (rest.startsWith('(')) {
    const group = readScopeGroup(rest);
    if (!group) return null;
    start = parseSelectorList(group.value);
    if (!start) return null;
    rest = rest.slice(group.end).trim();
  }
  if (rest) {
    const to = rest.match(/^to\s*/i);
    if (!to) return null;
    rest = rest.slice(to[0].length);
    const group = readScopeGroup(rest);
    if (!group || rest.slice(group.end).trim()) return null;
    limit = parseSelectorList(group.value);
    if (!limit) return null;
  }
  return { start, limit, namespaces };
}

function readScopeGroup(source: string): { value: string; end: number } | null {
  if (!source.startsWith('(')) return null;
  let depth = 0;
  let brackets = 0;
  let quote = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[') {
      brackets++;
    } else if (ch === ']') {
      if (--brackets < 0) return null;
    } else if (brackets === 0 && ch === '(') {
      depth++;
    } else if (brackets === 0 && ch === ')') {
      if (--depth < 0) return null;
      if (depth === 0) {
        const value = source.slice(1, i).trim();
        return value ? { value, end: i + 1 } : null;
      }
    }
  }
  return null;
}

/** Divide un valor en tokens "componentes" (para parsing de shorthands). */
export function splitComponents(value: string): string[] {
  const tokens = tokenizeCss(value).filter(t => t.type !== 'whitespace' && t.type !== 'eof');
  const out: string[] = [];
  let buf = '';
  let depth = 0;
  for (const t of tokens) {
    if (t.type === 'parenOpen') { depth++; buf += t.value; continue; }
    if (t.type === 'parenClose') { depth--; buf += t.value; continue; }
    if (t.type === 'delim' && t.value === '/' && depth === 0) {
      if (buf) { out.push(buf); buf = ''; }
      out.push('/');
      continue;
    }
    if (t.type === 'delim' && depth === 0) {
      if (buf) { out.push(buf); buf = ''; }
      out.push(t.value);
      continue;
    }
    if (t.type === 'whitespace' && depth === 0) {
      if (buf) { out.push(buf); buf = ''; }
      continue;
    }
    buf += t.value;
  }
  if (buf) out.push(buf);
  return out;
}

export { complexToText };
