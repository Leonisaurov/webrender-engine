import { expandDeclarations } from './parser.js';
import { parseLength } from './values.js';
import { compareSpecificity, matchesSelector, parseSelectorList } from '../selectors.js';
import { walk } from '../dom.js';

const INHERITED = new Set([
  'color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'line-height',
  'letter-spacing', 'word-spacing', 'text-align', 'text-indent', 'text-transform', 'text-decoration',
  'text-decoration-color', 'text-decoration-style', 'text-decoration-thickness', 'white-space',
  'word-break', 'overflow-wrap', 'direction', 'visibility', 'cursor', 'accent-color',
  '-webkit-text-fill-color', 'text-rendering', 'tab-size', 'list-style-type', 'list-style-position', 'list-style-image',
]);

export const INITIAL_STYLES = {
  display: 'inline', position: 'static', float: 'none', clear: 'none', visibility: 'visible',
  width: 'auto', height: 'auto', 'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none',
  'box-sizing': 'content-box', overflow: 'visible', 'overflow-x': 'visible', 'overflow-y': 'visible',
  'margin-top': '0', 'margin-right': '0', 'margin-bottom': '0', 'margin-left': '0',
  'padding-top': '0', 'padding-right': '0', 'padding-bottom': '0', 'padding-left': '0',
  'border-top-width': 'medium', 'border-right-width': 'medium', 'border-bottom-width': 'medium', 'border-left-width': 'medium',
  'border-top-style': 'none', 'border-right-style': 'none', 'border-bottom-style': 'none', 'border-left-style': 'none',
  'border-top-color': 'currentcolor', 'border-right-color': 'currentcolor', 'border-bottom-color': 'currentcolor', 'border-left-color': 'currentcolor',
  'border-top-left-radius': '0', 'border-top-right-radius': '0', 'border-bottom-right-radius': '0', 'border-bottom-left-radius': '0',
  'background-color': 'transparent', 'background-image': 'none', 'background-position': '0% 0%', 'background-size': 'auto', 'background-repeat': 'repeat',
  color: 'black', opacity: '1', 'box-shadow': 'none', 'text-shadow': 'none',
  'font-family': 'serif', 'font-size': '16px', 'font-style': 'normal', 'font-weight': '400', 'line-height': 'normal',
  'letter-spacing': 'normal', 'word-spacing': 'normal', 'text-align': 'start', 'text-indent': '0', 'text-transform': 'none',
  'text-decoration': 'none', 'text-decoration-color': 'currentcolor', 'text-decoration-style': 'solid', 'text-decoration-thickness': 'auto',
  'white-space': 'normal', 'word-break': 'normal', 'overflow-wrap': 'normal', 'text-overflow': 'clip', 'vertical-align': 'baseline',
  flex: '0 1 auto', 'flex-direction': 'row', 'flex-wrap': 'nowrap', 'justify-content': 'flex-start', 'align-items': 'stretch', 'align-self': 'auto', 'align-content': 'stretch',
  gap: 'normal', 'row-gap': 'normal', 'column-gap': 'normal', 'grid-template-columns': 'none', 'grid-template-rows': 'none', 'grid-column': 'auto', 'grid-row': 'auto',
  'grid-auto-flow': 'row', 'grid-auto-columns': 'auto', 'grid-auto-rows': 'auto',
  top: 'auto', right: 'auto', bottom: 'auto', left: 'auto', inset: 'auto', 'z-index': 'auto',
  transform: 'none', 'transform-origin': '50% 50%', 'transform-style': 'flat', 'perspective': 'none',
  transition: 'none', animation: 'none', 'transition-property': 'all', 'transition-duration': '0s', 'transition-delay': '0s', 'transition-timing-function': 'ease',
  'animation-name': 'none', 'animation-duration': '0s', 'animation-delay': '0s', 'animation-iteration-count': '1', 'animation-timing-function': 'ease', 'animation-direction': 'normal', 'animation-fill-mode': 'none', 'animation-play-state': 'running',
  content: 'normal', 'list-style-type': 'disc', 'list-style-position': 'outside', 'list-style-image': 'none',
  'border-collapse': 'separate', 'border-spacing': '2px', 'table-layout': 'auto', 'caption-side': 'top',
  outline: 'none', 'outline-width': 'medium', 'outline-style': 'none', 'outline-color': 'invert', 'outline-offset': '0',
  cursor: 'auto', 'pointer-events': 'auto', 'object-fit': 'fill', 'object-position': '50% 50%',
  appearance: 'auto', isolation: 'auto', 'mix-blend-mode': 'normal', filter: 'none', 'backdrop-filter': 'none',
};

