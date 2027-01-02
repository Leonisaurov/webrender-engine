// Cascade / Style Engine — calcula los estilos computados de cada elemento:
// recopila declaraciones (UA + autor + inline), aplica origen/importancia,
// especificidad y orden, expande shorthands, resuelve variables CSS (var()),
// herencia e inicialización. Produce un ComputedStyle con valores listos
// para layout y pintura.

import { Element, Document } from '../dom/nodes';
import {
  createSelectorMatchBudget, chargeSelectorMatchBudget, MAX_DOM_SELECTOR_MATCH_WORK,
  matchForStyle, matchesComplex, SelectorMatchBudgetExceededError, type SelectorMatchBudget,
} from './matcher';
import { BUILTIN_COUNTER_STYLES, isCustomCounterStyleName } from './counter-styles';
import { ImageSetCandidate, parseImageSet } from './image-set';
import { CrossFadeInput, parseBorderImageCrossFade } from './image-functions';
import { tokenizeCss } from './tokenizer';
import { expandBackgroundShorthand } from './background';
import { environmentFunctions } from './environment';
import { acceptsGapRuleValue, expandGapRuleShorthand, gapRuleShorthands, isGapRuleProperty, parseGap, parseGapRuleLonghand, serializeGapRuleList } from './gap-rules';
import { StyleRule, StyleSheet, Declaration, MediaCondition, ContainerCondition, ScopeCondition, PropertyRule, parseMediaCondition } from './parser';
import {
  parseLengthValue, containsContainerQueryUnit, QueryContainerSizes, LengthNode, CalcNode, parseCalcExpression,
  parseColor, resolveUsedColorScheme, normalizeColorScheme, normalizeAppearance, Color, parseTransform, parseTransformProperties, parseTransformProperties4D,
  Matrix2D, Matrix4, parseGradient, GradientImage, IDENTITY,
  resolveLength, resolveCalc, ResolveContext,
  splitWhitespaceTopLevel as splitCssWhitespaceTopLevel, splitTopLevel,
} from './values';

export interface StyleContext {
  viewport: { width: number; height: number };
  rootFontSize: number;
  sheets: StyleSheet[];
  uaSheet: StyleSheet;
  mediaActive: (c: MediaCondition | null) => boolean;
  containerActive: (c: ContainerCondition | null, el: Element) => boolean;
  queryContainerSizes?: (el: Element) => QueryContainerSizes;
  environmentValue?: (name: string) => string | null;
  colorSchemeDark?: boolean;
  /** Shared selector work cap while the Engine performs a full recascade. */
  selectorMatchBudget?: SelectorMatchBudget;
}

type IndexedStyleCandidate = { rule: StyleRule; sel: number; origin: 'ua' | 'author' };
interface OrdinalStyleCandidate { ordinal: number; entry: IndexedStyleCandidate }
interface GenericDataAttributeIndex {
  fallback: OrdinalStyleCandidate[];
  byName: Map<string, Map<string, OrdinalStyleCandidate[]>>;
}

interface CollectedDecl {
  prop: string;
  value: string;
  important: boolean;
  origin: 'ua' | 'presentational' | 'author' | 'inline';
  specificity: [number, number, number];
  order: number;       // orden de aparición
  inlineOrder: number;
  layerIndex: number | null;
  scopeProximity?: number;
  sheetUrl?: string | null;
  inspectorDeclaration?: Declaration;
}

export type InspectorDeclarationStatus =
  'winning' | 'overridden' | 'partial' | 'inherited' | 'initial' | 'rollback' | 'invalid' | 'unknown';

interface InspectorEntry {
  declaration: CollectedDecl;
  targets: Set<string>;
  won: Set<string>;
  rollback: boolean;
  invalid: boolean;
  inherited: Set<string>;
  initial: Set<string>;
}

/** Optional trace of the exact production cascade decisions for one inspected
 * element. It never guesses from value equality or selector specificity. */
export class InspectorCascadeTrace {
  private entries = new Map<CollectedDecl, InspectorEntry>();
  candidate(declaration: CollectedDecl, targets = [declaration.prop]) {
    this.entries.set(declaration, {declaration, targets:new Set(targets), won:new Set(), rollback:false,
      invalid:targets.length === 0, inherited:new Set(), initial:new Set()});
  }
  invalid(declaration: CollectedDecl) {
    this.candidate(declaration, []);
  }
  rollback(candidate: CascadeCandidate) {
    const entry = candidate.inspectorSource && this.entries.get(candidate.inspectorSource);
    if (entry) entry.rollback = true;
  }
  winner(candidate: CascadeCandidate, inherited = false, initial = false) {
    const entry = candidate.inspectorSource && this.entries.get(candidate.inspectorSource);
    const property = candidate.inspectorProperty;
    if (entry && property !== undefined) {
      entry.won.add(property);
      if (inherited) entry.inherited.add(property);
      if (initial) entry.initial.add(property);
    }
  }
  status(declaration: Declaration | string, specificity?: readonly number[]): InspectorDeclarationStatus {
    const entries = [...this.entries.values()].filter(entry => typeof declaration === 'string'
      ? entry.declaration.origin === 'inline' && entry.declaration.prop === declaration
      : entry.declaration.inspectorDeclaration === declaration &&
        (!specificity || entry.declaration.specificity.every((value,index) => value === specificity[index])));
    if (!entries.length) return 'unknown';
    const targets = new Set(entries.flatMap(e=>[...e.targets]));
    const wins = new Set(entries.flatMap(e=>[...e.won]));
    const inherited = new Set(entries.flatMap(e=>[...e.inherited]));
    const initial = new Set(entries.flatMap(e=>[...e.initial]));
    if (wins.size) {
      if (wins.size < targets.size) return 'partial';
      if ([...wins].every(property=>inherited.has(property))) return 'inherited';
      if ([...wins].every(property=>initial.has(property))) return 'initial';
      return 'winning';
    }
    if (entries.some(e=>e.rollback)) return 'rollback';
    if (targets.size) return 'overridden';
    return entries.every(e=>e.invalid) ? 'invalid' : 'unknown';
  }
}

// ---------------------------------------------------------------------------
// Valores iniciales (CSS defaults)
// ---------------------------------------------------------------------------
export const INITIAL_VALUES: Record<string, string> = {
  'display': 'inline', 'position': 'static', 'box-sizing': 'content-box',
  'top': 'auto', 'right': 'auto', 'bottom': 'auto', 'left': 'auto',
  'width': 'auto', 'height': 'auto', 'min-width': 'auto', 'max-width': 'none',
  'min-height': 'auto', 'max-height': 'none',
  'inline-size': 'auto', 'block-size': 'auto',
  'min-inline-size': 'auto', 'max-inline-size': 'none',
  'min-block-size': 'auto', 'max-block-size': 'none',
  'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '0px', 'margin-left': '0px',
  'margin-block-start': '0px', 'margin-block-end': '0px',
  'margin-inline-start': '0px', 'margin-inline-end': '0px',
  'padding-top': '0px', 'padding-right': '0px', 'padding-bottom': '0px', 'padding-left': '0px',
  'padding-block-start': '0px', 'padding-block-end': '0px',
  'padding-inline-start': '0px', 'padding-inline-end': '0px',
  'inset-block-start': 'auto', 'inset-block-end': 'auto',
  'inset-inline-start': 'auto', 'inset-inline-end': 'auto',
  'border-top-width': '0px', 'border-right-width': '0px', 'border-bottom-width': '0px', 'border-left-width': '0px',
  'border-block-start-width': '0px', 'border-block-end-width': '0px',
  'border-inline-start-width': '0px', 'border-inline-end-width': '0px',
  'border-top-style': 'none', 'border-right-style': 'none', 'border-bottom-style': 'none', 'border-left-style': 'none',
  'border-block-start-style': 'none', 'border-block-end-style': 'none',
  'border-inline-start-style': 'none', 'border-inline-end-style': 'none',
  'border-top-color': 'currentColor', 'border-right-color': 'currentColor',
  'border-bottom-color': 'currentColor', 'border-left-color': 'currentColor',
  'border-block-start-color': 'currentColor', 'border-block-end-color': 'currentColor',
  'border-inline-start-color': 'currentColor', 'border-inline-end-color': 'currentColor',
  'border-start-start-radius': '0px', 'border-start-end-radius': '0px',
  'border-end-start-radius': '0px', 'border-end-end-radius': '0px',
  'border-top-left-radius': '0px', 'border-top-right-radius': '0px',
  'border-bottom-right-radius': '0px', 'border-bottom-left-radius': '0px',
  'border-image-source': 'none', 'border-image-slice': '100%', 'border-image-width': '1',
  'border-image-outset': '0', 'border-image-repeat': 'stretch',
  'color': '#000000', 'color-scheme': 'normal', 'background-color': 'rgba(0, 0, 0, 0)',
  'fill': 'black', 'fill-opacity': '1', 'fill-rule': 'nonzero',
  'stroke': 'none', 'stroke-opacity': '1', 'stroke-width': '1px',
  'stop-color': 'black', 'stop-opacity': '1',
  'flood-color': 'black', 'flood-opacity': '1', 'lighting-color': 'white',
  'color-interpolation-filters': 'linearRGB',
  'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '4',
  'stroke-dasharray': 'none', 'stroke-dashoffset': '0px', 'clip-rule': 'nonzero',
  'paint-order': 'normal', 'marker-start': 'none', 'marker-mid': 'none', 'marker-end': 'none', 'vector-effect': 'none',
  'background-image': 'none', 'background-repeat': 'repeat', 'background-position': '0% 0%',
  'background-size': 'auto', 'background-clip': 'border-box', 'background-origin': 'padding-box',
  'background-attachment': 'scroll', 'background-blend-mode': 'normal',
  'mix-blend-mode': 'normal', 'isolation': 'auto',
  'mask-image': 'none', 'mask-mode': 'match-source', 'mask-position': '0% 0%',
  'mask-size': 'auto', 'mask-repeat': 'repeat', 'mask-composite': 'add',
  'mask-type': 'luminance',
  'image-rendering': 'auto',
  'font-family': 'Times New Roman, Times, serif', 'font-size': '16px', 'font-weight': '400',
  'font-style': 'normal', 'font-stretch': 'normal', 'font-kerning': 'auto',
  'font-variant-caps': 'normal', 'font-variant-numeric': 'normal', 'text-rendering': 'auto',
  'line-height': 'normal', 'letter-spacing': 'normal', 'word-spacing': 'normal', 'word-wrap': 'normal',
  'text-align': 'start', 'text-justify': 'auto', 'text-transform': 'none', 'text-decoration-line': 'none',
  'text-wrap-mode': 'wrap', 'text-wrap-style': 'auto',
  'text-decoration-color': 'currentColor', 'text-decoration-style': 'solid',
  'text-decoration-thickness': 'auto', 'text-decoration-skip-ink': 'auto', 'text-underline-offset': 'auto',
  'white-space': 'normal', 'white-space-collapse': 'collapse', 'white-space-trim': 'none', 'word-break': 'normal', 'overflow-wrap': 'normal',
  'line-break': 'auto', 'text-indent': '0px', 'vertical-align': 'baseline',
  'z-index': 'auto', 'opacity': '1', 'transform': 'none', 'transform-origin': '50% 50%', 'transform-box': 'view-box',
  'perspective': 'none', 'perspective-origin': '50% 50%',
  'transform-style': 'flat', 'backface-visibility': 'visible',
  'translate': 'none', 'rotate': 'none', 'scale': 'none',
  'overflow-x': 'visible', 'overflow-y': 'visible',
  'overflow-anchor': 'auto',
  'scroll-behavior': 'auto',
  'overscroll-behavior-x': 'auto', 'overscroll-behavior-y': 'auto',
  'scroll-snap-type': 'none', 'scroll-snap-align': 'none', 'scroll-snap-stop': 'normal',
  'scroll-padding-top': 'auto', 'scroll-padding-right': 'auto', 'scroll-padding-bottom': 'auto', 'scroll-padding-left': 'auto',
  'scroll-padding-block-start': 'auto', 'scroll-padding-block-end': 'auto',
  'scroll-padding-inline-start': 'auto', 'scroll-padding-inline-end': 'auto',
  'scroll-margin-top': '0px', 'scroll-margin-right': '0px', 'scroll-margin-bottom': '0px', 'scroll-margin-left': '0px',
  'scroll-margin-block-start': '0px', 'scroll-margin-block-end': '0px',
  'scroll-margin-inline-start': '0px', 'scroll-margin-inline-end': '0px',
  'scrollbar-width': 'auto', 'scrollbar-color': 'auto',
  'overflow-clip-margin': '0px',
  'justify-content': 'normal', 'align-items': 'normal', 'align-self': 'auto',
  'align-content': 'normal', 'flex-direction': 'row', 'flex-wrap': 'nowrap',
  'flex-grow': '0', 'flex-shrink': '1', 'flex-basis': 'auto', 'order': '0',
  'row-gap': 'normal', 'column-gap': 'normal',
  'column-count': 'auto', 'column-width': 'auto', 'column-height': 'auto', 'column-wrap': 'auto', 'column-rule-color': 'currentColor',
  'column-rule-style': 'none', 'column-rule-width': '3px', 'column-span': 'none',
  'row-rule-color': 'currentColor', 'row-rule-style': 'none', 'row-rule-width': '3px',
  'column-rule-break': 'normal', 'row-rule-break': 'normal',
  'column-rule-visibility-items': 'normal', 'row-rule-visibility-items': 'normal',
  'rule-overlap': 'row-over-column',
  'column-fill': 'balance', 'orphans': '2', 'widows': '2',
  'break-before': 'auto', 'break-after': 'auto', 'break-inside': 'auto',
  'grid-template-columns': 'none', 'grid-template-rows': 'none', 'grid-template-areas': 'none',
  'grid-auto-rows': 'auto', 'grid-auto-columns': 'auto',
  'grid-auto-flow': 'row', 'grid-row-start': 'auto', 'grid-row-end': 'auto',
  'grid-column-start': 'auto', 'grid-column-end': 'auto',
  'justify-items': 'legacy', 'justify-self': 'auto',
  'object-fit': 'fill', 'object-position': '50% 50%',
  'accent-color': 'auto', 'appearance': 'none',
  'visibility': 'visible', 'pointer-events': 'auto', 'cursor': 'auto',
  'content': 'normal', 'list-style-type': 'disc', 'list-style-position': 'outside', 'list-style-image': 'none',
  'quotes': 'auto',
  'counter-reset': 'none', 'counter-increment': 'none', 'counter-set': 'none',
  'border-collapse': 'separate', 'border-spacing': '2px', 'empty-cells': 'show', 'caption-side': 'top',
  'box-shadow': 'none', 'text-shadow': 'none',
  'transition-property': 'all', 'transition-duration': '0s', 'transition-timing-function': 'ease', 'transition-delay': '0s',
  'transition-behavior': 'normal',
  'animation-name': 'none', 'animation-duration': '0s', 'animation-timing-function': 'ease',
  'animation-delay': '0s', 'animation-iteration-count': '1', 'animation-direction': 'normal',
  'animation-fill-mode': 'none', 'animation-play-state': 'running',
  'outline-style': 'none', 'outline-width': 'medium', 'outline-color': 'invert', 'outline-offset': '0px',
  'resize': 'none', 'user-select': 'auto', 'direction': 'ltr',
  'writing-mode': 'horizontal-tb', 'text-orientation': 'mixed',
  'float': 'none', 'clear': 'none', 'table-layout': 'auto',
  'text-overflow': 'clip', 'text-align-last': 'auto',
  'aspect-ratio': 'auto', 'gap': 'normal',
  'container-name': 'none', 'container-type': 'normal',
  'contain': 'none', 'content-visibility': 'visible',
  'shape-outside': 'none', 'shape-margin': '0px', 'shape-image-threshold': '0',
  'filter': 'none',
  'backdrop-filter': 'none', 'clip-path': 'none',
  'contain-intrinsic-width': 'none', 'contain-intrinsic-height': 'none',
  'contain-intrinsic-inline-size': 'none', 'contain-intrinsic-block-size': 'none',
};

const INHERITED = new Set([
  'color', 'color-scheme', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width',
  'flood-color', 'flood-opacity', 'lighting-color', 'color-interpolation-filters',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
  'clip-rule',
  'paint-order', 'marker-start', 'marker-mid', 'marker-end',
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-kerning',
  'font-variant-caps', 'font-variant-numeric', 'text-rendering', 'line-height',
  'letter-spacing', 'word-spacing', 'text-align', 'text-align-last', 'text-justify', 'text-transform', 'text-indent',
  'white-space', 'white-space-collapse', 'word-break', 'overflow-wrap', 'word-wrap', 'line-break', 'quotes',
  'text-wrap-mode', 'text-wrap-style',
  'visibility', 'pointer-events', 'list-style-type', 'list-style-position', 'list-style-image',
  'cursor', 'direction', 'border-collapse', 'border-spacing', 'empty-cells', 'caption-side',
  'user-select', 'text-decoration-skip-ink', 'accent-color',
  'writing-mode', 'text-orientation',
  'image-rendering',
]);

