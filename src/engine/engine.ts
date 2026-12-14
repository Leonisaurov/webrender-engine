// RenderEngine — orquestador: carga documentos, calcula estilos (con pseudo-
// elementos), ejecuta layout, aplica animaciones, pinta y gestiona eventos.
// Es la API que consume la interfaz del renderizador (Página A).

import { Document, Element, elementWithStyle, DomNode, Text } from './dom/nodes';
import { HTMLParser, serializeNode } from './html/parser';
import { parseStylesheet, StyleSheet, FontFaceRule, KeyframesRule, ContainerCondition, StyleRule, PropertyRule, CounterStyleRule } from './css/parser';
import { CounterStyleDefinition } from './css/counter-styles';
import { StyleEngine, ComputedStyle, evaluateMediaConditionString, evaluateMediaQuerySyntax, INITIAL_VALUES } from './css/cascade';
import { containsContainerQueryUnit, parseLengthValue, QueryContainerSizes, resolveLength, splitWhitespaceTopLevel as splitCssWhitespaceTopLevel, splitTopLevel } from './css/values';
import { UA_CSS_NORMALIZED } from './css/uasheet';
import { LayoutEngine, extractContent, formatCounterValue } from './layout/layout';
import { createFlexLayout } from './layout/flexbox';
import { createGridLayout } from './layout/grid';
import { createTableLayout } from './layout/table';
import { installReplacedLayout } from './layout/replaced';
import { Box, findBox } from './layout/box';
import { PaintEngine } from './paint/painter';
import { InputController } from './events/input';
import { EngineEvent, EngineHashChangeEvent, EnginePopStateEvent, dispatchEvent } from './events/events';
import { ResourceLoader } from './resources/resources';
import { AnimationEngine } from './animation/animation';
import { ScriptRuntime } from './js/runtime';
import { resolveStaticModuleSpecifier } from './js/module-loader';
import { LuaScriptRuntime } from './lua/runtime';
import { classifyScriptType } from './scripting/web-idl';
import { isFocusable } from './events/events';
import { measureText } from './text/metrics';
import { EngineStorage, StorageArea, getBrowserStorageBackends } from './scripting/storage';
import { EngineSessionHistory, type HistoryNavigation } from './scripting/history';
import { EngineNavigator } from './scripting/navigator';
import { resolveVirtualFetchResponseUrl, resolveVirtualFetchUrl } from './scripting/virtual-fetch-origin';
import { PlatformMicrotaskQueue } from './scheduler';
import {
  createSelectorMatchBudget, MAX_CSS_RECASCADE_SELECTOR_MATCH_WORK,
} from './css/matcher';
import {
  createCspPolicyChecker,
  type CspDestination,
  type CspPolicyChecker,
} from './scripting/content-security-policy';
import {
  createMutationObserver, destroyMutationObserver, disconnectMutationObserver,
  observeMutations,
} from './dom/mutation';

const MAX_PAGE_SCRIPT_BYTES = 1024 * 1024;
const MAX_CONCURRENT_EXTERNAL_SCRIPTS = 8;
const MAX_QUEUED_EXTERNAL_SCRIPTS = 64;
const MAX_PRELOADED_LUA_MODULES = 64;
const MAX_PRELOADED_LUA_MODULE_BYTES = 4 * 1024 * 1024;
const MAX_PRELOADED_JAVASCRIPT_MODULES = 64;
const MAX_PRELOADED_JAVASCRIPT_MODULE_BYTES = 4 * 1024 * 1024;

function canonicalLuaModuleUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  return url.href;
}

function browserPageUrl(): string {
  try { return new URL(window.location.href).href; }
  catch { return 'about:blank'; }
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function hasSameDocumentFragmentChange(oldValue: string, newValue: string): boolean {
  try {
    const oldUrl = new URL(oldValue);
    const newUrl = new URL(newValue);
    const oldFragment = oldUrl.hash || (oldUrl.href.endsWith('#') ? '#' : '');
    const newFragment = newUrl.hash || (newUrl.href.endsWith('#') ? '#' : '');
    return oldUrl.origin === newUrl.origin
      && oldUrl.pathname === newUrl.pathname
      && oldUrl.search === newUrl.search
      && oldFragment !== newFragment;
  } catch {
    return false;
  }
}

function pageScriptSizeError(source: string, filename: string): Error | null {
  // UTF-16 code units never exceed UTF-8 bytes for a valid JS string, so this
  // cheap lower bound avoids allocating an encoded copy for obviously huge input.
  if (source.length > MAX_PAGE_SCRIPT_BYTES) {
    return new Error(`script exceeds the ${MAX_PAGE_SCRIPT_BYTES}-byte UTF-8 limit: ${filename}`);
  }
  const byteLength = new TextEncoder().encode(source).byteLength;
  return byteLength > MAX_PAGE_SCRIPT_BYTES
    ? new Error(`script exceeds the ${MAX_PAGE_SCRIPT_BYTES}-byte UTF-8 limit: ${filename}`)
    : null;
}

function abortError(): Error {
  const error = new Error('external script load was aborted');
  error.name = 'AbortError';
  return error;
}

function createExternalScriptLoadQueue(signal: AbortSignal): <T>(load: () => Promise<T>) => Promise<T> {
  let activeLoads = 0;
  const queuedLoads: Array<() => void> = [];
  const drain = () => {
    while (!signal.aborted && activeLoads < MAX_CONCURRENT_EXTERNAL_SCRIPTS && queuedLoads.length > 0) {
      queuedLoads.shift()!();
    }
  };

  return <T>(load: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    if (activeLoads >= MAX_CONCURRENT_EXTERNAL_SCRIPTS && queuedLoads.length >= MAX_QUEUED_EXTERNAL_SCRIPTS) {
      reject(new Error('external script load queue exceeded its per-document limit'));
      return;
    }

    let start: () => void;
    let onAbort: () => void;
    start = () => {
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      activeLoads++;
      void Promise.resolve().then(load).then(resolve, reject).finally(() => {
        activeLoads--;
        drain();
      });
    };
    onAbort = () => {
      const index = queuedLoads.indexOf(start);
      if (index < 0) return;
      queuedLoads.splice(index, 1);
      reject(abortError());
    };

    if (activeLoads < MAX_CONCURRENT_EXTERNAL_SCRIPTS) {
      start();
    } else {
      queuedLoads.push(start);
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function readPageScriptResponse(response: Response, requestedUrl: string, documentUrl: string): Promise<string> {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const requested = new URL(requestedUrl);
  if (requested.protocol !== 'http:' && requested.protocol !== 'https:') {
    throw new Error(`script URL scheme is not allowed: ${requested.protocol}`);
  }
  resolveVirtualFetchResponseUrl(documentUrl, requestedUrl, response.url || requestedUrl);

  const contentLength = Number(response.headers?.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_PAGE_SCRIPT_BYTES) {
    throw new Error(`script exceeds the ${MAX_PAGE_SCRIPT_BYTES}-byte UTF-8 limit: ${requestedUrl}`);
  }

  const reader = response.body?.getReader();
  if (reader) {
    const chunks: Uint8Array[] = [];
    let byteLength = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        byteLength += value.byteLength;
        if (byteLength > MAX_PAGE_SCRIPT_BYTES) {
          await reader.cancel();
          throw new Error(`script exceeds the ${MAX_PAGE_SCRIPT_BYTES}-byte UTF-8 limit: ${requestedUrl}`);
        }
        chunks.push(value);
      }
    } catch (error) {
      try { await reader.cancel(); } catch { /* Preserve the original failure. */ }
      throw error;
    }
    const bytes = new Uint8Array(byteLength);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  }

  const source = await response.text();
  const sizeError = pageScriptSizeError(source, requestedUrl);
  if (sizeError) throw sizeError;
  return source;
}

function trackScriptJob(jobs: Set<Promise<void>>, job: Promise<void>): void {
  let tracked: Promise<void>;
  tracked = job.finally(() => jobs.delete(tracked));
  jobs.add(tracked);
}

function cssUrlArgument(value: string): string | null {
  const match = value.trim().match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)$/i);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : null;
}

function splitContainerOperator(source: string, operator: 'and' | 'or'): string[] | null {
  const parts: string[] = [];
  let depth = 0, start = 0, quote = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') { depth++; continue; }
    if (ch === ')') { if (--depth < 0) return null; continue; }
    if (depth === 0 && source.slice(i, i + operator.length).toLowerCase() === operator &&
        (i === 0 || /\s/.test(source[i - 1])) &&
        (i + operator.length === source.length || /\s/.test(source[i + operator.length]))) {
      parts.push(source.slice(start, i).trim());
      i += operator.length - 1;
      start = i + 1;
    }
  }
  if (depth !== 0 || quote) return null;
  if (start === 0) return null;
  parts.push(source.slice(start).trim());
  return parts.every(Boolean) ? parts : null;
}

function stripContainerParens(source: string): string | null {
  const s = source.trim();
  if (s[0] !== '(' || s[s.length - 1] !== ')') return null;
  let depth = 0, quote = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0 && i !== s.length - 1) return null;
  }
  return depth === 0 && !quote ? s.slice(1, -1).trim() : null;
}