const UA_DISPLAY = {
  html: 'block', body: 'block', address: 'block', article: 'block', aside: 'block', blockquote: 'block', details: 'block', dialog: 'none',
  dd: 'block', div: 'block', dl: 'block', dt: 'block', fieldset: 'block', figcaption: 'block', figure: 'block', footer: 'block',
  form: 'block', h1: 'block', h2: 'block', h3: 'block', h4: 'block', h5: 'block', h6: 'block', header: 'block', hgroup: 'block',
  hr: 'block', li: 'list-item', main: 'block', nav: 'block', ol: 'block', p: 'block', pre: 'block', section: 'block', summary: 'list-item', ul: 'block',
  table: 'table', caption: 'table-caption', colgroup: 'table-column-group', col: 'table-column', thead: 'table-header-group', tbody: 'table-row-group',
  tfoot: 'table-footer-group', tr: 'table-row', td: 'table-cell', th: 'table-cell', button: 'inline-block', input: 'inline-block', textarea: 'inline-block',
  select: 'inline-block', img: 'inline', svg: 'inline', canvas: 'inline', video: 'inline', audio: 'inline', iframe: 'inline', object: 'inline', embed: 'inline',
  head: 'none', title: 'none', meta: 'none', link: 'none', style: 'none', script: 'none', template: 'none', base: 'none', noscript: 'inline',
};