// ---------------------------------------------------------------------------
// Expansión de shorthands
// ---------------------------------------------------------------------------
const BOX_SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Expande un shorthand a longhands. Devuelve pares [prop, value]. */
export function expandShorthand(prop: string, value: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const s = value.trim();
  if (gapRuleShorthands.has(prop)) return expandGapRuleShorthand(prop, s) ?? expandGapRuleShorthand(prop, 'initial')!;
  const logicalBorder = SHORTHANDS.has(prop)
    ? prop.match(/^border-(block|inline)(?:-(start|end))?(?:-(width|style|color))?$/)
    : null;
  if (logicalBorder) {
    const [, axis, edge, kind] = logicalBorder;
    const edges = edge ? [edge] : ['start', 'end'];
    if (kind) {
      const values = splitWhitespaceTopLevel(s);
      if (values.length >= 1 && values.length <= 2) {
        edges.forEach((logicalEdge, index) => out.push([
          `border-${axis}-${logicalEdge}-${kind}`, values[index] ?? values[0],
        ]));
      }
      return out;
    }
    let width = 'medium', style = 'none', color = 'currentColor';
    for (const token of splitWhitespaceTopLevel(s)) {
      if (/^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(token)) style = token;
      else if (/^(thin|medium|thick)$/i.test(token) || parseLengthValue(token)) width = token;
      else color = token;
    }
    for (const logicalEdge of edges) {
      out.push([`border-${axis}-${logicalEdge}-width`, width]);
      out.push([`border-${axis}-${logicalEdge}-style`, style]);
      out.push([`border-${axis}-${logicalEdge}-color`, color]);
    }
    return out;
  }
  switch (prop) {
    case 'text-align': {
      const normalized = s.toLowerCase();
      if (normalized === 'justify-all') out.push(['text-align', 'justify-all'], ['text-align-last', 'justify']);
      else if (normalized === 'match-parent') out.push(['text-align', 'match-parent']);
      else out.push(['text-align', value], ['text-align-last', 'auto']);
      break;
    }
    case 'white-space': {
      const normalized = s.toLowerCase();
      const legacy: Record<string, [string, string]> = {
        normal: ['collapse', 'wrap'], nowrap: ['collapse', 'nowrap'],
        pre: ['preserve', 'nowrap'], 'pre-wrap': ['preserve', 'wrap'],
        'pre-line': ['preserve-breaks', 'wrap'], 'break-spaces': ['break-spaces', 'wrap'],
      };
      let collapse: string | null = null;
      let mode: string | null = null;
      let trim: string[] = [];
      const legacyValue = legacy[normalized];
      if (legacyValue) [collapse, mode] = legacyValue;
      else {
        for (const token of splitWhitespaceTopLevel(normalized)) {
          if (/^(collapse|discard|preserve|preserve-breaks|preserve-spaces|break-spaces)$/.test(token)) {
            if (collapse !== null) return out;
            collapse = token;
          } else if (/^(wrap|nowrap)$/.test(token)) {
            if (mode !== null) return out;
            mode = token;
          } else if (token === 'none') {
            if (trim.length) return out;
            trim = ['none'];
          } else if (/^(discard-before|discard-after|discard-inner)$/.test(token)) {
            if (trim.includes('none') || trim.includes(token)) return out;
            trim.push(token);
          } else return out;
        }
        collapse ??= 'collapse';
        mode ??= 'wrap';
      }
      const computedWhiteSpace = collapse === 'collapse' ? (mode === 'nowrap' ? 'nowrap' : 'normal')
        : collapse === 'preserve' ? (mode === 'nowrap' ? 'pre' : 'pre-wrap')
        : collapse === 'preserve-breaks' ? (mode === 'nowrap' ? 'preserve-breaks nowrap' : 'pre-line')
        : collapse === 'discard' ? (mode === 'nowrap' ? 'discard nowrap' : 'discard')
        : collapse === 'preserve-spaces' ? (mode === 'nowrap' ? 'preserve-spaces nowrap' : 'preserve-spaces')
        : (mode === 'nowrap' ? 'break-spaces nowrap' : 'break-spaces');
      const trimValue = trim.length && !trim.includes('none')
        ? ['discard-before', 'discard-after', 'discard-inner'].filter(token => trim.includes(token)).join(' ')
        : 'none';
      out.push(['white-space', computedWhiteSpace], ['white-space-collapse', collapse], ['text-wrap-mode', mode], ['white-space-trim', trimValue]);
      break;
    }
    case 'marker': {
      out.push(['marker-start', s], ['marker-mid', s], ['marker-end', s]);
      break;
    }
    case 'text-wrap': {
      const tokens = splitWhitespaceTopLevel(s.toLowerCase());
      let mode = 'wrap', style = 'auto';
      for (const token of tokens) {
        if (token === 'wrap' || token === 'nowrap') mode = token;
        else if (token === 'auto' || token === 'balance' || token === 'stable' || token === 'pretty' || token === 'avoid-short-last-line') style = token;
      }
      out.push(['text-wrap-mode', mode], ['text-wrap-style', style]);
      break;
    }
    case 'margin': {
      const parts = expandBoxValues(s);
      BOX_SIDES.forEach((side, i) => out.push([`margin-${side}`, parts[i]]));
      break;
    }
    case 'padding': {
      const parts = expandBoxValues(s);
      BOX_SIDES.forEach((side, i) => out.push([`padding-${side}`, parts[i]]));
      break;
    }
    case 'inset': {
      const parts = expandBoxValues(s);
      BOX_SIDES.forEach((side, i) => out.push([side, parts[i]]));
      break;
    }
    case 'border': {
      let width = 'medium', style = 'none', color = 'currentColor';
      const toks = splitWhitespaceTopLevel(s);
      for (const t of toks) {
        if (/^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(t)) style = t;
        else if (/^(thin|medium|thick)$/i.test(t) || /^(?:0|(?:\d+(?:\.\d*)?|\.\d+)(?:px|em|rem))$/i.test(t)) width = t;
        else if (/^#|^rgb|^hsl/i.test(t) || /^[a-z]+$/i.test(t)) color = t;
      }
      for (const side of BOX_SIDES) {
        out.push([`border-${side}-width`, width]);
        out.push([`border-${side}-style`, style]);
        out.push([`border-${side}-color`, color]);
      }
      break;
    }
    case 'border-width': case 'border-style': case 'border-color': {
      const kind = prop.split('-')[1];
      const parts = expandBoxValues(s);
      BOX_SIDES.forEach((side, i) => out.push([`border-${side}-${kind}`, parts[i]]));
      break;
    }
    case 'border-top': case 'border-right': case 'border-bottom': case 'border-left': {
      const side = prop.split('-')[1];
      const toks = splitWhitespaceTopLevel(s);
      let width = 'medium', style = 'none', color = 'currentColor';
      for (const t of toks) {
        if (/^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(t)) style = t;
        else if (/^(thin|medium|thick)$/i.test(t) || /^(?:0|(?:\d+(?:\.\d*)?|\.\d+)(?:px|em|rem))$/i.test(t)) width = t;
        else color = t;
      }
      out.push([`border-${side}-width`, width]);
      out.push([`border-${side}-style`, style]);
      out.push([`border-${side}-color`, color]);
      break;
    }
    case 'border-radius': {
      const parts = splitTopLevel(s, '/');
      const horizontal = expandBoxValues(parts[0] ?? '0px');
      const vertical = parts[1] ? expandBoxValues(parts[1]) : horizontal;
      const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
      corners.forEach((c, i) => {
        const value = horizontal[i] === vertical[i] ? horizontal[i] : `${horizontal[i]} ${vertical[i]}`;
        out.push([`border-${c}-radius`, value]);
      });
      break;
    }
    case 'border-image': {
      let source = 'none', slice = '100%', width = '1', outset = '0', repeat = 'stretch';
      const sections = splitTopLevel(s, '/');
      const modes = new Set(['stretch', 'repeat', 'round', 'space']);
      const isImageSource = (token: string) => /^(?:none|url\(|image\(|(?:-webkit-)?image-set\(|(?:-webkit-)?cross-fade\(|(?:repeating-)?(?:linear|radial|conic)-gradient\()/i.test(token);
      const collectFirst = splitCssWhitespaceTopLevel(sections[0] ?? '');
      const firstRepeat: string[] = [];
      const firstSlice: string[] = [];
      for (const token of collectFirst) {
        if (isImageSource(token)) source = token;
        else if (modes.has(token.toLowerCase())) firstRepeat.push(token);
        else firstSlice.push(token);
      }
      if (firstSlice.length) slice = firstSlice.join(' ');
      const widthTokens = splitCssWhitespaceTopLevel(sections[1] ?? '').filter(token => !modes.has(token.toLowerCase()));
      const outsetTokens = splitCssWhitespaceTopLevel(sections[2] ?? '').filter(token => !modes.has(token.toLowerCase()));
      if (widthTokens.length) width = widthTokens.join(' ');
      if (outsetTokens.length) outset = outsetTokens.join(' ');
      const repeatTokens = [...firstRepeat,
        ...splitCssWhitespaceTopLevel(sections[1] ?? '').filter(token => modes.has(token.toLowerCase())),
        ...splitCssWhitespaceTopLevel(sections[2] ?? '').filter(token => modes.has(token.toLowerCase()))];
      if (repeatTokens.length) repeat = repeatTokens.join(' ');
      out.push(['border-image-source', source], ['border-image-slice', slice], ['border-image-width', width],
        ['border-image-outset', outset], ['border-image-repeat', repeat]);
      break;
    }
    case 'overflow': {
      const parts = s.split(/\s+/);
      out.push(['overflow-x', parts[0]]);
      out.push(['overflow-y', parts[1] ?? parts[0]]);
      break;
    }
    case 'overscroll-behavior': {
      const parts = splitWhitespaceTopLevel(s);
      out.push(['overscroll-behavior-x', parts[0] ?? 'auto']);
      out.push(['overscroll-behavior-y', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'scroll-padding': case 'scroll-margin': {
      const sides = expandBoxValues(s);
      for (const [index, side] of ['top', 'right', 'bottom', 'left'].entries()) out.push([`${prop}-${side}`, sides[index]]);
      break;
    }
    case 'scroll-padding-block': case 'scroll-padding-inline':
    case 'scroll-margin-block': case 'scroll-margin-inline': {
      const parts = splitWhitespaceTopLevel(s);
      const separator = prop.lastIndexOf('-');
      const family = prop.slice(0, separator), axis = prop.slice(separator + 1);
      const initial = family === 'scroll-padding' ? 'auto' : '0px';
      out.push([`${family}-${axis}-start`, parts[0] ?? initial]);
      out.push([`${family}-${axis}-end`, parts[1] ?? parts[0] ?? initial]);
      break;
    }
    case 'gap': {
      const parts = parseGap(s) ?? ['normal'];
      out.push(['row-gap', parts[0]]);
      out.push(['column-gap', parts[1] ?? parts[0]]);
      break;
    }
    case 'columns': {
      const tokens = splitWhitespaceTopLevel(s);
      let count = 'auto', width = 'auto';
      if (tokens.length === 1 && tokens[0] === 'auto') {
        // The single `auto` resets both parts of the shorthand.
      } else {
        for (const token of tokens) {
          if (token === 'auto') {
            if (count !== 'auto' && width === 'auto') width = 'auto';
            else if (width !== 'auto' && count === 'auto') count = 'auto';
          } else if (/^\d+$/.test(token)) count = token;
          else width = token;
        }
      }
      out.push(['column-count', count], ['column-width', width]);
      break;
    }
    case 'flex': {
      // flex: none | [ <grow> <shrink>? <basis>? ]
      if (s === 'none') {
        out.push(['flex-grow', '0'], ['flex-shrink', '0'], ['flex-basis', 'auto']);
      } else if (s === 'auto') {
        out.push(['flex-grow', '1'], ['flex-shrink', '1'], ['flex-basis', 'auto']);
      } else if (/^[\d.]+$/.test(s)) {
        out.push(['flex-grow', s], ['flex-shrink', '1'], ['flex-basis', '0px']);
      } else {
        const toks = s.split(/\s+/);
        let grow = '0', shrink = '1', basis = 'auto';
        let idx = 0;
        if (/^[\d.]+$/.test(toks[idx] ?? '')) { grow = toks[idx]; idx++; }
        if (/^[\d.]+$/.test(toks[idx] ?? '')) { shrink = toks[idx]; idx++; }
        if (idx < toks.length) basis = toks.slice(idx).join(' ');
        out.push(['flex-grow', grow], ['flex-shrink', shrink], ['flex-basis', basis]);
      }
      break;
    }
    case 'flex-flow': {
      const toks = s.split(/\s+/);
      for (const t of toks) {
        if (/^(row|column|row-reverse|column-reverse)$/.test(t)) out.push(['flex-direction', t]);
        if (/^(nowrap|wrap|wrap-reverse)$/.test(t)) out.push(['flex-wrap', t]);
      }
      break;
    }
    case 'place-items': {
      const parts = s.split(/\s+/);
      out.push(['align-items', parts[0]]);
      out.push(['justify-items', parts[1] ?? parts[0]]);
      break;
    }
    case 'place-content': {
      const parts = s.split(/\s+/);
      out.push(['align-content', parts[0]]);
      out.push(['justify-content', parts[1] ?? parts[0]]);
      break;
    }
    case 'place-self': {
      const parts = s.split(/\s+/);
      out.push(['align-self', parts[0]]);
      out.push(['justify-self', parts[1] ?? parts[0]]);
      break;
    }
    case 'text-decoration': {
      const toks = splitCssWhitespaceTopLevel(s);
      const lines: string[] = [];
      let color = 'currentColor', styleT = 'solid', thickness = 'auto';
      for (const t of toks) {
        if (/^(none|underline|overline|line-through)$/.test(t)) {
          if (t === 'none') lines.splice(0, lines.length, 'none');
          else if (!lines.includes('none') && !lines.includes(t)) lines.push(t);
        } else if (/^(solid|double|dotted|dashed|wavy)$/.test(t)) styleT = t;
        else if (/^(auto|from-font)$/.test(t) || parseLengthValue(t)?.type === 'length' || parseLengthValue(t)?.type === 'percent' || parseLengthValue(t)?.type === 'calc') thickness = t;
        else color = t;
      }
      out.push(['text-decoration-line', lines.filter(line => line !== 'none').join(' ') || 'none']);
      out.push(['text-decoration-color', color]);
      out.push(['text-decoration-style', styleT]);
      out.push(['text-decoration-thickness', thickness]);
      break;
    }
    case 'font': {
      // font: [style]? [weight]? size[/line-height] family
      const tokens = s.split(/\s+/);
      let fontStyle = 'normal', fontWeight = '400', size = '', lineHeight = 'normal';
      let fontStretch = 'normal';
      let famIdx = 0;
      if (/^(italic|oblique)$/.test(tokens[0])) { fontStyle = tokens[0]; famIdx = 1; }
      else if (/^normal$/.test(tokens[0])) { famIdx = 1; }
      if (tokens[famIdx] && /^(ultra-condensed|extra-condensed|condensed|semi-condensed|normal|semi-expanded|expanded|extra-expanded|ultra-expanded|(?:\d+(?:\.\d+)?|\.\d+)%$)/i.test(tokens[famIdx])) {
        fontStretch = tokens[famIdx++];
      }
      if (tokens[famIdx] && (/^normal$|^bold$|^[1-9]00$|^bolder$|^lighter$/.test(tokens[famIdx]))) {
        fontWeight = tokens[famIdx] === 'bold' ? '700' : tokens[famIdx] === 'normal' ? '400' : tokens[famIdx];
        famIdx++;
      }
      if (fontStretch === 'normal' && tokens[famIdx] && /^(ultra-condensed|extra-condensed|condensed|semi-condensed|semi-expanded|expanded|extra-expanded|ultra-expanded|(?:\d+(?:\.\d+)?|\.\d+)%$)/i.test(tokens[famIdx])) {
        fontStretch = tokens[famIdx++];
      }
      if (tokens[famIdx]) {
        if (tokens[famIdx].includes('/')) {
          const [sz, lh] = tokens[famIdx].split('/');
          size = sz; lineHeight = lh;
        } else {
          size = tokens[famIdx];
        }
        famIdx++;
      }
      const family = tokens.slice(famIdx).join(' ');
      if (size) {
        out.push(['font-style', fontStyle], ['font-weight', fontWeight], ['font-kerning', 'auto'],
          ['font-stretch', fontStretch], ['font-variant-caps', 'normal'],
          ['font-size', size], ['line-height', lineHeight],
          ['font-family', family || 'inherit']);
      }
      break;
    }
    case 'background': {
      return expandBackgroundShorthand(s) ?? [
        ['background-color', 'unset'], ['background-image', 'unset'], ['background-position', 'unset'],
        ['background-size', 'unset'], ['background-repeat', 'unset'], ['background-attachment', 'unset'],
        ['background-origin', 'unset'], ['background-clip', 'unset'],
      ];
    }
    case 'transition': {
      const entries = splitTopLevel(s, ',').map(entry => {
        let property = 'all', duration = '0s', timing = 'ease', delay = '0s', behavior = 'normal', timeCount = 0;
        for (const token of splitWhitespaceTopLevel(entry)) {
          if (isCssTime(token)) {
            if (timeCount++ === 0) duration = token;
            else if (timeCount === 2) delay = token;
          } else if (isTimingFunction(token)) timing = token;
          else if (/^(normal|allow-discrete)$/i.test(token)) behavior = token;
          else property = token;
        }
        return { property, duration, timing, delay, behavior };
      });
      out.push(['transition-property', entries.map(entry => entry.property).join(', ')],
        ['transition-duration', entries.map(entry => entry.duration).join(', ')],
        ['transition-timing-function', entries.map(entry => entry.timing).join(', ')],
        ['transition-delay', entries.map(entry => entry.delay).join(', ')],
        ['transition-behavior', entries.map(entry => entry.behavior).join(', ')]);
      break;
    }
    case 'animation': {
      const entries = splitTopLevel(s, ',').map(entry => {
        let name = 'none', duration = '0s', timing = 'ease', delay = '0s';
        let count = '1', direction = 'normal', fill = 'none', playState = 'running', timeCount = 0;
        for (const token of splitWhitespaceTopLevel(entry)) {
          if (isCssTime(token)) {
            if (timeCount++ === 0) duration = token;
            else if (timeCount === 2) delay = token;
          } else if (isTimingFunction(token)) timing = token;
          else if (/^(?:\d*\.)?\d+$/.test(token) || token === 'infinite') count = token;
          else if (/^(normal|reverse|alternate|alternate-reverse)$/.test(token)) direction = token;
          else if (/^(none|forwards|backwards|both)$/.test(token)) fill = token;
          else if (/^(running|paused)$/.test(token)) playState = token;
          else name = token;
        }
        return { name, duration, timing, delay, count, direction, fill, playState };
      });
      out.push(['animation-name', entries.map(entry => entry.name).join(', ')],
        ['animation-duration', entries.map(entry => entry.duration).join(', ')],
        ['animation-timing-function', entries.map(entry => entry.timing).join(', ')],
        ['animation-delay', entries.map(entry => entry.delay).join(', ')],
        ['animation-iteration-count', entries.map(entry => entry.count).join(', ')],
        ['animation-direction', entries.map(entry => entry.direction).join(', ')],
        ['animation-fill-mode', entries.map(entry => entry.fill).join(', ')],
        ['animation-play-state', entries.map(entry => entry.playState).join(', ')]);
      break;
    }
    case 'outline': {
      const toks = splitCssWhitespaceTopLevel(s);
      let width = 'medium', styleO = 'none', colorO = 'invert';
      for (const t of toks) {
        const length = parseLengthValue(t);
        if (/^(none|solid|dotted|dashed|double|auto|groove|ridge|inset|outset)$/.test(t)) styleO = t;
        else if (/^(thin|medium|thick)$/.test(t) || length &&
          (length.type === 'length' || length.type === 'calc' || length.type === 'number' && length.num === 0)) width = t;
        else colorO = t;
      }
      out.push(['outline-style', styleO], ['outline-width', width], ['outline-color', colorO]);
      break;
    }
    case 'list-style': {
      const toks = splitWhitespaceTopLevel(s);
      let type = 'disc', position = 'outside', image = 'none';
      for (const t of toks) {
        if (/^(inside|outside)$/i.test(t)) position = t.toLowerCase();
        else if (BUILTIN_COUNTER_STYLES.has(t.toLowerCase())) type = t.toLowerCase();
        else if (isCustomCounterStyleName(t)) type = t;
        else if (/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s.test(t)) type = t;
        else if (/^url\([\s\S]*\)$/i.test(t)) image = t;
      }
      out.push(['list-style-type', type], ['list-style-position', position], ['list-style-image', image]);
      break;
    }
    case 'margin-inline': {
      const parts = s.split(/\s+/);
      out.push(['margin-inline-start', parts[0] ?? 'auto']);
      out.push(['margin-inline-end', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'margin-block': {
      const parts = s.split(/\s+/);
      out.push(['margin-block-start', parts[0] ?? 'auto']);
      out.push(['margin-block-end', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'padding-inline': {
      const parts = s.split(/\s+/);
      out.push(['padding-inline-start', parts[0] ?? '0px']);
      out.push(['padding-inline-end', parts[1] ?? parts[0] ?? '0px']);
      break;
    }
    case 'padding-block': {
      const parts = s.split(/\s+/);
      out.push(['padding-block-start', parts[0] ?? '0px']);
      out.push(['padding-block-end', parts[1] ?? parts[0] ?? '0px']);
      break;
    }
    case 'inset-inline': {
      const parts = s.split(/\s+/);
      out.push(['inset-inline-start', parts[0] ?? 'auto']);
      out.push(['inset-inline-end', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'inset-block': {
      const parts = s.split(/\s+/);
      out.push(['inset-block-start', parts[0] ?? 'auto']);
      out.push(['inset-block-end', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'grid-area': {
      // <row-start> / <col-start> / <row-end> / <col-end>
      if (!s.includes('/') && /^[-_a-zA-Z][-_a-zA-Z0-9]*$/.test(s)) {
        out.push(['grid-row-start', s], ['grid-column-start', s], ['grid-row-end', s], ['grid-column-end', s]);
        break;
      }
      const parts = s.split('/').map(p => p.trim());
      out.push(['grid-row-start', parts[0] ?? 'auto']);
      out.push(['grid-column-start', parts[1] ?? 'auto']);
      out.push(['grid-row-end', parts[2] ?? parts[0] ?? 'auto']);
      out.push(['grid-column-end', parts[3] ?? parts[1] ?? 'auto']);
      break;
    }
    case 'grid-template': {
      if (s.toLowerCase() === 'none') {
        out.push(['grid-template-rows', 'none'], ['grid-template-columns', 'none'], ['grid-template-areas', 'none']);
        break;
      }
      const parts = splitTopLevel(s, '/').map(part => part.trim());
      const rowTokens = splitCssWhitespaceTopLevel(parts[0] ?? '');
      const areaRows: string[] = [];
      const rowSizes: string[] = [];
      for (let i = 0; i < rowTokens.length; i++) {
        const token = rowTokens[i];
        if (/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s.test(token)) {
          areaRows.push(token);
          const next = rowTokens[i + 1];
          if (next && !/^(?:"|')/.test(next) && !/^\[.*\]$/s.test(next)) rowSizes.push(rowTokens[++i]);
          else rowSizes.push('auto');
        } else if (/^\[.*\]$/s.test(token) || areaRows.length === 0) {
          rowSizes.push(token);
        }
      }
      if (areaRows.length && rowSizes.length < areaRows.length) {
        while (rowSizes.length < areaRows.length) rowSizes.push('auto');
      }
      out.push(
        ['grid-template-rows', rowSizes.join(' ') || 'none'],
        ['grid-template-columns', parts[1] || 'none'],
        ['grid-template-areas', areaRows.length ? areaRows.join(' ') : 'none'],
      );
      break;
    }
    case 'grid': {
      if (s.toLowerCase() === 'none') {
        out.push(
          ['grid-template-rows', 'none'], ['grid-template-columns', 'none'], ['grid-template-areas', 'none'],
          ['grid-auto-flow', 'row'], ['grid-auto-rows', 'auto'], ['grid-auto-columns', 'auto'],
        );
        break;
      }
      const parts = splitTopLevel(s, '/').map(part => part.trim());
      if (parts.length !== 2 || !parts[0] || !parts[1]) break;
      const leftTokens = splitCssWhitespaceTopLevel(parts[0]);
      const rightTokens = splitCssWhitespaceTopLevel(parts[1]);
      const leftFlow = leftTokens.some(token => token.toLowerCase() === 'auto-flow');
      const rightFlow = rightTokens.some(token => token.toLowerCase() === 'auto-flow');
      if (leftFlow && rightFlow) break;
      if (!leftFlow && !rightFlow) {
        out.push(...expandShorthand('grid-template', s));
        out.push(['grid-auto-flow', 'row'], ['grid-auto-rows', 'auto'], ['grid-auto-columns', 'auto']);
        break;
      }
      const flowTokens = leftFlow ? leftTokens : rightTokens;
      const explicitTokens = leftFlow ? rightTokens : leftTokens;
      const dense = flowTokens.some(token => token.toLowerCase() === 'dense');
      const autoTrack = flowTokens.filter(token => !['auto-flow', 'dense'].includes(token.toLowerCase())).join(' ') || 'auto';
      const explicitTracks = explicitTokens.join(' ');
      if (leftFlow) {
        out.push(['grid-template-rows', 'none'], ['grid-template-columns', explicitTracks], ['grid-template-areas', 'none']);
        out.push(['grid-auto-flow', `row${dense ? ' dense' : ''}`], ['grid-auto-rows', autoTrack], ['grid-auto-columns', 'auto']);
      } else {
        out.push(['grid-template-rows', explicitTracks], ['grid-template-columns', 'none'], ['grid-template-areas', 'none']);
        out.push(['grid-auto-flow', `column${dense ? ' dense' : ''}`], ['grid-auto-rows', 'auto'], ['grid-auto-columns', autoTrack]);
      }
      break;
    }
    case 'grid-row': {
      const parts = s.split('/').map(p => p.trim());
      out.push(['grid-row-start', parts[0] ?? 'auto']);
      out.push(['grid-row-end', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'grid-column': {
      const parts = s.split('/').map(p => p.trim());
      out.push(['grid-column-start', parts[0] ?? 'auto']);
      out.push(['grid-column-end', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'container': {
      const [rawName, rawType] = s.split('/').map(part => part.trim());
      out.push(['container-name', rawName || 'none']);
      out.push(['container-type', rawType || 'normal']);
      break;
    }
    case 'contain-intrinsic-size': {
      const tokens = splitCssWhitespaceTopLevel(s);
      const sizes: string[] = [];
      for (let i = 0; i < tokens.length;) {
        if (tokens[i].toLowerCase() === 'auto' && tokens[i + 1]) {
          sizes.push(`${tokens[i]} ${tokens[i + 1]}`);
          i += 2;
        } else {
          sizes.push(tokens[i++]);
        }
      }
      if (sizes.length === 1 || sizes.length === 2) {
        out.push(['contain-intrinsic-width', sizes[0]], ['contain-intrinsic-height', sizes[1] ?? sizes[0]]);
      }
      break;
    }
    default:
      out.push([prop, value]);
  }
  return out;
}

const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);

/** Expand CSS-wide keywords before parsing shorthand-specific grammar. */
type LogicalFlow = { direction: string; writingMode: string };

function physicalSideForLogical(axis: string, edge: string, flow: LogicalFlow): string {
  const vertical = flow.writingMode !== 'horizontal-tb';
  if (axis === 'block') {
    if (!vertical) return edge === 'start' ? 'top' : 'bottom';
    const rightToLeft = flow.writingMode === 'vertical-rl' || flow.writingMode === 'sideways-rl';
    return rightToLeft ? (edge === 'start' ? 'right' : 'left') : (edge === 'start' ? 'left' : 'right');
  }
  if (!vertical) {
    if (flow.direction === 'rtl') return edge === 'start' ? 'right' : 'left';
    return edge === 'start' ? 'left' : 'right';
  }
  if (flow.writingMode === 'sideways-lr') {
    return edge === 'start' ? 'bottom' : 'top';
  }
  if (flow.direction === 'rtl') return edge === 'start' ? 'bottom' : 'top';
  return edge === 'start' ? 'top' : 'bottom';
}

function physicalPropertyForLogical(prop: string, flow: LogicalFlow): string | null {
  const size = prop.match(/^(?:(min|max)-)?(inline|block)-size$/);
  if (size) {
    const [, limit, axis] = size;
    const inlineIsHorizontal = flow.writingMode === 'horizontal-tb';
    const horizontal = axis === 'inline' ? inlineIsHorizontal : !inlineIsHorizontal;
    return `${limit ? `${limit}-` : ''}${horizontal ? 'width' : 'height'}`;
  }
  let match = prop.match(/^(margin|padding|inset)-(block|inline)-(start|end)$/);
  if (match) {
    const side = physicalSideForLogical(match[2], match[3], flow);
    return match[1] === 'inset' ? side : `${match[1]}-${side}`;
  }
  match = prop.match(/^(scroll-(?:padding|margin))-(block|inline)-(start|end)$/);
  if (match) return `${match[1]}-${physicalSideForLogical(match[2], match[3], flow)}`;
  match = prop.match(/^border-(block|inline)-(start|end)-(width|style|color)$/);
  if (match) return `border-${physicalSideForLogical(match[1], match[2], flow)}-${match[3]}`;
  match = prop.match(/^border-(start|end)-(start|end)-radius$/);
  if (match) {
    const blockSide = physicalSideForLogical('block', match[1], flow);
    const inlineSide = physicalSideForLogical('inline', match[2], flow);
    const vertical = blockSide === 'top' || blockSide === 'bottom' ? blockSide : inlineSide;
    const horizontal = blockSide === 'left' || blockSide === 'right' ? blockSide : inlineSide;
    return `border-${vertical}-${horizontal}-radius`;
  }
  return null;
}

function mapLogicalDeclaration(prop: string, value: string, flow: LogicalFlow): Array<[string, string]> {
  const physical = physicalPropertyForLogical(prop, flow);
  return physical ? [[prop, value], [physical, value]] : [[prop, value]];
}

function expandWideDeclaration(prop: string, value: string, flow: LogicalFlow = { direction: 'ltr', writingMode: 'horizontal-tb' }): Array<[string, string]> {
  const keyword = value.trim().toLowerCase();
  if (!CSS_WIDE_KEYWORDS.has(keyword)) {
    return expandShorthandCached(prop, value).flatMap(([longhand, longhandValue]) =>
      mapLogicalDeclaration(longhand, longhandValue, flow));
  }
  if (!isShorthand(prop)) return mapLogicalDeclaration(prop, keyword, flow);
  if (prop === 'all') {
    return Object.keys(INITIAL_VALUES)
      .filter(longhand => longhand !== 'direction' && longhand !== 'unicode-bidi')
      .flatMap(longhand => mapLogicalDeclaration(longhand, keyword, flow));
  }
  const longhands: Record<string, string[]> = {
    'white-space': ['white-space', 'white-space-collapse', 'text-wrap-mode', 'white-space-trim'],
    'text-wrap': ['text-wrap-mode', 'text-wrap-style'],
    'text-align': ['text-align', 'text-align-last'],
    margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
    padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
    inset: ['top', 'right', 'bottom', 'left'],
    border: BOX_SIDES.flatMap(side => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]),
    'border-width': BOX_SIDES.map(side => `border-${side}-width`),
    'border-style': BOX_SIDES.map(side => `border-${side}-style`),
    'border-color': BOX_SIDES.map(side => `border-${side}-color`),
    'border-top': ['border-top-width', 'border-top-style', 'border-top-color'],
    'border-right': ['border-right-width', 'border-right-style', 'border-right-color'],
    'border-bottom': ['border-bottom-width', 'border-bottom-style', 'border-bottom-color'],
    'border-left': ['border-left-width', 'border-left-style', 'border-left-color'],
    'border-block': ['border-block-start-width', 'border-block-start-style', 'border-block-start-color', 'border-block-end-width', 'border-block-end-style', 'border-block-end-color'],
    'border-inline': ['border-inline-start-width', 'border-inline-start-style', 'border-inline-start-color', 'border-inline-end-width', 'border-inline-end-style', 'border-inline-end-color'],
    'border-block-start': ['border-block-start-width', 'border-block-start-style', 'border-block-start-color'],
    'border-block-end': ['border-block-end-width', 'border-block-end-style', 'border-block-end-color'],
    'border-inline-start': ['border-inline-start-width', 'border-inline-start-style', 'border-inline-start-color'],
    'border-inline-end': ['border-inline-end-width', 'border-inline-end-style', 'border-inline-end-color'],
    'border-block-width': ['border-block-start-width', 'border-block-end-width'],
    'border-block-style': ['border-block-start-style', 'border-block-end-style'],
    'border-block-color': ['border-block-start-color', 'border-block-end-color'],
    'border-inline-width': ['border-inline-start-width', 'border-inline-end-width'],
    'border-inline-style': ['border-inline-start-style', 'border-inline-end-style'],
    'border-inline-color': ['border-inline-start-color', 'border-inline-end-color'],
    'border-radius': ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'],
    'border-image': ['border-image-source', 'border-image-slice', 'border-image-width', 'border-image-outset', 'border-image-repeat'],
    overflow: ['overflow-x', 'overflow-y'],
    'overscroll-behavior': ['overscroll-behavior-x', 'overscroll-behavior-y'],
    'grid-template': ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'],
    grid: ['grid-template-rows', 'grid-template-columns', 'grid-template-areas', 'grid-auto-flow', 'grid-auto-rows', 'grid-auto-columns'],
    gap: ['row-gap', 'column-gap'],
    columns: ['column-width', 'column-count'],
    flex: ['flex-grow', 'flex-shrink', 'flex-basis'],
    'flex-flow': ['flex-direction', 'flex-wrap'],
    'place-items': ['align-items', 'justify-items'],
    'place-content': ['align-content', 'justify-content'],
    'place-self': ['align-self', 'justify-self'],
    'text-decoration': ['text-decoration-line', 'text-decoration-color', 'text-decoration-style', 'text-decoration-thickness'],
    font: ['font-style', 'font-weight', 'font-size', 'line-height', 'font-family'],
    background: ['background-color', 'background-image', 'background-repeat', 'background-position', 'background-size', 'background-attachment', 'background-origin', 'background-clip'],
    transition: ['transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay', 'transition-behavior'],
    animation: ['animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state'],
    outline: ['outline-style', 'outline-width', 'outline-color'],
    'list-style': ['list-style-type', 'list-style-position', 'list-style-image'],
    'grid-area': ['grid-row-start', 'grid-column-start', 'grid-row-end', 'grid-column-end'],
    'grid-row': ['grid-row-start', 'grid-row-end'],
    'grid-column': ['grid-column-start', 'grid-column-end'],
    'margin-block': ['margin-block-start', 'margin-block-end'],
    'margin-inline': ['margin-inline-start', 'margin-inline-end'],
    'padding-block': ['padding-block-start', 'padding-block-end'],
    'padding-inline': ['padding-inline-start', 'padding-inline-end'],
    'scroll-padding': ['scroll-padding-top', 'scroll-padding-right', 'scroll-padding-bottom', 'scroll-padding-left'],
    'scroll-margin': ['scroll-margin-top', 'scroll-margin-right', 'scroll-margin-bottom', 'scroll-margin-left'],
    'scroll-padding-block': ['scroll-padding-block-start', 'scroll-padding-block-end'],
    'scroll-padding-inline': ['scroll-padding-inline-start', 'scroll-padding-inline-end'],
    'scroll-margin-block': ['scroll-margin-block-start', 'scroll-margin-block-end'],
    'scroll-margin-inline': ['scroll-margin-inline-start', 'scroll-margin-inline-end'],
    'inset-block': ['inset-block-start', 'inset-block-end'],
    'inset-inline': ['inset-inline-start', 'inset-inline-end'],
    container: ['container-name', 'container-type'],
    'contain-intrinsic-size': ['contain-intrinsic-width', 'contain-intrinsic-height'],
  };
  const properties = longhands[prop];
  const expanded = properties ? properties.map(longhand => [longhand, keyword] as [string, string])
    : expandShorthandCached(prop, value);
  return expanded.flatMap(([longhand, longhandValue]) => mapLogicalDeclaration(longhand, longhandValue, flow));
}

function isTimingFunction(t: string): boolean {
  return /^(?:linear|linear\([\s\S]*\)|ease|ease-in|ease-out|ease-in-out|step-start|step-end|steps\([\s\S]*\)|cubic-bezier\([\s\S]*\))$/i.test(t);
}

function isCssTime(token: string): boolean {
  return /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:ms|s)$/i.test(token);
}

/** top right bottom left → 1-4 valores CSS */
function expandBoxValues(s: string): [string, string, string, string] {
  const parts = splitWhitespaceTopLevel(s);
  switch (parts.length) {
    case 1: return [parts[0], parts[0], parts[0], parts[0]];
    case 2: return [parts[0], parts[1], parts[0], parts[1]];
    case 3: return [parts[0], parts[1], parts[2], parts[1]];
    case 4: return [parts[0], parts[1], parts[2], parts[3]];
    default: return ['0px', '0px', '0px', '0px'];
  }
}

// ---------------------------------------------------------------------------
// ComputedStyle
// ---------------------------------------------------------------------------
/**
 * Computed longhands share the immutable initial-value table. Store only
 * overrides per element while keeping Map reads and enumeration complete.
 * The style cascade constructs many default-valued properties for every DOM
 * node; materializing each identical default in each Map dominated memory on
 * large documents.
 */
class DefaultingLonghands extends Map<string, string> {
  private readonly order: string[] = [];
  private readonly orderSet = new Set<string>();

  constructor(entries: Iterable<readonly [string, string]>, private readonly defaults: Record<string, string>) {
    super();
    for (const [key, value] of entries) {
      this.order.push(key);
      this.orderSet.add(key);
      if (Object.prototype.hasOwnProperty.call(defaults, key) && defaults[key] === value) continue;
      super.set(key, value);
    }
  }

  override get(key: string): string | undefined {
    return super.has(key) ? super.get(key) : this.defaults[key];
  }

  override has(key: string): boolean {
    return super.has(key) || Object.prototype.hasOwnProperty.call(this.defaults, key);
  }

  override set(key: string, value: string): this {
    if (!this.orderSet.has(key)) {
      this.order.push(key);
      this.orderSet.add(key);
    }
    if (Object.prototype.hasOwnProperty.call(this.defaults, key) && this.defaults[key] === value) {
      super.delete(key);
    } else {
      super.set(key, value);
    }
    return this;
  }

  override get size(): number {
    let size = 0;
    for (const key of this.order) {
      if (super.has(key) || Object.prototype.hasOwnProperty.call(this.defaults, key)) size++;
    }
    for (const key in this.defaults) {
      if (!this.orderSet.has(key)) size++;
    }
    return size;
  }

  override *entries(): any {
    for (const key of this.order) {
      if (super.has(key)) yield [key, super.get(key)];
      else if (Object.prototype.hasOwnProperty.call(this.defaults, key)) yield [key, this.defaults[key]];
    }
    for (const key in this.defaults) {
      if (!this.orderSet.has(key)) yield [key, this.defaults[key]];
    }
  }

  override *keys(): any {
    for (const [key] of this.entries()) yield key;
  }

  override *values(): any {
    for (const [, value] of this.entries()) yield value;
  }

  override [Symbol.iterator](): any {
    return this.entries();
  }

  override forEach(callbackfn: (value: string, key: string, map: Map<string, string>) => void, thisArg?: any): void {
    for (const [key, value] of this.entries()) callbackfn.call(thisArg, value, key, this);
  }
}

interface ComputedCustomPropertySnapshot {
  values: Map<string, string>;
  shared: boolean;
  stable: boolean;
}
// The backing map never escapes via a read-only facade. Only the cascade can
// obtain it; public mutable Map access materializes an independent map first.
const computedCustomProperties = new WeakMap<ComputedStyle, ComputedCustomPropertySnapshot>();

function customPropertySnapshot(style: ComputedStyle): ComputedCustomPropertySnapshot {
  return computedCustomProperties.get(style)!;
}

function shareComputedCustomProperties(style: ComputedStyle): Map<string, string> | null {
  const snapshot = customPropertySnapshot(style);
  if (!snapshot.stable) return null;
  snapshot.shared = true;
  return snapshot.values;
}

export class ComputedStyle {
  private _longhands!: DefaultingLonghands;
  get longhands(): Map<string, string> { return this._longhands; }
  set longhands(values: Map<string, string>) {
    this._longhands = values instanceof DefaultingLonghands
      ? values : new DefaultingLonghands(values, INITIAL_VALUES);
  }
  /** Public mutable Map access retains independent per-style behavior. Once
   * externally exposed it must not be used as a shareable inherited snapshot. */
  get customProps(): Map<string, string> {
    const snapshot = customPropertySnapshot(this);
    if (snapshot.shared) snapshot.values = new Map(snapshot.values);
    snapshot.shared = snapshot.stable = false;
    return snapshot.values;
  }
  set customProps(values: Map<string, string>) {
    computedCustomProperties.set(this, { values, shared: false, stable: false });
  }
  /** Scalar read / equality do not expose or materialize the shared snapshot. */
  customPropertyValue(name: string): string | undefined {
    return customPropertySnapshot(this).values.get(name);
  }
  sameCustomProperties(other: ComputedStyle): boolean {
    const left = customPropertySnapshot(this).values, right = customPropertySnapshot(other).values;
    if (left === right) return true;
    if (left.size !== right.size) return false;
    for (const [name, value] of left) if (right.get(name) !== value) return false;
    return true;
  }
  element: Element;
  containerType: string;
  queryContainerSizes: QueryContainerSizes | null = null;
  _parsed: Map<string, any> = new Map();
  _rulesUsed: Array<{ rule: StyleRule; declarations: Array<[string, string]>; pseudo: string | null }> = [];
  _declaredProperties = new Set<string>();
  _source: 'normal' = 'normal';
  /** Base stylesheet URLs for resource-valued winning declarations. */
  _resourceBases = new Map<string, string | null>();
  _startingValues: Map<string, string> = new Map();
  /** Derivado de un estilo inline blockificado (layout flex/grid). */
  _blockified = false;

  constructor(el: Element, longhands: Map<string, string>, customProps: Map<string, string>) {
    this.element = el;
    this.longhands = longhands;
    this.customProps = customProps;
    this.containerType = (this.longhands.get('container-type') ?? 'normal').toLowerCase();
  }

  get(prop: string): string {
    if (prop === 'white-space-trim') {
      const trim = this.longhands.get(prop) ?? 'none';
      if (trim === 'none') return trim;
      return ['discard-before', 'discard-after', 'discard-inner']
        .filter(token => trim.split(/\s+/).includes(token)).join(' ');
    }
    if (prop === 'white-space') {
      const collapse = this.longhands.get('white-space-collapse') ?? INITIAL_VALUES['white-space-collapse'] ?? 'collapse';
      const wrapMode = this.longhands.get('text-wrap-mode') ?? INITIAL_VALUES['text-wrap-mode'] ?? 'wrap';
      const trim = this.get('white-space-trim');
      const base = collapse === 'collapse' ? (wrapMode === 'nowrap' ? 'nowrap' : 'normal')
        : collapse === 'discard' ? (wrapMode === 'nowrap' ? 'discard nowrap' : 'discard')
        : collapse === 'preserve' ? (wrapMode === 'nowrap' ? 'pre' : 'pre-wrap')
        : collapse === 'preserve-breaks' ? (wrapMode === 'nowrap' ? 'preserve-breaks nowrap' : 'pre-line')
        : collapse === 'preserve-spaces' ? (wrapMode === 'nowrap' ? 'preserve-spaces nowrap' : 'preserve-spaces')
        : (wrapMode === 'nowrap' ? 'break-spaces nowrap' : 'break-spaces');
      if (trim === 'none') return base;
      const modernBase = `${collapse} ${wrapMode}`;
      return `${modernBase} ${trim}`;
    }
    return this.longhands.get(prop) ?? INITIAL_VALUES[prop] ?? '';
  }
  /** Keep the declared/computed color-scheme list observable; resolve its used
   * scheme for painting using the owning document's current guest preference. */
  get usedColorScheme(): 'light' | 'dark' {
    const preferred = this.element.ownerDocument?._engine?.mediaFeatures?.colorScheme;
    return resolveUsedColorScheme(this.get('color-scheme'), preferred === 'dark' ? 'dark' : 'light');
  }
  /** Used border width after Chromium's CSS-pixel quantization. */
  borderWidthPx(side: 'top' | 'right' | 'bottom' | 'left'): number {
    const style = this.get(`border-${side}-style`);
    if (style === 'none' || style === 'hidden') return 0;
    const raw = this.get(`border-${side}-width`).trim();
    const keyword = raw.toLowerCase();
    const keywordWidth = keyword === 'thin' ? 1 : keyword === 'medium' ? 3 : keyword === 'thick' ? 5 : null;
    let width = keywordWidth;
    if (width === null) {
      const len = parseLengthValue(raw);
      if (!len) return 0;
      width = resolveLength(len, {
        fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16,
        viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800,
      }) ?? 0;
    }
    return width > 0 ? Math.max(1, Math.floor(width + 1e-7)) : 0;
  }
  has(prop: string): boolean {
    return this.longhands.has(prop);
  }
  /** ¿La propiedad se estableció explícitamente (para devtools)? */
  explicitProps(): Array<[string, string]> {
    return [...this.longhands.entries()];
  }

  // --- Lecturas de alto nivel ---
  get display(): string { return this.get('display'); }
  get position(): string { return this.get('position'); }
  get zIndex(): number | 'auto' {
    const z = this.get('z-index');
    return z === 'auto' ? 'auto' : parseInt(z, 10);
  }
  get opacity(): number {
    const o = parseFloat(this.get('opacity'));
    return isNaN(o) ? 1 : Math.max(0, Math.min(1, o));
  }
  get boxSizing(): 'content-box' | 'border-box' { return this.get('box-sizing') as any; }
  get visibility(): string { return this.get('visibility'); }
  get colorCss(): string { return this.get('color'); }
  get color(): Color {
    return this._cache('color', () => parseColor(this.get('color')) ?? { r: 0, g: 0, b: 0, a: 1 });
  }
  get backgroundColor(): Color {
    return this._cache('bg-color', () => parseColor(this.get('background-color')) ?? { r: 0, g: 0, b: 0, a: 0 });
  }
  get fontSizePx(): number {
    return this._cache('font-size', () => {
      const fs = parseLengthValue(this.get('font-size'));
      if (fs && fs.type === 'length') {
        const ctx: ResolveContext = {
          fontSize: this.parentFontSize, rootFontSize: this.rootFontSizeRef ?? 16,
          viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800,
          ...queryContainerResolveContext(this.queryContainerSizes),
        };
        const px = resolveLength(fs, ctx);
        return px ?? 16;
      }
      return 16;
    });
  }
  get fontWeight(): number {
    const w = this.get('font-weight');
    if (w === 'bold') return 700;
    if (w === 'normal') return 400;
    if (w === 'bolder') return Math.min(900, (this.parentWeight || 400) + 300);
    if (w === 'lighter') return Math.max(100, (this.parentWeight || 400) - 300);
    const n = parseInt(w, 10);
    return isNaN(n) ? 400 : n;
  }
  get fontStyle(): string { return this.get('font-style'); }
  get fontFamilyList(): string[] {
    return this._cache('font-family', () => {
      const raw = this.get('font-family');
      return raw.split(',').map(f => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    });
  }
  get lineHeight(): number | null {
    // normal | number | length
    return this._cache('line-height', () => {
      const lh = this.get('line-height');
      if (lh === 'normal') return null;
      const n = parseFloat(lh);
      if (!isNaN(n) && /^[\d.]+$/.test(lh.trim())) return n * this.fontSizePx;
      const len = parseLengthValue(lh);
      if (len) {
        const px = resolveLength(len, {
          fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16,
          viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800,
          containerH: this.fontSizePx,
          ...queryContainerResolveContext(this.queryContainerSizes),
        });
        if (px !== null) return px;
      }
      return null;
    });
  }
  get letterSpacingPx(): number | null {
    const ls = this.get('letter-spacing');
    if (ls === 'normal') return null;
    const len = parseLengthValue(ls);
    if (!len) return null;
    return resolveLength(len, { fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16, viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800, ...queryContainerResolveContext(this.queryContainerSizes) }) ?? null;
  }
  get wordSpacingPx(): number {
    const ws = this.get('word-spacing');
    if (ws === 'normal') return 0;
    const len = parseLengthValue(ws);
    if (!len) return 0;
    return resolveLength(len, { fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16, viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800, ...queryContainerResolveContext(this.queryContainerSizes) }) ?? 0;
  }
  get whiteSpace(): string { return this.get('white-space'); }
  get textTransform(): string { return this.get('text-transform'); }
  get textAlign(): string { return this.get('text-align'); }
  get textJustify(): string { return this.get('text-justify'); }
  get textDecorationLine(): string { return this.get('text-decoration-line'); }

  get overflowX(): string { return this.get('overflow-x'); }
  get overflowY(): string { return this.get('overflow-y'); }

  get createsStackingContext(): boolean {
    if (this.position !== 'static' && this.zIndex !== 'auto') return true;
    if (this.opacity < 1) return true;
    if (this.get('transform') !== 'none' && this.get('transform') !== '') return true;
    if (this.get('translate') !== 'none' || this.get('rotate') !== 'none' || this.get('scale') !== 'none') return true;
    if (this.get('perspective') !== 'none' || this.get('transform-style') === 'preserve-3d') return true;
    if (this.get('filter') !== 'none' && this.get('filter') !== '') return true;
    if (this.get('isolation') === 'isolate') return true;
    if (this.get('mix-blend-mode') !== 'normal') return true;
    if (!['normal', ''].includes(this.containerType)) return true;
    if (this.hasContainment('layout') || this.hasContainment('paint')) return true;
    return false;
  }
  hasContainment(kind: 'size' | 'inline-size' | 'layout' | 'paint' | 'style'): boolean {
    const values = new Set(this.get('contain').toLowerCase().split(/\s+/).filter(Boolean));
    if (values.has('strict')) for (const token of ['size', 'layout', 'paint', 'style']) values.add(token);
    if (values.has('content')) for (const token of ['layout', 'paint', 'style']) values.add(token);
    if (values.has('paint')) values.add('layout');
    const contentVisibility = this.get('content-visibility');
    if (contentVisibility === 'auto' || contentVisibility === 'hidden') {
      values.add('layout'); values.add('paint'); values.add('style');
      if (contentVisibility === 'hidden') values.add('size');
    }
    return values.has(kind);
  }
  get isPositioned(): boolean {
    const p = this.position;
    return p === 'relative' || p === 'absolute' || p === 'fixed' || p === 'sticky';
  }
  get transformMatrix(): Matrix2D {
    return this._cache('transform', () => {
      return this.transformMatrixForSize(0, 0);
    });
  }
  transformMatrixForSize(width: number, height: number, referenceWidth = width, referenceHeight = height): Matrix2D {
    const context: ResolveContext = {
      fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16,
      viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800,
      ...queryContainerResolveContext(this.queryContainerSizes),
      containerW: referenceWidth, containerH: referenceHeight,
    };
    return parseTransformProperties(
      this.get('transform'), this.get('translate'), this.get('rotate'), this.get('scale'), referenceWidth, referenceHeight,
      (raw, axis) => {
        const node = parseLengthValue(raw);
        return node && (node.type === 'length' || node.type === 'percent' || node.type === 'calc')
          ? resolveLength(node, context, axis === 'y' ? 'y' : 'x')
          : null;
      },
    );
  }
  transformMatrix4ForSize(width: number, height: number, referenceWidth = width, referenceHeight = height): Matrix4 {
    const context: ResolveContext = {
      fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16,
      viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800,
      ...queryContainerResolveContext(this.queryContainerSizes),
      containerW: referenceWidth, containerH: referenceHeight,
    };
    return parseTransformProperties4D(
      this.get('transform'), this.get('translate'), this.get('rotate'), this.get('scale'), referenceWidth, referenceHeight,
      (raw, axis) => {
        const node = parseLengthValue(raw);
        return node && (node.type === 'length' || node.type === 'percent' || node.type === 'calc')
          ? resolveLength(node, context, axis === 'y' ? 'y' : 'x')
          : null;
      },
    );
  }

  /** background-image → lista de gradientes, URLs e conjuntos por densidad */
  get backgroundImages(): Array<GradientImage | { type: 'url'; url: string } | { type: 'image-set'; candidates: ImageSetCandidate[] } | { type: 'cross-fade'; source: string; inputs: CrossFadeInput[] }> {
    return this._cache('bg-images', () => {
      const raw = this.get('background-image');
      if (!raw || raw === 'none') return [];
      // Resource-valued declarations retain their winning stylesheet URL.
      // Resolve through the existing platform-aware resource dispatcher so
      // document scanning and painter lookups agree across web/native/WISP.
      const resourceBase = this._resourceBases.get('background-image');
      const engine = this.element.ownerDocument?._engine;
      const resolveImageUrl = (url: string): string => {
        if (!resourceBase || url.startsWith('#')) return url;
        if (engine?.resources?.resolveUrl) return engine.resources.resolveUrl(url, resourceBase);
        return engine?.networkBackend?.resolveUrl?.(url, resourceBase) ?? url;
      };
      const resolveCandidates = (items: ImageSetCandidate[]): ImageSetCandidate[] =>
        items.map(item => item.kind === 'url' ? { ...item, url: resolveImageUrl(item.url) } : item);
      const out: Array<GradientImage | { type: 'url'; url: string } | { type: 'image-set'; candidates: ImageSetCandidate[] } | { type: 'cross-fade'; source: string; inputs: CrossFadeInput[] }> = [];
      for (const part of splitImageList(raw)) {
        const grad = parseGradient(part, this.color, this.usedColorScheme, 'background-image');
        if (grad) { out.push(grad); continue; }
        const imageSet = parseImageSet(part);
        if (imageSet) { out.push({ type: 'image-set', candidates: resolveCandidates(imageSet) }); continue; }
        const crossFade = parseBorderImageCrossFade(part);
        if (crossFade) {
          out.push({ type: 'cross-fade', source: part, inputs: crossFade.map(input => ({
            ...input, image: input.image.kind === 'url' ? { ...input.image, url: resolveImageUrl(input.image.url) }
              : input.image.kind === 'image-set' ? { ...input.image, candidates: resolveCandidates(input.image.candidates) }
                : input.image,
          })) });
          continue;
        }
        const urlMatch = part.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
        if (urlMatch) out.push({ type: 'url', url: resolveImageUrl(urlMatch[1]) });
      }
      return out;
    });
  }

  /** background-size por capa: 'auto' | 'cover' | 'contain' | '44px 44px' | '50% auto' */
  get backgroundSizeList(): string[] {
    return this._cache('bg-sizes', () => {
      const raw = this.get('background-size');
      if (!raw || raw === 'auto') return [];
      return splitTopLevelSafe(raw).map(s => s.trim());
    });
  }
  get backgroundRepeatList(): string[] {
    return this._cache('bg-repeats', () => {
      const raw = this.get('background-repeat');
      if (!raw || raw === 'repeat') return [];
      return splitTopLevelSafe(raw).map(s => s.trim());
    });
  }
  get backgroundPositionList(): string[] {
    return this._cache('bg-positions', () => {
      const raw = this.get('background-position');
      if (!raw || raw === '0% 0%') return [];
      return splitTopLevelSafe(raw).map(s => s.trim());
    });
  }
  get backgroundAttachmentList(): string[] {
    return this._cache('bg-attachments', () => {
      const raw = this.get('background-attachment');
      if (!raw || raw === 'scroll') return [];
      return splitTopLevelSafe(raw).map(value => value.trim());
    });
  }

  get boxShadowList(): Array<{ x: number; y: number; blur: number; spread: number; color: Color; inset: boolean }> {
    return this._cache('box-shadow', () => {
      const raw = this.get('box-shadow');
      if (!raw || raw === 'none') return [];
      const out: any[] = [];
      const context: ResolveContext = {
        fontSize: this.fontSizePx,
        rootFontSize: this.rootFontSizeRef ?? 16,
        viewportW: this.viewportRef?.width ?? 1280,
        viewportH: this.viewportRef?.height ?? 800,
        ...queryContainerResolveContext(this.queryContainerSizes),
      };
      const colorScheme = this.usedColorScheme;
      const currentColor = parseColor(this.get('color'), undefined, colorScheme) ?? parseColor('#000000')!;
      for (const shadowStr of splitTopLevelSafe(raw)) {
        const inset = /(^|\s)inset(\s|$)/.test(shadowStr);
        let color = currentColor;
        const lengths: number[] = [];
        let valid = true;
        for (const token of splitWhitespaceTopLevel(shadowStr)) {
          if (token.toLowerCase() === 'inset') continue;
          const parsedColor = parseColor(token, currentColor, colorScheme, 'box-shadow');
          if (parsedColor) {
            color = parsedColor.kind === 'currentColor' ? currentColor : parsedColor;
            continue;
          }
          const node = parseLengthValue(token);
          if (!node) { valid = false; break; }
          const px = resolveLength(node, context);
          if (px === null) { valid = false; break; }
          lengths.push(px);
        }
        if (!valid || lengths.length < 2 || lengths.length > 4 || (lengths[2] ?? 0) < 0) continue;
        out.push({ x: lengths[0], y: lengths[1], blur: lengths[2] ?? 0, spread: lengths[3] ?? 0, color, inset });
      }
      return out;
    });
  }

  get textShadowList(): Array<{ x: number; y: number; blur: number; color: Color }> {
    return this._cache('text-shadow', () => {
      const raw = this.get('text-shadow');
      if (!raw || raw === 'none') return [];
      const out: any[] = [];
      const context: ResolveContext = {
        fontSize: this.fontSizePx,
        rootFontSize: this.rootFontSizeRef ?? 16,
        viewportW: this.viewportRef?.width ?? 1280,
        viewportH: this.viewportRef?.height ?? 800,
        ...queryContainerResolveContext(this.queryContainerSizes),
      };
      const colorScheme = this.usedColorScheme;
      const currentColor = parseColor(this.get('color'), undefined, colorScheme) ?? parseColor('#000000')!;
      for (const shadowStr of splitTopLevelSafe(raw)) {
        let color = currentColor;
        const lengths: number[] = [];
        for (const token of splitWhitespaceTopLevel(shadowStr)) {
          const parsedColor = parseColor(token, currentColor, colorScheme, 'text-shadow');
          if (parsedColor) {
            color = parsedColor.kind === 'currentColor' ? currentColor : parsedColor;
            continue;
          }
          const node = parseLengthValue(token);
          if (!node) { lengths.length = 0; break; }
          const px = resolveLength(node, context);
          if (px === null) { lengths.length = 0; break; }
          lengths.push(px);
        }
        if (lengths.length < 2 || lengths.length > 3 || lengths[2] < 0) continue;
        out.push({ x: lengths[0], y: lengths[1], blur: lengths[2] ?? 0, color });
      }
      return out;
    });
  }

  // Referencias externas para resoluciones dependientes del contexto
  parentFontSize = 16;
  parentWeight = 400;
  viewportRef: { width: number; height: number } | null = null;
  rootFontSizeRef: number | null = null;

  _cache<T>(key: string, fn: () => T): T {
    if (!this._parsed.has(key)) this._parsed.set(key, fn());
    return this._parsed.get(key);
  }
}

function queryContainerResolveContext(sizes: QueryContainerSizes | null): Pick<ResolveContext,
  'queryContainerW' | 'queryContainerH' | 'queryContainerI' | 'queryContainerB'> {
  return sizes ? {
    queryContainerW: sizes.width, queryContainerH: sizes.height,
    queryContainerI: sizes.inline, queryContainerB: sizes.block,
  } : {};
}

function splitTopLevelSafe(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let buf = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(buf.trim()); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/** Divide tokens separados por espacios sin partir funciones CSS ni cadenas. */
function splitWhitespaceTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  let buf = '';
  const flush = () => {
    if (buf.trim()) out.push(buf.trim());
    buf = '';
  };
  for (const ch of text) {
    if (quote) {
      buf += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) { flush(); continue; }
    buf += ch;
  }
  flush();
  return out;
}

function splitImageList(raw: string): string[] {
  return splitTopLevelSafe(raw);
}

// ---------------------------------------------------------------------------
// Motor de cascada
// ---------------------------------------------------------------------------
export class StyleEngine {
  ctx: StyleContext;
  private uaSheet: StyleSheet;
  private layerRanks = new Map<string, number>();
  private registeredProperties = new Map<string, PropertyRule>();
  private scriptRegisteredProperties = new Map<string, PropertyRule>();
  private registrationVersion = 0;

  constructor(ctx: StyleContext) {
    this.ctx = ctx;
    this.uaSheet = ctx.uaSheet;
  }

  private logicalDirection(
    declarations: CollectedDecl[], parentStyle: ComputedStyle | null, customProps: Map<string, string>,
  ): string {
    const inheritedDirection = parentStyle?.get('direction') || 'ltr';
    const candidates: CascadeCandidate[] = [];
    for (const declaration of declarations) {
      if (declaration.prop !== 'direction') continue;
      candidates.push({
        value: this.resolveVars(declaration.value, customProps, new Set()).trim().toLowerCase(),
        important: declaration.important, origin: declaration.origin,
        spec: declaration.specificity, order: declaration.order,
        inlineOrder: declaration.inlineOrder, layerIndex: declaration.layerIndex,
        scopeProximity: declaration.scopeProximity,
      });
    }
    const selected = selectCascadeCandidate(candidates);
    if (!selected) return inheritedDirection;
    if (selected.value === 'ltr' || selected.value === 'rtl') return selected.value;
    if (selected.value === 'initial') return 'ltr';
    return inheritedDirection;
  }

  private logicalWritingMode(
    declarations: CollectedDecl[], parentStyle: ComputedStyle | null, customProps: Map<string, string>,
  ): string {
    const inherited = parentStyle?.get('writing-mode') || 'horizontal-tb';
    const candidates: CascadeCandidate[] = [];
    for (const declaration of declarations) {
      if (declaration.prop !== 'writing-mode') continue;
      candidates.push({
        value: this.resolveVars(declaration.value, customProps, new Set()).trim().toLowerCase(),
        important: declaration.important, origin: declaration.origin,
        spec: declaration.specificity, order: declaration.order,
        inlineOrder: declaration.inlineOrder, layerIndex: declaration.layerIndex,
        scopeProximity: declaration.scopeProximity,
      });
    }
    const selected = selectCascadeCandidate(candidates);
    if (!selected || /^(inherit|unset|revert|revert-layer)$/.test(selected.value)) return inherited;
    if (selected.value === 'initial') return 'horizontal-tb';
    if (/^(horizontal-tb|vertical-rl|vertical-lr|sideways-rl|sideways-lr)$/.test(selected.value)) return selected.value;
    return inherited;
  }

  private logicalFlow(
    declarations: CollectedDecl[], parentStyle: ComputedStyle | null, customProps: Map<string, string>,
  ): LogicalFlow {
    return {
      direction: this.logicalDirection(declarations, parentStyle, customProps),
      writingMode: this.logicalWritingMode(declarations, parentStyle, customProps),
    };
  }

  registerCustomProperty(rule: PropertyRule): boolean {
    this.ruleIndex();
    if (this.registeredProperties.has(rule.name)) return false;
    this.scriptRegisteredProperties.set(rule.name, rule);
    this.registrationVersion++;
    this.invalidateRuleIndex();
    return true;
  }

  /**
   * Calcula el estilo computado de un elemento.
   * @param parentStyle estilo computado del padre (para herencia), null para raíz
   */
  computeStyle(el: Element, parentStyle: ComputedStyle | null, extraContext?: { viewport?: { width: number; height: number }; inspector?: InspectorCascadeTrace }): ComputedStyle {
    const inspector = extraContext?.inspector;
    const viewport = extraContext?.viewport ?? this.ctx.viewport;
    const pseudo = null;
    // 1. Recopilar declaraciones
    const decls = this.collectDeclarations(el, pseudo, false, !!inspector);
    // 2. Separar custom properties
    const customSnapshot = this.computeCustomProperties(decls, parentStyle, inspector);
    const customProps = customSnapshot.values;
    const normalDecls: CollectedDecl[] = [];
    for (const d of decls) {
      if (!d.prop.startsWith('--')) normalDecls.push(d);
    }
    const logicalFlow = this.logicalFlow(normalDecls, parentStyle, customProps);
    // 3. Cascada por propiedad
    const winner = new Map<string, CollectedDecl>();
    for (const d of normalDecls) {
      const cur = winner.get(d.prop);
      if (!cur || betterThan(d, cur)) winner.set(d.prop, d);
    }
    // 4. Construir valores computados
    const computed = new Map<string, string>();
    // 4a. font-size primero (em/rem dependen de él)
    const rootFs = this.ctx.rootFontSize;
    const parentFontSize = parentStyle?.fontSizePx ?? 16;
    const parentWeight = parentStyle?.fontWeight ?? 400;
    // font-size del elemento
    const expandedCandidates = new Map<string, CascadeCandidate[]>();
    let usesContainerUnits = false;
    for (const d of normalDecls) {
      const value = this.resolveVars(d.value, customProps, new Set());
      if (!usesContainerUnits) usesContainerUnits = containsContainerQueryUnit(value);
      const base: CascadeCandidate = {
        value: '', important: d.important, origin: d.origin,
        spec: d.specificity, order: d.order, inlineOrder: d.inlineOrder, layerIndex: d.layerIndex,
        scopeProximity: d.scopeProximity, sheetUrl: d.sheetUrl,
        ...(inspector ? {inspectorSource:d} : {}),
      };
      const expanded = expandWideDeclaration(d.prop, value, logicalFlow);
      inspector?.candidate(d, expanded.map(([longhand])=>longhand));
      for (const [longhand, longhandValue] of expanded) {
        const candidates = expandedCandidates.get(longhand) ?? [];
        candidates.push({ ...base, value: longhandValue, ...(inspector ? {inspectorProperty:longhand} : {}) });
        expandedCandidates.set(longhand, candidates);
      }
    }

    const querySizes = usesContainerUnits ? this.ctx.queryContainerSizes?.(el) ?? null : null;

    const fsDecl = selectCascadeCandidate(expandedCandidates.get('font-size') ?? []);
    let fontSizePx: number;
    if (!fsDecl) {
      fontSizePx = parentFontSize;
    } else if (fsDecl.value === 'initial') {
      fontSizePx = this.resolveFontSize(INITIAL_VALUES['font-size'] ?? '16px', parentFontSize, rootFs, viewport, querySizes);
    } else if (fsDecl.value === 'inherit' || fsDecl.value === 'unset') {
      fontSizePx = parentFontSize;
    } else {
      fontSizePx = this.resolveFontSize(fsDecl.value, parentFontSize, rootFs, viewport, querySizes);
    }
    // 4b. Resolver el resto
    const selfCs = new ComputedStyle(el, computed, customProps);
    computedCustomProperties.set(selfCs, customSnapshot);
    selfCs._declaredProperties = new Set(decls.map(declaration => declaration.prop));
    selfCs.parentFontSize = parentFontSize;
    selfCs.parentWeight = parentWeight;
    selfCs.viewportRef = viewport;
    selfCs.rootFontSizeRef = rootFs;
    selfCs.queryContainerSizes = querySizes;

    const resolveCtx: ResolveContext = {
      fontSize: fontSizePx, rootFontSize: rootFs,
      viewportW: viewport.width, viewportH: viewport.height,
      containerW: 0, containerH: 0,
      ...queryContainerResolveContext(querySizes),
    };

    // Herencia: empezar con props heredables del padre
    if (parentStyle) {
      for (const [p, v] of parentStyle.longhands) {
        if (INHERITED.has(p)) computed.set(p, v);
      }
      if (!computed.has('color')) computed.set('color', parentStyle.get('color'));
    }
    if (!computed.has('color')) computed.set('color', '#000000');

    // Resolve each longhand only after expanding every declaration. Keeping
    // the full candidate stack is required for `revert` and `revert-layer` to
    // expose the declaration from the previous origin or cascade layer.
    for (const [prop, candidates] of candidatesWithColorContextFirst(expandedCandidates)) {
      const item = selectCascadeCandidate(candidates, inspector && (candidate => inspector.rollback(candidate)));
      if (!item) continue;
      let value = item.value;
      inspector?.winner(item, value === 'inherit' || value === 'unset' && INHERITED.has(prop), value === 'initial' || value === 'unset' && !INHERITED.has(prop));
      if (value === 'inherit') {
        const parentVal = parentStyle?.get(prop) ?? INITIAL_VALUES[prop] ?? '';
        value = parentVal;
      } else if (value === 'initial') {
        value = INITIAL_VALUES[prop] ?? '';
      } else if (value === 'unset') {
        value = INHERITED.has(prop) ? (parentStyle?.get(prop) ?? INITIAL_VALUES[prop] ?? '') : (INITIAL_VALUES[prop] ?? '');
      } else if (!CSS_WIDE_KEYWORDS.has(value)) {
        value = this.computeValue(prop, value, resolveCtx, computed, parentStyle);
      } else {
        // A rollback with no lower-origin/layer declaration behaves as if the
        // property had no declaration here: inherited values stay inherited
        // and non-inherited values retain their initial value.
        continue;
      }
      if (value !== null && value !== undefined && value !== '') computed.set(prop, value);
      if (value !== null && value !== undefined && /url\(/i.test(value)) selfCs._resourceBases.set(prop, item.sheetUrl ?? null);
    }

    // font-size computado
    computed.set('font-size', `${round2(fontSizePx)}px`);
    selfCs.longhands = computed;
    selfCs.containerType = (computed.get('container-type') ?? 'normal').toLowerCase();
    selfCs._startingValues = this.collectStartingValues(el, parentStyle);
    (selfCs as any)._winner = winner;
    return selfCs;
  }

  /** Reuse the real cascade with a bounded, isolated trace for one element.
   * No trace allocation or extra work on the ordinary rendering path. */
  inspectCascade(el: Element, parentStyle: ComputedStyle | null): InspectorCascadeTrace {
    const trace = new InspectorCascadeTrace();
    const used = el._usedRules;
    const budget = this.ctx.selectorMatchBudget;
    try {
      el._usedRules = [];
      this.ctx.selectorMatchBudget = createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK);
      this.computeStyle(el, parentStyle, {inspector:trace});
      return trace;
    } finally {
      el._usedRules = used;
      this.ctx.selectorMatchBudget = budget;
    }
  }

  private collectStartingValues(el: Element, parentStyle: ComputedStyle | null): Map<string, string> {
    if (!this.hasStartingStyleRules || !this.candidatesFor(el).some(candidate => candidate.rule.startingStyle)) return new Map();
    const declarations = this.collectDeclarations(el, null, true);
    if (declarations.length === 0) return new Map();
    const customProps = this.computeCustomProperties(declarations, parentStyle).values;
    const normal = declarations.filter(declaration => !declaration.prop.startsWith('--'));
    const flow = this.logicalFlow(normal, parentStyle, customProps);
    const candidates = new Map<string, CascadeCandidate[]>();
    for (const declaration of normal) {
      const value = this.resolveVars(declaration.value, customProps, new Set()).trim();
      const base: CascadeCandidate = {
        value: '', important: declaration.important, origin: declaration.origin,
        spec: declaration.specificity, order: declaration.order,
        inlineOrder: declaration.inlineOrder, layerIndex: declaration.layerIndex,
        scopeProximity: declaration.scopeProximity,
      };
      for (const [property, expandedValue] of expandWideDeclaration(declaration.prop, value, flow)) {
        const stack = candidates.get(property) ?? [];
        stack.push({ ...base, value: expandedValue });
        candidates.set(property, stack);
      }
    }
    const values = new Map<string, string>();
    for (const [property, stack] of candidates) {
      const winner = selectCascadeCandidate(stack);
      if (!winner) continue;
      const value = winner.value.trim();
      if (value === 'initial' || value === 'unset' && !INHERITED.has(property)) {
        values.set(property, INITIAL_VALUES[property] ?? '');
      } else if (value === 'inherit' || value === 'unset') {
        values.set(property, parentStyle?.get(property) ?? INITIAL_VALUES[property] ?? '');
      } else values.set(property, value);
    }
    return values;
  }

  /** Resuelve font-size con unidades relativas. */
  private resolveFontSize(
    value: string, parentPx: number, rootPx: number,
    viewport: { width: number; height: number }, querySizes: QueryContainerSizes | null = null,
  ): number {
    const s = value.trim();
    if (/^[\d.]+(px)?$/.test(s)) return parseFloat(s) || 16;
    const ctx: ResolveContext = {
      fontSize: parentPx, rootFontSize: rootPx, viewportW: viewport.width, viewportH: viewport.height,
      containerW: parentPx, containerH: parentPx,
      ...queryContainerResolveContext(querySizes),
    };
    // keywords
    switch (s) {
      case 'xx-small': return parentPx * 0.6;
      case 'x-small': return parentPx * 0.75;
      case 'small': return parentPx * 0.89;
      case 'medium': return parentPx;
      case 'large': return parentPx * 1.2;
      case 'x-large': return parentPx * 1.5;
      case 'xx-large': return parentPx * 2;
      // The standard keyword step from `medium` (16px) to `small` (13.333px)
      // is 5/6. A fixed 0.85 multiplier made nested <sup>/<sub> text measurably
      // larger than Chromium and changed both line breaks and table row height.
      case 'smaller': return parentPx * (5 / 6);
      case 'larger': return parentPx * 1.2;
    }
    const node = parseLengthValue(s);
    if (node) {
      const px = resolveLength(node, ctx);
      if (px !== null) return px;
    }
    return parentPx;
  }

  /** Sustituye var(--name[, fallback]) por sus valores. */
  private resolveVars(value: string, customProps: Map<string, string>, seen: Set<string>): string {
    return this.substituteVariables(value, customProps, seen) ?? 'unset';
  }

  private substituteVariables(source: string, customProps: Map<string, string>, seen: Set<string>): string | null {
    const value = this.resolveEnvironment(source, customProps, seen);
    if (value === null) return null;
    let out = '';
    let i = 0;
    while (i < value.length) {
      const call = findVarFunction(value, i);
      if (!call) { out += value.slice(i); break; }
      out += value.slice(i, call.start);
      const inner = value.slice(call.open + 1, call.close);
      const commaIdx = findTopLevelComma(inner);
      const name = (commaIdx >= 0 ? inner.slice(0, commaIdx) : inner).trim();
      const fallback = commaIdx >= 0 ? inner.slice(commaIdx + 1).trim() : null;
      if (!name.startsWith('--')) return null;
      const candidate = !seen.has(name) ? customProps.get(name) : undefined;
      const nextSeen = new Set([...seen, name]);
      let replacement = candidate === undefined ? null : this.substituteVariables(candidate, customProps, nextSeen);
      if (replacement === null && fallback !== null) replacement = this.substituteVariables(fallback, customProps, nextSeen);
      if (replacement === null) return null;
      out += replacement;
      i = call.close + 1;
    }
    return out;
  }

  private resolveEnvironment(value: string, customProps: Map<string, string>, seen: Set<string>): string | null {
    if (!/env\(/i.test(value)) return value;
    let out = '', cursor = 0;
    for (const call of environmentFunctions(value)) {
      if (call.key === null) return null;
      const resolved = this.ctx.environmentValue?.(call.key) ??
        (call.fallback === null ? null : this.substituteVariables(call.fallback, customProps, seen));
      if (resolved === null) return null;
      out += value.slice(cursor, call.start) + resolved;
      cursor = call.end;
    }
    return out + value.slice(cursor);
  }

  /** Calcula un valor de propiedad a su valor computado. */
  private computeValue(prop: string, value: string, ctx: ResolveContext, computed: Map<string, string>,
    parentStyle: ComputedStyle | null, gapListEntry = false): string {
    if (prop === 'overflow-anchor') return value.toLowerCase() === 'none' ? 'none' : 'auto';
    if (!gapListEntry && isGapRuleProperty(prop)) {
      if (prop.endsWith('-break') || prop.endsWith('-visibility-items') || prop === 'rule-overlap') {
        return acceptsGapRuleValue(prop, value) ? value.toLowerCase() : INITIAL_VALUES[prop];
      }
      const list = parseGapRuleLonghand(prop, value) ?? parseGapRuleLonghand(prop, INITIAL_VALUES[prop])!;
      return serializeGapRuleList(list, entry => {
        if (prop.endsWith('-style')) return entry.toLowerCase();
        if (prop.endsWith('-width')) {
          const ordinary = entry.toLowerCase();
          if (ordinary === 'thin' || ordinary === 'medium' || ordinary === 'thick') {
            return ordinary === 'thin' ? '1px' : ordinary === 'medium' ? '3px' : '5px';
          }
          const length = parseLengthValue(entry);
          const px = length ? resolveLength(length, ctx) : null;
          return px === null ? entry : `${px > 0 ? Math.max(1, Math.floor(px + 1e-7)) : 0}px`;
        }
        return this.computeValue(prop, entry, ctx, computed, parentStyle, true);
      }, ctx);
    }
    if (prop === 'color-scheme') return normalizeColorScheme(value) ?? computed.get(prop) ?? 'normal';
    if (prop === 'appearance') return normalizeAppearance(value) ?? computed.get(prop) ?? 'auto';
    if (prop === 'text-align' && value.toLowerCase() === 'match-parent') {
      return parentStyle?.get('direction') === 'rtl' ? 'right' : 'left';
    }
    // A length-valued line-height inherits its computed length. Leaving `em`
    // (or %) unevaluated here makes a larger-font descendant resolve it again
    // against its own font size, even though CSS inherits the parent's used
    // line-height length. Unitless numbers remain unitless and scale per child.
    if (prop === 'line-height' && value !== 'normal' && !/^[+-]?(?:\d*\.\d+|\d+\.?\d*)$/.test(value.trim())) {
      const node = parseLengthValue(value);
      if (node) {
        const px = resolveLength(node, { ...ctx, containerH: ctx.fontSize });
        if (px !== null) return `${round2(px)}px`;
      }
    }
    // Colores
    if (prop.endsWith('color') || prop === 'color' || prop === 'outline-color' || prop === 'text-decoration-color' || prop === 'caret-color') {
      if (value === 'currentColor' && !gapListEntry) return computed.get('color') ?? parentStyle?.get('color') ?? '#000000';
      if (value === 'transparent') return 'rgba(0, 0, 0, 0)';
      // memorización: los mismos pocos colores se repiten cientos de veces
      const colorScheme = resolveUsedColorScheme(computed.get('color-scheme') ?? parentStyle?.get('color-scheme') ?? 'normal', this.ctx.colorSchemeDark ? 'dark' : 'light');
      const hasContextualColor = /\b(?:currentcolor|accentcolor|accentcolortext|activetext|buttonborder|buttonface|buttontext|canvas|canvastext|field|fieldtext|graytext|highlight|highlighttext|linktext|mark|marktext|selecteditem|selecteditemtext|visitedtext|light-dark)\b/i.test(value);
      const memo = hasContextualColor ? undefined : COLOR_MEMO.get(value);
      if (memo !== undefined) return memo;
      const currentColor = parseColor(computed.get('color') ?? parentStyle?.get('color') ?? '#000000', undefined, colorScheme)
        ?? parseColor('#000000')!;
      if (gapListEntry && /^currentcolor$/i.test(value)) return rgbaStr(currentColor);
      const c = parseColor(value, currentColor, colorScheme, prop);
      if (c) {
        if (c.kind === 'currentColor') return computed.get('color') ?? '#000000';
        const str = rgbaStr(c);
        if (!hasContextualColor && COLOR_MEMO.size < 4096) COLOR_MEMO.set(value, str);
        return str;
      }
      return value;
    }
    if (LENGTH_PROPS.has(prop)) {
      if (value === 'auto' || value === 'none' || value === 'normal' || value === 'medium' || value === 'thick' || value === 'thin') {
        if (prop.startsWith('border-') && prop.endsWith('-width')) {
          if (value === 'medium') return '3px';
          if (value === 'thick') return '5px';
          if (value === 'thin') return '1px';
          return '3px';
        }
        return value;
      }
      const node = parseLengthValue(value);
      if (node) {
        if (node.type === 'length' && node.unit !== 'px') {
          const px = resolveLength(node, ctx);
          if (px !== null) return `${round2(px)}px`;
          return value;
        }
        if (node.type === 'calc') {
          return normalizeCalc(node.expr, ctx);
        }
        return value;
      }
      return value;
    }
    if (prop === 'font-weight' && /^(bold|bolder|lighter|normal)$/.test(value)) {
      return value;
    }
    // Propiedades estructurales se devuelven tal cual
    return value;
  }

  /**
   * Índice de selectores por su compuesto derecho (el que decide si un
   * elemento puede casar): #id, .clase, tipo o «universal». Sin él, cada
   * elemento (y cada ::before/::after) recorre las 300+ reglas, lo que
   * dominaba la cascada completa. La clave incluye la identidad de las hojas
   * para reindexar si se cargan o sustituyen.
   */
  private ruleIndexCache: {
    key: string;
    byKey: Map<string, Array<{ rule: StyleRule; sel: number; origin: 'ua' | 'author' }>>;
  } | null = null;
  // The index is stable only inside one synchronous engine style pass.
  // Outside that trusted boundary, keep the full existing fingerprint.
  private ruleIndexPass: { byKey: NonNullable<StyleEngine['ruleIndexCache']>['byKey'] | null; pseudoKeys: Map<string, Set<string>> | null; genericAttrs: GenericDataAttributeIndex | null } | null = null;

  withRuleIndexPass<T>(run: () => T): T {
    const outer = this.ruleIndexPass;
    this.ruleIndexPass = { byKey: null, pseudoKeys: null, genericAttrs: null };
    try { return run(); } finally {
      this.ruleIndexPass = outer;
      // A nested pass may have changed sheet state; don't retain an outer snapshot.
      if (outer) { outer.byKey = null; outer.pseudoKeys = null; outer.genericAttrs = null; }
    }
  }

  withoutRuleIndexPass<T>(run: () => T): T {
    const outer = this.ruleIndexPass;
    this.ruleIndexPass = null;
    try { return run(); } finally {
      this.ruleIndexPass = outer;
      // The callback may have edited CSSOM or registered properties. Discard
      // both the short-lived snapshot and the potentially stale rule objects.
      this.invalidateRuleIndex();
    }
  }

  invalidateRuleIndex(): void {
    this.ruleIndexCache = null;
    if (this.ruleIndexPass) { this.ruleIndexPass.byKey = null; this.ruleIndexPass.pseudoKeys = null; this.ruleIndexPass.genericAttrs = null; }
  }

  private hasStartingStyleRules = false;
  private sheetIds = new WeakMap<StyleSheet, number>();
  private nextSheetId = 1;

  private sheetId(sheet: StyleSheet): number {
    let id = this.sheetIds.get(sheet);
    if (!id) { id = this.nextSheetId++; this.sheetIds.set(sheet, id); }
    return id;
  }

  private ruleIndex() {
    if (this.ruleIndexPass?.byKey) return this.ruleIndexPass.byKey;
    const sheets = this.ctx.sheets.filter(sheet => !sheet.disabled &&
      (!sheet.mediaText?.trim() || this.ctx.mediaActive(parseMediaCondition(sheet.mediaText))));
    const fingerprint = (s: StyleSheet) => {
      const registrations = s.rules.filter((rule): rule is PropertyRule =>
        'type' in rule && rule.type === 'property').map(rule =>
        `${rule.name}:${rule.syntax}:${rule.inherits}:${rule.initialValue ?? ''}`).join(',');
      const namespaceRules = s.rules
        .filter((rule): rule is StyleRule => 'selectorText' in rule)
        .map(rule => `${rule.selectorText}:${rule.startingStyle ? 'starting' : ''}:${rule.namespaces.defaultNamespace ?? ''}:${Object.entries(rule.namespaces.prefixes).join(',')}`)
        .join(';');
      return `${this.sheetId(s)}#${s.url ?? ''}#${s.rules.length}#${(s.rules[0] as StyleRule)?.selectorText ?? ''}#${s.layerOrder.join(',')}#${namespaceRules}#${registrations}`;
    };
    const key = `${this.registrationVersion}|${this.ctx.viewport.width}x${this.ctx.viewport.height}|` +
      fingerprint(this.uaSheet) + '|' + sheets.map(fingerprint).join(',');
    const cached = this.ruleIndexCache;
    if (cached && cached.key === key) {
      if (this.ruleIndexPass) this.ruleIndexPass.byKey = cached.byKey;
      return cached.byKey;
    }
    const byKey = new Map<string, Array<{ rule: StyleRule; sel: number; origin: 'ua' | 'author' }>>();
    this.registeredProperties.clear();
    for (const sheet of sheets) {
      for (const rule of sheet.rules) {
        if ('type' in rule && rule.type === 'property' && this.ctx.mediaActive(rule.media) &&
            !this.registeredProperties.has(rule.name)) {
          if (rule.initialValue !== null &&
              (/^(inherit|initial|unset|revert|revert-layer)$/i.test(rule.initialValue.trim()) ||
               rule.syntax !== '*' && !isComputationallyIndependentInitialValue(rule.initialValue) ||
               !propertySyntaxMatches(rule.syntax, rule.initialValue))) continue;
          this.registeredProperties.set(rule.name, rule);
        }
      }
    }
    for (const [name, rule] of this.scriptRegisteredProperties) {
      if (!this.registeredProperties.has(name)) this.registeredProperties.set(name, rule);
    }
    const children = new Map<string, string[]>();
    this.hasStartingStyleRules = false;
    for (const sheet of sheets) {
      for (const name of sheet.layerOrder ?? []) {
        const parts = name.split('.');
        let parent = '';
        for (let i = 0; i < parts.length; i++) {
          const path = parts.slice(0, i + 1).join('.');
          let list = children.get(parent);
          if (!list) { list = []; children.set(parent, list); }
          if (!list.includes(path)) list.push(path);
          parent = path;
        }
      }
    }
    this.layerRanks.clear();
    let nextLayerRank = 0;
    const rankLayers = (parent: string) => {
      for (const name of children.get(parent) ?? []) {
        this.layerRanks.set(name, nextLayerRank++);
        rankLayers(name);
      }
    };
    rankLayers('');
    let cascadeOrder = 0;
    const addSheet = (sheet: StyleSheet, origin: 'ua' | 'author') => {
      for (const rule of sheet.rules as StyleRule[]) {
        if (rule.selectorText === undefined) continue; // keyframes/fontface/import
        if (rule.startingStyle) this.hasStartingStyleRules = true;
        rule.cascadeOrder = cascadeOrder++;
        rule.layerOrder = origin === 'author' && rule.layerName !== null
          ? (this.layerRanks.get(rule.layerName) ?? null)
          : null;
        for (let i = 0; i < rule.selectors.length; i++) {
          const complex = rule.selectors[i];
          const last = complex.compounds[complex.compounds.length - 1];
          let key2 = '*';
          for (const s of last?.simples ?? []) {
            if (s.kind === 'id') { key2 = '#' + s.name; break; }
          }
          if (key2 === '*') {
            for (const s of last?.simples ?? []) {
              if (s.kind === 'class') { key2 = '.' + s.name; break; }
            }
          }
          if (key2 === '*') {
            for (const s of last?.simples ?? []) {
              if (s.kind === 'type') { key2 = s.name.toLowerCase(); break; }
            }
          }
          let bucket = byKey.get(key2);
          if (!bucket) { bucket = []; byKey.set(key2, bucket); }
          bucket.push({ rule, sel: i, origin });
        }
      }
    };
    addSheet(this.uaSheet, 'ua');
    for (const sheet of sheets) addSheet(sheet, 'author');
    this.ruleIndexCache = { key, byKey };
    if (this.ruleIndexPass) this.ruleIndexPass.byKey = byKey;
    return byKey;
  }

  /** Optional narrow index of the otherwise generic bucket. A positive
   * rightmost compound's exact, case-sensitive, unnamespaced data attribute
   * is a necessary condition and matches the existing attr matcher lookup.
   * Other selectors remain in the original fallback, including namespaced,
   * insensitive, wildcard, non-equality, long and unsupported attributes.
   * Limit distinct indexed names so lookup cost stays bounded. The index is
   * synchronous-pass only; values are read live and ordinal merge preserves
   * original generic order and duplicate selector entries. The real matcher
   * and its work budget still decide every remaining candidate. */
  private genericDataCandidates(generic: IndexedStyleCandidate[], el: Element): IndexedStyleCandidate[] {
    const pass = this.ruleIndexPass;
    if (!pass || generic.length < 32) return generic;
    if (!pass.genericAttrs) {
      const index: GenericDataAttributeIndex = { fallback: [], byName: new Map() };
      for (let ordinal = 0; ordinal < generic.length; ordinal++) {
        const entry = generic[ordinal];
        const complex = entry.rule.selectors[entry.sel];
        const last = complex.compounds[complex.compounds.length - 1];
        const attr = last?.simples.find(s => s.kind === 'attr' &&
          (s.namespacePrefix === undefined || s.namespacePrefix === null || s.namespacePrefix === '') &&
          /^data-[a-z0-9_-]+$/.test(s.name) && s.op === '=' && typeof s.value === 'string' && s.value.length <= 128 &&
          (s.flag === undefined || s.flag === null || s.flag === 's'));
        const row = { ordinal, entry };
        if (!attr || attr.kind !== 'attr' || attr.value === null ||
            (!index.byName.has(attr.name) && index.byName.size >= 64)) {
          index.fallback.push(row);
          continue;
        }
        let values = index.byName.get(attr.name);
        if (!values) { values = new Map(); index.byName.set(attr.name, values); }
        let bucket = values.get(attr.value);
        if (!bucket) { bucket = []; values.set(attr.value, bucket); }
        bucket.push(row);
      }
      pass.genericAttrs = index;
    }
    const index = pass.genericAttrs;
    if (!index.byName.size) return generic;
    const selected = index.fallback.slice();
    for (const [name, values] of index.byName) {
      const actual = el.getAttributeNS(null, name);
      if (actual === null) continue;
      for (const row of values.get(actual) ?? []) selected.push(row);
    }
    if (selected.length === generic.length) return generic;
    selected.sort((a, b) => a.ordinal - b.ordinal);
    return selected.map(row => row.entry);
  }

  /** Candidatos (regla + índice de selector) para un elemento, por prefiltro. */  private candidatesFor(el: Element) {
    const byKey = this.ruleIndex();
    const out: Array<{ rule: StyleRule; sel: number; origin: 'ua' | 'author' }> = [];
    const generic = byKey.get('*');
    if (generic) for (const entry of this.genericDataCandidates(generic, el)) out.push(entry);
    const id = el.id;
    if (id) { const b = byKey.get('#' + id); if (b) out.push(...b); }
    const cls = el.className;
    if (cls) {
      for (const c of cls.split(/\s+/)) {
        if (!c) continue;
        const b = byKey.get('.' + c);
        if (b) out.push(...b);
      }
    }
    const tag = el.tagName?.toLowerCase();
    if (tag) { const b = byKey.get(tag); if (b) out.push(...b); }
    return out;
  }

  /** Container conditions on selector candidates for this element. */
  containerQueriesFor(el: Element): ContainerCondition[] {
    const out: ContainerCondition[] = [];
    const seen = new Set<StyleRule>();
    for (const { rule } of this.candidatesFor(el)) {
      if (!rule.container || seen.has(rule)) continue;
      seen.add(rule);
      out.push(rule.container);
    }
    return out;
  }

  /** ¿Alguna regla del documento usa un selector de atributo [name]? */
  usesAttributeSelector(name: string): boolean {
    const byKey = this.ruleIndex();
    const escapedName = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const token = new RegExp(`\\[\\s*(?:\\*|[-_a-zA-Z\\u0080-\\uFFFF][-_\\w\\u0080-\\uFFFF]*)?\\s*\\|?\\s*${escapedName}(?=\\s|[~|^$*!=\\]])`);
    for (const bucket of byKey.values()) {
      for (const { rule } of bucket) {
        if (token.test(rule.selectorText.toLowerCase())) return true;
      }
    }
    return false;
  }

  /**
   * ¿Hay alguna regla `::before`/`::after` que pueda casar con este elemento?
   * Se usa para saltarse por completo el cálculo de pseudoelementos (que
   * resolvía herencia, shorthands y valores iniciales) en los elementos que no
   * pueden tenerlos, que en la práctica son casi todos.
   */
  hasPseudoRules(el: Element, kind: 'before' | 'after' | 'first-letter' | 'marker' | 'placeholder' | 'selection' | 'backdrop'): boolean {
    const passBudget = this.ctx.selectorMatchBudget;
    const pass = this.ruleIndexPass;
    // The exact current synchronous index already determines which keys can
    // produce candidate selectors. Build its pseudo-kind/key presence map
    // once per pass, then avoid materializing unrelated candidate arrays.
    // It is only a proof of absence; all possible matches use the old path.
    // Never retain it across CSSOM invalidation or a reentrant callback.
    if (pass) {
      if (passBudget?.exceeded) return false;
      const byKey = this.ruleIndex();
      if (!pass.pseudoKeys) {
        const kinds = new Map<string, Set<string>>();
        for (const [key, bucket] of byKey) for (const { rule, sel } of bucket) {
          if (rule.startingStyle) continue;
          const complex = rule.selectors[sel];
          const last = complex.compounds[complex.compounds.length - 1];
          const pseudo = last?.simples.find(s => s.kind === 'pseudoElement');
          if (!pseudo) continue;
          let keys = kinds.get(pseudo.name);
          if (!keys) { keys = new Set(); kinds.set(pseudo.name, keys); }
          keys.add(key);
        }
        pass.pseudoKeys = kinds;
      }
      const keys = pass.pseudoKeys.get(kind);
      if (!keys || !(keys.has('*') || (el.id && keys.has('#' + el.id)) ||
          (el.className && el.className.split(/\s+/).some(c => !!c && keys.has('.' + c))) ||
          (el.tagName && keys.has(el.tagName.toLowerCase())))) return false;
    }
    for (const { rule, sel } of this.candidatesFor(el)) {
      if (passBudget?.exceeded) return false;
      if (rule.startingStyle) continue;
      const complex = rule.selectors[sel];
      const last = complex.compounds[complex.compounds.length - 1];
      const pe = last?.simples.find(s => s.kind === 'pseudoElement');
      if (!pe) continue;
      if (pe.name !== kind) continue;
      // before/after requieren content para generar caja. first-letter aplica
      // directamente sobre el primer glifo y no admite content.
      if (kind === 'before' || kind === 'after') {
        let hasContent = false;
        for (const d of rule.declarations) {
          if (d.prop !== 'content') continue;
          const v = d.value.trim();
          if (v !== 'none' && v !== 'normal' && v !== 'initial' && v !== 'unset') { hasContent = true; break; }
        }
        if (!hasContent) continue;
      }
      if (rule.media && !this.ctx.mediaActive(rule.media)) continue;
      if (rule.container && !this.ctx.containerActive(rule.container, el)) continue;
      const scopes = rule.scopes;
      const scope = scopes?.length ? resolveRuleScope(el, scopes, passBudget) : null;
      if (passBudget?.exceeded) return false;
      if (scopes?.length && !scope) continue;
      const scopeRoot = scope?.root ?? ((el.ownerDocument as any)?.documentElement ?? el);
      let res: string | null | false;
      try {
        const selectorBudget = passBudget
          ? createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK, passBudget)
          : undefined;
        res = matchForStyle(el, complex, scopeRoot, !!scopes?.length, rule.namespaces, selectorBudget);
      } catch (error) {
        if (error instanceof SelectorMatchBudgetExceededError) {
          if (passBudget?.exceeded) return false;
          continue;
        }
        throw error;
      }
      if (res === kind) return true;
    }
    return false;
  }

  private collectDeclarations(
    el: Element, pseudo: string | null, startingStyleOnly = false, trackInspector = false,
  ): Array<CollectedDecl & { pseudo: string | null }> {
    const out: Array<CollectedDecl & { pseudo: string | null }> = [];
    const passBudget = this.ctx.selectorMatchBudget;
    // Reglas candidatas: UA primero y luego autor (el orden real de la cascada
    // lo fija `origin` + `order`, no el recorrido).
    for (const { rule, sel, origin } of this.candidatesFor(el)) {
      if (passBudget?.exceeded) break;
      if (!!rule.startingStyle !== startingStyleOnly) continue;
      if (rule.media && !this.ctx.mediaActive(rule.media)) continue;
      if (rule.container && !this.ctx.containerActive(rule.container, el)) continue;
      const scopes = rule.scopes;
      const scope = scopes?.length ? resolveRuleScope(el, scopes, passBudget) : null;
      if (passBudget?.exceeded) break;
      if (scopes?.length && !scope) continue;
      const scopeRoot = scope?.root ?? ((el.ownerDocument as any)?.documentElement ?? el);
      try {
        this.matchRule(el, rule, origin, out, sel, pseudo, scopeRoot,
          scope?.proximity ?? Number.MAX_SAFE_INTEGER, passBudget, trackInspector);
      } catch (error) {
        if (!(error instanceof SelectorMatchBudgetExceededError)) throw error;
        if (passBudget?.exceeded) break;
        // A selector that reaches its own cap fails closed without aborting
        // unrelated selectors in the same cascade.
      }
    }
    if (!startingStyleOnly && pseudo === null && el.namespace === 'math' && el.tagName === 'mi') {
      out.push({
        prop: 'text-transform', value: 'math-auto', important: false, origin: 'ua',
        specificity: [0, 0, 1], order: -3000, inlineOrder: 0, layerIndex: null, pseudo: null,
      });
      if (el.getAttribute('mathvariant')?.trim().toLowerCase() === 'normal') {
        out.push({
          prop: 'text-transform', value: 'none', important: false, origin: 'presentational',
          specificity: [0, 0, 0], order: -3000, inlineOrder: 0, layerIndex: null, pseudo: null,
        });
      }
    }
    // En modo quirks, Chromium conserva un margen inferior de 1em en form.
    // El UA estándar deja ese margen en cero; mantenerlo contextual evita
    // contaminar documentos modernos con el comportamiento heredado.
    if (!startingStyleOnly && pseudo === null && el.tagName === 'form' && el.ownerDocument?.compatMode === 'BackCompat') {
      out.push({
        prop: 'margin-bottom', value: '1em', important: false, origin: 'ua',
        specificity: [0, 0, 1], order: Number.MAX_SAFE_INTEGER, inlineOrder: 0, layerIndex: null, pseudo: null,
      });
    }
    // HTML's color-scheme meta participates below author CSS on the root only.
    // It is a hint, not a forced dark mode, and does not mutate the document.
    if (!startingStyleOnly && pseudo === null && el === el.ownerDocument?.documentElement) {
      // An explicit head can be retained in the parsed tree even when the
      // Document.head pointer has not been populated by the HTML parser.
      const head = el.ownerDocument?.head ?? el.querySelector('head');
      const meta = head?.querySelectorAll('meta').find(candidate =>
        candidate.getAttribute('name')?.trim().toLowerCase() === 'color-scheme');
      const value = normalizeColorScheme(meta?.getAttribute('content') ?? '');
      if (value) out.push({
        prop: 'color-scheme', value, important: false, origin: 'presentational',
        specificity: [0, 0, 0], order: -1001, inlineOrder: 0, layerIndex: null, pseudo: null,
      });
    }
    // Pistas de presentación del HTML (width/height en <img>, bgcolor, align…).
    // Van por debajo del CSS del autor, así una regla como `img { width: 100% }`
    // gana al atributo `width="560"`, como en un navegador real.
    if (!startingStyleOnly && pseudo === null && (el as any)._presHints) {
      let hintOrder = 0;
      for (const [prop, value] of (el as any)._presHints as Map<string, string>) {
        out.push({
          prop, value, important: false, origin: 'presentational',
          specificity: [0, 0, 0], order: -1000 + hintOrder++, inlineOrder: 0, layerIndex: null, pseudo: null,
        });
      }
    }
    // SVG presentation attributes participate in the cascade below author
    // stylesheet declarations and inherited values, just like CSS presentational hints.
    if (!startingStyleOnly && pseudo === null && el.namespace === 'svg') {
      const svgProperties = [
        'color', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width',
        'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'lighting-color', 'color-interpolation-filters',
        'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
        'clip-rule', 'paint-order', 'vector-effect', 'color-interpolation',
        'font-family', 'font-size', 'font-style', 'font-weight', 'visibility', 'opacity',
      ];
      let hintOrder = 0;
      for (const prop of svgProperties) {
        const value = el.getAttribute(prop);
        if (value === null) continue;
        out.push({
          prop, value, important: false, origin: 'presentational',
          specificity: [0, 0, 0], order: -2000 + hintOrder++, inlineOrder: 0, layerIndex: null, pseudo: null,
        });
      }
    }
    // Inline (solo para el elemento real)
    if (!startingStyleOnly && pseudo === null && el.style) {
      let inlineOrder = 0;
      for (const [prop, value] of (el.style as any).entries()) {
        out.push({
          prop, value: value.replace(/\s*!important\s*$/i, ''), important: /!\s*important\s*$/i.test(value),
          origin: 'inline', specificity: [1, 0, 0], order: 0, inlineOrder: inlineOrder++, layerIndex: null, pseudo: null,
        });
      }
    }
    return out;
  }

  private computeCustomProperties(decls: CollectedDecl[], parentStyle: ComputedStyle | null, inspector?: InspectorCascadeTrace): ComputedCustomPropertySnapshot {
    // A child with no custom-property declarations and no registered property
    // resets inherits the already resolved values exactly. Share only snapshots
    // that contain no remaining var()/env() syntax and were never exposed as a
    // mutable public Map; any exposed style retains the original copy path.
    if (!inspector && parentStyle && this.registeredProperties.size === 0 &&
        !decls.some(d => d.prop.startsWith('--'))) {
      const shared = shareComputedCustomProperties(parentStyle);
      if (shared) return { values: shared, shared: true, stable: true };
    }
    const inherited = parentStyle ? customPropertySnapshot(parentStyle).values : new Map<string, string>();
    const customProps = new Map(inherited);
    for (const registration of this.registeredProperties.values()) {
      if (!registration.inherits) customProps.delete(registration.name);
      if (!customProps.has(registration.name) && registration.initialValue !== null &&
          propertySyntaxMatches(registration.syntax, registration.initialValue)) {
        customProps.set(registration.name, registration.initialValue);
      }
    }

    const candidatesByName = new Map<string, CascadeCandidate[]>();
    for (const d of decls) {
      if (!d.prop.startsWith('--')) continue;
      const registration = this.registeredProperties.get(d.prop);
      if (registration && !/^(inherit|initial|unset|revert|revert-layer)$/i.test(d.value.trim()) &&
          !propertySyntaxMatches(registration.syntax, d.value)) { inspector?.invalid(d); continue; }
      inspector?.candidate(d);
      const candidates = candidatesByName.get(d.prop) ?? [];
      candidates.push({
        value: d.value, important: d.important, origin: d.origin, spec: d.specificity,
        order: d.order, inlineOrder: d.inlineOrder, layerIndex: d.layerIndex,
        ...(inspector ? {inspectorSource:d, inspectorProperty:d.prop} : {}),
      });
      candidatesByName.set(d.prop, candidates);
    }
    for (const [name, candidates] of candidatesByName) {
      const selected = selectCascadeCandidate(candidates, inspector && (candidate => inspector.rollback(candidate)));
      if (!selected) continue;
      const value = selected.value.trim();
      const lower = value.toLowerCase();
      const registration = this.registeredProperties.get(name);
      inspector?.winner(selected, lower === 'inherit' || lower === 'unset' && (registration?.inherits ?? true),
        lower === 'initial' || lower === 'unset' && registration?.inherits === false);
      if (lower === 'inherit' || lower === 'unset' && (registration?.inherits ?? true)) {
        const parentValue = inherited.get(name);
        if (parentValue === undefined) customProps.delete(name);
        else customProps.set(name, parentValue);
      } else if (lower === 'initial' || lower === 'unset') {
        const resetValue = registration?.initialValue ?? undefined;
        if (resetValue === undefined) customProps.delete(name);
        else customProps.set(name, resetValue);
      } else {
        customProps.set(name, value);
      }
    }

    for (const [name, value] of [...customProps]) {
      const resolved = this.substituteVariables(value, customProps, new Set());
      const result = resolved ?? this.registeredProperties.get(name)?.initialValue;
      if (result == null) customProps.delete(name);
      else customProps.set(name, result);
    }
    let stable = true;
    for (const value of customProps.values()) {
      if (value.includes('var(') || /env\(/i.test(value)) { stable = false; break; }
    }
    return { values: customProps, shared: false, stable };
  }

  private matchRule(
    el: Element, rule: StyleRule, origin: 'ua' | 'author', out: any[], selIndex: number,
    wantedPseudo: string | null, scopeRoot: Element, scopeProximity: number,
    passBudget?: SelectorMatchBudget, trackInspector = false,
  ) {
    const complex = rule.selectors[selIndex];
    const selectorBudget = passBudget
      ? createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK, passBudget)
      : undefined;
    const pe = matchForStyle(el, complex, scopeRoot, !!rule.scopes?.length, rule.namespaces, selectorBudget);
    if (pe === false) return; // el selector no coincide con este elemento
    if (pe !== wantedPseudo) {
      // regla para otro pseudoelemento (o para el elemento cuando buscamos pseudo)
      return;
    }
    if (pe !== null && pe !== 'before' && pe !== 'after' && pe !== 'first-letter' && pe !== 'marker' && pe !== 'placeholder' && pe !== 'selection' && pe !== 'backdrop') {
      return;
    }
    const spec = rule.specificities[selIndex] ?? [0, 0, 0];
    for (let declarationIndex = 0; declarationIndex < rule.declarations.length; declarationIndex++) {
      const d = rule.declarations[declarationIndex];
      out.push({
        prop: d.prop, value: d.value, important: d.important,
        // declarations posteriores del mismo selector ganan a las previas,
        // también cuando una es shorthand y otra longhand.
        origin, specificity: spec, order: (rule.cascadeOrder ?? rule.order) * 1_000_000 + selIndex * 1_000 + declarationIndex,
        inlineOrder: 0, layerIndex: rule.layerOrder ?? null, scopeProximity,
        pseudo: pe,
        sheetUrl: rule.sheetUrl,
        ...(trackInspector ? {inspectorDeclaration:d} : {}),
      });
    }
    // Registrar uso para devtools (solo reglas sin pseudoelemento)
    if (pe === null) {
      el._usedRules = el._usedRules ?? [];
      el._usedRules.push({ rule, specificity: spec, declarations: rule.declarations });
    }
  }

  /** Calcula el estilo computado de un pseudoelemento (::before / ::after). */
  computePseudoStyle(el: Element, parentCs: ComputedStyle | null, kind: 'before' | 'after' | 'first-letter' | 'marker' | 'placeholder' | 'selection' | 'backdrop'): ComputedStyle | null {
    const decls = this.collectDeclarations(el, kind);
    if (decls.length === 0) return null;
    // cascada igual que computeStyle
    const customSnapshot = this.computeCustomProperties(decls, parentCs);
    const customProps = customSnapshot.values;
    const normalDecls: CollectedDecl[] = [];
    for (const d of decls) {
      if (!d.prop.startsWith('--')) normalDecls.push(d);
    }
    const logicalFlow = this.logicalFlow(normalDecls, parentCs, customProps);
    if (normalDecls.length === 0) return null;
    const viewport = this.ctx.viewport;
    const rootFs = this.ctx.rootFontSize;
    const parentFontSize = parentCs?.fontSizePx ?? 16;
    const expandedCandidates = new Map<string, CascadeCandidate[]>();
    let usesContainerUnits = false;
    for (const d of normalDecls) {
      const value = this.resolveVars(d.value, customProps, new Set());
      if (!usesContainerUnits) usesContainerUnits = containsContainerQueryUnit(value);
      const base: CascadeCandidate = {
        value: '', important: d.important, origin: d.origin,
        spec: d.specificity, order: d.order, inlineOrder: d.inlineOrder, layerIndex: d.layerIndex,
        scopeProximity: d.scopeProximity, sheetUrl: d.sheetUrl,
      };
      for (const [longhand, longhandValue] of expandWideDeclaration(d.prop, value, logicalFlow)) {
        const candidates = expandedCandidates.get(longhand) ?? [];
        candidates.push({ ...base, value: longhandValue });
        expandedCandidates.set(longhand, candidates);
      }
    }
    const querySizes = usesContainerUnits ? this.ctx.queryContainerSizes?.(el) ?? null : null;
    const fontSizeCandidate = selectCascadeCandidate(expandedCandidates.get('font-size') ?? []);
    const fontSizePx = !fontSizeCandidate || fontSizeCandidate.value === 'inherit' || fontSizeCandidate.value === 'unset'
      ? parentFontSize
      : this.resolveFontSize(
        fontSizeCandidate.value === 'initial' ? (INITIAL_VALUES['font-size'] ?? '16px') : fontSizeCandidate.value,
        parentFontSize, rootFs, viewport, querySizes,
      );
    const pseudoEl = elementForPseudo(el, kind);
    const computed = new Map<string, string>();
    if (parentCs) {
      for (const [p, v] of parentCs.longhands) {
        if (INHERITED.has(p)) computed.set(p, v);
      }
    }
    computed.set('color', parentCs?.get('color') ?? '#000000');
    const selfCs = new ComputedStyle(pseudoEl as Element, computed, customProps);
    computedCustomProperties.set(selfCs, customSnapshot);
    selfCs.parentFontSize = parentFontSize;
    selfCs.parentWeight = parentCs?.fontWeight ?? 400;
    selfCs.viewportRef = viewport;
    selfCs.rootFontSizeRef = rootFs;
    selfCs.queryContainerSizes = querySizes;
    const resolveCtx: ResolveContext = {
      fontSize: fontSizePx, rootFontSize: rootFs,
      viewportW: viewport.width, viewportH: viewport.height,
      ...queryContainerResolveContext(querySizes),
    };
    for (const [prop, candidates] of candidatesWithColorContextFirst(expandedCandidates)) {
      const selected = selectCascadeCandidate(candidates);
      if (!selected) continue;
      const value = selected.value;
      const finalValue = value === 'inherit' ? (parentCs?.get(prop) ?? INITIAL_VALUES[prop] ?? '')
        : value === 'initial' ? (INITIAL_VALUES[prop] ?? '')
        : value === 'unset' ? (INHERITED.has(prop) ? (parentCs?.get(prop) ?? INITIAL_VALUES[prop] ?? '') : (INITIAL_VALUES[prop] ?? ''))
        : CSS_WIDE_KEYWORDS.has(value) ? ''
        : this.computeValue(prop, value, resolveCtx, computed, parentCs);
      if (finalValue) computed.set(prop, finalValue);
      if (finalValue && /url\(/i.test(finalValue)) selfCs._resourceBases.set(prop, selected.sheetUrl ?? null);
    }
    computed.set('font-size', `${Math.round(fontSizePx * 100) / 100}px`);
    for (const [p, v] of Object.entries(INITIAL_VALUES)) {
      if (!computed.has(p) && p !== 'font-size') computed.set(p, v);
    }
    selfCs.longhands = computed;
    selfCs.containerType = (computed.get('container-type') ?? 'normal').toLowerCase();
    return selfCs;
  }
}

function elementForPseudo(el: Element, kind: string): Element {
  // Elemento ficticio para sostener el estilo (no está en el árbol)
  const { elementWithStyle } = { elementWithStyle: null as any };
  void elementWithStyle;
  const fake = el; // usamos el propio elemento como portador del estilo
  (fake as any)._pseudoKind = kind;
  return fake;
}

interface CascadeCandidate {
  value: string;
  important: boolean;
  origin: CollectedDecl['origin'];
  spec: [number, number, number];
  order: number;
  inlineOrder: number;
  layerIndex: number | null;
  scopeProximity?: number;
  sheetUrl?: string | null;
  inspectorSource?: CollectedDecl;
  inspectorProperty?: string;
}

function candidatesWithColorContextFirst(
  candidates: Map<string, CascadeCandidate[]>,
): Iterable<[string, CascadeCandidate[]]> {
  // System colors can depend on color-scheme, and currentColor depends on
  // color. Keep the common case allocation-free and order those declarations
  // only when this element authored them out of dependency order.
  const hasScheme = candidates.has('color-scheme');
  const hasColor = candidates.has('color');
  if (!hasScheme && !hasColor) return candidates;
  const desired = hasScheme ? ['color-scheme', ...(hasColor ? ['color'] : [])] : ['color'];
  const current = [...candidates.keys()].slice(0, desired.length);
  if (desired.every((property, index) => current[index] === property)) return candidates;
  const entries = [...candidates.entries()];
  entries.sort(([first], [second]) => {
    const rank = (property: string) => property === 'color-scheme' ? 0 : property === 'color' ? 1 : 2;
    return rank(first) - rank(second);
  });
  return entries;
}

// Nivel de origen+importancia, de menor a mayor prioridad. Las prioridades de
// origen se invierten para !important (CSS Cascading 4, §6.1):
// normal UA < pista < autor < inline < !important autor < !important inline
// < !important UA.
function originLevel(c: CascadeCandidate): number {
  // Las pistas de presentación (atributos width/height/bgcolor/align del HTML)
  // quedan por debajo del CSS del autor pero por encima de la hoja del UA,
  // igual que en los navegadores.
  if (c.important) {
    // Important declarations reverse origin precedence: user-agent !important
    // wins over author !important. Inline importance stays above author rules
    // but below user-agent importance, as part of the author origin.
    if (c.origin === 'ua') return 7;
    if (c.origin === 'inline') return 6;
    if (c.origin === 'author') return 5;
    return 4;
  }
  if (c.origin === 'inline') return 3;
  if (c.origin === 'author') return 2;
  if (c.origin === 'presentational') return 1;
  return 0;
}

function cascadeRank(c: CascadeCandidate): number[] {
  // Las capas se comparan antes de especificidad. El orden se invierte para
  // !important; las reglas importantes sin capa quedan por debajo de las
  // reglas importantes de cualquier capa.
  const layerPriority = c.important
    ? (c.layerIndex === null ? Number.NEGATIVE_INFINITY : -c.layerIndex)
    : (c.layerIndex === null ? Number.POSITIVE_INFINITY : c.layerIndex);
  return [
    originLevel(c),
    layerPriority,
    c.spec[0], c.spec[1], c.spec[2],
    -(c.scopeProximity ?? Number.MAX_SAFE_INTEGER),
    c.order,
    c.inlineOrder,
  ];
}

function cascadeOriginGroup(origin: CascadeCandidate['origin']): number {
  return origin === 'ua' ? 0 : 1;
}

/**
 * Selects the winning value while honoring the cascade rollback keywords.
 * `revert` removes the current origin. `revert-layer` removes the current
 * layer and all later layers in source layer order, then resumes the cascade.
 */
function selectCascadeCandidate(candidates: CascadeCandidate[], onRollback?: (candidate: CascadeCandidate)=>void): CascadeCandidate | null {
  // Most computed longhands have a single non-rollback declaration. Avoid
  // allocating a copy of that common stack for every property on every node.
  let remaining = candidates;
  while (remaining.length > 0) {
    let best = remaining[0];
    for (let i = 1; i < remaining.length; i++) {
      if (winsCascade(remaining[i], best)) best = remaining[i];
    }
    const keyword = best.value.trim().toLowerCase();
    if (keyword === 'revert') {
      onRollback?.(best);
      const group = cascadeOriginGroup(best.origin);
      remaining = remaining.filter(candidate => cascadeOriginGroup(candidate.origin) < group);
      continue;
    }
    if (keyword === 'revert-layer') {
      onRollback?.(best);
      const group = cascadeOriginGroup(best.origin);
      const cutoff = best.layerIndex ?? Number.POSITIVE_INFINITY;
      remaining = remaining.filter(candidate => {
        if (cascadeOriginGroup(candidate.origin) !== group) return true;
        const candidateLayer = candidate.layerIndex ?? Number.POSITIVE_INFINITY;
        return candidateLayer < cutoff;
      });
      continue;
    }
    return best;
  }
  return null;
}

export function isSupportedPropertySyntax(syntax: string): boolean {
  if (syntax.trim() === '*') return true;
  const types = new Set([
    'length', 'number', 'percentage', 'length-percentage', 'color', 'image', 'url', 'string',
    'integer', 'angle', 'time', 'resolution', 'transform-function', 'transform-list', 'custom-ident',
  ]);
  const alternatives = syntax.split('|').map(part => part.trim()).filter(Boolean);
  return alternatives.length > 0 && alternatives.every(alternative => {
    const match = /^<([-\w]+)>(?:\s*([+#]))?$/.exec(alternative);
    return !!match && types.has(match[1]);
  });
}

export function isComputationallyIndependentInitialValue(value: string): boolean {
  return !/\b(?:currentcolor|light-dark|var|env|attr|anchor-size)\s*\(/i.test(value) &&
    !/[-+]?(?:\d*\.)?\d+(?:rem|em|ex|ch|ic|cap|lh|rlh|cqw|cqh|cqi|cqb|cqmin|cqmax)\b/i.test(value);
}

export function propertySyntaxMatches(syntax: string, rawValue: string): boolean {
  const value = rawValue.trim();
  if (!value) return false;
  if (syntax === '*') return !/[{};]/.test(value);
  const alternatives = syntax.split('|').map(part => part.trim()).filter(Boolean);
  return alternatives.some(alternative => {
    const modifier = /([+#])$/.exec(alternative)?.[1] ?? '';
    const type = modifier ? alternative.slice(0, -1).trim() : alternative;
    const values = modifier === '#'
      ? splitTopLevel(value, ',').map(part => part.trim())
      : modifier === '+'
        ? splitCssWhitespaceTopLevel(value)
        : [value];
    if (values.some(part => !part)) return false;
    type ValueDimension = 'number' | 'length' | 'percentage' | 'length-percentage' | 'angle' | 'time' | 'resolution' | 'invalid';
    const compatibleDimension = (dimensions: ValueDimension[]): ValueDimension => {
      if (!dimensions.length || dimensions.includes('invalid')) return 'invalid';
      if (dimensions.every(dimension => dimension === dimensions[0])) return dimensions[0];
      return dimensions.every(dimension => dimension === 'length' || dimension === 'percentage' || dimension === 'length-percentage')
        ? 'length-percentage' : 'invalid';
    };
    const calcDimension = (node: CalcNode): ValueDimension => {
      if (node.t === 'num') return 'number';
      if (node.t === 'pct') return 'percentage';
      if (node.t === 'len') {
        const unit = node.unit.toLowerCase();
        if (/^(?:px|em|rem|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|dvw|dvh|dvi|dvb|dvmin|dvmax|vw|vh|vmin|vmax|cqw|cqh|cqi|cqb|cqmin|cqmax|ex|ch|ic|cap|lh|rlh|pt|pc|in|cm|mm|q)$/i.test(unit)) return 'length';
        if (/^(?:deg|grad|rad|turn)$/i.test(unit)) return 'angle';
        if (/^(?:ms|s)$/i.test(unit)) return 'time';
        if (/^(?:dpi|dpcm|dppx|x)$/i.test(unit)) return 'resolution';
        return 'invalid';
      }
      if (node.t === 'fn') {
        const dimensions = node.args.map(calcDimension);
        if (dimensions.includes('invalid')) return 'invalid';
        switch (node.kind) {
          case 'min': case 'max': return dimensions.length >= 1 ? compatibleDimension(dimensions) : 'invalid';
          case 'clamp': return dimensions.length === 3 ? compatibleDimension(dimensions) : 'invalid';
          case 'round': case 'mod': case 'rem': return dimensions.length === 2 ? compatibleDimension(dimensions) : 'invalid';
          case 'abs': return dimensions.length === 1 ? dimensions[0] : 'invalid';
          case 'sign': return dimensions.length === 1 ? 'number' : 'invalid';
          case 'sin': case 'cos': case 'tan':
            return dimensions.length === 1 && (dimensions[0] === 'angle' || dimensions[0] === 'number') ? 'number' : 'invalid';
          case 'asin': case 'acos': case 'atan':
            return dimensions.length === 1 && dimensions[0] === 'number' ? 'angle' : 'invalid';
          case 'atan2': return dimensions.length === 2 && compatibleDimension(dimensions) !== 'invalid' ? 'angle' : 'invalid';
          case 'pow': return dimensions.length === 2 && dimensions.every(dimension => dimension === 'number') ? 'number' : 'invalid';
          case 'sqrt': case 'exp':
            return dimensions.length === 1 && dimensions[0] === 'number' ? 'number' : 'invalid';
          case 'log':
            return (dimensions.length === 1 || dimensions.length === 2) && dimensions.every(dimension => dimension === 'number')
              ? 'number' : 'invalid';
          case 'hypot': return dimensions.length >= 1 ? compatibleDimension(dimensions) : 'invalid';
        }
      }
      if (node.t !== 'bin') return 'invalid';
      const left = calcDimension(node.l), right = calcDimension(node.r);
      if (node.op === '+' || node.op === '-') {
        return compatibleDimension([left, right]);
      }
      if (node.op === '*') {
        if (left === 'number') return right;
        if (right === 'number') return left;
        return 'invalid';
      }
      if (right === 'number') return left;
      if (left === right && left !== 'invalid') return 'number';
      return 'invalid';
    };
    const dimensionOf = (part: string): ValueDimension | 'zero' => {
      const direct = part.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z]+|%)?$/i);
      if (direct) {
        const unit = (direct[2] ?? '').toLowerCase();
        if (!unit) return Number(direct[1]) === 0 ? 'zero' : 'number';
        if (unit === '%') return 'percentage';
        if (/^(?:px|em|rem|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|dvw|dvh|dvi|dvb|dvmin|dvmax|vw|vh|vmin|vmax|cqw|cqh|cqi|cqb|cqmin|cqmax|ex|ch|ic|cap|lh|rlh|pt|pc|in|cm|mm|q)$/i.test(unit)) return 'length';
        if (/^(?:deg|grad|rad|turn)$/i.test(unit)) return 'angle';
        if (/^(?:ms|s)$/i.test(unit)) return 'time';
        if (/^(?:dpi|dpcm|dppx|x)$/i.test(unit)) return 'resolution';
        return 'invalid';
      }
      if (/^(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)\(/i.test(part)) {
        const calc = part.match(/^calc\(([\s\S]*)\)$/i);
        const expression = parseCalcExpression(calc ? calc[1] : part);
        return expression ? calcDimension(expression) : 'invalid';
      }
      return 'invalid';
    };
    const matches = (part: string): boolean => {
      const dimension = dimensionOf(part);
      const numericCalculation = (value: string): number | null => {
        if (value === '0') return 0;
        const calc = value.match(/^calc\(([\s\S]*)\)$/i);
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return Number(value);
        const expression = parseCalcExpression(calc ? calc[1] : value);
        if (!expression || calcDimension(expression) !== 'number') return null;
        const result = resolveCalc(expression, { fontSize: 16, rootFontSize: 16, viewportW: 0, viewportH: 0 }, 'x');
        return Number.isFinite(result) ? result : null;
      };
      if (type === '<number>') {
        return (dimension === 'number' || dimension === 'zero') && numericCalculation(part) !== null;
      }
      if (type === '<integer>') {
        if (/^[+-]?\d+$/.test(part)) return true;
        if (!/^(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)\(/i.test(part) || dimension !== 'number') return false;
        return numericCalculation(part) !== null;
      }
      if (type === '<percentage>') return dimension === 'percentage';
      if (type === '<length>' || type === '<length-percentage>') {
        return dimension === 'length' || dimension === 'zero' ||
          type === '<length-percentage>' && (dimension === 'percentage' || dimension === 'length-percentage');
      }
      if (type === '<color>') return parseColor(part) !== null;
      if (type === '<image>') return parseGradient(part) !== null || /^url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)$/i.test(part);
      if (type === '<url>') return /^url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)$/i.test(part);
      if (type === '<angle>') return dimension === 'angle' || part === '0';
      if (type === '<time>') return dimension === 'time';
      if (type === '<resolution>') return dimension === 'resolution';
      if (type === '<custom-ident>') {
        const tokens = tokenizeCss(part).filter(token => token.type !== 'whitespace' && token.type !== 'eof');
        const identifier = tokens.length === 1 && tokens[0].type === 'ident' ? tokens[0].value : '';
        return !!identifier && !/^(initial|inherit|unset|revert|revert-layer|default)$/i.test(identifier);
      }
      if (type === '<transform-function>') {
        return part.toLowerCase() !== 'none' && splitCssWhitespaceTopLevel(part).length === 1 && parseTransform(part) !== null;
      }
      if (type === '<transform-list>') return part.toLowerCase() === 'none' || parseTransform(part) !== null;
      if (type === '<string>') return /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/.test(part);
      return false;
    };
    return values.every(matches);
  });
}

function winsCascade(a: CascadeCandidate, b: CascadeCandidate): boolean {
  const ra = cascadeRank(a), rb = cascadeRank(b);
  for (let i = 0; i < ra.length; i++) {
    if (ra[i] !== rb[i]) return ra[i] > rb[i];
  }
  return false;
}

const LENGTH_PROPS = new Set([
  'inline-size', 'block-size', 'min-inline-size', 'max-inline-size', 'min-block-size', 'max-block-size',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'margin-block-start', 'margin-block-end', 'margin-inline-start', 'margin-inline-end',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'padding-block-start', 'padding-block-end', 'padding-inline-start', 'padding-inline-end',
  'inset-block-start', 'inset-block-end', 'inset-inline-start', 'inset-inline-end',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-block-start-width', 'border-block-end-width', 'border-inline-start-width', 'border-inline-end-width',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'border-start-start-radius', 'border-start-end-radius', 'border-end-start-radius', 'border-end-end-radius',
  'text-indent', 'outline-width', 'outline-offset', 'top', 'right', 'bottom', 'left',
  'row-gap', 'column-gap', 'flex-basis', 'column-width', 'column-height', 'column-rule-width', 'row-rule-width', 'border-spacing',
]);

/** Caché de colores parseados (valor CSS → string rgba). */
const COLOR_MEMO = new Map<string, string>();

/** Caché de expansión de shorthands (prop+valor → longhands). */
const SHORTHAND_MEMO = new Map<string, Array<[string, string]>>();

export function expandShorthandCached(prop: string, value: string): Array<[string, string]> {
  const key = prop + '\u0000' + value;
  const hit = SHORTHAND_MEMO.get(key);
  if (hit) return hit;
  const out = expandShorthand(prop, value);
  if (SHORTHAND_MEMO.size < 8192) SHORTHAND_MEMO.set(key, out);
  return out;
}

function betterThan(a: CollectedDecl, b: CollectedDecl): boolean {
  return winsCascade(
    { value: a.value, important: a.important, origin: a.origin, spec: a.specificity, order: a.order, inlineOrder: a.inlineOrder, layerIndex: a.layerIndex, scopeProximity: a.scopeProximity },
    { value: b.value, important: b.important, origin: b.origin, spec: b.specificity, order: b.order, inlineOrder: b.inlineOrder, layerIndex: b.layerIndex, scopeProximity: b.scopeProximity },
  );
}

/** Resolve every enclosing @scope and return the innermost scope distance. */
function resolveRuleScope(
  el: Element,
  scopes: ScopeCondition[],
  passBudget?: SelectorMatchBudget,
): { root: Element; proximity: number } | null {
  const documentRoot = (el.ownerDocument as any)?.documentElement as Element | undefined;
  const budget = createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK, passBudget);
  let innermostRoot = documentRoot ?? el;
  let innermostDistance = 0;
  let enclosingRoot: Element | null = null;
  try {
    for (const scope of scopes) {
      let root: Element | null = null;
      let distance = 0;
      if (!scope.start) {
        root = enclosingRoot ?? documentRoot ?? el;
        let node: Element | null = el;
        while (node && node !== root) {
          chargeSelectorMatchBudget(budget);
          distance++;
          node = node.parentElement;
        }
        if (node !== root) return null;
      } else {
        let node: Element | null = el;
        while (node) {
          chargeSelectorMatchBudget(budget);
          for (const selector of scope.start) {
            if (matchesComplex(node, selector, node, false, scope.namespaces, budget)) {
              root = node;
              break;
            }
          }
          if (root || node === enclosingRoot) break;
          distance++;
          node = node.parentElement;
        }
        if (!root) return null;
      }

      if (scope.limit) {
        let node: Element | null = el;
        while (node && node !== root) {
          chargeSelectorMatchBudget(budget);
          for (const selector of scope.limit) {
            if (matchesComplex(node, selector, root, true, scope.namespaces, budget)) return null;
          }
          node = node.parentElement;
        }
      }

      enclosingRoot = root;
      innermostRoot = root;
      innermostDistance = distance;
    }
  } catch (error) {
    if (error instanceof SelectorMatchBudgetExceededError) return null;
    throw error;
  }
  return scopes.length ? { root: innermostRoot, proximity: innermostDistance } : null;
}

export function isShorthand(prop: string): boolean {
  return SHORTHANDS.has(prop);
}

export const SHORTHANDS = new Set([
  'marker',
  'all', 'margin', 'padding', 'inset', 'border', 'border-width', 'border-style', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-radius', 'border-image', 'overflow', 'overscroll-behavior', 'gap', 'flex', 'flex-flow', 'place-items',
  'place-content', 'place-self', 'text-decoration', 'font', 'background',
  'columns', ...gapRuleShorthands.keys(),
  'transition', 'animation', 'outline', 'list-style', 'grid-area', 'grid-row', 'grid-column', 'grid-template', 'grid',
  'border-block', 'border-inline',
  'border-block-width', 'border-block-style', 'border-block-color',
  'border-inline-width', 'border-inline-style', 'border-inline-color',
  'border-block-start', 'border-block-end', 'border-inline-start', 'border-inline-end',
  'margin-block', 'margin-inline', 'padding-block', 'padding-inline',
  'scroll-padding', 'scroll-margin', 'scroll-padding-block', 'scroll-padding-inline',
  'scroll-margin-block', 'scroll-margin-inline',
  'inset-block', 'inset-inline', 'container',
  'contain-intrinsic-size', 'text-align', 'text-wrap', 'white-space',
]);

function findTopLevelComma(s: string): number {
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = 0; i < s.length; i++) {
    if (escaped) { escaped = false; continue; }
    if (s[i] === '\\') { escaped = true; continue; }
    if (quote) { if (s[i] === quote) quote = ''; continue; }
    if (s[i] === '"' || s[i] === "'") { quote = s[i]; continue; }
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) return i;
  }
  return -1;
}

function findVarFunction(source: string, from: number): { start: number; open: number; close: number } | null {
  let quote = '';
  let escaped = false;
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (source.slice(i, i + 4).toLowerCase() !== 'var(') continue;
    if (i > 0 && /[\w-]/.test(source[i - 1])) continue;
    let depth = 0, innerQuote = '', innerEscape = false;
    for (let j = i + 4; j < source.length; j++) {
      const inner = source[j];
      if (innerEscape) { innerEscape = false; continue; }
      if (inner === '\\') { innerEscape = true; continue; }
      if (innerQuote) { if (inner === innerQuote) innerQuote = ''; continue; }
      if (inner === '"' || inner === "'") { innerQuote = inner; continue; }
      if (inner === '(') depth++;
      else if (inner === ')') {
        if (depth === 0) return { start: i, open: i + 3, close: j };
        depth--;
      }
    }
    return null;
  }
  return null;
}

function rgbaStr(c: Color): string {
  const r = Math.round(c.r), g = Math.round(c.g), b = Math.round(c.b);
  if (c.a >= 1) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(c.a * 1000) / 1000})`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Normaliza una expresión calc resolviendo lo que pueda. */
function normalizeCalc(node: any, ctx: ResolveContext): string {
  // Sin % (que requiere containerW/containerH reales) puede resolverse
  const hasPercent = (n: any): boolean => {
    if (n.t === 'pct') return true;
    if (n.t === 'bin') return hasPercent(n.l) || hasPercent(n.r);
    return false;
  };
  if (!hasPercent(node)) {
    const fullCtx: ResolveContext = { ...ctx, containerW: 0, containerH: 0 };
    const px = resolveCalc(node, fullCtx, 'x');
    return `${round2(px)}px`;
  }
  // con %: devolver representación canónica para resolver en layout
  return serializeCalcNode(node);
}

export function serializeCalcNode(node: any): string {
  switch (node.t) {
    case 'num': return `${node.num}`;
    case 'len': return `${node.num}${node.unit}`;
    case 'pct': return `${node.num}%`;
    case 'bin': return `calc(${serializeCalcNode(node.l)} ${node.op} ${serializeCalcNode(node.r)})`;
  }
  return '0px';
}

type MediaViewport = {
  width: number;
  height: number;
  devicePixelRatio?: number;
  colorScheme?: 'light' | 'dark';
  reducedMotion?: 'no-preference' | 'reduce';
  prefersContrast?: 'no-preference' | 'more' | 'less' | 'custom';
  forcedColors?: 'none' | 'active';
  invertedColors?: 'none' | 'inverted';
  pointer?: 'none' | 'coarse' | 'fine';
  anyPointer?: Array<'coarse' | 'fine'>;
  hover?: 'none' | 'hover';
  anyHover?: 'none' | 'hover';
  displayMode?: 'browser' | 'fullscreen' | 'minimal-ui' | 'standalone';
  update?: 'none' | 'slow' | 'fast';
  scripting?: 'none' | 'initial-only' | 'enabled';
};

function mediaLengthPixels(raw: string, viewport: MediaViewport): number {
  const match = raw.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(px|in|cm|mm|q|pt|pc|em|rem|vw|vh|vmin|vmax)?$/i);
  if (!match) return Number.NaN;
  const value = Number(match[1]);
  switch ((match[2] ?? 'px').toLowerCase()) {
    case 'px': return value;
    case 'in': return value * 96;
    case 'cm': return value * 96 / 2.54;
    case 'mm': return value * 96 / 25.4;
    case 'q': return value * 96 / 101.6;
    case 'pt': return value * 96 / 72;
    case 'pc': return value * 16;
    case 'em': case 'rem': return value * 16;
    case 'vw': return value * viewport.width / 100;
    case 'vh': return value * viewport.height / 100;
    case 'vmin': return value * Math.min(viewport.width, viewport.height) / 100;
    case 'vmax': return value * Math.max(viewport.width, viewport.height) / 100;
    default: return Number.NaN;
  }
}

function mediaResolutionDppx(raw: string): number {
  const match = raw.trim().match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+))(dppx|dpi|dpcm)$/i);
  if (!match) return Number.NaN;
  const value = Number(match[1]);
  switch (match[2].toLowerCase()) {
    case 'dppx': return value;
    case 'dpi': return value / 96;
    case 'dpcm': return value * 2.54 / 96;
    default: return Number.NaN;
  }
}

function mediaAspectRatio(raw: string): number {
  const parts = raw.trim().match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+))\s*\/\s*([+]?(?:\d+(?:\.\d*)?|\.\d+))$/);
  if (!parts) return Number.NaN;
  const numerator = Number(parts[1]), denominator = Number(parts[2]);
  return denominator > 0 ? numerator / denominator : Number.NaN;
}

function mediaFeatureNumber(name: string, value: string, viewport: MediaViewport): number {
  switch (name) {
    case 'width': case 'device-width': return mediaLengthPixels(value, viewport);
    case 'height': case 'device-height': return mediaLengthPixels(value, viewport);
    case 'min-width': case 'max-width': case 'min-device-width': case 'max-device-width':
      case 'min-height': case 'max-height': case 'min-device-height': case 'max-device-height':
      return mediaLengthPixels(value, viewport);
    case 'aspect-ratio': return mediaAspectRatio(value);
    case 'resolution': return mediaResolutionDppx(value);
    case 'min-resolution': case 'max-resolution': return mediaResolutionDppx(value);
    case 'color': case 'color-index': case 'monochrome': return Number(value);
    default: return Number.NaN;
  }
}

function mediaFeatureValue(name: string, viewport: MediaViewport): number {
  switch (name) {
    case 'width': case 'device-width': return viewport.width;
    case 'height': case 'device-height': return viewport.height;
    case 'aspect-ratio': return viewport.height > 0 ? viewport.width / viewport.height : Number.NaN;
    case 'resolution': return viewport.devicePixelRatio ?? 1;
    // El canvas que aloja el motor pinta en un espacio de color sRGB de 24 bits.
    case 'color': return 24;
    case 'color-index': case 'monochrome': return 0;
    default: return Number.NaN;
  }
}

function compareMediaValues(actual: number, operator: '<' | '<=' | '=' | '>=' | '>', expected: number): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  switch (operator) {
    case '<': return actual < expected;
    case '<=': return actual <= expected;
    case '=': return actual === expected;
    case '>=': return actual >= expected;
    case '>': return actual > expected;
  }
}

/** Evalúa una condición @media contra el viewport actual. */
export function evaluateMedia(cond: MediaCondition | null, viewport: MediaViewport): boolean {
  if (!cond) return true;
  switch (cond.kind) {
    case 'always': return true;
    case 'and': return cond.of.every(c => evaluateMedia(c, viewport));
    case 'or': return cond.of.some(c => evaluateMedia(c, viewport));
    case 'not': return !evaluateMedia(cond.of, viewport);
    case 'mediaType': return cond.type === 'screen';
    case 'range': {
      const actual = mediaFeatureValue(cond.feature, viewport);
      return cond.comparisons.every(comparison => compareMediaValues(
        actual, comparison.operator, mediaFeatureNumber(cond.feature, comparison.value, viewport),
      ));
    }
    case 'feature': {
      const { name, value } = cond.feature;
      const num = mediaFeatureNumber(name, value, viewport);
      switch (name) {
        case 'min-width': case 'min-device-width': return viewport.width >= num;
        case 'max-width': case 'max-device-width': return viewport.width <= num;
        case 'min-height': case 'min-device-height': return viewport.height >= num;
        case 'max-height': case 'max-device-height': return viewport.height <= num;
        case 'width': case 'device-width': return value ? viewport.width === num : viewport.width > 0;
        case 'height': case 'device-height': return value ? viewport.height === num : viewport.height > 0;
        case 'aspect-ratio': return value ? mediaFeatureValue(name, viewport) === num : Number.isFinite(mediaFeatureValue(name, viewport));
        case 'resolution': return value ? (viewport.devicePixelRatio ?? 1) === num : (viewport.devicePixelRatio ?? 1) > 0;
        case 'min-resolution': return (viewport.devicePixelRatio ?? 1) >= mediaResolutionDppx(value);
        case 'max-resolution': return (viewport.devicePixelRatio ?? 1) <= mediaResolutionDppx(value);
        case 'color': case 'color-index': case 'monochrome': return value ? mediaFeatureValue(name, viewport) === num : mediaFeatureValue(name, viewport) > 0;
        case 'orientation': return value === 'landscape' ? viewport.width >= viewport.height
          : value === 'portrait' && viewport.height > viewport.width;
        case 'prefers-color-scheme': return value === (viewport.colorScheme ?? 'light');
        case 'hover': return value ? value === (viewport.hover ?? 'hover') : (viewport.hover ?? 'hover') !== 'none';
        case 'any-hover': return value ? value === (viewport.anyHover ?? 'hover') : (viewport.anyHover ?? 'hover') !== 'none';
        case 'pointer': return value ? value === (viewport.pointer ?? 'fine') : (viewport.pointer ?? 'fine') !== 'none';
        case 'any-pointer': {
          const available = viewport.anyPointer ?? ['fine'];
          return value === 'none' ? available.length === 0
            : value ? available.includes(value as 'coarse' | 'fine') : available.length > 0;
        }
        case 'display-mode': return value === (viewport.displayMode ?? 'browser');
        case 'prefers-reduced-motion': return value === (viewport.reducedMotion ?? 'no-preference');
        case 'prefers-contrast': return value === (viewport.prefersContrast ?? 'no-preference');
        case 'forced-colors': return value === (viewport.forcedColors ?? 'none');
        case 'inverted-colors': return value === (viewport.invertedColors ?? 'none');
        case 'update': return value === (viewport.update ?? 'fast');
        case 'scripting': return value === (viewport.scripting ?? 'enabled');
        default: return false;
      }
    }
  }
}


/** Parsea y evalúa una condición @media desde string (para matchMedia). */
export function evaluateMediaQueryString(query: string, viewport: MediaViewport): boolean {
  const source = query.trim().replace(/^@media\s*/i, '');
  if (!source) return false;
  return evaluateMedia(parseMediaCondition(source), viewport);
}

export const evaluateMediaQuerySyntax = evaluateMedia;
export const evaluateMediaConditionString = evaluateMediaQueryString;