function removeContainerStyleFunctions(source: string): { source: string; found: boolean } {
  let output = '';
  let i = 0;
  let found = false;
  while (i < source.length) {
    const match = source.slice(i).match(/^style\s*\(/i);
    if (!match) { output += source[i++]; continue; }
    found = true;
    const open = i + match[0].lastIndexOf('(');
    let depth = 0;
    let quote = '';
    let j = open;
    for (; j < source.length; j++) {
      const ch = source[j];
      if (ch === '\\') { j++; continue; }
      if (quote) { if (ch === quote) quote = ''; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) { j++; break; }
    }
    output += ' ';
    i = j;
  }
  return { source: output, found };
}

function containerQueryAxes(query: string, style: ComputedStyle): Set<'x' | 'y'> {
  const axes = new Set<'x' | 'y'>();
  query = removeContainerStyleFunctions(query).source;
  const featurePattern = /\b(?:min-|max-)?(width|height|inline-size|block-size|aspect-ratio|orientation)\b/gi;
  const vertical = verticalWritingMode(style);
  for (const match of query.matchAll(featurePattern)) {
    const feature = match[1].toLowerCase();
    if (feature === 'width' || feature === 'height') axes.add(feature === 'width' ? 'x' : 'y');
    else if (feature === 'inline-size') axes.add(vertical ? 'y' : 'x');
    else if (feature === 'block-size') axes.add(vertical ? 'x' : 'y');
    else { axes.add('x'); axes.add('y'); }
  }
  return axes;
}

function supportsContainerAxes(type: string, axes: Set<'x' | 'y'>, style: ComputedStyle): boolean {
  type = type.toLowerCase();
  if (type === 'size') return true;
  const inlineAxis = verticalWritingMode(style) ? 'y' : 'x';
  return type === 'inline-size' && axes.size === 1 && axes.has(inlineAxis);
}

function containerFeatureAxis(feature: string, style: ComputedStyle): 'x' | 'y' {
  const name = feature.toLowerCase();
  if (name === 'width') return 'x';
  if (name === 'height') return 'y';
  const vertical = verticalWritingMode(style);
  return name === 'inline-size' ? (vertical ? 'y' : 'x') : (vertical ? 'x' : 'y');
}

type ScrollDirection = 'top' | 'right' | 'bottom' | 'left' | 'none';

function hasScrollStateQuery(query: string): boolean {
  return /\bscroll-state\s*\(/i.test(query);
}

function physicalScrollSides(keyword: string, style: ComputedStyle): ScrollDirection[] {
  const value = keyword.trim().toLowerCase();
  if (['top', 'right', 'bottom', 'left'].includes(value)) return [value as ScrollDirection];
  const vertical = verticalWritingMode(style);
  const rtl = style.get('direction') === 'rtl';
  const writingMode = style.get('writing-mode').toLowerCase();
  const blockStart: ScrollDirection = vertical ? (writingMode.includes('-rl') ? 'right' : 'left') : 'top';
  const blockEnd: ScrollDirection = vertical ? (blockStart === 'right' ? 'left' : 'right') : 'bottom';
  const inlineStart: ScrollDirection = vertical ? (rtl ? 'bottom' : 'top') : (rtl ? 'right' : 'left');
  const inlineEnd: ScrollDirection = vertical ? (rtl ? 'top' : 'bottom') : (rtl ? 'left' : 'right');
  switch (value) {
    case 'block-start': return [blockStart];
    case 'block-end': return [blockEnd];
    case 'inline-start': return [inlineStart];
    case 'inline-end': return [inlineEnd];
    case 'block': return [blockStart, blockEnd];
    case 'inline': return [inlineStart, inlineEnd];
    case 'x': return ['left', 'right'];
    case 'y': return ['top', 'bottom'];
    default: return [];
  }
}

function scrollStateMatches(container: Element, descriptor: string, keyword: string): boolean {
  const box = (container as any)._primaryBox as Box | undefined;
  const doc = container.ownerDocument;
  const engine = (doc as any)?._engine;
  const isRoot = container === doc?.documentElement || container === doc?.body;
  const scrollX = isRoot ? engine?.rootScroll?.x ?? 0 : box?.scroll?.x ?? (container as any)._scrollX ?? 0;
  const scrollY = isRoot ? engine?.rootScroll?.y ?? 0 : box?.scroll?.y ?? (container as any)._scrollY ?? 0;
  const maxX = isRoot
    ? Math.max(0, (engine?.documentWidth ?? 0) - (engine?.viewport?.width ?? 0))
    : Math.max(0, (box?.scroll?.contentW ?? box?.contentW ?? 0) - (box?.contentW ?? 0));
  const maxY = isRoot
    ? Math.max(0, (engine?.documentHeight ?? 0) - (engine?.viewport?.height ?? 0))
    : Math.max(0, (box?.scroll?.contentH ?? box?.contentH ?? 0) - (box?.contentH ?? 0));
  const style = container._computedStyle as ComputedStyle | undefined;
  if (!style) return false;
  const value = keyword.trim().toLowerCase();

  if (descriptor === 'scrollable') {
    const canScrollX = style.get('overflow-x') !== 'clip' && maxX > 1;
    const canScrollY = style.get('overflow-y') !== 'clip' && maxY > 1;
    if (value === 'x') return canScrollX;
    if (value === 'y') return canScrollY;
    const sides = physicalScrollSides(value, style);
    return sides.some(side => side === 'top' ? scrollY > 0.5
      : side === 'bottom' ? scrollY < maxY - 0.5
        : side === 'left' ? scrollX > 0.5
          : side === 'right' ? scrollX < maxX - 0.5 : false);
  }

  if (descriptor === 'scrolled') {
    const direction: ScrollDirection = isRoot
      ? (engine?.rootLastScrollDirection ?? 'none')
      : ((container as any)._lastScrollDirection ?? 'none');
    if (value === 'none') return direction === 'none';
    if (value === 'x') return direction === 'left' || direction === 'right';
    if (value === 'y') return direction === 'top' || direction === 'bottom';
    return physicalScrollSides(value, style).includes(direction);
  }

  if (descriptor === 'stuck') {
    const sticky = box?.sticky;
    const stuckSides: ScrollDirection[] = [];
    if (sticky?.top !== undefined && sticky.appliedY > 0.5) stuckSides.push('top');
    if (sticky?.bottom !== undefined && sticky.appliedY < -0.5) stuckSides.push('bottom');
    if (sticky?.left !== undefined && sticky.appliedX > 0.5) stuckSides.push('left');
    if (sticky?.right !== undefined && sticky.appliedX < -0.5) stuckSides.push('right');
    if (value === 'none') return stuckSides.length === 0;
    return physicalScrollSides(value, style).some(side => stuckSides.includes(side));
  }

  if (descriptor === 'snapped') {
    const snappedAxes: Set<'x' | 'y'> = (container as any)._snappedAxes ?? new Set();
    if (value === 'none') return snappedAxes.size === 0;
    if (value === 'x') return snappedAxes.has('x');
    if (value === 'y') return snappedAxes.has('y');
    if (value === 'both') return snappedAxes.has('x') && snappedAxes.has('y');
    if (value === 'block' || value === 'inline') {
      const sides = physicalScrollSides(value, style);
      const includesX = sides.some(side => side === 'left' || side === 'right');
      const includesY = sides.some(side => side === 'top' || side === 'bottom');
      return includesX && snappedAxes.has('x') || includesY && snappedAxes.has('y');
    }
    return false; // No active snap target is marked on this axis.
  }
  return false;
}

function verticalWritingMode(style: ComputedStyle): boolean {
  return /^(?:vertical|sideways)/i.test(style.get('writing-mode'));
}

function isContainerNameMatch(rawNames: string, queryName: string | null): boolean {
  if (queryName === null) return true;
  const names = rawNames.split(',').map(name => name.trim()).filter(Boolean);
  return names.some(name => name === queryName);
}

function evaluateContainerSizeQuery(
  source: string,
  resolveContainer: (query: string) => Element | null,
  viewport: { width: number; height: number },
): boolean {
  const evaluate = (raw: string): boolean | null => {
    const query = raw.trim();
    if (!query) return null;
    if (/^not\s+/i.test(query)) {
      const nested = evaluate(query.replace(/^not\s+/i, ''));
      return nested === null ? null : !nested;
    }
    const orParts = splitContainerOperator(query, 'or');
    if (orParts) {
      const results = orParts.map(evaluate);
      if (results.includes(true)) return true;
      return results.includes(null) ? null : false;
    }
    const andParts = splitContainerOperator(query, 'and');
    if (andParts) {
      const results = andParts.map(evaluate);
      if (results.includes(false)) return false;
      return results.includes(null) ? null : true;
    }
    const inner = stripContainerParens(query);
    if (inner !== null) return evaluate(inner);

    const condition = query.trim();
    const container = resolveContainer(condition);
    if (!container) return null;
    const style = container._computedStyle as ComputedStyle | undefined;
    const box = (container as any)._primaryBox as Box | undefined;
    if (!style) return null;
    const width = box?.contentW ?? 0;
    const height = box?.contentH ?? 0;
    const scrollState = condition.match(/^scroll-state\s*\(\s*(scrollable|scrolled|snapped|stuck)\s*:\s*([\w-]+)\s*\)$/i);
    if (scrollState) return scrollStateMatches(container, scrollState[1].toLowerCase(), scrollState[2]);
    const styleQuery = condition.match(/^style\s*\(([\s\S]*)\)$/i);
    if (styleQuery) return evaluateContainerStyleQuery(styleQuery[1], style);
    const orientation = condition.match(/^orientation\s*:\s*(landscape|portrait)$/i);
    if (orientation) return orientation[1].toLowerCase() === 'landscape' ? width >= height : height > width;
    const ratio = condition.match(/^(min-|max-)?aspect-ratio\s*:\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/i);
  if (ratio) {
    const expected = Number(ratio[2]) / Number(ratio[3] ?? '1');
    if (!Number.isFinite(expected) || height <= 0) return false;
    const actual = width / height;
    return ratio[1]?.toLowerCase() === 'min-' ? actual >= expected
      : ratio[1]?.toLowerCase() === 'max-' ? actual <= expected
      : Math.abs(actual - expected) < 0.0001;
  }

  const colon = condition.match(/^(min-|max-)?(width|height|inline-size|block-size)\s*:\s*(.+)$/i);
  if (colon) {
    const axis = containerFeatureAxis(colon[2], style);
    const actual = axis === 'x' ? width : height;
    const expected = containerLengthPx(colon[3], style, viewport, width, height);
    if (expected === null) return false;
    return colon[1]?.toLowerCase() === 'min-' ? actual >= expected
      : colon[1]?.toLowerCase() === 'max-' ? actual <= expected
      : Math.abs(actual - expected) < 0.01;
  }

  const featureNames = '(width|height|inline-size|block-size)';
  const chained = condition.match(new RegExp(`^(.+?)\\s*(<=|<|>=|>)\\s*${featureNames}\\s*(<=|<|>=|>)\\s*(.+)$`, 'i'));
  if (chained) {
    const axis = containerFeatureAxis(chained[3], style);
    const actual = axis === 'x' ? width : height;
    const left = containerLengthPx(chained[1], style, viewport, width, height);
    const right = containerLengthPx(chained[5], style, viewport, width, height);
    return left !== null && right !== null && compareContainerDimension(left, chained[2], actual) &&
      compareContainerDimension(actual, chained[4], right);
  }
  const direct = condition.match(new RegExp(`^${featureNames}\\s*(<=|<|>=|>|=)\\s*(.+)$`, 'i'));
  if (direct) {
    const axis = containerFeatureAxis(direct[1], style);
    const actual = axis === 'x' ? width : height;
    const expected = containerLengthPx(direct[3], style, viewport, width, height);
    return expected !== null && compareContainerDimension(actual, direct[2], expected);
  }
  const reversed = condition.match(new RegExp(`^(.+?)\\s*(<=|<|>=|>|=)\\s*${featureNames}$`, 'i'));
  if (reversed) {
    const axis = containerFeatureAxis(reversed[3], style);
    const actual = axis === 'x' ? width : height;
    const expected = containerLengthPx(reversed[1], style, viewport, width, height);
    return expected !== null && compareContainerDimension(expected, reverseContainerOperator(reversed[2]), actual);
  }
    return false;
  };
  return evaluate(source) ?? false;
}

function containerQueryParts(source: string): string[] {
  const query = source.trim();
  if (/^not\s+/i.test(query)) return containerQueryParts(query.replace(/^not\s+/i, ''));
  const orParts = splitContainerOperator(query, 'or');
  if (orParts) return orParts.flatMap(containerQueryParts);
  const andParts = splitContainerOperator(query, 'and');
  if (andParts) return andParts.flatMap(containerQueryParts);
  const inner = stripContainerParens(query);
  if (inner !== null) return containerQueryParts(inner);
  return query ? [query] : [];
}

function evaluateContainerStyleQuery(source: string, style: ComputedStyle): boolean {
  const equality = source.trim().match(/^(--[\w-]+)\s*:\s*([\s\S]+)$/);
  if (!equality) return false;
  const actual = style.customProps.get(equality[1]);
  if (actual === undefined) return false;
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ');
  return normalize(actual) === normalize(equality[2]);
}

function containerLengthPx(
  raw: string, style: ComputedStyle, viewport: { width: number; height: number },
  width: number, height: number,
): number | null {
  const node = parseLengthValue(raw.trim());
  if (!node || node.type === 'percent' || node.type === 'keyword') return null;
  const hasPercent = (value: any): boolean => value.t === 'pct' ||
    (value.t === 'bin' && (hasPercent(value.l) || hasPercent(value.r))) ||
    (value.t === 'fn' && value.args.some(hasPercent));
  if (node.type === 'calc' && hasPercent(node.expr)) return null;
  return resolveLength(node, {
    fontSize: style.fontSizePx,
    rootFontSize: style.rootFontSizeRef ?? 16,
    viewportW: viewport.width,
    viewportH: viewport.height,
    queryContainerW: width,
    queryContainerH: height,
    queryContainerI: verticalWritingMode(style) ? height : width,
    queryContainerB: verticalWritingMode(style) ? width : height,
  });
}

function compareContainerDimension(left: number, operator: string, right: number): boolean {
  switch (operator) {
    case '<': return left < right;
    case '<=': return left <= right;
    case '>': return left > right;
    case '>=': return left >= right;
    case '=': return Math.abs(left - right) < 0.01;
    default: return false;
  }
}

function reverseContainerOperator(operator: string): string {
  return operator === '<' ? '>' : operator === '<=' ? '>=' : operator === '>' ? '<' : operator === '>=' ? '<=' : operator;
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  viewport: { width: number; height: number };
  dpr?: number;
  showScrollbars?: boolean;
  mediaFeatures?: Partial<MediaFeatures>;
  /** CSS environment values such as safe-area insets or viewport segments. */
  environmentVariables?: Record<string, string | number>;
  /** Per-document script policy. Omitted languages remain enabled for compatibility. */
  pageScripting?: { javascript?: boolean; lua?: boolean };
}

export interface MediaFeatures {
  colorScheme: 'light' | 'dark';
  reducedMotion: 'no-preference' | 'reduce';
  prefersContrast: 'no-preference' | 'more' | 'less' | 'custom';
  forcedColors: 'none' | 'active';
  invertedColors: 'none' | 'inverted';
  pointer: 'none' | 'coarse' | 'fine';
  anyPointer: Array<'coarse' | 'fine'>;
  hover: 'none' | 'hover';
  anyHover: 'none' | 'hover';
  displayMode: 'browser' | 'fullscreen' | 'minimal-ui' | 'standalone';
  update: 'none' | 'slow' | 'fast';
  scripting: 'none' | 'initial-only' | 'enabled';
}

function detectMediaFeatures(): MediaFeatures {
  const matches = (query: string): boolean => {
    try { return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches; }
    catch { return false; }
  };
  const pointer = matches('(pointer: coarse)') ? 'coarse' : matches('(pointer: fine)') ? 'fine' : 'none';
  const anyPointer: Array<'coarse' | 'fine'> = [];
  if (matches('(any-pointer: coarse)')) anyPointer.push('coarse');
  if (matches('(any-pointer: fine)')) anyPointer.push('fine');
  const displayMode = matches('(display-mode: fullscreen)') ? 'fullscreen'
    : matches('(display-mode: standalone)') ? 'standalone'
      : matches('(display-mode: minimal-ui)') ? 'minimal-ui' : 'browser';
  return {
    colorScheme: matches('(prefers-color-scheme: dark)') ? 'dark' : 'light',
    reducedMotion: matches('(prefers-reduced-motion: reduce)') ? 'reduce' : 'no-preference',
    prefersContrast: matches('(prefers-contrast: more)') ? 'more'
      : matches('(prefers-contrast: less)') ? 'less'
        : matches('(prefers-contrast: custom)') ? 'custom' : 'no-preference',
    forcedColors: matches('(forced-colors: active)') ? 'active' : 'none',
    invertedColors: matches('(inverted-colors: inverted)') ? 'inverted' : 'none',
    pointer,
    anyPointer,
    hover: matches('(hover: hover)') ? 'hover' : 'none',
    anyHover: matches('(any-hover: hover)') ? 'hover' : 'none',
    displayMode,
    update: matches('(update: none)') ? 'none' : matches('(update: slow)') ? 'slow' : 'fast',
    scripting: 'enabled',
  };
}

export interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  parts: any[];
  source: 'page' | 'engine';
  time: number;
}

export class RenderEngine {
  /** Shared internal target that each language runtime maps to its own Window object. */
  readonly windowEventTarget = Object.freeze({ __auroraLuaWindow: true as const, __auroraWindowTarget: true as const });
  canvas: HTMLCanvasElement;
  ctx2d: CanvasRenderingContext2D;
  dpr: number;
  showScrollbars: boolean;
  viewport: { width: number; height: number };
  mediaFeatures: MediaFeatures;
  pageScripting: { javascript: boolean; lua: boolean };
  private environmentVariables = new Map<string, string>();
  private mediaFeatureOverrides = new Set<keyof MediaFeatures>();
  private hostMediaFeatureListeners: Array<{ query: MediaQueryList; listener: (event: MediaQueryListEvent) => void }> = [];
  document: Document | null = null;
  rootBox: Box | null = null;
  documentHeight = 0;
  documentWidth = 0;
  rootScroll = { x: 0, y: 0 };
  rootLastScrollDirection: ScrollDirection = 'none';
  private selectionPaintRange: { start: number; end: number } | null = null;
  styleSheets: StyleSheet[] = [];
  uaSheet: StyleSheet;
  styleEngine: StyleEngine;
  layoutEngine: LayoutEngine;
  paintEngine: PaintEngine | null = null;
  animationEngine: AnimationEngine;
  resources: ResourceLoader;
  private cspPolicyChecker: CspPolicyChecker = () => true;
  readonly storageManager = new EngineStorage('about:blank', getBrowserStorageBackends());
  private readonly preloadedLuaModuleSources = new Map<string, string>();
  private preloadedLuaModuleBytes = 0;
  private readonly preloadedJavascriptModuleSources = new Map<string, string>();
  private preloadedJavascriptModuleBytes = 0;
  private readonly evaluatedJavascriptModuleUrls = new Set<string>();
  getPreloadedJavascriptModule(url: string): string | null {
    return this.preloadedJavascriptModuleSources.get(url) ?? null;
  }
  get localStorageArea(): StorageArea { return this.storageManager.localStorageArea; }
  get sessionStorageArea(): StorageArea { return this.storageManager.sessionStorageArea; }
  getPreloadedLuaModule(url: string): string | null {
    try { return this.preloadedLuaModuleSources.get(canonicalLuaModuleUrl(url)) ?? null; }
    catch { return null; }
  }
  allowsCspResource(destination: CspDestination, resourceUrl: string | null): boolean {
    return this.cspPolicyChecker(destination, resourceUrl);
  }
  /** Compatibility alias for callers that previously accessed shared storage. */
  get storageArea(): StorageArea { return this.localStorageArea; }
  scriptRuntime: ScriptRuntime | null = null;
  luaRuntime: LuaScriptRuntime | null = null;
  readonly sessionHistory: EngineSessionHistory;
  readonly navigator: EngineNavigator;
  private documentLoadGeneration = 0;
  private readonly platformMicrotaskQueue = new PlatformMicrotaskQueue();
  private dynamicScriptObserverId: number | null = null;
  private activePageScriptController: AbortController | null = null;
  input: InputController | null = null;
  events: InputController | null = null;
  focusedElement: Element | null = null;
  inspectMode = false;
  highlightElement: Element | null = null;
  currentUrl = 'about:blank';
  baseUrl = '';
  consoleEntries: ConsoleEntry[] = [];
  ready = false;
  loadError: string | null = null;
  status = '';
  private styleVersion = 0;
  private backdropRevision = 0;
  private dialogModalSequence = 0;
  private fullCascade = true; // invalidate('style') fuerza recascada completa
  private activeFontFaceSignature: string | null = null;
  private activeCounterStyles = new Map<string, CounterStyleDefinition>();
  private fontFaceLoad: Promise<void> = Promise.resolve();
  /** >0 durante mutaciones multi-op (textContent/innerHTML): suprime
   * invalidaciones intermedias; una única al final. */
  invalidateGuard = 0;
  private listeners = new Map<string, Set<(data: any) => void>>();
  private dirtyStyle = false;
  private dirtyLayout = false;
  private dirtyPaint = false;
  private pendingTransitionSnapshots: Map<Element, Map<string, string>> | null = null;
  private pendingTransitionSnapshotsComplete = false;
  private containerQueryRulesCache: StyleRule[] | null = null;
  private containerQuerySheetRefs: StyleSheet[] = [];
  private containerQueryRuleArrayRefs: Array<StyleSheet['rules']> = [];
  private containerConditionIds = new WeakMap<ContainerCondition, number>();
  private nextContainerConditionId = 1;
  private containerResultCache = new WeakMap<ContainerCondition, WeakMap<Element, {
    width: number; height: number; containerType: string; names: string;
    fontSize: number; rootFontSize: number; viewportWidth: number; viewportHeight: number;
    result: boolean;
  }>>();
  private containerUnitUsage: boolean | null = null;
  private lastScrollStateQuerySignature: string | null = null;
  private rafCallbacks = new Map<number, (t: number) => void>();
  private rafSeq = 1;
  private timers = new Map<number, any>();
  private timerSeq = 1;
  private smoothScroll: { fromY: number; toY: number; fromX: number; toX: number; start: number; duration: number } | null = null;
  private smoothElementScrolls = new Map<Element, { fromY: number; toY: number; fromX: number; toX: number; start: number; duration: number }>();
  private lastFrameTime = 0;
  private running = false;
  private styleSnapshotPending = false;
  fps = 0;
  private frameCount = 0;
  private fpsTime = 0;

  /** Propiedades animables que NO afectan al layout (solo repintado). */
  private static PAINT_ONLY_ANIM_PROPS = new Set([
    'opacity', 'color', 'background-color', 'border-top-color', 'border-right-color',
    'border-bottom-color', 'border-left-color', 'outline-color',
    'box-shadow', 'text-shadow', 'transform',
  ]);

  constructor(opts: EngineOptions) {
    this.sessionHistory = new EngineSessionHistory(this);
    this.navigator = new EngineNavigator();
    this.canvas = opts.canvas;
    this.viewport = { ...opts.viewport };
    for (const [name, value] of Object.entries(opts.environmentVariables ?? {})) {
      this.environmentVariables.set(name.trim().replace(/\s+/g, ' '), String(value));
    }
    this.dpr = opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    this.mediaFeatures = { ...detectMediaFeatures(), ...opts.mediaFeatures };
    this.pageScripting = {
      javascript: opts.pageScripting?.javascript ?? true,
      lua: opts.pageScripting?.lua ?? true,
    };
    if (opts.mediaFeatures?.scripting === undefined) {
      this.mediaFeatures.scripting = this.pageScripting.javascript || this.pageScripting.lua ? 'enabled' : 'none';
    }
    for (const key of Object.keys(opts.mediaFeatures ?? {}) as Array<keyof MediaFeatures>) this.mediaFeatureOverrides.add(key);
    this.showScrollbars = opts.showScrollbars ?? true;
    const ctx = this.canvas.getContext('2d')!;
    this.ctx2d = ctx;
    this.uaSheet = parseStylesheet(UA_CSS_NORMALIZED, null);
    this.layoutEngine = new LayoutEngine(this.viewport);
    this.styleEngine = new StyleEngine({
      viewport: this.viewport,
      rootFontSize: 16,
      sheets: this.styleSheets,
      uaSheet: this.uaSheet,
      mediaActive: (c) => evaluateMediaQuerySyntax(c, this.mediaViewport()),
      containerActive: (c, el) => this.evaluateContainerCondition(c, el),
      queryContainerSizes: (el) => this.queryContainerSizesForElement(el),
      environmentValue: (name) => this.environmentValue(name),
    });
    this.animationEngine = new AnimationEngine();
    this.animationEngine.engine = this;
    this.resources = new ResourceLoader();
    this.resources.engine = this;
    // cuando una imagen termina de cargar el documento debe re-layoutarse
    // (el tamaño intrínseco modifica el flujo, como en un navegador real)
    this.resources.onImageSettled = () => this.invalidate('layout');
    this.layoutEngine._flexImpl = createFlexLayout(this.layoutEngine);
    this.layoutEngine._gridImpl = createGridLayout(this.layoutEngine);
    this.layoutEngine._tableImpl = createTableLayout(this.layoutEngine);
    installReplacedLayout(this.layoutEngine);
    this.paintEngine = new PaintEngine(ctx, (url: string) =>
      this.resources.getCachedImage(this.resources.resolveUrl(url, this.baseUrl || '/')),
    (url: string, baseUrl: string) =>
      this.resources.getCachedSvgDocument(this.resources.resolveUrl(url, baseUrl || this.baseUrl || '/')),
    (url: string, baseUrl: string) => {
      const resolved = this.resources.resolveUrl(url, baseUrl || this.baseUrl || '/');
      void this.resources.loadSvgDocument(resolved).then(svgDocument => {
        if (svgDocument) this.invalidate('paint');
      });
    });
    // Autocuración en layout: si un elemento llega sin computed (carrera entre
    // la invalidación acotada y el frame), el layout lo resuelve en vez de
    // saltarlo (evita colapso del documento).
    this.layoutEngine.resolveMissingStyle = (el: Element) => {
      const parent = el.parentElement;
      const parentCs = (parent?._computedStyle as ComputedStyle) ?? null;
      const cs = this.styleEngine.computeStyle(el, parentCs);
      cs.viewportRef = this.viewport;
      cs.rootFontSizeRef = (this.styleEngine.ctx as any).rootFontSize ?? 16;
      el._computedStyle = cs;
      (el as any)._styleVersion = this.styleVersion;
    };
    // Dimensionar el canvas según el viewport y dpr del motor
    this.canvas.width = Math.round(this.viewport.width * this.dpr);
    this.canvas.height = Math.round(this.viewport.height * this.dpr);
    this.layoutEngine.onWarning = (msg) => this.log(`[layout] ${msg}`, 'warn', 'engine');
    // conexión de módulos
    (this.layoutEngine as any).viewportRef = this.viewport;
    this.animationEngine.engine = this;
    this.connectModules();
    this.listenForHostMediaFeatureChanges();
  }

  private connectModules() {
    // layout ↔ engine
    (this.layoutEngine as any).engine = this;
  }

  // -----------------------------------------------------------------------
  // API de eventos para la UI
  // -----------------------------------------------------------------------
  on(event: string, fn: (data: any) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }
  emit(event: string, data?: any) {
    for (const fn of this.listeners.get(event) ?? []) {
      try { fn(data); } catch { /* noop */ }
    }
  }

  log(message: any, level: 'log' | 'info' | 'warn' | 'error' = 'log', source: 'page' | 'engine' = 'page') {
    const entry: ConsoleEntry = {
      level,
      parts: Array.isArray(message) ? message : [message],
      source,
      time: Date.now(),
    };
    this.consoleEntries.push(entry);
    if (this.consoleEntries.length > 500) this.consoleEntries.shift();
    this.emit('console', entry);
  }

  reportError(err: any, source: string) {
    const message = err?.message ?? String(err);
    const firstStack = String(err?.stack ?? '').split('\n').slice(0, 4).join('\n');
    this.log(`[${source}] ${message}${firstStack ? '\n' + firstStack : ''}`, 'error', 'page');
    if (this.document) {
      const errorEvent = new EngineEvent('error', { bubbles: true });
      dispatchEvent(this.document.documentElement ?? this.document, errorEvent);
    }
  }

  // -----------------------------------------------------------------------
  // Carga de documentos
  // -----------------------------------------------------------------------
  async loadUrl(url: string, historyNavigation: HistoryNavigation = { kind: 'push' }): Promise<void> {
    this.cancelPageScriptLoads();
    this.resources.cancelFontLoads();
    const loadGeneration = ++this.documentLoadGeneration;
    try {
      const documentUrl = new URL(url, browserPageUrl()).href;
      const res = await fetch(documentUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status} al cargar ${url}`);
      const cspHeader = typeof res.headers?.get === 'function'
        ? res.headers.get('content-security-policy')
        : null;
      const text = await res.text();
      if (this.documentLoadGeneration !== loadGeneration) return;
      const responseUrl = res.url ? new URL(res.url, documentUrl).href : documentUrl;
      this.sessionHistory.validateNavigationUrl(responseUrl);
      await this.loadDocumentForGeneration(text, responseUrl, loadGeneration, cspHeader, historyNavigation);
    } catch (err: any) {
      if (this.documentLoadGeneration !== loadGeneration) return;
      this.loadError = `No se pudo cargar el documento: ${err.message}`;
      this.log(this.loadError, 'error', 'engine');
      if (err?.stack) this.log(String(err.stack).split('\n').slice(0, 40).join('\n'), 'error', 'engine');
      this.emit('load-error', this.loadError);
    }
  }

  private async expandStylesheetImports(
    sheet: StyleSheet, importStack: Set<string>, depth = 0,
  ): Promise<void> {
    if (!sheet.rules.some(rule => 'type' in rule && rule.type === 'import')) return;
    if (depth >= 16) {
      sheet.rules.splice(0, sheet.rules.length,
        ...sheet.rules.filter(rule => !('type' in rule) || rule.type !== 'import'));
      return;
    }
    const pieces = await Promise.all(sheet.rules.map(async rule => {
      if (!('type' in rule) || rule.type !== 'import') {
        return { rules: [rule], layers: [] as string[], layerOrderIndex: null as number | null };
      }
      const importedUrl = this.resources.resolveUrl(rule.url, sheet.url ?? this.currentUrl);
      if (importStack.has(importedUrl)) {
        return { rules: [], layers: [] as string[], layerOrderIndex: rule.layerOrderIndex };
      }
      const text = await this.resources.loadStylesheetText(importedUrl);
      if (text === null) {
        this.log(`[css] no se pudo importar ${rule.url}`, 'warn', 'engine');
        return { rules: [], layers: [] as string[], layerOrderIndex: rule.layerOrderIndex };
      }
      const imported = parseStylesheet(text, importedUrl);
      const nestedStack = new Set(importStack);
      nestedStack.add(importedUrl);
      await this.expandStylesheetImports(imported, nestedStack, depth + 1);
      const rules = imported.rules.map(importedRule => {
        if ('media' in importedRule && rule.media) {
          importedRule.media = importedRule.media
            ? { kind: 'and', of: [rule.media, importedRule.media] }
            : rule.media;
        }
        if ('selectorText' in importedRule) {
          if (rule.layerName) {
            importedRule.layerName = importedRule.layerName
              ? `${rule.layerName}.${importedRule.layerName}`
              : rule.layerName;
          }
        }
        return importedRule;
      });
      const layers = rule.layerName
        ? [rule.layerName, ...imported.layerOrder.map(name => `${rule.layerName}.${name}`)]
        : imported.layerOrder;
      return { rules, layers, layerOrderIndex: rule.layerOrderIndex };
    }));
    const expanded = pieces.flatMap(piece => piece.rules);
    sheet.rules.splice(0, sheet.rules.length, ...expanded);
    const layerOrder = [...sheet.layerOrder];
    let insertedLayers = 0;
    for (const piece of pieces) {
      if (piece.layerOrderIndex === null) continue;
      const additions = piece.layers.filter((name, index, all) =>
        !layerOrder.includes(name) && all.indexOf(name) === index);
      const insertionPoint = Math.min(layerOrder.length, piece.layerOrderIndex + insertedLayers);
      layerOrder.splice(insertionPoint, 0, ...additions);
      insertedLayers += additions.length;
    }
    sheet.layerOrder = layerOrder;
  }

  private async loadApplicableFontFaces(): Promise<void> {
    const loadGeneration = this.documentLoadGeneration;
    const loadedDocument = this.document;
    const isCurrentDocument = () => this.documentLoadGeneration === loadGeneration && this.document === loadedDocument;
    const fontRules: FontFaceRule[] = [];
    for (const sheet of this.styleSheets) {
      for (const rule of sheet.rules) {
        if ('family' in rule && evaluateMediaQuerySyntax(rule.media, this.mediaViewport())) {
          fontRules.push(rule);
        }
      }
    }
    const signature = JSON.stringify(fontRules.map(rule => [
      rule.family, rule.src, rule.sourceUrl, rule.sourceBaseUrl, rule.weight, rule.style, rule.display,
      rule.stretch, rule.unicodeRange, rule.variant, rule.featureSettings, rule.variationSettings,
      rule.ascentOverride, rule.descentOverride, rule.lineGapOverride, rule.sizeAdjust,
    ]));
    if (!isCurrentDocument() || this.activeFontFaceSignature === signature) return;
    this.activeFontFaceSignature = signature;
    const load = this.fontFaceLoad.then(async () => {
      if (!isCurrentDocument()) return;
      await this.resources.loadFontFaces(
        fontRules, this.currentUrl, (msg) => this.log(msg, 'warn', 'engine'),
      );
    });
    this.fontFaceLoad = load.catch(() => undefined);
    await load;
  }

  async loadDocument(html: string, url: string = 'about:blank'): Promise<void> {
    this.cancelPageScriptLoads();
    this.resources.cancelFontLoads();
    const baseUrl = isHttpUrl(this.currentUrl) ? this.currentUrl : browserPageUrl();
    let documentUrl = url;
    try { documentUrl = new URL(url, baseUrl).href; }
    catch { /* Preserve an invalid/opaque URL so network resource checks reject it. */ }
    this.sessionHistory.validateNavigationUrl(documentUrl);
    return this.loadDocumentForGeneration(html, documentUrl, ++this.documentLoadGeneration, null, { kind: 'replace' });
  }

  private async loadDocumentForGeneration(
    html: string,
    url: string,
    loadGeneration: number,
    cspHeader: string | null = null,
    historyNavigation: HistoryNavigation = { kind: 'none' },
  ): Promise<void> {
    if (this.documentLoadGeneration !== loadGeneration) return;
    const traversedHistoryOldUrl = historyNavigation.kind === 'traverse' ? this.currentUrl : null;
    const traversedHistoryState = historyNavigation.kind === 'traverse'
      ? this.sessionHistory.stateAt(historyNavigation.index)
      : null;
    // A navigation request is not a new document until its response is
    // accepted here. Keep the active document's queued microtasks alive when
    // a speculative load fails or loses a race.
    this.platformMicrotaskQueue.advanceGeneration();
    this.preloadedLuaModuleSources.clear();
    this.preloadedLuaModuleBytes = 0;
    this.preloadedJavascriptModuleSources.clear();
    this.preloadedJavascriptModuleBytes = 0;
    this.evaluatedJavascriptModuleUrls.clear();
    this.storageManager.beginDocument(url, this.currentUrl);
    this.clearDynamicScriptObserver();
    // A new document gets fresh page-language contexts and cannot retain old
    // globals, DOM handles, event closures, or scheduled callbacks.
    this.scriptRuntime?.dispose();
    this.scriptRuntime = null;
    this.luaRuntime?.dispose();
    this.luaRuntime = null;
    this.ready = false;
    this.currentUrl = url;
    this.baseUrl = url;
    this.sessionHistory.commitNavigation(url, historyNavigation);
    this.rootScroll = { x: 0, y: 0 };
    this.rootLastScrollDirection = 'none';
    this.lastScrollStateQuerySignature = null;
    this.consoleEntries = [];
    this.focusedElement = null;
    this.selectionPaintRange = null;
    this.animationEngine.clearAll();
    this.dirtyStyle = this.dirtyLayout = this.dirtyPaint = true;
    this.fullCascade = true;
    this.activeFontFaceSignature = null;
    this.status = 'parseando';

    // 1. Parse HTML
    console.log('[aurora] fase: parse');
    const parser = HTMLParser.parseDocument(html);
    this.document = parser.getDocument();
    const loadedDocument = this.document;
    try { loadedDocument._location = new URL(url); }
    catch { loadedDocument._location = null; }
    this.cspPolicyChecker = createCspPolicyChecker(loadedDocument, url, cspHeader);
    this.resources.cspPolicyChecker = this.cspPolicyChecker;
    const isCurrentDocument = () => this.documentLoadGeneration === loadGeneration && this.document === loadedDocument;
    console.log('[aurora] parse ok, scripts:', parser.scripts.length);
    this.document._engine = this;
    for (const e of parser.errors.slice(0, 10)) {
      this.log(`[parser] ${e}`, 'warn', 'engine');
    }
    this.emit('dom-changed', null);

    // 2. Hojas de estilo: <link rel=stylesheet> + <style> inline
    // IMPORTANTE: vaciar in-place para conservar la referencia del StyleEngine
    console.log('[aurora] fase: stylesheets');
    this.styleSheets.length = 0;
    const styleSources: Element[] = [];
    const collectStyles = (node: DomNode) => {
      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.tagName === 'style' || element.tagName === 'link' &&
            (element.getAttribute('rel') ?? '').toLowerCase().includes('stylesheet')) {
          styleSources.push(element);
        }
      }
      for (const child of node.childNodes) collectStyles(child);
    };
    collectStyles(this.document);
    const sheetsBySource = new Map<Element, StyleSheet>();
    const linkJobs = styleSources.map(async source => {
      let sheet: StyleSheet | null = null;
      if (source.tagName === 'style') {
        if (!this.allowsCspResource('style', null)) {
          this.log('[csp] inline stylesheet blocked by the document policy', 'warn', 'engine');
          return;
        }
        sheet = parseStylesheet(source.textContent ?? '', url);
      } else {
        const href = source.getAttribute('href');
        if (!href) return;
        const resolved = this.resources.resolveUrl(href, url);
        const text = await this.resources.loadStylesheetText(resolved);
        if (text === null) {
          this.log(`[css] no se pudo cargar ${href}`, 'warn', 'engine');
          return;
        }
        sheet = parseStylesheet(text, resolved);
      }
      const importStack = new Set<string>();
      if (sheet.url) importStack.add(sheet.url);
      await this.expandStylesheetImports(sheet, importStack);
      sheetsBySource.set(source, sheet);
    });
    await Promise.all(linkJobs);
    if (!isCurrentDocument()) return;
    // La cascada sigue el orden del árbol: links y bloques inline se
    // intercalan según su posición y los imports se expanden en su sitio.
    for (const source of styleSources) {
      const sheet = sheetsBySource.get(source);
      if (sheet) this.styleSheets.push(sheet);
    }
    // The initial dom-changed notification may have consumed the full
    // cascade before external stylesheets finish loading. Recompute against
    // the final ordered sheet list before the first layout.
    this.invalidate('style');

    console.log('[aurora] stylesheets ok:', this.styleSheets.length);
    // 3. Fuentes @font-face
    this.status = 'cargando fuentes';
    await this.loadApplicableFontFaces();
    if (!isCurrentDocument()) return;

    // 4. Estilos + layout + primer paint
    console.log('[aurora] fuentes ok');
    this.status = 'calculando estilos';
    this.computeAllStyles();
    console.log('[aurora] estilos ok');
    this.status = 'calculando layout';
    this.layoutDocument();
    this.scrollToInitialFragment();
    console.log('[aurora] layout ok, docH=', Math.round(this.documentHeight));
    this.status = 'pintando';
    this.paint();
    console.log('[aurora] paint ok');

    // 5. Scripts
    console.log('[aurora] fase: scripts');
    const scripts = loadedDocument.getElementsByTagName('script');
    for (const script of scripts) script._scriptAlreadyStarted = true;
    const allowsScript = (scriptUrl: string | null) => this.allowsCspResource('script', scriptUrl);
    const logCspScriptBlock = (source: string) => this.log(`[csp] script blocked by the document policy: ${source}`, 'warn', 'engine');
    this.status = 'ejecutando scripts';
    const asyncScriptJobs = new Set<Promise<void>>();
    const dynamicScriptJobs = new Set<Promise<void>>();
    let orderedDynamicScriptJobs: Promise<void> = Promise.resolve();
    let pendingOrderedDynamicScripts = 0;
    const seenDynamicScripts = new WeakSet<Element>(scripts);
    const scriptLoadController = new AbortController();
    this.activePageScriptController = scriptLoadController;
    const scheduleExternalScriptLoad = createExternalScriptLoadQueue(scriptLoadController.signal);
    const inFlightJavascriptModuleEvaluations = new Map<string, Promise<boolean>>();
    const awaitModuleEvaluationOrAbort = async (completion: Promise<boolean>): Promise<boolean> => {
      const signal = scriptLoadController.signal;
      if (signal.aborted) return false;
      let abortListener: (() => void) | null = null;
      const aborted = new Promise<boolean>(resolve => {
        abortListener = () => resolve(false);
        signal.addEventListener('abort', abortListener, { once: true });
        if (signal.aborted) abortListener();
      });
      try { return await Promise.race([completion, aborted]); }
      finally {
        if (abortListener) signal.removeEventListener('abort', abortListener);
      }
    };
    const deferredExternalScripts: Array<{
      source: Promise<{ code: string; filename: string } | null>;
      language: 'javascript' | 'lua';
      isModule: boolean;
    } | null> = [];
    let inlineModuleSequence = 0;
    let javascriptRuntimePromise: Promise<ScriptRuntime> | null = null;
    let luaRuntimePromise: Promise<LuaScriptRuntime> | null = null;
    const ensureJavascriptRuntime = async (): Promise<ScriptRuntime | null> => {
      if (!isCurrentDocument()) return null;
      if (this.scriptRuntime) return this.scriptRuntime;
      if (!javascriptRuntimePromise) {
        const creating = ScriptRuntime.create(this).then(runtime => {
          if (!isCurrentDocument()) {
            runtime.dispose();
            return runtime;
          }
          this.scriptRuntime = runtime;
          runtime.consoleSink = (level, parts) => this.log(parts, level as any, 'page');
          runtime.onError = (err, source) => this.reportError(err, source);
          return runtime;
        });
        javascriptRuntimePromise = creating;
        void creating.catch(() => {
          if (javascriptRuntimePromise === creating) javascriptRuntimePromise = null;
        });
      }
      const runtime = await javascriptRuntimePromise;
      return isCurrentDocument() && this.scriptRuntime === runtime ? runtime : null;
    };
    const ensureLuaRuntime = async (): Promise<LuaScriptRuntime | null> => {
      if (!isCurrentDocument()) return null;
      if (this.luaRuntime) return this.luaRuntime;
      if (!luaRuntimePromise) {
        const creating = LuaScriptRuntime.create(this).then(runtime => {
          if (!isCurrentDocument()) {
            runtime.dispose();
            return runtime;
          }
          this.luaRuntime = runtime;
          return runtime;
        });
        luaRuntimePromise = creating;
        void creating.catch(() => {
          if (luaRuntimePromise === creating) luaRuntimePromise = null;
        });
      }
      const runtime = await luaRuntimePromise;
      return isCurrentDocument() && this.luaRuntime === runtime ? runtime : null;
    };
    const loadExternalScriptSource = (resolved: string, requestedSrc: string): Promise<{ code: string; filename: string } | null> => {
      let virtualUrl: string;
      try { virtualUrl = resolveVirtualFetchUrl(url, resolved); }
      catch (error: any) {
        if (isCurrentDocument() && error?.name !== 'AbortError') {
          this.log(`[script] fallo al cargar ${requestedSrc}: ${error?.message ?? error}`, 'error', 'engine');
        }
        return Promise.resolve(null);
      }
      if (!allowsScript(virtualUrl)) {
        logCspScriptBlock(requestedSrc);
        return Promise.resolve(null);
      }
      return scheduleExternalScriptLoad(async () => {
        const scheme = new URL(virtualUrl).protocol;
        if (scheme !== 'http:' && scheme !== 'https:') {
          throw new Error(`script URL scheme is not allowed: ${scheme}`);
        }
        const response = await fetch(virtualUrl, {
          credentials: 'omit',
          // The host fetch would follow a cross-origin redirect before Aurora
          // could inspect response.url. Reject redirects before sending a
          // request to the redirected destination.
          redirect: 'error',
          signal: scriptLoadController.signal,
        });
        if (!isCurrentDocument() || scriptLoadController.signal.aborted) throw abortError();
        const code = await readPageScriptResponse(response, virtualUrl, url);
        if (!isCurrentDocument() || scriptLoadController.signal.aborted) throw abortError();
        return { code, filename: virtualUrl };
      }).catch((error: any) => {
        if (isCurrentDocument() && error?.name !== 'AbortError') {
          this.log(`[script] fallo al cargar ${requestedSrc}: ${error?.message ?? error}`, 'error', 'engine');
        }
        return null;
      });
    };

    const pendingJavascriptModuleLoads = new Map<string, Promise<{ code: string; filename: string } | null>>();
    const loadJavascriptModuleSource = (
      resolved: string,
      requestedSrc: string,
    ): Promise<{ code: string; filename: string } | null> => {
      let key: string;
      try { key = resolveVirtualFetchUrl(url, resolved); }
      catch { return loadExternalScriptSource(resolved, requestedSrc); }
      const pending = pendingJavascriptModuleLoads.get(key);
      if (pending) return pending;
      const loading = loadExternalScriptSource(key, requestedSrc);
      pendingJavascriptModuleLoads.set(key, loading);
      void loading.then(() => {
        if (pendingJavascriptModuleLoads.get(key) === loading) pendingJavascriptModuleLoads.delete(key);
      });
      return loading;
    };

    const cacheJavascriptModuleSource = (moduleUrl: string, code: string): boolean => {
      if (this.preloadedJavascriptModuleSources.has(moduleUrl)) return true;
      const sizeError = pageScriptSizeError(code, moduleUrl);
      if (sizeError) {
        this.log(`[js] ${sizeError.message}`, 'error', 'engine');
        return false;
      }
      const sourceBytes = new TextEncoder().encode(code).byteLength;
      if (this.preloadedJavascriptModuleSources.size >= MAX_PRELOADED_JAVASCRIPT_MODULES
        || this.preloadedJavascriptModuleBytes + sourceBytes > MAX_PRELOADED_JAVASCRIPT_MODULE_BYTES) {
        this.log(`[js] se excedió el presupuesto de módulos ES precargados: ${moduleUrl}`, 'error', 'engine');
        return false;
      }
      this.preloadedJavascriptModuleSources.set(moduleUrl, code);
      this.preloadedJavascriptModuleBytes += sourceBytes;
      return true;
    };

    // QuickJS asks for one source at a time while linking. Keep its synchronous
    // loader network-free: Engine fetches the missing URL under the document's
    // origin, CSP, response-size and aggregate graph budgets, then retries.
    const evaluateStaticJavascriptModule = (
      runtime: ScriptRuntime,
      source: { code: string; filename: string },
    ): Promise<boolean> => {
      let rootUrl: string;
      try { rootUrl = new URL(source.filename).href; }
      catch {
        this.log(`[js] URL base inválida para módulo ES: ${source.filename}`, 'error', 'engine');
        return Promise.resolve(false);
      }
      if (this.evaluatedJavascriptModuleUrls.has(rootUrl)) return Promise.resolve(true);
      const inFlight = inFlightJavascriptModuleEvaluations.get(rootUrl);
      if (inFlight) return inFlight;

      const evaluation = (async (): Promise<boolean> => {
        const existingRoot = this.preloadedJavascriptModuleSources.get(rootUrl);
        if (!cacheJavascriptModuleSource(rootUrl, existingRoot ?? source.code)) return false;
        const rootCode = this.preloadedJavascriptModuleSources.get(rootUrl)!;
        const moduleUrlsInGraph = new Set<string>();

        for (let attempt = 0; attempt <= MAX_PRELOADED_JAVASCRIPT_MODULES; attempt++) {
          if (!isCurrentDocument() || scriptLoadController.signal.aborted) return false;
          const result = runtime.evalModuleForEngine(rootCode, rootUrl);
          for (const moduleUrl of result.moduleUrls) moduleUrlsInGraph.add(moduleUrl);
          if (result.status === 'evaluated') {
            const completed = result.completion
              ? await awaitModuleEvaluationOrAbort(result.completion)
              : true;
            if (!isCurrentDocument() || scriptLoadController.signal.aborted) return false;
            this.evaluatedJavascriptModuleUrls.add(rootUrl);
            for (const moduleUrl of moduleUrlsInGraph) this.evaluatedJavascriptModuleUrls.add(moduleUrl);
            return completed;
          }
          if (result.status === 'error') {
            this.evaluatedJavascriptModuleUrls.add(rootUrl);
            return false;
          }

          let requestedUrl: string;
          try {
            requestedUrl = resolveStaticModuleSpecifier(url, rootUrl, result.moduleUrl);
          } catch (error: any) {
            this.log(`[js] no se pudo resolver un import del módulo ${rootUrl}: ${error?.message ?? error}`, 'error', 'engine');
            return false;
          }
          if (!allowsScript(requestedUrl)) {
            logCspScriptBlock(requestedUrl);
            return false;
          }
          if (this.preloadedJavascriptModuleSources.has(requestedUrl)) {
            this.log(`[js] el loader de módulos no encontró una fuente precargada: ${requestedUrl}`, 'error', 'engine');
            return false;
          }
          if (attempt === MAX_PRELOADED_JAVASCRIPT_MODULES) {
            this.log(`[js] el grafo de módulos ES excede ${MAX_PRELOADED_JAVASCRIPT_MODULES} fuentes`, 'error', 'engine');
            return false;
          }

          const loaded = await loadJavascriptModuleSource(requestedUrl, requestedUrl);
          if (!loaded || !isCurrentDocument() || scriptLoadController.signal.aborted) return false;
          let loadedUrl: string;
          try { loadedUrl = new URL(loaded.filename).href; }
          catch {
            this.log(`[js] URL final inválida para módulo ES: ${requestedUrl}`, 'error', 'engine');
            return false;
          }
          if (loadedUrl !== requestedUrl) {
            this.log(`[js] la URL normalizada del módulo no coincide: ${requestedUrl}`, 'error', 'engine');
            return false;
          }
          if (!cacheJavascriptModuleSource(loadedUrl, loaded.code)) return false;
        }
        return false;
      })();
      inFlightJavascriptModuleEvaluations.set(rootUrl, evaluation);
      const clearInFlightEvaluation = () => {
        if (inFlightJavascriptModuleEvaluations.get(rootUrl) === evaluation) {
          inFlightJavascriptModuleEvaluations.delete(rootUrl);
        }
      };
      void evaluation.then(clearInFlightEvaluation, clearInFlightEvaluation);
      return evaluation;
    };

    // Explicit declarations authorize a bounded set of same-origin Lua source
    // modules. Their chunks stay dormant until require() is called.
    if (this.pageScripting.lua) {
      const moduleDeclarations = [...scripts].filter((script) =>
        (script.getAttribute('type') ?? '').trim().toLowerCase() === 'text/lua-module');
      if (moduleDeclarations.length > MAX_PRELOADED_LUA_MODULES) {
        this.log(`se permiten hasta ${MAX_PRELOADED_LUA_MODULES} módulos Lua precargados por documento`, 'error', 'engine');
      }
      const seenModuleUrls = new Set<string>();
      for (const script of moduleDeclarations.slice(0, MAX_PRELOADED_LUA_MODULES)) {
        if (!isCurrentDocument()) return;
        const src = script.getAttribute('src');
        if (!src) {
          this.log('[lua] una declaración text/lua-module requiere src', 'error', 'engine');
          continue;
        }
        const resolved = this.resources.resolveUrl(src, url);
        let requestedModuleUrl: string;
        try { requestedModuleUrl = canonicalLuaModuleUrl(resolved); }
        catch {
          this.log(`[lua] URL inválida para módulo ${src}`, 'error', 'engine');
          continue;
        }
        if (seenModuleUrls.has(requestedModuleUrl)) continue;
        seenModuleUrls.add(requestedModuleUrl);
        const loaded = await loadExternalScriptSource(requestedModuleUrl, src);
        if (!loaded || !isCurrentDocument()) continue;
        const sourceBytes = new TextEncoder().encode(loaded.code).byteLength;
        let moduleUrl: string;
        try { moduleUrl = canonicalLuaModuleUrl(loaded.filename); }
        catch {
          this.log(`[lua] URL final inválida para módulo ${src}`, 'error', 'engine');
          continue;
        }
        if (this.preloadedLuaModuleSources.has(moduleUrl)) continue;
        if (this.preloadedLuaModuleSources.size >= MAX_PRELOADED_LUA_MODULES
          || this.preloadedLuaModuleBytes + sourceBytes > MAX_PRELOADED_LUA_MODULE_BYTES) {
          this.log(`[lua] se excedió el presupuesto de fuentes de módulos precargados: ${src}`, 'error', 'engine');
          continue;
        }
        this.preloadedLuaModuleSources.set(moduleUrl, loaded.code);
        this.preloadedLuaModuleBytes += sourceBytes;
      }
    }
    type DynamicScriptSource = {
      script: Element;
      language: 'javascript' | 'lua';
      filename: string;
      code: string;
    };
    const loadDynamicScript = async (script: Element): Promise<DynamicScriptSource | null> => {
      if (!isCurrentDocument() || !loadedDocument.contains(script)) return null;
      const type = (script.getAttribute('type') ?? '').trim().toLowerCase();
      const language = classifyScriptType(type);
      if (!language || language === 'javascript' && !this.pageScripting.javascript ||
          language === 'lua' && !this.pageScripting.lua) return null;
      // Dynamic ES modules need the module loader and are not treated as classic scripts.
      if (language === 'javascript' && type === 'module') return null;

      let code = script.textContent ?? '';
      let filename = url;
      const src = script.getAttribute('src');
      if (src) {
        const resolved = this.resources.resolveUrl(src, url);
        const loaded = await loadExternalScriptSource(resolved, src);
        if (!loaded) return null;
        code = loaded.code;
        filename = loaded.filename;
      } else if (!allowsScript(null)) {
        logCspScriptBlock('<inline>');
        return null;
      }
      if (!isCurrentDocument() || !loadedDocument.contains(script)) return null;
      const sizeError = pageScriptSizeError(code, filename);
      if (sizeError) {
        this.log(`[${language}] ${sizeError.message}`, 'error', 'engine');
        return null;
      }
      return { script, language, filename, code };
    };
    const executeDynamicScript = async (source: DynamicScriptSource | null): Promise<void> => {
      if (!source) return;
      const { script, language, filename, code } = source;
      if (!isCurrentDocument() || !loadedDocument.contains(script)) return;
      try {
        if (language === 'lua') {
          const runtime = await ensureLuaRuntime();
          if (runtime && isCurrentDocument() && loadedDocument.contains(script)) runtime.execute(code, filename);
        } else {
          const runtime = await ensureJavascriptRuntime();
          if (runtime && isCurrentDocument() && loadedDocument.contains(script)) runtime.evalScript(code, filename);
        }
      } catch (error: any) {
        if (isCurrentDocument()) this.log(`[${language}] fallo al ejecutar script dinámico ${filename}: ${error?.message ?? error}`, 'error', 'engine');
      }
    };
    const collectScripts = (node: DomNode, output: Element[]) => {
      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.tagName === 'script') output.push(element);
      }
      for (const child of node.childNodes) collectScripts(child, output);
    };
    const observerId = createMutationObserver(records => {
      if (!isCurrentDocument()) return;
      const addedScripts: Element[] = [];
      for (const record of records) {
        for (const node of record.addedNodes) collectScripts(node, addedScripts);
      }
      for (const script of addedScripts) {
        if (seenDynamicScripts.has(script)) continue;
        seenDynamicScripts.add(script);
        if (script._scriptAlreadyStarted) continue;
        script._scriptAlreadyStarted = true;
        // Start all downloads immediately. Scripts with async=false share an
        // insertion-order execution chain; the default async scripts race.
        const source = loadDynamicScript(script);
        let job: Promise<void>;
        if (script.async === false) {
          pendingOrderedDynamicScripts++;
          const previous = orderedDynamicScriptJobs;
          const execution = previous.then(() => source).then(executeDynamicScript);
          const tail = execution.catch(() => {});
          orderedDynamicScriptJobs = tail;
          job = execution.finally(() => {
            pendingOrderedDynamicScripts--;
            if (pendingOrderedDynamicScripts === 0 && orderedDynamicScriptJobs === tail) {
              orderedDynamicScriptJobs = Promise.resolve();
            }
          });
        } else {
          job = source.then(executeDynamicScript);
        }
        trackScriptJob(dynamicScriptJobs, job.catch((error: any) => {
          if (isCurrentDocument() && error?.name !== 'AbortError') {
            this.log(`[script] fallo al ejecutar script dinámico: ${error?.message ?? error}`, 'error', 'engine');
          }
        }));
      }
    }, {
      internal: true,
      enqueueMicrotask: (callback, onDiscard) => this.enqueuePlatformMicrotask(callback, this, onDiscard),
    });
    this.dynamicScriptObserverId = observerId;
    observeMutations(observerId, loadedDocument, { childList: true, subtree: true });
    for (const script of scripts) {
      if (!isCurrentDocument()) return;
      const type = (script.getAttribute('type') ?? '').toLowerCase();
      const language = classifyScriptType(type);
      if (!language) continue;
      if (language === 'javascript' && !this.pageScripting.javascript) continue;
      if (language === 'lua' && !this.pageScripting.lua) continue;
      const src = script.getAttribute('src');
      if (!src && !allowsScript(null)) {
        logCspScriptBlock('<inline>');
        continue;
      }
      const run = async (code: string, filename: string) => {
        if (!isCurrentDocument()) return;
        const sizeError = pageScriptSizeError(code, filename);
        if (sizeError) {
          this.log(`[${language}] ${sizeError.message}`, 'error', 'engine');
          return;
        }
        if (language === 'lua') {
          const runtime = await ensureLuaRuntime();
          if (runtime && isCurrentDocument()) runtime.execute(code, filename);
          return;
        }
        const runtime = await ensureJavascriptRuntime();
        if (!runtime || !isCurrentDocument()) return;
        if (isModule) await evaluateStaticJavascriptModule(runtime, { code, filename });
        else runtime.evalScript(code, filename);
      };
      const isModule = language === 'javascript' && type === 'module';
      if (src) {
        const resolved = this.resources.resolveUrl(src, url);
        const loadSource = () => isModule
          ? loadJavascriptModuleSource(resolved, src)
          : loadExternalScriptSource(resolved, src);
        if (script.hasAttribute('async')) {
          const job = (async () => {
            const source = await loadSource();
            if (source && isCurrentDocument()) await run(source.code, source.filename);
          })();
          trackScriptJob(asyncScriptJobs, job.catch((err: any) => {
            if (isCurrentDocument() && err?.name !== 'AbortError') {
              this.log(`[${language}] fallo al ejecutar script ${src}: ${err?.message ?? err}`, 'error', 'engine');
            }
          }));
        } else if (isModule || script.hasAttribute('defer')) {
          deferredExternalScripts.push({ source: loadSource(), language, isModule });
        } else {
          const source = await loadSource();
          if (source && isCurrentDocument()) {
            try { await run(source.code, source.filename); }
            catch (err: any) {
              this.log(`[${language}] fallo al ejecutar script ${src}: ${err?.message ?? err}`, 'error', 'engine');
            }
          }
        }
      } else if (isModule) {
        // Static module scripts are deferred by default, like external modules.
        const inlineModuleId = ++inlineModuleSequence;
        let inlineModuleFilename = `about:blank#aurora-inline-module-${inlineModuleId}`;
        try {
          const inlineModuleUrl = new URL(url);
          inlineModuleUrl.hash = `aurora-inline-module-${inlineModuleId}`;
          inlineModuleFilename = inlineModuleUrl.href;
        } catch { /* Opaque documents can run inline modules but cannot resolve imports. */ }
        deferredExternalScripts.push({
          source: Promise.resolve({ code: script.textContent ?? '', filename: inlineModuleFilename }),
          language,
          isModule,
        });
      } else {
        await run(script.textContent ?? '', url);
      }
    }

    // Deferred classic external scripts and static modules run after parsing
    // in document order, regardless of the order their network requests finished.
    for (let deferredIndex = 0; deferredIndex < deferredExternalScripts.length; deferredIndex++) {
      if (!isCurrentDocument()) return;
      const deferred = deferredExternalScripts[deferredIndex];
      deferredExternalScripts[deferredIndex] = null;
      if (!deferred) continue;
      const source = await deferred.source;
      if (!source || !isCurrentDocument()) continue;
      try {
        if (deferred.language === 'lua') {
          const runtime = await ensureLuaRuntime();
          if (runtime && isCurrentDocument()) runtime.execute(source.code, source.filename);
        } else {
          const runtime = await ensureJavascriptRuntime();
          if (runtime && isCurrentDocument()) {
            if (deferred.isModule) await evaluateStaticJavascriptModule(runtime, source);
            else runtime.evalScript(source.code, source.filename);
          }
        }
      } catch (err: any) {
        this.log(`[${deferred.language}] fallo al ejecutar script ${source.filename}: ${err?.message ?? err}`, 'error', 'engine');
      }
    }
    deferredExternalScripts.length = 0;
    if (!isCurrentDocument()) return;

    // Preserve the existing JS-enabled document runtime contract for host
    // diagnostics and APIs even when the document has no JS script element.
    // Lua-only documents can disable this context through pageScripting.
    if (this.pageScripting.javascript && !this.scriptRuntime) {
      await ensureJavascriptRuntime();
    }
    if (!isCurrentDocument()) return;

    // 6. DOMContentLoaded
    loadedDocument.readyState = 'interactive';
    const dclEvent = new EngineEvent('DOMContentLoaded', { bubbles: true });
    dispatchEvent(loadedDocument, dclEvent);
    const jsRuntimeAtDOMContentLoaded = this.scriptRuntime as ScriptRuntime | null;
    const luaRuntimeAtDOMContentLoaded = this.luaRuntime as LuaScriptRuntime | null;
    jsRuntimeAtDOMContentLoaded?.fireWindowEvent(dclEvent);
    luaRuntimeAtDOMContentLoaded?.dispatchWindowEvent(dclEvent);

    // 7. Imágenes (async; cada carga invalida el layout)
    const waitForDynamicScripts = async () => {
      while (isCurrentDocument() && dynamicScriptJobs.size > 0) {
        const batch = [...dynamicScriptJobs];
        await Promise.all(batch);
      }
    };
    void Promise.all([
      this.resources.loadDocumentImages(loadedDocument, url),
      Promise.all([...asyncScriptJobs]),
    ]).then(async () => {
      await waitForDynamicScripts();
      if (!isCurrentDocument()) return;
      this.invalidate('layout');
      loadedDocument.readyState = 'complete';
      const loadEvent = new EngineEvent('load', { bubbles: true });
      dispatchEvent(loadedDocument, loadEvent);
      const jsRuntimeAtLoad = this.scriptRuntime;
      const luaRuntimeAtLoad = this.luaRuntime;
      jsRuntimeAtLoad?.fireWindowEvent(loadEvent);
      luaRuntimeAtLoad?.dispatchWindowEvent(loadEvent);
      if (historyNavigation.kind === 'traverse' && isCurrentDocument()) {
        const popStateEvent = new EnginePopStateEvent('popstate', { state: traversedHistoryState });
        jsRuntimeAtLoad?.fireWindowEvent(popStateEvent);
        if (!popStateEvent.immediateStopped && isCurrentDocument()) {
          luaRuntimeAtLoad?.dispatchWindowEvent(popStateEvent);
        }
        if (traversedHistoryOldUrl && hasSameDocumentFragmentChange(traversedHistoryOldUrl, url) && isCurrentDocument()) {
          const hashChangeEvent = new EngineHashChangeEvent('hashchange', {
            oldURL: traversedHistoryOldUrl,
            newURL: url,
          });
          jsRuntimeAtLoad?.fireWindowEvent(hashChangeEvent);
          if (!hashChangeEvent.immediateStopped && isCurrentDocument()) {
            luaRuntimeAtLoad?.dispatchWindowEvent(hashChangeEvent);
          }
        }
      }
      this.emit('resources-loaded', null);
    });

    this.ready = true;
    this.status = 'listo';
    // Registrar animaciones CSS (keyframes) ahora que hay estilos
    this.animationEngine.syncAnimations(this.collectElements(), performance.now());
    this.invalidate('style');
    this.emit('ready', null);
    this.emit('status-changed', this.status);
    this.emit('dom-changed', null);
    this.ensureLoop();
    this.input = this.input ?? new InputController(this.canvas, this);
    this.events = this.input;
  }

  private clearDynamicScriptObserver(): void {
    if (this.dynamicScriptObserverId === null) return;
    disconnectMutationObserver(this.dynamicScriptObserverId);
    destroyMutationObserver(this.dynamicScriptObserverId);
    this.dynamicScriptObserverId = null;
  }

  private cancelPageScriptLoads(): void {
    const controller = this.activePageScriptController;
    this.activePageScriptController = null;
    controller?.abort();
  }

  runScript(code: string, filename: string, isModule: boolean) {
    if (!this.scriptRuntime) return;
    if (isModule) {
      this.scriptRuntime.evalModule(code, filename);
    } else {
      this.scriptRuntime.evalScript(code, filename);
    }
  }

  async runLuaScript(code: string, filename: string): Promise<boolean> {
    if (!this.pageScripting.lua) return false;
    const runtime = this.luaRuntime ?? await LuaScriptRuntime.create(this);
    this.luaRuntime = runtime;
    return runtime.execute(code, filename);
  }

  navigate(url: string, historyNavigation: HistoryNavigation = { kind: 'push' }) {
    const resolved = this.resources.resolveUrl(url, this.currentUrl);
    void this.loadUrl(resolved, historyNavigation);
  }

  setHistoryUrl(url: string): void {
    this.currentUrl = url;
    this.baseUrl = url;
    if (this.document) {
      try { this.document._location = new URL(url); }
      catch { this.document._location = null; }
    }
  }

  private scrollToInitialFragment(): void {
    const fragment = this.currentUrl.match(/#(.*)$/)?.[1];
    if (fragment === undefined) return;
    let name = fragment;
    try { name = decodeURIComponent(fragment); } catch { /* malformed escapes stay literal */ }
    if (name === '' || name.toLowerCase() === 'top') {
      this.setRootScroll(0, 0, { behavior: 'instant' });
      return;
    }
    const document = this.document;
    if (!document) return;
    const target = document.getElementById(name) ??
      Array.from(document.getElementsByTagName('a')).find(anchor => anchor.getAttribute('name') === name) ?? null;
    if (target) this.scrollElementIntoView(target, { block: 'start', inline: 'nearest', behavior: 'instant' });
  }

  reloadDocument() {
    if (this.currentUrl && this.currentUrl !== 'about:blank') {
      void this.loadUrl(this.currentUrl, { kind: 'none' });
    }
  }

  // -----------------------------------------------------------------------
  // Estilos
  // -----------------------------------------------------------------------
  computeAllStyles() {
    const doc = this.document;
    if (!doc?.documentElement) return;
    const engine = this.styleEngine;
    const previousSelectorBudget = engine.ctx.selectorMatchBudget;
    const selectorPassBudget = createSelectorMatchBudget(MAX_CSS_RECASCADE_SELECTOR_MATCH_WORK);
    engine.ctx.selectorMatchBudget = selectorPassBudget;
    try {
      this.styleVersion++;
      this.layoutEngine.invalidateIntrinsicMeasurements();
      const full = this.fullCascade;
      this.fullCascade = false;
      // Las pistas de pseudoelementos dependen de clases y ancestros; una
      // recascada completa (carga, cambio de clase) las invalida.
      if (full) this.pseudoHints = new WeakMap();

      // ¿cambiaron las props heredables (o custom props) entre dos computed?
      // Si no cambian, los hijos no re-evalúan aunque el padre se recalcule.
      const inheritedChanged = (oldCs: ComputedStyle, newCs: ComputedStyle): boolean => {
        if (oldCs.fontSizePx !== newCs.fontSizePx || oldCs.fontWeight !== newCs.fontWeight) return true;
        const oc = oldCs.customProps, nc = newCs.customProps;
        if (oc.size !== nc.size) return true;
        for (const [k, v] of oc) { const nv = nc.get(k); if (nv !== v) return true; }
        const o = oldCs.longhands, n = newCs.longhands;
        if (o.size !== n.size) return true;
        for (const [k, v] of o) {
          if (!LayoutEngine.INHERITED_PROPS.has(k)) continue;
          if (n.get(k) !== v) return true;
        }
        for (const [k] of n) {
          if (!LayoutEngine.INHERITED_PROPS.has(k)) continue;
          if (!o.has(k)) return true;
        }
        return false;
      };

      // font-size raíz: html sin padre
      const htmlEl = doc.documentElement;
      const computeWalk = (el: Element, parentCs: ComputedStyle | null, parentChanged: boolean) => {
        const cs = el._computedStyle as ComputedStyle | undefined;
        const need = full || parentChanged || !cs || (el as any)._cascadeDirty === true;
        let selfCs: ComputedStyle;
        let changedForChildren = false;
        if (need) {
          const oldCs = cs;
          selfCs = engine.computeStyle(el, parentCs);
          selfCs.viewportRef = this.viewport;
          selfCs.rootFontSizeRef = (this.styleEngine.ctx as any).rootFontSize ?? 16;
          el._computedStyle = selfCs;
          (el as any)._styleVersion = this.styleVersion;
          (el as any)._absChildren = undefined;
          // pseudo-elementos
          this.applyPseudoElements(el, selfCs);
          changedForChildren = !oldCs || inheritedChanged(oldCs, selfCs);
          (el as any)._cascadeDirty = false;
        } else {
          selfCs = cs;
        }
        for (const child of el.children) {
          computeWalk(child, selfCs, changedForChildren);
        }
      };
      // root font-size del html: calcular primero sin padre
      const htmlOld = htmlEl._computedStyle as ComputedStyle | undefined;
      const htmlCs = engine.computeStyle(htmlEl, null);
      htmlCs.viewportRef = this.viewport;
      htmlCs.rootFontSizeRef = htmlCs.fontSizePx;
      this.styleEngine.ctx.rootFontSize = htmlCs.fontSizePx;
      htmlEl._computedStyle = htmlCs;
      (htmlEl as any)._styleVersion = this.styleVersion;
      (htmlEl as any)._cascadeDirty = false;
      this.applyPseudoElements(htmlEl, htmlCs);
      // html siempre se recalcula; sus hijos solo se propagan si cambió algo heredable
      const htmlChangedForKids = !htmlOld || inheritedChanged(htmlOld, htmlCs) || full;
      const bodyEl = doc.body;
      if (bodyEl) computeWalk(bodyEl, htmlCs, htmlChangedForKids);
      // hijos de html distintos de body (raro pero posible)
      for (const child of htmlEl.children) {
        if (child !== bodyEl) computeWalk(child, htmlCs, htmlChangedForKids);
      }
      this.activeCounterStyles = new Map<string, CounterStyleDefinition>();
      for (const sheet of this.styleSheets) {
        for (const rule of sheet.rules) {
          if ('type' in rule && rule.type === 'counter-style' && evaluateMediaQuerySyntax(rule.media, this.mediaViewport())) {
            this.activeCounterStyles.set(rule.name, rule as CounterStyleRule);
          }
        }
      }
      this.layoutEngine.counterStyles = this.activeCounterStyles;
      this.updateCounterPseudoContent(htmlEl);
      // keyframes
      const kfLookup = new Map<string, Array<{ offset: number; declarations: Array<{ prop: string; value: string }> }>>();
      for (const sheet of this.styleSheets) {
        for (const rule of sheet.rules) {
          if ('frames' in rule) {
            const kfr = rule as KeyframesRule;
            if (evaluateMediaQuerySyntax(kfr.media, this.mediaViewport()) && !kfLookup.has(kfr.name)) {
              kfLookup.set(kfr.name, kfr.frames);
            }
          }
        }
      }
      this.animationEngine.setKeyframes(kfLookup);
      (htmlEl as any)._styleVersion = this.styleVersion;
      void INITIAL_VALUES;
      if (selectorPassBudget.exceeded) {
        this.log(`[css] selector matching reached the ${MAX_CSS_RECASCADE_SELECTOR_MATCH_WORK}-work recascade limit; remaining matches were skipped`, 'warn', 'engine');
      }
    } finally {
      engine.ctx.selectorMatchBudget = previousSelectorBudget;
    }
  }

  private applyPseudoElements(el: Element, parentCs: ComputedStyle) {
    for (const kind of ['before', 'after'] as const) {
      if (!this.pseudoPossible(el, kind)) {
        if (kind === 'before') (el as any)._pseudoBefore = undefined;
        else (el as any)._pseudoAfter = undefined;
        continue;
      }
      const cs = this.styleEngine.computePseudoStyle(el, parentCs, kind);
      let pseudo: Element | null = null;
      if (cs) {
        const content = cs.get('content');
        if (content !== 'none' && content !== 'normal' && content !== '' &&
            (content.startsWith('"') || content.startsWith("'") || content.startsWith('attr(') ||
              content.startsWith('counter(') || content.startsWith('counters('))) {
          pseudo = elementWithStyle('#' + kind);
          pseudo.ownerDocument = this.document;
          (pseudo as any)._pseudoOwner = el;
          const text = this.extractPseudoContent(content, el);
          if (text) pseudo.appendChild(new Text(text));
          pseudo._computedStyle = cs;
          (pseudo as any)._styleVersion = this.styleVersion;
          (pseudo as any)._isPseudo = kind;
        } else if (content !== 'none' && content !== 'normal') {
          // content: "" — caja decorativa
          pseudo = elementWithStyle('#' + kind);
          pseudo.ownerDocument = this.document;
          (pseudo as any)._pseudoOwner = el;
          pseudo._computedStyle = cs;
          (pseudo as any)._styleVersion = this.styleVersion;
          (pseudo as any)._isPseudo = kind;
        }
      }
      if (kind === 'before') (el as any)._pseudoBefore = pseudo ?? undefined;
      else (el as any)._pseudoAfter = pseudo ?? undefined;
    }
    const markerStyle = this.pseudoPossible(el, 'marker')
      ? this.styleEngine.computePseudoStyle(el, parentCs, 'marker')
      : null;
    (el as any)._pseudoMarkerStyle = markerStyle ?? undefined;
    const markerContent = markerStyle?.get('content')?.trim() ?? 'normal';
    const markerImageUrl = parentCs.display === 'list-item' && (markerContent === 'normal' || markerContent === '')
      ? cssUrlArgument(parentCs.get('list-style-image'))
      : null;
    const resolvedMarkerImage = markerImageUrl ? this.resources.resolveUrl(markerImageUrl, this.baseUrl || '/') : null;
    if ((el as any)._listStyleImageRequestUrl !== resolvedMarkerImage) {
      (el as any)._listStyleImageRequestUrl = resolvedMarkerImage;
      (el as any)._listStyleImage = null;
      if (resolvedMarkerImage) {
        this.resources.loadImage(resolvedMarkerImage).then(image => {
          if ((el as any)._listStyleImageRequestUrl === resolvedMarkerImage) {
            (el as any)._listStyleImage = image;
          }
        });
      }
    }
    const placeholderStyle = this.pseudoPossible(el, 'placeholder')
      ? this.styleEngine.computePseudoStyle(el, parentCs, 'placeholder')
      : null;
    (el as any)._pseudoPlaceholderStyle = placeholderStyle ?? undefined;
    const firstLetterStyle = this.pseudoPossible(el, 'first-letter')
      ? this.styleEngine.computePseudoStyle(el, parentCs, 'first-letter')
      : null;
    (el as any)._pseudoFirstLetterStyle = firstLetterStyle ?? undefined;
    const selectionStyle = this.pseudoPossible(el, 'selection')
      ? this.styleEngine.computePseudoStyle(el, parentCs, 'selection')
      : null;
    (el as any)._pseudoSelectionStyle = selectionStyle ?? undefined;
    const backdropStyle = el.tagName === 'dialog' && el._state.modal && this.pseudoPossible(el, 'backdrop')
      ? this.styleEngine.computePseudoStyle(el, parentCs, 'backdrop')
      : null;
    (el as any)._pseudoBackdropStyle = backdropStyle ?? undefined;
  }

  /**
   * Prefiltro de pseudoelementos: ¿alguna regla `::before`/`::after` puede
   * aplicar a este elemento? Sin él se calculaba el estilo completo de pseudo
   * para TODOS los elementos (~170 ms de 755 ms de recascada). Se cachea por
   * combinación de id+clases+tipo, que es lo que decide el prefiltro.
   */
  private pseudoHints = new WeakMap<Element, { cls: string; parent: string; before: boolean; after: boolean; firstLetter: boolean; marker: boolean; placeholder: boolean; selection: boolean; backdrop: boolean }>();

  private pseudoPossible(el: Element, kind: 'before' | 'after' | 'first-letter' | 'marker' | 'placeholder' | 'selection' | 'backdrop'): boolean {
    if (this.styleEngine.ctx.selectorMatchBudget?.exceeded) return false;
    // La clave incluye la clase del PADRE: `.check-list li::before` depende del
    // ancestro, así que dos <li> con la misma clase pueden diferir.
    const cls = el.tagName + '|' + el.id + '|' + el.className;
    const parentCls = el.parentElement ? el.parentElement.className : '';
    const hit = this.pseudoHints.get(el);
    if (hit && hit.cls === cls && hit.parent === parentCls) {
      return kind === 'before' ? hit.before : kind === 'after' ? hit.after
        : kind === 'marker' ? hit.marker : kind === 'placeholder' ? hit.placeholder
          : kind === 'selection' ? hit.selection : kind === 'backdrop' ? hit.backdrop : hit.firstLetter;
    }
    const next = {
      cls, parent: parentCls,
      before: this.styleEngine.hasPseudoRules(el, 'before'),
      after: this.styleEngine.hasPseudoRules(el, 'after'),
      firstLetter: this.styleEngine.hasPseudoRules(el, 'first-letter'),
      marker: this.styleEngine.hasPseudoRules(el, 'marker'),
      placeholder: this.styleEngine.hasPseudoRules(el, 'placeholder'),
      selection: this.styleEngine.hasPseudoRules(el, 'selection'),
      backdrop: this.styleEngine.hasPseudoRules(el, 'backdrop'),
    };
    if (this.styleEngine.ctx.selectorMatchBudget?.exceeded) return false;
    this.pseudoHints.set(el, next);
    return kind === 'before' ? next.before : kind === 'after' ? next.after
      : kind === 'marker' ? next.marker : kind === 'placeholder' ? next.placeholder
        : kind === 'selection' ? next.selection : kind === 'backdrop' ? next.backdrop : next.firstLetter;
  }

  private extractPseudoContent(content: string, el: Element): string {
    return extractContent(content, el);
  }

  private updateCounterPseudoContent(root: Element) {
    type CounterState = Map<string, number[]>;
    type CounterOperation = { name: string; value: number; reversed: boolean; hasExplicitValue: boolean };
    const parseOperations = (raw: string, initial: number, allowReversed = false): CounterOperation[] => {
      const tokens = splitCssWhitespaceTopLevel(raw.trim());
      if (!tokens.length || tokens[0] === 'none') return [];
      const operations: CounterOperation[] = [];
      for (let index = 0; index < tokens.length;) {
        const rawName = tokens[index++];
        const reversed = allowReversed ? rawName.match(/^reversed\(\s*((?:--|[-_a-zA-Z])[-_a-zA-Z0-9]*)\s*\)$/i) : null;
        const name = reversed?.[1] ?? rawName;
        if (!/^(?:--|[-_a-zA-Z])[-_a-zA-Z0-9]*$/.test(name)) continue;
        let value = initial;
        let hasExplicitValue = false;
        if (index < tokens.length && /^[+-]?\d+$/.test(tokens[index])) {
          const parsed = Number(tokens[index]);
          if (Number.isSafeInteger(parsed)) { value = parsed; hasExplicitValue = true; }
          index++;
        }
        operations.push({ name, value, reversed: !!reversed, hasExplicitValue });
      }
      return operations;
    };
    const reverseCountCache = new WeakMap<Element, Map<string, number>>();
    const countReversedIncrements = (scope: Element, name: string): number => {
      const cached = reverseCountCache.get(scope)?.get(name);
      if (cached !== undefined) return cached;
      let count = 0;
      const countOnStyle = (style: ComputedStyle | undefined) => {
        if (!style) return;
        count += parseOperations(style.get('counter-increment'), 1).filter(operation => operation.name === name).length;
      };
      const walk = (element: Element, isScopeRoot: boolean) => {
        const style = element._computedStyle as ComputedStyle | undefined;
        if (!style || style.display === 'none') return;
        if (!isScopeRoot && (style.hasContainment('style') ||
            parseOperations(style.get('counter-reset'), 0, true).some(operation => operation.name === name))) return;
        countOnStyle(style);
        for (const kind of ['before', 'after'] as const) {
          const pseudo = (element as any)[kind === 'before' ? '_pseudoBefore' : '_pseudoAfter'] as Element | undefined;
          const pseudoStyle = pseudo?._computedStyle as ComputedStyle | undefined;
          if (!pseudoStyle || parseOperations(pseudoStyle.get('counter-reset'), 0, true).some(operation => operation.name === name)) continue;
          countOnStyle(pseudoStyle);
        }
        for (const child of element.children) walk(child, false);
      };
      walk(scope, true);
      const counts = reverseCountCache.get(scope) ?? new Map<string, number>();
      counts.set(name, count);
      reverseCountCache.set(scope, counts);
      return count;
    };
    const current = (state: CounterState, name: string) => state.get(name)?.at(-1) ?? 0;
    const push = (state: CounterState, name: string, value: number) => {
      const stack = state.get(name) ?? [];
      stack.push(value);
      state.set(name, stack);
    };
    const increment = (state: CounterState, name: string, amount: number) => {
      let stack = state.get(name);
      if (!stack?.length) { stack = [0]; state.set(name, stack); }
      stack[stack.length - 1] += amount;
    };
    const set = (state: CounterState, name: string, value: number) => {
      let stack = state.get(name);
      if (!stack?.length) { stack = [value]; state.set(name, stack); }
      else stack[stack.length - 1] = value;
    };
    const applyProperties = (style: ComputedStyle, state: CounterState, scope: Element): string[] => {
      const resets = parseOperations(style.get('counter-reset'), 0, true);
      for (const op of resets) {
        const value = op.reversed && !op.hasExplicitValue ? countReversedIncrements(scope, op.name) : op.value;
        push(state, op.name, value);
      }
      for (const op of parseOperations(style.get('counter-increment'), 1)) increment(state, op.name, op.value);
      for (const op of parseOperations(style.get('counter-set'), 0)) set(state, op.name, op.value);
      return resets.map(op => op.name);
    };
    const pop = (state: CounterState, names: string[]) => {
      for (let index = names.length - 1; index >= 0; index--) {
        const name = names[index];
        const stack = state.get(name);
        if (!stack) continue;
        stack.pop();
        if (!stack.length) state.delete(name);
      }
    };
    let quoteDepth = 0;
    const quotePairs = (style: ComputedStyle, owner: Element): string[] => {
      const raw = style.get('quotes').trim();
      if (raw === 'none') return [];
      if (raw !== 'auto') return splitCssWhitespaceTopLevel(raw).map(item => extractContent(item, owner));
      let language = '';
      let ancestor: Element | null = owner;
      while (ancestor && !language) { language = ancestor.getAttribute('lang') ?? ''; ancestor = ancestor.parentElement; }
      if (/^fr(?:-|$)/i.test(language)) return ['«\u202f', '\u202f»', '‹\u202f', '\u202f›'];
      if (/^(?:de|nl)(?:-|$)/i.test(language)) return ['„', '“', '‚', '‘'];
      return ['“', '”', '‘', '’'];
    };
    const renderContent = (raw: string, owner: Element, state: CounterState, style: ComputedStyle): string => {
      if (!raw || raw === 'none' || raw === 'normal') return '';
      return splitCssWhitespaceTopLevel(raw).map(item => {
        if (/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s.test(item)) return extractContent(item, owner);
        const quotePairsForStyle = quotePairs(style, owner);
        if (/^(open-quote|close-quote|no-open-quote|no-close-quote)$/i.test(item)) {
          if (item.toLowerCase() === 'open-quote' || item.toLowerCase() === 'no-open-quote') {
            const mark = quotePairsForStyle[Math.min(quoteDepth, Math.max(0, quotePairsForStyle.length / 2 - 1)) * 2] ?? '';
            quoteDepth++;
            return item.toLowerCase() === 'open-quote' ? mark : '';
          }
          if (quoteDepth === 0) return '';
          quoteDepth--;
          const mark = quotePairsForStyle[Math.min(quoteDepth, Math.max(0, quotePairsForStyle.length / 2 - 1)) * 2 + 1] ?? '';
          return item.toLowerCase() === 'close-quote' ? mark : '';
        }
        const attr = item.match(/^attr\(\s*([\w-]+)\s*\)$/i);
        if (attr) return owner.getAttribute(attr[1]) ?? '';
        const functionMatch = item.match(/^(counter|counters)\(([\s\S]*)\)$/i);
        if (!functionMatch) return '';
        const args = splitTopLevel(functionMatch[2], ',').map(argument => argument.trim());
        const name = args[0];
        if (!name || !/^(?:--|[-_a-zA-Z])[-_a-zA-Z0-9]*$/.test(name)) return '';
        if (functionMatch[1].toLowerCase() === 'counter') {
          if (args.length > 2) return '';
          return formatCounterValue(args[1] || 'decimal', current(state, name), this.activeCounterStyles);
        }
        if (args.length < 2 || args.length > 3) return '';
        const separator = extractContent(args[1], owner);
        const counterStyle = args[2] || 'decimal';
        return (state.get(name) ?? []).map(value => formatCounterValue(counterStyle, value, this.activeCounterStyles)).join(separator);
      }).join('');
    };
    const updatePseudo = (owner: Element, kind: 'before' | 'after', state: CounterState) => {
      const pseudo = (owner as any)[kind === 'before' ? '_pseudoBefore' : '_pseudoAfter'] as Element | undefined;
      const style = pseudo?._computedStyle as ComputedStyle | undefined;
      if (!pseudo || !style) return;
      const resets = applyProperties(style, state, pseudo);
      const content = renderContent(style.get('content'), owner, state, style);
      if (pseudo.textContent !== content) pseudo.textContent = content;
      pop(state, resets);
    };
    const visit = (element: Element, state: CounterState) => {
      const style = element._computedStyle as ComputedStyle | undefined;
      if (!style || style.display === 'none') return;
      const containsStyle = style.hasContainment('style');
      const outerQuoteDepth = quoteDepth;
      if (containsStyle) state = new Map([...state].map(([name, values]) => [name, [...values]]));
      const resets = applyProperties(style, state, element);
      const listCounterReset: string[] = [];
      if (element.tagName === 'ol' || element.tagName === 'ul') {
        if (!parseOperations(style.get('counter-reset'), 0, true).some(op => op.name === 'list-item')) {
          const reversed = element.tagName === 'ol' && element.hasAttribute('reversed');
          const items = element.children.filter(child => child.tagName === 'li' && child._computedStyle?.display !== 'none');
          const rawStart = element.getAttribute('start');
          const parsedStart = rawStart !== null && /^[+-]?\d+$/.test(rawStart.trim()) ? Number(rawStart) : null;
          const initial = element.tagName === 'ol'
            ? (parsedStart !== null && Number.isSafeInteger(parsedStart) ? parsedStart : reversed ? items.length : 1) - (reversed ? -1 : 1)
            : 0;
          push(state, 'list-item', initial);
          listCounterReset.push('list-item');
        }
      }
      if (element.tagName === 'li' || style.display === 'list-item') {
        const parent = element.parentElement;
        const reversed = parent?.tagName === 'ol' && parent.hasAttribute('reversed');
        const explicitValue = element.getAttribute('value');
        if (explicitValue !== null && /^[+-]?\d+$/.test(explicitValue.trim()) && Number.isSafeInteger(Number(explicitValue))) {
          set(state, 'list-item', Number(explicitValue));
        } else {
          increment(state, 'list-item', reversed ? -1 : 1);
        }
      }
      const markerStyle = (element as any)._pseudoMarkerStyle as ComputedStyle | undefined;
      const markerResets = markerStyle ? applyProperties(markerStyle, state, element) : [];
      (element as any)._markerCounterValues = new Map([...state].map(([name, values]) => [name, [...values]]));
      pop(state, markerResets);
      updatePseudo(element, 'before', state);
      for (const child of element.children) visit(child, state);
      updatePseudo(element, 'after', state);
      pop(state, listCounterReset);
      pop(state, resets);
      if (containsStyle) quoteDepth = outerQuoteDepth;
    };
    visit(root, new Map());
  }

  // -----------------------------------------------------------------------
  // Layout y paint
  // -----------------------------------------------------------------------
  layoutDocument() {
    const hasQueries = this.hasContainerQueries();
    const hasScrollStates = this.hasScrollStateContainerQueries();
    const hasUnits = this.hasContainerUnits();
    const signature = () => [
      hasQueries ? this.containerQuerySignature() : '',
      hasUnits ? this.containerUnitContainerSignature() : '',
    ].join('|');
    let state = hasQueries || hasUnits ? signature() : null;
    this.layoutDocumentPass();
    if (state === null) {
      if (hasScrollStates) this.lastScrollStateQuerySignature = this.containerQuerySignature();
      return;
    }

    // Container sizes only become authoritative after layout. If that changes
    // a query result or a cq-unit basis, recascade and relayout until stable.
    // Bound the feedback loop while size containment and cycle prevention are
    // still incomplete.
    for (let pass = 0; pass < 4; pass++) {
      const laidOutState = signature();
      if (laidOutState === state) break;
      state = laidOutState;
      this.fullCascade = true;
      this.computeAllStyles();
      this.dirtyStyle = false;
      this.layoutDocumentPass();
    }
    if (hasScrollStates) this.lastScrollStateQuerySignature = this.containerQuerySignature();
  }

  private layoutDocumentPass() {
    if (!this.document?.documentElement?._computedStyle) return;
    const result = this.layoutEngine.layoutDocument(this.document);
    this.rootBox = result.root;
    (this.rootBox as any)._rootAbsoluteBoxes = this.layoutEngine.rootAbsoluteBoxes;
    const modalBoxes: Box[] = [];
    const seen = new Set<Box>();
    const collectModalBoxes = (box: Box) => {
      if (seen.has(box)) return;
      seen.add(box);
      if (box.element.tagName === 'dialog' && box.element._state.modal && box.element.hasAttribute('open')) {
        (box as any)._topLayerModal = true;
        if (box.style.position === 'static') {
          const x = (this.viewport.width - box.width) / 2;
          const y = (this.viewport.height - box.height) / 2;
          this.layoutEngine.shiftBox(box, x - box.x, y - box.y);
          box.positioned = 'fixed';
        }
        modalBoxes.push(box);
      }
      for (const child of box.children) collectModalBoxes(child);
    };
    collectModalBoxes(this.rootBox);
    for (const box of this.layoutEngine.rootAbsoluteBoxes) collectModalBoxes(box);
    modalBoxes.sort((a, b) => (a.element._state.modalOrder ?? 0) - (b.element._state.modalOrder ?? 0));
    (this.rootBox as any)._rootModalBoxes = modalBoxes;
    this.documentHeight = result.documentHeight;
    this.documentWidth = result.documentWidth;
    this.dirtyLayout = false;
    this.dirtyPaint = true;
    // scroll clamp
    const maxScroll = Math.max(0, this.documentHeight - this.viewport.height);
    const maxScrollX = Math.max(0, this.documentWidth - this.viewport.width);
    const oldScrollX = this.rootScroll.x, oldScrollY = this.rootScroll.y;
    this.rootScroll.x = Math.min(Math.max(0, this.rootScroll.x), maxScrollX);
    this.rootScroll.y = Math.min(Math.max(0, this.rootScroll.y), maxScroll);
    if (oldScrollX !== this.rootScroll.x || oldScrollY !== this.rootScroll.y) {
      this.smoothScroll = null;
      const dx = this.rootScroll.x - oldScrollX, dy = this.rootScroll.y - oldScrollY;
      this.rootLastScrollDirection = Math.abs(dy) >= Math.abs(dx)
        ? (dy > 0 ? 'bottom' : 'top')
        : (dx > 0 ? 'right' : 'left');
    }
    this.clampAndResnapScrollContainersAfterLayout();
    // Layout rebuilds replace the previous Box tree, including scrollport
    // and sticky boxes. Reapply sticky offsets after every pass so scrolling
    // remains correct even when a recascade or resize caused the rebuild.
    this.computeSticky();
  }

  private hasContainerQueries(): boolean {
    return this.containerQueryRules().length > 0;
  }

  private hasScrollStateContainerQueries(): boolean {
    const containsScrollState = (condition: ContainerCondition | null): boolean => {
      if (!condition) return false;
      if (condition.kind === 'and') return condition.of.some(containsScrollState);
      return hasScrollStateQuery(condition.query);
    };
    return this.containerQueryRules().some(rule => containsScrollState(rule.container));
  }

  private hasContainerUnits(): boolean {
    if (this.containerUnitUsage !== null) return this.containerUnitUsage;
    const hasInRule = (rule: any): boolean => {
      for (const declaration of rule.declarations ?? []) {
        if (containsContainerQueryUnit(declaration.value)) return true;
      }
      for (const frame of rule.frames ?? []) {
        if (frame.declarations?.some((declaration: any) => containsContainerQueryUnit(declaration.value))) return true;
      }
      return !!rule.initialValue && containsContainerQueryUnit(rule.initialValue);
    };
    for (const sheet of [this.uaSheet, ...this.styleSheets]) {
      if (sheet.rules.some(hasInRule)) return (this.containerUnitUsage = true);
    }
    for (const el of this.collectElements()) {
      if ([...el.style.entries()].some(([, value]) => containsContainerQueryUnit(value))) {
        return (this.containerUnitUsage = true);
      }
    }
    return (this.containerUnitUsage = false);
  }

  private containerUnitContainerSignature(): string {
    const states: string[] = [];
    const walk = (el: Element) => {
      const style = el._computedStyle as ComputedStyle | undefined;
      if (style && style.containerType !== 'normal') {
        const box = (el as any)._primaryBox as Box | undefined;
        states.push(`${el.uid}:${style.containerType}:${style.get('writing-mode')}:${box ? `${box.contentW},${box.contentH}` : 'unlaid'}`);
      }
      for (const child of el.children) walk(child);
    };
    if (this.document?.documentElement) walk(this.document.documentElement);
    return states.join(';');
  }

  private queryContainerSizesForElement(target: Element): QueryContainerSizes {
    let width: number | undefined;
    let height: number | undefined;
    let inline: number | undefined;
    let block: number | undefined;
    let ancestor = target.parentElement;
    while (ancestor && (width === undefined || height === undefined || inline === undefined || block === undefined)) {
      const style = ancestor._computedStyle as ComputedStyle | undefined;
      const box = (ancestor as any)._primaryBox as Box | undefined;
      if (style && box) {
        const type = style.containerType;
        const vertical = verticalWritingMode(style);
        if (type === 'size') {
          width ??= box.contentW;
          height ??= box.contentH;
          inline ??= vertical ? box.contentH : box.contentW;
          block ??= vertical ? box.contentW : box.contentH;
        } else if (type === 'inline-size') {
          inline ??= vertical ? box.contentH : box.contentW;
          if (vertical) height ??= box.contentH;
          else width ??= box.contentW;
        }
      }
      ancestor = ancestor.parentElement;
    }
    const viewportWidth = this.viewport.width;
    const viewportHeight = this.viewport.height;
    const rootStyle = this.document?.documentElement?._computedStyle as ComputedStyle | undefined;
    const rootVertical = rootStyle ? verticalWritingMode(rootStyle) : false;
    return {
      width: width ?? viewportWidth,
      height: height ?? viewportHeight,
      inline: inline ?? (rootVertical ? viewportHeight : viewportWidth),
      block: block ?? (rootVertical ? viewportWidth : viewportHeight),
    };
  }

  private containerQueryRules(): StyleRule[] {
    const stale = this.containerQueryRulesCache === null ||
      this.containerQuerySheetRefs.length !== this.styleSheets.length ||
      this.styleSheets.some((sheet, index) => sheet !== this.containerQuerySheetRefs[index] ||
        sheet.rules !== this.containerQueryRuleArrayRefs[index]);
    if (stale) {
      this.containerQuerySheetRefs = [...this.styleSheets];
      this.containerQueryRuleArrayRefs = this.styleSheets.map(sheet => sheet.rules);
      this.containerQueryRulesCache = this.styleSheets.flatMap(sheet => sheet.rules)
        .filter((rule): rule is StyleRule => 'selectorText' in rule && !!(rule as StyleRule).container);
    }
    return this.containerQueryRulesCache!;
  }

  private containerQuerySignature(): string {
    if (!this.document?.documentElement) return '';
    const rules = this.containerQueryRules();
    if (!rules.length) return '';
    const groupedStates = new Map<ContainerCondition, Map<Element | null, boolean>>();
    const recordCondition = (condition: ContainerCondition, target: Element) => {
      if (condition.kind === 'and') {
        for (const item of condition.of) recordCondition(item, target);
        return;
      }
      for (const part of containerQueryParts(condition.query)) {
        const container = this.findContainerForQuery(condition, target, part);
        if (!container) continue;
        let byContainer = groupedStates.get(condition);
        if (!byContainer) { byContainer = new Map(); groupedStates.set(condition, byContainer); }
        if (!byContainer.has(container)) byContainer.set(container, this.evaluateContainerCondition(condition, target));
      }
    };
    const walk = (el: Element) => {
      for (const condition of this.styleEngine.containerQueriesFor(el)) {
        recordCondition(condition, el);
      }
      for (const child of el.children) walk(child);
    };
    walk(this.document.documentElement);
    const states: string[] = [];
    for (const [condition, containers] of groupedStates) {
      let id = this.containerConditionIds.get(condition);
      if (!id) { id = this.nextContainerConditionId++; this.containerConditionIds.set(condition, id); }
      for (const [container, active] of containers) states.push(`${id}:${container?.uid ?? 0}:${active ? 1 : 0}`);
    }
    return states.join(',');
  }

  private evaluateContainerCondition(condition: ContainerCondition | null, target: Element): boolean {
    if (!condition) return true;
    if (condition.kind === 'and') return condition.of.every(item => this.evaluateContainerCondition(item, target));
    const parts = containerQueryParts(condition.query);
    const cacheContainer = parts.length === 1 ? this.findContainerForQuery(condition, target, parts[0]) : null;
    const styleQuery = removeContainerStyleFunctions(condition.query).found;
    const scrollQuery = hasScrollStateQuery(condition.query);
    const canCache = !!cacheContainer && !styleQuery && !scrollQuery && parts.length === 1;
    const style = cacheContainer?._computedStyle as ComputedStyle | undefined;
    const box = (cacheContainer as any)?._primaryBox as Box | undefined;
    let byContainer = this.containerResultCache.get(condition);
    if (!byContainer) { byContainer = new WeakMap(); this.containerResultCache.set(condition, byContainer); }
    const prior = canCache && cacheContainer ? byContainer.get(cacheContainer) : undefined;
    if (canCache && style && prior && prior.width === (box?.contentW ?? 0) && prior.height === (box?.contentH ?? 0) &&
        prior.containerType === style.containerType && prior.names === style.get('container-name') &&
        prior.fontSize === style.fontSizePx && prior.rootFontSize === (style.rootFontSizeRef ?? 16) &&
        prior.viewportWidth === this.viewport.width && prior.viewportHeight === this.viewport.height) {
      return prior.result;
    }
    const result = evaluateContainerSizeQuery(condition.query,
      query => this.findContainerForQuery(condition, target, query), this.viewport);
    if (canCache && cacheContainer && style) {
      byContainer.set(cacheContainer, {
        width: box?.contentW ?? 0, height: box?.contentH ?? 0, containerType: style.containerType,
        names: style.get('container-name'), fontSize: style.fontSizePx,
        rootFontSize: style.rootFontSizeRef ?? 16,
        viewportWidth: this.viewport.width, viewportHeight: this.viewport.height, result,
      });
    }
    return result;
  }

  private findContainerForQuery(condition: ContainerCondition, target: Element, query?: string): Element | null {
    if (condition.kind !== 'query') return null;
    query ??= condition.query;
    const hasStyleQuery = removeContainerStyleFunctions(query).found;
    const hasScrollQuery = hasScrollStateQuery(query);
    const hasSizeQuery = /\b(?:min-|max-)?(?:width|height|inline-size|block-size|aspect-ratio|orientation)\b/i
      .test(removeContainerStyleFunctions(query).source);
    if (!hasSizeQuery && !hasStyleQuery && !hasScrollQuery) return null;
    let ancestor = target.parentElement;
    while (ancestor) {
      const style = ancestor._computedStyle as ComputedStyle | undefined;
      const box = (ancestor as any)._primaryBox as Box | undefined;
      const axes = style ? containerQueryAxes(query, style) : new Set<'x' | 'y'>();
      if (style && isContainerNameMatch(style.get('container-name'), condition.name) &&
          (hasScrollQuery
            ? axes.size === 0 && style.containerType === 'scroll-state'
            : hasSizeQuery ? !!box && supportsContainerAxes(style.containerType, axes, style)
              : hasStyleQuery)) {
        return ancestor;
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  paint() {
    if (!this.rootBox || !this.paintEngine) return;
    this.paintEngine.paint(this.rootBox, {
      scrollX: this.rootScroll.x,
      scrollY: this.rootScroll.y,
      viewportWidth: this.viewport.width,
      viewportHeight: this.viewport.height,
      dpr: this.dpr,
      highlightElement: this.highlightElement,
      hoverElement: this.input?.hoverElement ?? null,
      showScrollbars: this.showScrollbars,
      inspectMode: this.inspectMode,
      styleVersion: this.styleVersion,
      backdropRevision: this.backdropRevision,
      selectionRange: this.selectionPaintRange,
    });
    this.dirtyPaint = false;
  }

  flushLayout() {
    if (this.dirtyStyle) {
      this.computeAllStyles();
      this.dirtyStyle = false;
      this.dirtyLayout = true;
    }
    if (this.dirtyLayout) {
      this.layoutDocument();
    }
  }

  invalidate(kind: 'style' | 'layout' | 'dom' | 'paint') {
    if (kind === 'dom') {
      this.captureAllTransitionSnapshotsBeforeMutation();
      this.containerUnitUsage = null;
      this.dirtyStyle = true;
      this.dirtyLayout = true;
      // Un cambio estructural puede activar/desactivar :has() en ancestros
      // y hermanos, así que se recascada completo.
      this.fullCascade = true;
      this.emit('dom-changed', null);
    } else if (kind === 'style') {
      this.captureAllTransitionSnapshotsBeforeMutation();
      this.containerUnitUsage = null;
      this.dirtyStyle = true;
      this.dirtyLayout = true;
      this.fullCascade = true;
    } else if (kind === 'layout') {
      // Text, DOM-backed values, replaced resources, and other content changes
      // can alter an ancestor's intrinsic size without changing its style.
      this.layoutEngine.invalidateIntrinsicMeasurements();
      this.dirtyLayout = true;
    }
    this.dirtyPaint = true;
    this.backdropRevision++;
    this.ensureLoop();
  }

  showModal(dialog: Element): void {
    if (dialog.tagName !== 'dialog' || dialog.hasAttribute('open')) return;
    dialog.setAttribute('open', '');
    dialog._state.modal = true;
    dialog._state.modalOrder = ++this.dialogModalSequence;
    this.invalidate('style');
  }

  /** Guarda los valores anteriores a que una mutación local borre los estilos
   * computados. Solo recorre los nodos afectados por esa mutación. */
  captureTransitionSnapshotsBeforeMutation(elements: Iterable<Element>): void {
    if (!this.pendingTransitionSnapshots) this.pendingTransitionSnapshots = new Map();
    for (const el of elements) {
      if (this.pendingTransitionSnapshots.has(el)) continue;
      const style = el._computedStyle as ComputedStyle | undefined;
      if (!style) continue;
      const values = new Map<string, string>();
      for (const [property, value] of style.longhands) {
        if (AnimationEngine.isInterpolable(property)) {
          values.set(property, this.animationEngine.transitionTargetValue(el, property) ?? value);
        }
      }
      this.pendingTransitionSnapshots.set(el, values);
    }
  }

  private captureAllTransitionSnapshotsBeforeMutation(): void {
    if (this.pendingTransitionSnapshotsComplete) return;
    const all = this.collectTransitionSnapshots();
    if (!this.pendingTransitionSnapshots) {
      this.pendingTransitionSnapshots = all;
    } else {
      for (const [el, values] of all) {
        if (!this.pendingTransitionSnapshots.has(el)) this.pendingTransitionSnapshots.set(el, values);
      }
    }
    this.pendingTransitionSnapshotsComplete = true;
  }

  setSelectionPaintRange(start: number | null, end: number | null) {
    this.selectionPaintRange = start !== null && end !== null && end > start ? { start, end } : null;
    this.invalidate('paint');
  }

  /** Devuelve el offset de texto de un límite Range sin cruzar wrappers QuickJS. */
  documentTextOffset(container: DomNode, offset: number): number {
    const doc = this.document;
    if (!doc || !container) return 0;
    const subtreeTextLength = (root: DomNode): number => {
      let length = 0;
      const pending = [root];
      while (pending.length) {
        const node = pending.pop()!;
        if (node.nodeType === 3) {
          length += String((node as Text).data ?? '').length;
        } else {
          for (let index = node.childNodes.length - 1; index >= 0; index--) {
            pending.push(node.childNodes[index]);
          }
        }
      }
      return length;
    };
    let total = 0;
    if (container.nodeType === 3 || container.nodeType === 8) {
      total = Math.max(0, Math.min(Math.trunc(offset), String((container as Text).data ?? '').length));
    } else {
      const end = Math.max(0, Math.min(Math.trunc(offset), container.childNodes.length));
      for (let index = 0; index < end; index++) total += subtreeTextLength(container.childNodes[index]);
    }
    let current: DomNode = container;
    while (current !== doc) {
      const parent = current.parentNode;
      if (!parent) return 0;
      const index = parent.childNodes.indexOf(current);
      if (index < 0) return 0;
      for (let sibling = 0; sibling < index; sibling++) {
        total += subtreeTextLength(parent.childNodes[sibling]);
      }
      current = parent;
    }
    return total;
  }

  registerCustomProperty(rule: PropertyRule): boolean {
    const registered = this.styleEngine.registerCustomProperty(rule);
    if (registered) this.invalidate('style');
    return registered;
  }

  /** Invalidación DOM acotada: los elementos a recascadar ya fueron marcados
   * (por _invalidateSubtree/_onAttrsChanged) limpiando SOLO sus _computedStyle.
   * La recascada resultante procesa únicamente esos subárboles. */
  invalidateScopedDom() {
    this.dirtyStyle = true;
    this.dirtyLayout = true;
    this.dirtyPaint = true;
    this.backdropRevision++;
    this.ensureLoop();
  }

  requestPaint() {
    this.dirtyPaint = true;
    this.backdropRevision++;
    this.ensureLoop();
  }

  /**
   * Repaint a tabular numeric run in place when its measured advance is
   * provably unchanged. This avoids a document layout for clocks/counters
   * whose digit slots cannot alter wrapping or box geometry.
   */
  updateStableNumericText(node: Text, previous: string, next: string): boolean {
    if (!this.rootBox || this.dirtyStyle || this.dirtyLayout || previous === next) return false;
    if (!/^\d{2}:\d{2}:\d{2}$/.test(previous) || !/^\d{2}:\d{2}:\d{2}$/.test(next)) return false;
    if (previous.replace(/\d/g, '#') !== next.replace(/\d/g, '#')) return false;
    const owner = node.parentElement;
    const style = owner?._computedStyle as ComputedStyle | undefined;
    const writingMode = style?.get('writing-mode');
    if (!style || style.textTransform !== 'none' || (writingMode && writingMode !== 'horizontal-tb') ||
        !style.get('font-variant-numeric').includes('tabular-nums')) return false;
    const font = this.layoutEngine.fontStyleOf(style);
    if (Math.abs(measureText(previous, font) - measureText(next, font)) > 0.01) return false;

    let fragment: import('./layout/box').InlineFragment | null = null;
    let matches = 0;
    const visit = (box: Box) => {
      for (const candidate of box.fragments) {
        if (candidate.textNode === node) {
          fragment = candidate;
          matches++;
        }
      }
      for (const child of box.children) visit(child);
    };
    visit(this.rootBox);
    for (const box of (this.rootBox as any)._rootAbsoluteBoxes ?? []) visit(box);
    const selected = fragment as import('./layout/box').InlineFragment | null;
    if (matches !== 1 || !selected || selected.text !== previous) return false;

    selected.text = next;
    this.requestPaint();
    return true;
  }

  /** Alias usado por el DOM al mutar desde JS (nodes.ts). */
  invalidateDom() {
    this.invalidate('dom');
  }

  // -----------------------------------------------------------------------
  // Bucle de frames
  // -----------------------------------------------------------------------
  ensureLoop() {
    if (this.running) return;
    this.running = true;
    const loop = (t: number) => {
      if (!this.running) return;
      this.frameCount++;
      if (t - this.fpsTime > 1000) {
        this.fps = this.frameCount;
        this.frameCount = 0;
        this.fpsTime = t;
        this.emit('fps', this.fps);
      }
      try {
        this.tick(t);
      } catch (err: any) {
        this.reportError(err, 'frame');
      }
      requestAnimationFrame(loop);
    };
    try {
      requestAnimationFrame(loop);
    } catch (error) {
      this.running = false;
      throw error;
    }
  }

  private tick(t: number) {
    // re-entrancy: el runtime JS puede ceder (async jobs) en mitad de una
    // mutación y provocar un tick anidado con estilos a medio invalidar
    if (this._inTick) return;
    this._inTick = true;
    try {
      this.tickInner(t);
    } finally {
      this._inTick = false;
    }
  }

  private _inTick = false;

  private tickInner(t: number) {
    // scroll suave
    if (this.smoothScroll) {
      const s = this.smoothScroll;
      const oldX = this.rootScroll.x, oldY = this.rootScroll.y;
      const p = Math.min(1, (t - s.start) / s.duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const maxX = Math.max(0, this.documentWidth - this.viewport.width);
      const maxY = Math.max(0, this.documentHeight - this.viewport.height);
      this.rootScroll.y = Math.max(0, Math.min(s.fromY + (s.toY - s.fromY) * eased, maxY));
      this.rootScroll.x = Math.max(0, Math.min(s.fromX + (s.toX - s.fromX) * eased, maxX));
      if (p >= 1) this.smoothScroll = null;
      this.dirtyPaint = true;
      this.backdropRevision++;
      this.computeSticky();
      this.notifyScrollStateChanged(this.document?.documentElement ?? null, oldX, oldY, this.rootScroll.x, this.rootScroll.y, false);
      this.dispatchScrollEvent(this.document?.documentElement ?? null);
    }
    for (const [element, scroll] of this.smoothElementScrolls) {
      const box = (element as any)._primaryBox as Box | undefined;
      if (!box?.scroll) { this.smoothElementScrolls.delete(element); continue; }
      const oldX = box.scroll.x, oldY = box.scroll.y;
      const p = Math.min(1, (t - scroll.start) / scroll.duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const maxX = Math.max(0, box.scroll.contentW - box.contentW);
      const maxY = Math.max(0, box.scroll.contentH - box.contentH);
      box.scroll.x = Math.max(0, Math.min(scroll.fromX + (scroll.toX - scroll.fromX) * eased, maxX));
      box.scroll.y = Math.max(0, Math.min(scroll.fromY + (scroll.toY - scroll.fromY) * eased, maxY));
      (element as any)._scrollX = box.scroll.x;
      (element as any)._scrollY = box.scroll.y;
      if (p >= 1) this.smoothElementScrolls.delete(element);
      if (oldX !== box.scroll.x || oldY !== box.scroll.y) {
        this.dirtyPaint = true;
        this.backdropRevision++;
        this.computeSticky();
        this.notifyScrollStateChanged(element, oldX, oldY, box.scroll.x, box.scroll.y, false);
        this.dispatchScrollEvent(element);
      }
    }

    const hadRaf = this.rafCallbacks.size > 0;
    if (hadRaf) this.backdropRevision++;
    // callbacks rAF
    const rafs = [...this.rafCallbacks.entries()];
    this.rafCallbacks.clear();
    for (const [, fn] of rafs) {
      try { fn(t); } catch (err: any) { this.reportError(err, 'rAF'); }
    }

    // recascada solo cuando algo invalidó estilos (hover, clases, DOM, viewport)
    if (this.dirtyStyle || this.pendingTransitionSnapshots) {
      const oldVals = this.pendingTransitionSnapshots ?? this.collectTransitionSnapshots();
      this.pendingTransitionSnapshots = null;
      this.pendingTransitionSnapshotsComplete = false;
      if (this.dirtyStyle) {
        this.computeAllStyles();
        this.dirtyStyle = false;
        this.dirtyLayout = true;
      }
      // detectar transiciones (valor viejo → nuevo) y sincronizar keyframes
      this.animationEngine.detectTransitions(oldVals, this.collectStylesMap(), t);
      this.animationEngine.syncAnimations(this.collectElements(), t);
    }

    // animaciones/transiciones: aplicar overrides SIN recascada completa.
    // Solo se re-layouta si alguna propiedad animada afecta a la geometría.
    const hasAnims = this.animationEngine.hasActiveAnimations();
    const animRunning = this.animationEngine.hasRunningAnimations();
    if (animRunning) this.backdropRevision++;
    if (hasAnims || this.dirtyLayout) {
      const overrides = this.animationEngine.applyAt(t);
      let layoutAffecting = false;
      for (const [el, list] of overrides) {
        const cs = el._computedStyle as ComputedStyle | undefined;
        if (!cs) continue;
        for (const [prop, value] of list) {
          cs.longhands.set(prop, value);
          cs._parsed.clear();
          if (!RenderEngine.PAINT_ONLY_ANIM_PROPS.has(prop)) layoutAffecting = true;
        }
      }
      if (this.dirtyLayout || (animRunning && layoutAffecting)) {
        if (!this.dirtyLayout && animRunning && layoutAffecting) {
          this.layoutEngine.invalidateIntrinsicMeasurements();
        }
        this.layoutDocument();
      } else if (animRunning || overrides.size > 0) {
        this.dirtyPaint = true;
      }
    }
    if (this.dirtyPaint || (animRunning && this.rootBox)) {
      this.computeSticky();
      this.paint();
      this.emit('painted', { time: t, stats: this.paintEngine?.stats });
    }
    void hadRaf;
    this.lastFrameTime = t;
  }

  /** Instantánea de propiedades transicionables de los elementos con
   * transition-duration, para detectar transiciones tras la recascada. */
  private collectTransitionSnapshots(): Map<Element, Map<string, string>> {
    const out = new Map<Element, Map<string, string>>();
    if (!this.document?.documentElement) return out;
    const walk = (el: Element) => {
      const cs = el._computedStyle as ComputedStyle | undefined;
      if (cs) {
        const snap = new Map<string, string>();
        for (const [prop, value] of cs.longhands) {
          if (AnimationEngine.isInterpolable(prop)) {
            snap.set(prop, this.animationEngine.transitionTargetValue(el, prop) ?? value);
          }
        }
        out.set(el, snap);
      }
      for (const child of el.children) walk(child);
    };
    walk(this.document.documentElement);
    return out;
  }

  private collectStylesMap(): Map<Element, ComputedStyle> {
    const out = new Map<Element, ComputedStyle>();
    for (const el of this.collectElements()) {
      const cs = el._computedStyle as ComputedStyle | undefined;
      if (cs) out.set(el, cs);
    }
    return out;
  }

  private collectElements(): Element[] {
    const out: Element[] = [];
    const walk = (node: DomNode | null) => {
      if (!node) return;
      if (node.nodeType === 1) {
        out.push(node as Element);
        for (const child of node.childNodes) walk(child);
      }
    };
    walk(this.document?.documentElement ?? null);
    return out;
  }

  /** Calcula los desplazamientos sticky según el scroll actual. */
  private computeSticky() {
    if (!this.rootBox) return;
    const isScrollContainer = (box: Box) => box !== this.rootBox && !!box.scroll &&
      [box.style.overflowX, box.style.overflowY].some(value => value !== 'visible' && value !== 'clip');
    const walk = (box: Box, scrollBox: Box | null, insideSticky = false) => {
      if (insideSticky && box.element) (box.element as any)._primaryBox = box;
      if (box.sticky) {
        // Specialized layout paths can leave an earlier measurement box on
        // the DOM element. Scroll and geometry APIs must observe the box in
        // the rendered tree, including every descendant moved with it.
        if (box.element) (box.element as any)._primaryBox = box;
        insideSticky = true;
        const st = box.sticky;
        let deltaX = 0, deltaY = 0;
        const scrollX = scrollBox?.scroll?.x ?? this.rootScroll.x;
        const scrollY = scrollBox?.scroll?.y ?? this.rootScroll.y;
        const scrollportX = scrollBox?.paddingBoxX ?? 0;
        const scrollportY = scrollBox?.paddingBoxY ?? 0;
        const scrollportW = scrollBox?.paddingBoxW ?? this.viewport.width;
        const scrollportH = scrollBox?.paddingBoxH ?? this.viewport.height;
        if (st.left !== undefined) {
          const containingRight = st.parentBox
            ? st.parentBox.paddingBoxX + st.parentBox.paddingBoxW - box.marginRight
            : Infinity;
          deltaX = Math.max(0, Math.min(scrollportX + scrollX + st.left + box.marginLeft - st.flowX,
            containingRight - box.width - st.flowX));
        } else if (st.right !== undefined) {
          const viewRight = scrollportX + scrollX + scrollportW;
          const containingLeft = st.parentBox
            ? st.parentBox.paddingBoxX + box.marginLeft
            : -Infinity;
          deltaX = Math.min(0, Math.max(viewRight - st.right - box.marginRight - (st.flowX + box.width),
            containingLeft - st.flowX));
        }
        if (st.top !== undefined) {
          const containingBottom = st.parentBox
            ? st.parentBox.paddingBoxY + st.parentBox.paddingBoxH - box.marginBottom
            : Infinity;
          deltaY = Math.max(0, Math.min(scrollportY + scrollY + st.top + box.marginTop - st.flowY,
            containingBottom - box.height - st.flowY));
        } else if (st.bottom !== undefined) {
          const viewBottom = scrollportY + scrollY + scrollportH;
          const containingTop = st.parentBox
            ? st.parentBox.paddingBoxY + box.marginTop
            : -Infinity;
          deltaY = Math.min(0, Math.max(viewBottom - st.bottom - box.marginBottom - (st.flowY + box.height),
            containingTop - st.flowY));
        }
        if (deltaX !== st.appliedX || deltaY !== st.appliedY) {
          const dx = deltaX - st.appliedX;
          const dy = deltaY - st.appliedY;
          const flowX = st.flowX, flowY = st.flowY;
          st.appliedX = deltaX;
          st.appliedY = deltaY;
          this.layoutEngine.shiftBox(box, dx, dy);
          // The sticky offset moves the painted box, not its normal-flow
          // origin. Descendant sticky origins still move with this box.
          st.flowX = flowX;
          st.flowY = flowY;
        }
      }
      const childScrollBox = isScrollContainer(box) ? box : scrollBox;
      for (const child of box.children) walk(child, childScrollBox, insideSticky);
    };
    // Restablecer primero ambos ejes desde el origen de flujo.
    const resetWalk = (box: Box) => {
      if (box.sticky && (box.sticky.appliedX !== 0 || box.sticky.appliedY !== 0)) {
        const flowX = box.sticky.flowX, flowY = box.sticky.flowY;
        const dx = flowX - box.x;
        const dy = flowY - box.y;
        if (dx !== 0 || dy !== 0) this.layoutEngine.shiftBox(box, dx, dy);
        box.sticky.flowX = flowX;
        box.sticky.flowY = flowY;
        box.sticky.appliedX = 0;
        box.sticky.appliedY = 0;
      }
      for (const child of box.children) resetWalk(child);
    };
    resetWalk(this.rootBox);
    walk(this.rootBox, null);
  }

  // -----------------------------------------------------------------------
  // Scroll
  // -----------------------------------------------------------------------
  private resolveScrollSnapLength(style: ComputedStyle, raw: string, axis: 'x' | 'y', basis: number): number {
    if (!raw || raw.trim().toLowerCase() === 'auto') return 0;
    const parsed = parseLengthValue(raw);
    if (!parsed) return 0;
    return resolveLength(parsed, {
      fontSize: style.fontSizePx,
      rootFontSize: style.rootFontSizeRef ?? 16,
      viewportW: this.viewport.width,
      viewportH: this.viewport.height,
      containerW: axis === 'x' ? basis : undefined,
      containerH: axis === 'y' ? basis : undefined,
    }, axis) ?? 0;
  }

  private updateSnapTarget(scroller: Box, axis: 'x' | 'y', target: Element | null): boolean {
    const state = scroller.element as any;
    const targets = state._snapTargets ?? (state._snapTargets = {});
    const previous = targets[axis] as Element | null | undefined;
    if (previous === target) return false;
    if (previous) {
      const axes = (previous as any)._snappedAxes as Set<'x' | 'y'> | undefined;
      axes?.delete(axis);
    }
    targets[axis] = target;
    if (target) {
      const axes = (target as any)._snappedAxes as Set<'x' | 'y'> | undefined ?? new Set<'x' | 'y'>();
      axes.add(axis);
      (target as any)._snappedAxes = axes;
    }
    return true;
  }

  /** Clamp scroll offsets and keep established snap targets aligned after layout. */
  private clampAndResnapScrollContainersAfterLayout() {
    if (!this.rootBox) return;
    const visited = new Set<Box>();
    const visit = (scroller: Box) => {
      if (visited.has(scroller)) return;
      visited.add(scroller);
      const state = scroller.element as any;
      const targets = state._snapTargets as { x?: Element | null; y?: Element | null } | undefined;
      if (scroller !== this.rootBox && scroller.scroll) {
        const maxX = Math.max(0, scroller.scroll.contentW - scroller.contentW);
        const maxY = Math.max(0, scroller.scroll.contentH - scroller.contentH);
        const x = Math.max(0, Math.min(scroller.scroll.x, maxX));
        const y = Math.max(0, Math.min(scroller.scroll.y, maxY));
        if (x !== scroller.scroll.x || y !== scroller.scroll.y) {
          const oldX = scroller.scroll.x, oldY = scroller.scroll.y;
          scroller.scroll.x = x; scroller.scroll.y = y;
          state._scrollX = x; state._scrollY = y;
          this.smoothElementScrolls.delete(scroller.element);
          if (x !== oldX || y !== oldY) {
            const direction: ScrollDirection = Math.abs(y - oldY) >= Math.abs(x - oldX)
              ? (y > oldY ? 'bottom' : 'top')
              : (x > oldX ? 'right' : 'left');
            state._lastScrollDirection = direction;
          }
        }
      }
      if (targets && (targets.x || targets.y)) {
        const root = scroller === this.rootBox;
        const oldX = root ? this.rootScroll.x : scroller.scroll?.x ?? 0;
        const oldY = root ? this.rootScroll.y : scroller.scroll?.y ?? 0;
        const snap = this.applyScrollSnap(scroller, oldX, oldY, oldX, oldY, true);
        if (root) {
          this.rootScroll.x = snap.x;
          this.rootScroll.y = snap.y;
        } else if (scroller.scroll) {
          scroller.scroll.x = snap.x;
          scroller.scroll.y = snap.y;
          (scroller.element as any)._scrollX = snap.x;
          (scroller.element as any)._scrollY = snap.y;
        }
        const dx = snap.x - oldX, dy = snap.y - oldY;
        if (dx !== 0 || dy !== 0) {
          const direction: ScrollDirection = Math.abs(dy) >= Math.abs(dx)
            ? (dy > 0 ? 'bottom' : 'top')
            : (dx > 0 ? 'right' : 'left');
          if (root) this.rootLastScrollDirection = direction;
          else state._lastScrollDirection = direction;
        }
      }
      for (const child of scroller.children) visit(child);
    };
    visit(this.rootBox);
    for (const absolute of (this.rootBox as any)._rootAbsoluteBoxes ?? []) visit(absolute);
  }

  /** Resolve CSS Scroll Snap positions and update the active snap target per axis. */
  private applyScrollSnap(
    scroller: Box, oldX: number, oldY: number, wantedX: number, wantedY: number,
    preserveTargets = false, respectStopAlways = false,
  ): { x: number; y: number; stateChanged: boolean; blockedX: boolean; blockedY: boolean } {
    const style = scroller.style;
    const type = splitCssWhitespaceTopLevel(style.get('scroll-snap-type').trim().toLowerCase());
    const axisValue = type[0] ?? 'none';
    if (axisValue === 'none') {
      const changedX = this.updateSnapTarget(scroller, 'x', null);
      const changedY = this.updateSnapTarget(scroller, 'y', null);
      return { x: wantedX, y: wantedY, stateChanged: changedX || changedY, blockedX: false, blockedY: false };
    }
    const root = scroller === this.rootBox;
    const portX = root ? 0 : scroller.paddingBoxX;
    const portY = root ? 0 : scroller.paddingBoxY;
    const portW = root ? this.viewport.width : scroller.paddingBoxW;
    const portH = root ? this.viewport.height : scroller.paddingBoxH;
    const maxX = root ? Math.max(0, this.documentWidth - portW)
      : Math.max(0, (scroller.scroll?.contentW ?? scroller.contentW) - scroller.contentW);
    const maxY = root ? Math.max(0, this.documentHeight - portH)
      : Math.max(0, (scroller.scroll?.contentH ?? scroller.contentH) - scroller.contentH);
    const padding = {
      left: this.resolveScrollSnapLength(style, style.get('scroll-padding-left'), 'x', portW),
      right: this.resolveScrollSnapLength(style, style.get('scroll-padding-right'), 'x', portW),
      top: this.resolveScrollSnapLength(style, style.get('scroll-padding-top'), 'y', portH),
      bottom: this.resolveScrollSnapLength(style, style.get('scroll-padding-bottom'), 'y', portH),
    };
    const vertical = verticalWritingMode(style);
    const blockAxis: 'x' | 'y' = vertical ? 'x' : 'y';
    const inlineAxis: 'x' | 'y' = vertical ? 'y' : 'x';
    const activeAxes = new Set<'x' | 'y'>();
    if (axisValue === 'both') { activeAxes.add('x'); activeAxes.add('y'); }
    else if (axisValue === 'x' || axisValue === 'y') activeAxes.add(axisValue);
    else if (axisValue === 'block') activeAxes.add(blockAxis);
    else if (axisValue === 'inline') activeAxes.add(inlineAxis);

    const candidates: Box[] = [];
    const walk = (parent: Box) => {
      for (const child of parent.children) {
        if (child.style.get('scroll-snap-align').trim().toLowerCase() !== 'none') candidates.push(child);
        if (child !== scroller && child.scroll && (child.scroll.enabledX || child.scroll.enabledY)) continue;
        walk(child);
      }
    };
    walk(scroller);
    if (root) {
      for (const absolute of (this.rootBox as any)?._rootAbsoluteBoxes ?? []) {
        if (absolute.positioned !== 'fixed') {
          if (absolute.style.get('scroll-snap-align').trim().toLowerCase() !== 'none') candidates.push(absolute);
          walk(absolute);
        }
      }
    }

    const findTarget = (axis: 'x' | 'y', current: number, old: number, portStart: number, portSize: number, startPadding: number, endPadding: number, max: number): { target: Element | null; offset: number; blocked: boolean } => {
      const start = portStart + startPadding;
      const end = portStart + portSize - endPadding;
      const blockSide = physicalScrollSides('block-start', style)[0];
      const blockAlignmentAxis: 'x' | 'y' = blockSide === 'left' || blockSide === 'right' ? 'x' : 'y';
      const strictness = type[1] === 'mandatory' ? 'mandatory' : 'proximity';
      const positions: Array<{ target: Element; offset: number; stop: boolean; range?: [number, number] }> = [];
      for (const candidate of candidates) {
        const alignments = splitCssWhitespaceTopLevel(candidate.style.get('scroll-snap-align').trim().toLowerCase());
        const blockAlign = alignments[0] ?? 'none';
        const inlineAlign = alignments[1] ?? blockAlign;
        const alignment = axis === blockAlignmentAxis ? blockAlign : inlineAlign;
        if (!/^(start|end|center)$/.test(alignment)) continue;
        const itemStart = axis === 'x' ? candidate.x : candidate.y;
        const itemSize = axis === 'x' ? candidate.width : candidate.height;
        const itemMarginStart = this.resolveScrollSnapLength(candidate.style,
          candidate.style.get(`scroll-margin-${axis === 'x' ? 'left' : 'top'}`), axis, itemSize);
        const itemMarginEnd = this.resolveScrollSnapLength(candidate.style,
          candidate.style.get(`scroll-margin-${axis === 'x' ? 'right' : 'bottom'}`), axis, itemSize);
        const areaStart = itemStart - itemMarginStart;
        const areaEnd = itemStart + itemSize + itemMarginEnd;
        const stop = candidate.style.get('scroll-snap-stop') === 'always';
        if (areaEnd - areaStart > end - start + 0.01) {
          const rangeStart = Math.max(0, Math.min(max, areaStart - start));
          const rangeEnd = Math.max(0, Math.min(max, areaEnd - end));
          if (rangeEnd > rangeStart) {
            positions.push({
              target: candidate.element,
              offset: Math.max(rangeStart, Math.min(current, rangeEnd)),
              stop,
              range: [rangeStart, rangeEnd],
            });
            continue;
          }
        }
        let offset = alignment === 'start' ? areaStart - start
          : alignment === 'end' ? areaEnd - end
            : (areaStart + areaEnd - start - end) / 2;
        offset = Math.max(0, Math.min(offset, max));
        positions.push({ target: candidate.element, offset, stop });
      }
      if (!positions.length) return { target: null, offset: current, blocked: false };
      if (preserveTargets) {
        const previous = ((scroller.element as any)._snapTargets as Record<string, Element | null> | undefined)?.[axis];
        const retained = positions.find(position => position.target === previous);
        if (retained) return { target: retained.target, offset: retained.offset, blocked: false };
      }
      const crossedStops = respectStopAlways
        ? positions.flatMap(position => {
          if (!position.stop) return [];
          let stopOffset = position.offset;
          if (position.range) {
            const [rangeStart, rangeEnd] = position.range;
            if (old >= rangeStart && old <= rangeEnd) return [];
            stopOffset = current > old ? rangeStart : rangeEnd;
          }
          if ((stopOffset - old) * (current - old) <= 0 || Math.abs(stopOffset - old) > Math.abs(current - old)) return [];
          return [{ ...position, offset: stopOffset }];
        })
        : [];
      const selectionPool = crossedStops.length ? crossedStops : positions;
      let nearest = selectionPool[0];
      for (const candidate of selectionPool.slice(1)) {
        const reference = crossedStops.length ? old : current;
        if (Math.abs(candidate.offset - reference) < Math.abs(nearest.offset - reference)) nearest = candidate;
      }
      const proximityLimit = Math.min(portSize * 0.3, 100);
      if (!crossedStops.length && strictness !== 'mandatory' && Math.abs(nearest.offset - current) > proximityLimit) {
        return { target: null, offset: current, blocked: false };
      }
      return { target: nearest.target, offset: nearest.offset, blocked: crossedStops.length > 0 };
    };

    const currentX = activeAxes.has('x') ? Math.max(0, Math.min(wantedX, maxX)) : wantedX;
    const currentY = activeAxes.has('y') ? Math.max(0, Math.min(wantedY, maxY)) : wantedY;
    const snapX = activeAxes.has('x') ? findTarget('x', currentX, oldX, portX, portW, padding.left, padding.right, maxX)
      : { target: null, offset: currentX, blocked: false };
    const snapY = activeAxes.has('y') ? findTarget('y', currentY, oldY, portY, portH, padding.top, padding.bottom, maxY)
      : { target: null, offset: currentY, blocked: false };
    const snapNoX = activeAxes.has('x') ? snapX : { target: null, offset: currentX, blocked: false };
    const changedX = this.updateSnapTarget(scroller, 'x', snapX.target);
    const changedY = this.updateSnapTarget(scroller, 'y', snapY.target);
    return {
      x: snapX.offset, y: snapY.offset,
      stateChanged: changedX || changedY,
      blockedX: snapNoX.blocked, blockedY: snapY.blocked,
    };
  }

  private shouldSmoothScroll(style: ComputedStyle | undefined, behavior?: string): boolean {
    if (behavior === 'smooth') return true;
    return behavior === 'auto' && style?.get('scroll-behavior') === 'smooth';
  }

  setElementScroll(element: Element, x: number, y: number, opts?: { behavior?: 'auto' | 'smooth' | 'instant' }) {
    const renderedBox = this.rootBox ? findBox(this.rootBox, element) : null;
    const box = renderedBox ?? (element as any)._primaryBox as Box | undefined;
    if (!box?.scroll) return;
    if (renderedBox) (element as any)._primaryBox = renderedBox;
    const oldX = box.scroll.x, oldY = box.scroll.y;
    const maxX = Math.max(0, box.scroll.contentW - box.contentW);
    const maxY = Math.max(0, box.scroll.contentH - box.contentH);
    const snap = this.applyScrollSnap(box, oldX, oldY,
      Math.max(0, Math.min(x, maxX)), Math.max(0, Math.min(y, maxY)));
    if (this.shouldSmoothScroll(box.style, opts?.behavior) && (oldX !== snap.x || oldY !== snap.y)) {
      this.smoothElementScrolls.set(element, {
        fromX: oldX, fromY: oldY, toX: snap.x, toY: snap.y,
        start: this.lastFrameTime || performance.now(), duration: 300,
      });
      this.ensureLoop();
      this.notifyScrollStateChanged(element, oldX, oldY, oldX, oldY, false, snap.stateChanged);
      return;
    }
    this.smoothElementScrolls.delete(element);
    box.scroll.x = snap.x; box.scroll.y = snap.y;
    (element as any)._scrollX = snap.x; (element as any)._scrollY = snap.y;
    this.computeSticky();
    this.notifyScrollStateChanged(element, oldX, oldY, snap.x, snap.y, false, snap.stateChanged);
    if (oldX !== snap.x || oldY !== snap.y) this.dispatchScrollEvent(element);
  }

  setRootScroll(x: number, y: number, opts?: { behavior?: 'auto' | 'smooth' | 'instant'; userInitiated?: boolean }) {
    const maxY = Math.max(0, this.documentHeight - this.viewport.height);
    const maxX = Math.max(0, this.documentWidth - this.viewport.width);
    const oldX = this.rootScroll.x, oldY = this.rootScroll.y;
    const clampedX = Math.max(0, Math.min(x, maxX));
    const clampedY = Math.max(0, Math.min(y, maxY));
    const snap = this.rootBox
      ? this.applyScrollSnap(this.rootBox, oldX, oldY, clampedX, clampedY, false, !!opts?.userInitiated)
      : { x: clampedX, y: clampedY, stateChanged: false, blockedX: false, blockedY: false };
    const nx = snap.x, ny = snap.y;
    const smooth = this.shouldSmoothScroll(this.rootBox?.style, opts?.behavior);
    if (smooth && (Math.abs(nx - oldX) > 0.5 || Math.abs(ny - oldY) > 0.5)) {
      this.smoothScroll = {
        fromX: this.rootScroll.x, fromY: this.rootScroll.y,
        toX: nx, toY: ny,
        start: this.lastFrameTime || performance.now(), duration: 300,
      };
      this.ensureLoop();
      this.notifyScrollStateChanged(this.document?.documentElement ?? null, oldX, oldY, oldX, oldY, false, snap.stateChanged);
    } else {
      this.smoothScroll = null;
      this.rootScroll.x = nx;
      this.rootScroll.y = ny;
      this.dirtyPaint = true;
      this.backdropRevision++;
      if (oldX !== nx || oldY !== ny) this.dispatchScrollEvent(this.document?.documentElement ?? null);
      // Los manejadores de scroll pueden alterar estilos o el layout. Calcular
      // sticky después del evento evita conservar offsets basados en cajas ya
      // obsoletas antes del siguiente paint.
      this.computeSticky();
      this.notifyScrollStateChanged(this.document?.documentElement ?? null, oldX, oldY, nx, ny, false, snap.stateChanged);
    }
  }

  /** Actualiza el estado observable por @container scroll-state() tras un scroll programático o de entrada. */
  notifyScrollStateChanged(target: Element | null, oldX: number, oldY: number, newX: number, newY: number, updateSticky = true, forceStateCheck = false) {
    if (!target || oldX === newX && oldY === newY && !forceStateCheck) return;
    const dx = newX - oldX, dy = newY - oldY;
    if (dx !== 0 || dy !== 0) {
      const direction: ScrollDirection = Math.abs(dy) >= Math.abs(dx)
        ? (dy > 0 ? 'bottom' : 'top')
        : (dx > 0 ? 'right' : 'left');
      const isRoot = target === this.document?.documentElement || target === this.document?.body;
      if (isRoot) this.rootLastScrollDirection = direction;
      else (target as any)._lastScrollDirection = direction;
    }
    if (updateSticky) this.computeSticky();
    if (this.hasScrollStateContainerQueries()) {
      const signature = this.containerQuerySignature();
      if (signature !== this.lastScrollStateQuerySignature) this.invalidate('style');
      else this.requestPaint();
    } else this.requestPaint();
  }

  scrollAt(clientX: number, clientY: number, dx: number, dy: number) {
    let remainingX = dx;
    let remainingY = dy;
    let nestedScrollChanged = false;
    const changedScrollStates: Array<{ element: Element; oldX: number; oldY: number; newX: number; newY: number; force: boolean }> = [];
    const chain = this.input?.findScrollableChainAt(clientX, clientY) ?? [];
    for (const scrollable of chain) {
      const s = scrollable.scroll;
      if (!s) continue;
      const maxY = Math.max(0, s.contentH - scrollable.contentH);
      const maxX = Math.max(0, s.contentW - scrollable.contentW);
      const oldY = s.y, oldX = s.x;
      this.smoothElementScrolls.delete(scrollable.element);
      const wantedY = Math.max(0, Math.min(s.y + remainingY, maxY));
      const wantedX = Math.max(0, Math.min(s.x + remainingX, maxX));
      const snap = this.applyScrollSnap(scrollable, oldX, oldY, wantedX, wantedY, false, true);
      s.y = snap.y;
      s.x = snap.x;
      remainingX -= s.x - oldX;
      remainingY -= s.y - oldY;
      if (snap.blockedX) remainingX = 0;
      if (snap.blockedY) remainingY = 0;
      (scrollable.element as any)._scrollY = s.y;
      (scrollable.element as any)._scrollX = s.x;
      if (oldY !== s.y || oldX !== s.x || snap.stateChanged) {
        nestedScrollChanged = true;
        changedScrollStates.push({ element: scrollable.element, oldX, oldY, newX: s.x, newY: s.y, force: snap.stateChanged });
        if (oldY !== s.y || oldX !== s.x) {
          this.dirtyPaint = true;
          this.backdropRevision++;
          this.dispatchScrollEvent(scrollable.element);
        }
      }
      if (Math.abs(remainingX) > 0.01 && scrollable.style.get('overscroll-behavior-x') !== 'auto') remainingX = 0;
      if (Math.abs(remainingY) > 0.01 && scrollable.style.get('overscroll-behavior-y') !== 'auto') remainingY = 0;
      if (Math.abs(remainingX) <= 0.01 && Math.abs(remainingY) <= 0.01) break;
    }
    if (nestedScrollChanged) {
      this.computeSticky();
      for (const changed of changedScrollStates) {
        this.notifyScrollStateChanged(changed.element, changed.oldX, changed.oldY, changed.newX, changed.newY, false, changed.force);
      }
      if (!this.hasScrollStateContainerQueries()) this.requestPaint();
    }
    if (Math.abs(remainingX) > 0.01 || Math.abs(remainingY) > 0.01) {
      this.setRootScroll(this.rootScroll.x + remainingX, this.rootScroll.y + remainingY, { userInitiated: true });
    }
  }

  scrollElementIntoView(
    el: Element,
    opts: { block?: string; inline?: string; behavior?: 'auto' | 'smooth' | 'instant' } = {},
  ) {
    const target = (el as any)._primaryBox as Box | undefined;
    if (!target) return;
    const ancestors: Element[] = [];
    let withinFixedContext = false;
    let ancestor = el.parentElement;
    while (ancestor) {
      const ancestorBox = (ancestor as any)._primaryBox as Box | undefined;
      if (ancestorBox?.positioned === 'fixed') withinFixedContext = true;
      if (ancestor !== this.document?.body && ancestor !== this.document?.documentElement) {
        if (ancestorBox?.scroll && (ancestorBox.scroll.enabledX || ancestorBox.scroll.enabledY)) ancestors.push(ancestor);
      }
      ancestor = ancestor.parentElement;
    }
    const rootElement = this.document?.documentElement ?? null;
    if (rootElement && !withinFixedContext && target.positioned !== 'fixed') ancestors.push(rootElement);
    const align = (value: string | undefined, fallback: 'start' | 'nearest'): 'start' | 'end' | 'center' | 'nearest' =>
      value === 'start' || value === 'end' || value === 'center' || value === 'nearest' ? value : fallback;
    const blockAlign = align(opts.block, 'start'), inlineAlign = align(opts.inline, 'nearest');
    const behavior = opts.behavior ?? 'auto';
    const targetStyle = target.style;

    for (const scrollerElement of ancestors) {
      const root = scrollerElement === rootElement || scrollerElement === this.document?.body;
      const scroller = root ? this.rootBox : (scrollerElement as any)._primaryBox as Box | undefined;
      if (!scroller) continue;
      const style = scroller.style;
      const portX = root ? 0 : scroller.paddingBoxX;
      const portY = root ? 0 : scroller.paddingBoxY;
      const portW = root ? this.viewport.width : scroller.paddingBoxW;
      const portH = root ? this.viewport.height : scroller.paddingBoxH;
      const currentX = root ? this.rootScroll.x : scroller.scroll?.x ?? 0;
      const currentY = root ? this.rootScroll.y : scroller.scroll?.y ?? 0;
      const maxX = root ? Math.max(0, this.documentWidth - portW)
        : Math.max(0, (scroller.scroll?.contentW ?? scroller.contentW) - scroller.contentW);
      const maxY = root ? Math.max(0, this.documentHeight - portH)
        : Math.max(0, (scroller.scroll?.contentH ?? scroller.contentH) - scroller.contentH);
      const pads = {
        left: this.resolveScrollSnapLength(style, style.get('scroll-padding-left'), 'x', portW),
        right: this.resolveScrollSnapLength(style, style.get('scroll-padding-right'), 'x', portW),
        top: this.resolveScrollSnapLength(style, style.get('scroll-padding-top'), 'y', portH),
        bottom: this.resolveScrollSnapLength(style, style.get('scroll-padding-bottom'), 'y', portH),
      };
      const margins = {
        left: this.resolveScrollSnapLength(targetStyle, targetStyle.get('scroll-margin-left'), 'x', target.width),
        right: this.resolveScrollSnapLength(targetStyle, targetStyle.get('scroll-margin-right'), 'x', target.width),
        top: this.resolveScrollSnapLength(targetStyle, targetStyle.get('scroll-margin-top'), 'y', target.height),
        bottom: this.resolveScrollSnapLength(targetStyle, targetStyle.get('scroll-margin-bottom'), 'y', target.height),
      };
      const computeAxis = (axis: 'x' | 'y', logicalStart: string, value: 'start' | 'end' | 'center' | 'nearest', current: number,
        portStart: number, portSize: number, max: number): number => {
        const lowSide = axis === 'x' ? 'left' : 'top';
        const highSide = axis === 'x' ? 'right' : 'bottom';
        const startSide = physicalScrollSides(logicalStart, style)[0];
        if (startSide !== lowSide && startSide !== highSide) return current;
        const endSide = startSide === lowSide ? highSide : lowSide;
        const itemStart = axis === 'x' ? target.x : target.y;
        const itemSize = axis === 'x' ? target.width : target.height;
        const paddingStart = pads[startSide as keyof typeof pads];
        const paddingEnd = pads[endSide as keyof typeof pads];
        const marginStart = margins[startSide as keyof typeof margins];
        const marginEnd = margins[endSide as keyof typeof margins];
        const portStartEdge = startSide === lowSide ? portStart + paddingStart : portStart + portSize - paddingStart;
        const portEndEdge = endSide === lowSide ? portStart + paddingEnd : portStart + portSize - paddingEnd;
        const itemStartEdge = startSide === lowSide ? itemStart - marginStart : itemStart + itemSize + marginStart;
        const itemEndEdge = endSide === lowSide ? itemStart - marginEnd : itemStart + itemSize + marginEnd;
        const startOffset = itemStartEdge - portStartEdge;
        const endOffset = itemEndEdge - portEndEdge;
        let wanted = current;
        if (value === 'start') wanted = startOffset;
        else if (value === 'end') wanted = endOffset;
        else if (value === 'center') {
          const areaStart = itemStart - margins[lowSide as keyof typeof margins];
          const areaEnd = itemStart + itemSize + margins[highSide as keyof typeof margins];
          const snapStart = portStart + pads[lowSide as keyof typeof pads];
          const snapEnd = portStart + portSize - pads[highSide as keyof typeof pads];
          wanted = (areaStart + areaEnd - snapStart - snapEnd) / 2;
        } else {
          const visibleStart = itemStart - current;
          const visibleEnd = visibleStart + itemSize;
          const snapStart = portStart + pads[lowSide as keyof typeof pads];
          const snapEnd = portStart + portSize - pads[highSide as keyof typeof pads];
          if (visibleStart < snapStart && visibleEnd > snapEnd) {
            wanted = Math.abs(startOffset - current) <= Math.abs(endOffset - current) ? startOffset : endOffset;
          } else if (visibleStart < snapStart) wanted = startOffset;
          else if (visibleEnd > snapEnd) wanted = endOffset;
        }
        return Math.max(0, Math.min(wanted, max));
      };
      const blockSide = physicalScrollSides('block-start', style)[0];
      const inlineSide = physicalScrollSides('inline-start', style)[0];
      const blockAxis: 'x' | 'y' = blockSide === 'left' || blockSide === 'right' ? 'x' : 'y';
      const inlineAxis: 'x' | 'y' = inlineSide === 'left' || inlineSide === 'right' ? 'x' : 'y';
      const x = scroller.scroll?.enabledX || root
        ? computeAxis('x', blockAxis === 'x' ? 'block-start' : 'inline-start', blockAxis === 'x' ? blockAlign : inlineAlign,
          currentX, portX, portW, maxX)
        : currentX;
      const y = scroller.scroll?.enabledY || root
        ? computeAxis('y', blockAxis === 'y' ? 'block-start' : 'inline-start', blockAxis === 'y' ? blockAlign : inlineAlign,
          currentY, portY, portH, maxY)
        : currentY;
      if (root) this.setRootScroll(x, y, { behavior });
      else this.setElementScroll(scrollerElement, x, y, { behavior });
    }
  }

  dispatchScrollEvent(node: DomNode | null) {
    if (!node) return;
    const ev = new EngineEvent('scroll', { bubbles: true, cancelable: false });
    dispatchEvent(node, ev);
    this.scriptRuntime?.fireWindowEvent(ev);
    this.luaRuntime?.dispatchWindowEvent(ev);
  }

  // -----------------------------------------------------------------------
  // Foco
  // -----------------------------------------------------------------------
  requestFocus(el: Element | null) {
    if (this.focusedElement === el) return;
    const old = this.focusedElement;
    if (old) {
      old._state.focus = false;
      const blurEv = new EngineEvent('blur', { bubbles: false });
      dispatchEvent(old, blurEv);
      const focusOutEv = new EngineEvent('focusout', { bubbles: true });
      dispatchEvent(old, focusOutEv);
    }
    this.focusedElement = el;
    if (el) {
      el._state.focus = true;
      (el._state as any).focusVisible = true;
      const focusEv = new EngineEvent('focus', { bubbles: false });
      dispatchEvent(el, focusEv);
      const focusInEv = new EngineEvent('focusin', { bubbles: true });
      dispatchEvent(el, focusInEv);
    }
    // Foco/desenfoque solo afecta a `:focus`/`:focus-visible`/`:focus-within`.
    // Una recascada completa por cada clic costaba ~220 ms; basta con
    // invalidar los elementos afectados y sus ancestros (:focus-within).
    const markFocusChain = (target: Element | null) => {
      let n: Element | null = target;
      while (n) {
        (n as any)._cascadeDirty = true;
        n._computedStyle = undefined;
        n = n.parentElement;
      }
    };
    if (old) markFocusChain(old);
    if (el) markFocusChain(el);
    this.dirtyStyle = true;
    this.dirtyLayout = true;
    this.ensureLoop();
    this.requestPaint();
  }

  // -----------------------------------------------------------------------
  // Timers / rAF (API para el runtime JS)
  // -----------------------------------------------------------------------
  enqueuePlatformMicrotask(callback: () => void, owner?: object, onDiscard?: () => void): boolean {
    return this.platformMicrotaskQueue.enqueue(callback, { owner, onDiscard });
  }

  cancelPlatformMicrotasks(owner: object): void {
    this.platformMicrotaskQueue.cancelOwner(owner);
  }

  scheduleTimeout(fn: () => void, ms: number): number {
    const id = this.timerSeq++;
    const handle = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.set(id, handle);
    return id;
  }
  scheduleInterval(fn: () => void, ms: number): number {
    const id = this.timerSeq++;
    const handle = setInterval(fn, ms);
    this.timers.set(id, handle);
    return id;
  }
  clearTimer(id: number) {
    const handle = this.timers.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      clearInterval(handle);
      this.timers.delete(id);
    }
  }
  scheduleRaf(fn: (t: number) => void): number {
    const id = this.rafSeq++;
    this.rafCallbacks.set(id, fn);
    try {
      this.ensureLoop();
    } catch (error) {
      this.rafCallbacks.delete(id);
      throw error;
    }
    return id;
  }
  cancelRaf(id: number) {
    this.rafCallbacks.delete(id);
  }

  // -----------------------------------------------------------------------
  // Utilidades
  // -----------------------------------------------------------------------
  setViewport(width: number, height: number) {
    this.viewport.width = Math.max(50, Math.round(width));
    this.viewport.height = Math.max(50, Math.round(height));
    this.styleEngine.ctx.viewport = this.viewport;
    this.layoutEngine.viewport = { ...this.viewport };
    this.invalidate('style');
    if (this.ready) {
      void this.loadApplicableFontFaces().then(() => this.invalidate('layout'));
    }
    this.requestPaint();
    const resizeEv = new EngineEvent('resize', { bubbles: true });
    if (this.document) dispatchEvent(this.document.documentElement ?? this.document, resizeEv);
    this.scriptRuntime?.fireWindowEvent(resizeEv);
    this.luaRuntime?.dispatchWindowEvent(resizeEv);
    this.scriptRuntime?.fireMediaQueryChanges();
    this.luaRuntime?.fireMediaQueryChanges();
  }

  setMediaFeatures(features: Partial<MediaFeatures>) {
    for (const key of Object.keys(features) as Array<keyof MediaFeatures>) this.mediaFeatureOverrides.add(key);
    this.applyMediaFeatures(features);
  }

  /** Set or remove CSS environment values and recascade styles that use env(). */
  setEnvironmentVariables(values: Record<string, string | number | null>) {
    let changed = false;
    for (const [rawName, value] of Object.entries(values)) {
      const name = rawName.trim().replace(/\s+/g, ' ');
      if (!name) continue;
      if (value === null) {
        changed = this.environmentVariables.delete(name) || changed;
        continue;
      }
      const normalized = String(value);
      if (this.environmentVariables.get(name) === normalized) continue;
      this.environmentVariables.set(name, normalized);
      changed = true;
    }
    if (changed) this.invalidate('style');
  }

  private environmentValue(name: string): string | null {
    if (this.environmentVariables.has(name)) return this.environmentVariables.get(name)!;
    if (/^safe-area-(?:max-)?inset-(?:top|right|bottom|left)$/.test(name) ||
        /^keyboard-inset-(?:top|right|bottom|left|width|height)$/.test(name)) return '0px';
    if (name === 'preferred-text-scale') return '1';
    if (/^titlebar-area-(?:x|y|width|height)$/.test(name)) return '0px';
    const segment = /^viewport-segment-(width|height|top|right|bottom|left)\s+(\d+)\s+(\d+)$/.exec(name);
    if (!segment || segment[2] !== '0' || segment[3] !== '0') return null;
    switch (segment[1]) {
      case 'width': return `${this.viewport.width}px`;
      case 'height': return `${this.viewport.height}px`;
      case 'right': return `${this.viewport.width}px`;
      case 'bottom': return `${this.viewport.height}px`;
      default: return '0px';
    }
  }

  private applyMediaFeatures(features: Partial<MediaFeatures>) {
    const next = { ...this.mediaFeatures, ...features };
    if (JSON.stringify(next) === JSON.stringify(this.mediaFeatures)) return;
    this.mediaFeatures = next;
    this.invalidate('style');
    this.scriptRuntime?.fireMediaQueryChanges();
    this.luaRuntime?.fireMediaQueryChanges();
  }

  private listenForHostMediaFeatureChanges() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const queries = [
      '(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)',
      '(prefers-contrast: more)', '(prefers-contrast: less)', '(prefers-contrast: custom)',
      '(forced-colors: active)', '(inverted-colors: inverted)', '(pointer: coarse)',
      '(pointer: fine)', '(any-pointer: coarse)', '(any-pointer: fine)', '(hover: hover)',
      '(any-hover: hover)', '(display-mode: fullscreen)', '(display-mode: standalone)',
      '(display-mode: minimal-ui)', '(update: none)', '(update: slow)',
    ];
    for (const text of queries) {
      try {
        const query = window.matchMedia(text);
        const listener = () => {
          const detected = detectMediaFeatures();
          const updates: Partial<MediaFeatures> = {};
          for (const key of Object.keys(detected) as Array<keyof MediaFeatures>) {
            if (!this.mediaFeatureOverrides.has(key)) (updates as any)[key] = detected[key];
          }
          this.applyMediaFeatures(updates);
        };
        query.addEventListener?.('change', listener);
        if (!query.addEventListener) query.addListener(listener);
        this.hostMediaFeatureListeners.push({ query, listener });
      } catch { /* Unsupported host features retain their defaults. */ }
    }
  }

  private mediaViewport() {
    return { ...this.viewport, devicePixelRatio: this.dpr, ...this.mediaFeatures };
  }

  evaluateMediaQuery(query: string): boolean {
    return evaluateMediaConditionString(query, this.mediaViewport());
  }

  getComputedStyleInfo(el: Element) {
    this.flushLayout();
    const cs = el._computedStyle as ComputedStyle | undefined;
    if (!cs) return null;
    const box = (el as any)._primaryBox as Box | undefined;
    return {
      computed: cs.explicitProps(),
      box: box ? {
        x: box.x, y: box.y, width: box.width, height: box.height,
        margin: [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft],
        padding: [box.paddingTop, box.paddingRight, box.paddingBottom, box.paddingLeft],
        border: [box.borders[0].width, box.borders[1].width, box.borders[2].width, box.borders[3].width],
      } : null,
      rules: (el._usedRules ?? []).map(r => ({
        selectorText: r.rule.selectorText,
        specificity: r.specificity,
        sheetUrl: r.rule.sheetUrl,
        declarations: r.rule.declarations.map((d: any) => ({ prop: d.prop, value: d.value, important: d.important })),
      })),
    };
  }

  serializeDom(): any {
    const walk = (node: DomNode): any => {
      if (node.nodeType === 3) {
        const text = (node as any).data.trim();
        return text ? { type: 'text', text } : null;
      }
      if (node.nodeType !== 1) return null;
      const el = node as Element;
      const children = node.childNodes.map(walk).filter(Boolean);
      return {
        uid: el.uid,
        tag: el.tagName,
        id: el.getAttribute('id') ?? undefined,
        classes: el.classList.value ? el.classList.value.split(' ') : [],
        attrs: [...el._attrs.entries()].filter(([k]) => !['class', 'id'].includes(k)).map(([k, v]) => ({ name: k, value: v })),
        children,
        box: (el as any)._primaryBox ? {
          x: Math.round((el as any)._primaryBox.x), y: Math.round((el as any)._primaryBox.y),
          w: Math.round((el as any)._primaryBox.width), h: Math.round((el as any)._primaryBox.height),
        } : null,
      };
    };
    return walk(this.document?.documentElement ?? null as any);
  }

  destroy() {
    this.cancelPageScriptLoads();
    this.resources.cancelFontLoads();
    this.documentLoadGeneration++;
    this.platformMicrotaskQueue.dispose();
    this.clearDynamicScriptObserver();
    this.running = false;
    this.smoothScroll = null;
    this.smoothElementScrolls.clear();
    this.input?.detach();
    this.scriptRuntime?.dispose();
    this.luaRuntime?.dispose();
    this.scriptRuntime = null;
    this.luaRuntime = null;
    for (const id of [...this.timers.keys()]) this.clearTimer(id);
    this.rafCallbacks.clear();
    for (const { query, listener } of this.hostMediaFeatureListeners) {
      query.removeEventListener?.('change', listener);
      if (!query.removeEventListener) query.removeListener(listener);
    }
    this.hostMediaFeatureListeners = [];
  }
}

void serializeNode;
void INITIAL_VALUES;