const UA_RULES = [
  { selector: 'body', declarations: { margin: '8px' } },
  { selector: 'p', declarations: { margin: '1em 0' } },
  { selector: 'h1', declarations: { 'font-size': '2em', 'font-weight': 'bold', margin: '0.67em 0' } },
  { selector: 'h2', declarations: { 'font-size': '1.5em', 'font-weight': 'bold', margin: '0.83em 0' } },
  { selector: 'h3', declarations: { 'font-size': '1.17em', 'font-weight': 'bold', margin: '1em 0' } },
  { selector: 'h4', declarations: { 'font-size': '1em', 'font-weight': 'bold', margin: '1.33em 0' } },
  { selector: 'h5', declarations: { 'font-size': '0.83em', 'font-weight': 'bold', margin: '1.67em 0' } },
  { selector: 'h6', declarations: { 'font-size': '0.67em', 'font-weight': 'bold', margin: '2.33em 0' } },
  { selector: 'ul, ol', declarations: { margin: '1em 0', 'padding-left': '40px' } },
  { selector: 'ul', declarations: { 'list-style-type': 'disc' } },
  { selector: 'ol', declarations: { 'list-style-type': 'decimal' } },
  { selector: 'li', declarations: { display: 'list-item' } },
  { selector: 'blockquote, figure', declarations: { margin: '1em 40px' } },
  { selector: 'pre', declarations: { 'font-family': 'monospace', 'white-space': 'pre', margin: '1em 0' } },
  { selector: 'code, kbd, samp, tt', declarations: { 'font-family': 'monospace' } },
  { selector: 'b, strong', declarations: { 'font-weight': 'bold' } },
  { selector: 'i, em, cite, var', declarations: { 'font-style': 'italic' } },
  { selector: 'small', declarations: { 'font-size': 'smaller' } },
  { selector: 'big', declarations: { 'font-size': 'larger' } },
  { selector: 'a', declarations: { color: '#0000ee', 'text-decoration': 'underline' } },
  { selector: 'button, input, select, textarea', declarations: { 'font-family': 'inherit', 'font-size': 'inherit', color: 'black', 'background-color': '#efefef', border: '2px inset #767676', padding: '2px 6px' } },
  { selector: 'button', declarations: { 'text-align': 'center' } },
  { selector: 'textarea', declarations: { 'white-space': 'pre-wrap' } },
  { selector: 'th', declarations: { 'font-weight': 'bold', 'text-align': 'center' } },
  { selector: 'td, th', declarations: { padding: '1px', 'vertical-align': 'middle' } },
  { selector: 'table', declarations: { 'border-spacing': '2px' } },
  { selector: 'hr', declarations: { margin: '0.5em auto', border: '1px inset #808080', height: '0' } },
  { selector: 'mark', declarations: { color: 'black', 'background-color': 'yellow' } },
  { selector: 'dialog[open]', declarations: { display: 'block', position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', 'z-index': '1000' } },
];

export class StyleEngine {
  constructor(document, viewport, environment = {}) {
    this.document = document;
    this.viewport = viewport;
    this.environment = environment;
    this.sheets = new Map();
    this.fontFaces = [];
    this.keyframes = new Map();
    this.imports = [];
    this.rootFontSize = 16;
    this._rulesCache = [];
  }

  addStylesheet(element, cssText, filename = '<external>') {
    const sheet = parseStylesheetSafe(cssText, filename);
    this.sheets.set(element, sheet);
    this.fontFaces.push(...sheet.fontFaces);
    for (const [name, frames] of sheet.keyframes) this.keyframes.set(name, frames);
    this.imports.push(...sheet.imports);
  }

  removeStylesheet(element) { this.sheets.delete(element); }

  rebuild() {
    this.fontFaces = [];
    this.keyframes.clear();
    this.imports = [];
    this._rulesCache = [];
    let order = 0;
    const nodes = [];
    walk(this.document, (node) => { if (node.nodeType === 1) nodes.push(node); });
    for (const node of nodes) {
      if (node.localName === 'style') {
        const sheet = parseStylesheetSafe(node.textContent, `<style:${node._id}>`);
        this._rulesCache.push(...withOrder(sheet.rules, order++));
        this.fontFaces.push(...sheet.fontFaces);
        for (const [name, frames] of sheet.keyframes) this.keyframes.set(name, frames);
        this.imports.push(...sheet.imports);
      } else if (node.localName === 'link' && (node.getAttribute('rel') || '').includes('stylesheet')) {
        const sheet = this.sheets.get(node);
        if (sheet) {
          this._rulesCache.push(...withOrder(sheet.rules, order++));
          this.fontFaces.push(...sheet.fontFaces);
          for (const [name, frames] of sheet.keyframes) this.keyframes.set(name, frames);
          this.imports.push(...sheet.imports);
        } else order++;
      }
    }

    this.rootFontSize = parseFontSize(this.document.documentElement?.getAttribute('style'), 16, 16, this.viewport);
    this._activeRules = collectActiveRules(this._rulesCache, this.viewport, this.environment);
    this._computeTree(this.document.documentElement, null);
    for (const element of nodes) {
      element._beforeStyle = this._computePseudo(element, 'before');
      element._afterStyle = this._computePseudo(element, 'after');
    }
  }

  _computeTree(element, parentStyle) {
    if (!element || element.nodeType !== 1) return;
    const winners = new Map();
    for (const [property, value] of Object.entries(parentStyle || {})) {
      if (property === 'line-height' && parentStyle._lineHeightRatio != null) winners.set(property, { value: String(parentStyle._lineHeightRatio), important: false, specificity: [0, 0, 0], order: -1, source: 'inherit' });
      else if (INHERITED.has(property) || property.startsWith('--')) winners.set(property, { value, important: false, specificity: [0, 0, 0], order: -1, source: 'inherit' });
    }
    applyDefaultStyles(element, winners);
    for (const entry of this._activeRules) {
      const rule = entry.rule;
      for (const selector of rule.selectors || []) {
        if (selector.pseudoElement || !matchesSelector(element, selector)) continue;
        for (const declaration of expandDeclarations(rule.declarations)) {
          offer(winners, declaration, selector.specificity, entry.order, 'author');
        }
      }
    }
    const inline = parseDeclarationsSafe(element.getAttribute('style') || '');
    for (const declaration of expandDeclarations(inline)) offer(winners, declaration, [1, 0, 0], Number.MAX_SAFE_INTEGER, 'inline');

    const computed = {};
    for (const property of Object.keys(INITIAL_STYLES)) computed[property] = INITIAL_STYLES[property];
    for (const [property, winner] of winners) computed[property] = normalizeCascadeValue(winner.value, property, parentStyle, INITIAL_STYLES[property]);
    computed._specified = Object.fromEntries([...winners].map(([property, winner]) => [property, winner.value]));
    computed._matchedRules = [...winners].map(([property, winner]) => ({ property, value: winner.value, important: winner.important, specificity: winner.specificity, source: winner.source, order: winner.order }));
    resolveCustomProperties(computed);
    element.computedStyle = computed;
    const ownFontSize = parseFontSize(computed['font-size'], parseFontSize(parentStyle?.['font-size'], 16, this.rootFontSize, this.viewport), this.rootFontSize, this.viewport);
    if (element.localName === 'html') {
      this.rootFontSize = ownFontSize;
      computed['font-size'] = `${ownFontSize}px`;
    } else if (computed['font-size'] !== 'inherit') computed['font-size'] = `${ownFontSize}px`;
    const lineHeight = String(computed['line-height'] || 'normal');
    if (/^[\d.]+$/.test(lineHeight)) {
      computed._lineHeightRatio = Number(lineHeight);
      computed['line-height'] = `${ownFontSize * Number(lineHeight)}px`;
    } else if (lineHeight !== 'normal') {
      const resolved = parseLength(lineHeight, { fontSize: ownFontSize, rootFontSize: this.rootFontSize, viewportWidth: this.viewport.width, viewportHeight: this.viewport.height });
      if (resolved != null) computed['line-height'] = `${resolved}px`;
    }
    for (const child of element.children) this._computeTree(child, computed);
  }

  _computePseudo(element, name) {
    const parentStyle = element.computedStyle || {};
    const winners = new Map();
    for (const [property, value] of Object.entries(parentStyle)) {
      if (property === 'line-height' && parentStyle._lineHeightRatio != null) winners.set(property, { value: String(parentStyle._lineHeightRatio), important: false, specificity: [0, 0, 0], order: -1, source: 'inherit' });
      else if (INHERITED.has(property) || property.startsWith('--')) winners.set(property, { value, important: false, specificity: [0, 0, 0], order: -1, source: 'inherit' });
    }
    for (const entry of this._activeRules) {
      const rule = entry.rule;
      for (const selector of rule.selectors || []) {
        if (selector.pseudoElement !== name || !matchesSelector(element, selector)) continue;
        for (const declaration of expandDeclarations(rule.declarations)) offer(winners, declaration, selector.specificity, entry.order, 'author');
      }
    }
    const computed = {};
    for (const property of Object.keys(INITIAL_STYLES)) computed[property] = INITIAL_STYLES[property];
    for (const [property, winner] of winners) computed[property] = normalizeCascadeValue(winner.value, property, parentStyle, INITIAL_STYLES[property]);
    computed._specified = Object.fromEntries([...winners].map(([property, winner]) => [property, winner.value]));
    resolveCustomProperties(computed);
    return computed;
  }

  getComputedStyle(element) { return element.computedStyle || {}; }
  getKeyframes(name) { return this.keyframes.get(name) || []; }
}

function withOrder(rules, order) {
  const result = [];
  for (const rule of rules) {
    if (rule.type === 'media' || rule.type === 'supports' || rule.type === 'layer') result.push({ ...rule, rules: withOrder(rule.rules, order) });
    else result.push({ rule, order });
  }
  return result;
}

function ruleActive(entry, viewport, environment) {
  if (entry.type === 'media') return matchesMediaQuery(entry.media, viewport, environment);
  if (entry.type === 'supports') return matchesSupports(entry.condition);
  if (entry.type === 'unknown') return false;
  if (entry.rules) return entry.rules.some((child) => ruleActive(child, viewport, environment));
  return true;
}

function collectActiveRules(entries, viewport, environment, output = []) {
  for (const entry of entries) {
    if (entry.rule) output.push(entry);
    else if (entry.rules && ruleActive(entry, viewport, environment)) collectActiveRules(entry.rules, viewport, environment, output);
  }
  return output;
}

export function matchesMediaQuery(query, viewport = {}, environment = {}) {
  if (!query || query === 'all') return true;
  const mediaType = (environment.media || 'screen').toLowerCase();
  const groups = String(query).split(',');
  return groups.some((group) => {
    let value = group.trim().toLowerCase();
    if (!value) return true;
    if (/^not\s/.test(value)) return !matchesMediaQuery(value.replace(/^not\s+/, ''), viewport, { ...environment, media: mediaType === 'print' ? 'screen' : 'print' });
    if (/^only\s/.test(value)) value = value.replace(/^only\s+/, '');
    const features = value.split(/\s+and\s+/);
    let type = features.shift();
    if (type?.startsWith('(')) { features.unshift(type); type = null; }
    if (type && !['all', 'screen', mediaType].includes(type)) return false;
    return features.every((feature) => {
      const match = /^\(([^:]+):\s*([^)]+)\)$/.exec(feature);
      if (!match) return true;
      const [, name, raw] = match;
      const expected = raw.trim();
      if (name.includes('width')) {
        const actual = name.includes('height') ? viewport.height : viewport.width;
        return compareMediaFeature(name, actual, expected);
      }
      if (name === 'orientation') return (viewport.width >= viewport.height ? 'landscape' : 'portrait') === expected;
      if (name === 'pointer') return (environment.pointer || 'fine') === expected;
      if (name === 'hover') return (environment.hover || 'hover') === expected;
      if (name === 'prefers-color-scheme') return (environment.colorScheme || 'light') === expected;
      if (name === 'prefers-reduced-motion') return ((environment.reducedMotion ? 'reduce' : 'no-preference')) === expected;
      if (name === 'resolution') return true;
      return true;
    });
  });
}

function compareMediaFeature(name, actual, expected) {
  const range = /^(min|max)-(.+)$/.exec(name);
  if (!range) {
    if (expected.includes('<') || expected.includes('>')) {
      const match = /^([<>]=?)\s*(.+)$/.exec(expected);
      if (!match) return false;
      const length = Number.parseFloat(match[2]);
      return match[1] === '>' ? actual > length : match[1] === '>=' ? actual >= length : match[1] === '<' ? actual < length : actual <= length;
    }
    return actual === Number.parseFloat(expected);
  }
  const length = Number.parseFloat(expected);
  return range[1] === 'min' ? actual >= length : actual <= length;
}

function matchesSupports(condition) {
  if (!condition || condition === 'selector(:has(*))') return true;
  if (condition.includes('display: grid')) return true;
  if (condition.includes('display: flex')) return true;
  if (condition.includes('position: sticky')) return true;
  return !/^not\s/i.test(condition);
}

function offer(winners, declaration, specificity, order, source) {
  const property = declaration.property;
  const current = winners.get(property);
  if (!current) { winners.set(property, { ...declaration, specificity, order, source }); return; }
  const currentOrigin = importanceOrigin(current);
  const nextOrigin = importanceOrigin(declaration);
  if (nextOrigin > currentOrigin || (nextOrigin === currentOrigin && compareSpecificity(specificity, current.specificity) > 0) || (nextOrigin === currentOrigin && compareSpecificity(specificity, current.specificity) === 0 && order >= current.order)) {
    winners.set(property, { ...declaration, specificity, order, source });
  }
}

function importanceOrigin(declaration) {
  if (!declaration.important) return 0;
  return declaration.source === 'inline' ? 3 : declaration.source === 'inherit' ? 0 : 2;
}

function normalizeCascadeValue(value, property, parentStyle, initial) {
  const lower = String(value).trim().toLowerCase();
  if (lower === 'inherit') return parentStyle?.[property] ?? initial;
  if (lower === 'initial') return initial;
  if (lower === 'unset') return INHERITED.has(property) || property.startsWith('--') ? parentStyle?.[property] ?? initial : initial;
  if (lower === 'revert' || lower === 'revert-layer') return initial;
  return value;
}

function resolveCustomProperties(style) {
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const [property, value] of Object.entries(style)) {
      if (!property.startsWith('--')) continue;
      const resolved = resolveVariables(String(value), style);
      if (resolved !== value) { style[property] = resolved; changed = true; }
    }
    if (!changed) break;
  }
  for (const [property, value] of Object.entries(style)) {
    if (typeof value === 'string' && value.includes('var(')) style[property] = resolveVariables(value, style);
  }
}

export function resolveVariables(value, style) {
  let output = String(value);
  for (let pass = 0; pass < 10; pass++) {
    const next = output.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_, name, fallback) => style[name] ?? fallback?.trim() ?? '');
    if (next === output) break;
    output = next;
  }
  return output.trim();
}

function applyDefaultStyles(element, winners) {
  const set = (property, value) => winners.set(property, { property, value, important: false, specificity: [0, 0, 0], order: -10, source: 'ua' });
  const display = element.hidden ? 'none' : UA_DISPLAY[element.localName] || 'inline';
  set('display', display);
  for (const rule of UA_RULES) {
    const selectors = parseSelectorList(rule.selector);
    if (!selectors.some((selector) => !selector.pseudoElement && matchesSelector(element, selector))) continue;
    for (const [property, value] of Object.entries(rule.declarations)) {
      for (const declaration of expandDeclarations([{ property, value, important: false }])) set(declaration.property, declaration.value);
    }
  }
  if (element.localName === 'dialog' && element.hasAttribute('open')) set('display', 'block');
  if (element.localName === 'input' || element.localName === 'textarea') {
    if (!element.hasAttribute('style')) set('width', element.localName === 'textarea' ? '20ch' : '20ch');
  }
}

export function parseFontSize(value, parentSize = 16, rootSize = 16, viewport = {}) {
  const input = String(value || '16px').trim().toLowerCase();
  const named = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, smaller: parentSize * 0.8, larger: parentSize * 1.2 };
  if (named[input]) return named[input];
  const length = parseLength(input, { fontSize: parentSize, rootFontSize: rootSize, viewportWidth: viewport.width || 0, viewportHeight: viewport.height || 0 });
  return length ?? parentSize;
}

function parseLengthLazy(value, context) {
  const match = /^([+-]?(?:\d*\.)?\d+)(px|rem|em|%|pt|vw|vh)?$/.exec(value);
  if (!match) return null;
  const number = Number(match[1]);
  const unit = match[2] || 'px';
  const factors = { px: 1, rem: context.rootFontSize, em: context.fontSize, pt: 96 / 72, '%': context.fontSize / 100, vw: context.viewportWidth / 100, vh: context.viewportHeight / 100 };
  return number * (factors[unit] ?? 1);
}

function parseStylesheetSafe(cssText, filename) {
  // Dynamic import would make this synchronous API awkward; parse via the already bundled parser.
  return cssParser.parseStylesheet(cssText, filename);
}

function parseDeclarationsSafe(cssText) { return cssParser.parseDeclarations(cssText); }

import * as cssParser from './parser.js';
