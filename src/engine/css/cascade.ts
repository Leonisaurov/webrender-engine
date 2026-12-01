// Cascade / Style Engine — calcula los estilos computados de cada elemento:
// recopila declaraciones (UA + autor + inline), aplica origen/importancia,
// especificidad y orden, expande shorthands, resuelve variables CSS (var()),
// herencia e inicialización. Produce un ComputedStyle con valores listos
// para layout y pintura.

import { Element, Document } from '../dom/nodes';
import { matchForStyle } from './matcher';
import { StyleRule, StyleSheet, Declaration, MediaCondition } from './parser';
import {
  parseLengthValue, LengthNode, parseColor, Color, parseTransform, Matrix2D,
  parseGradient, GradientImage, IDENTITY, resolveLength, resolveCalc, ResolveContext,
} from './values';

export interface StyleContext {
  viewport: { width: number; height: number };
  rootFontSize: number;
  sheets: StyleSheet[];
  uaSheet: StyleSheet;
  mediaActive: (c: MediaCondition | null) => boolean;
  colorSchemeDark?: boolean;
}

interface CollectedDecl {
  prop: string;
  value: string;
  important: boolean;
  origin: 'ua' | 'presentational' | 'author' | 'inline';
  specificity: [number, number, number];
  order: number;       // orden de aparición
  inlineOrder: number;
}

// ---------------------------------------------------------------------------
// Valores iniciales (CSS defaults)
// ---------------------------------------------------------------------------
export const INITIAL_VALUES: Record<string, string> = {
  'display': 'inline', 'position': 'static', 'box-sizing': 'content-box',
  'width': 'auto', 'height': 'auto', 'min-width': 'auto', 'max-width': 'none',
  'min-height': 'auto', 'max-height': 'none',
  'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '0px', 'margin-left': '0px',
  'padding-top': '0px', 'padding-right': '0px', 'padding-bottom': '0px', 'padding-left': '0px',
  'border-top-width': '0px', 'border-right-width': '0px', 'border-bottom-width': '0px', 'border-left-width': '0px',
  'border-top-style': 'none', 'border-right-style': 'none', 'border-bottom-style': 'none', 'border-left-style': 'none',
  'border-top-color': 'currentColor', 'border-right-color': 'currentColor',
  'border-bottom-color': 'currentColor', 'border-left-color': 'currentColor',
  'border-top-left-radius': '0px', 'border-top-right-radius': '0px',
  'border-bottom-right-radius': '0px', 'border-bottom-left-radius': '0px',
  'color': '#000000', 'background-color': 'rgba(0, 0, 0, 0)',
  'background-image': 'none', 'background-repeat': 'repeat', 'background-position': '0% 0%',
  'background-size': 'auto', 'background-clip': 'border-box', 'background-origin': 'padding-box',
  'font-family': 'Times New Roman, Times, serif', 'font-size': '16px', 'font-weight': '400',
  'font-style': 'normal', 'line-height': 'normal', 'letter-spacing': 'normal', 'word-spacing': 'normal',
  'text-align': 'start', 'text-transform': 'none', 'text-decoration-line': 'none',
  'white-space': 'normal', 'text-indent': '0px', 'vertical-align': 'baseline',
  'z-index': 'auto', 'opacity': '1', 'transform': 'none', 'transform-origin': '50% 50%',
  'overflow-x': 'visible', 'overflow-y': 'visible',
  'justify-content': 'flex-start', 'align-items': 'normal', 'align-self': 'auto',
  'align-content': 'normal', 'flex-direction': 'row', 'flex-wrap': 'nowrap',
  'flex-grow': '0', 'flex-shrink': '1', 'flex-basis': 'auto', 'order': '0',
  'row-gap': 'normal', 'column-gap': 'normal',
  'grid-template-columns': 'none', 'grid-template-rows': 'none',
  'grid-auto-rows': 'auto', 'grid-auto-columns': 'auto',
  'grid-auto-flow': 'row', 'grid-row-start': 'auto', 'grid-row-end': 'auto',
  'grid-column-start': 'auto', 'grid-column-end': 'auto',
  'justify-items': 'legacy', 'justify-self': 'auto',
  'object-fit': 'fill', 'object-position': '50% 50%',
  'visibility': 'visible', 'pointer-events': 'auto', 'cursor': 'auto',
  'content': 'normal', 'list-style-type': 'disc', 'list-style-position': 'outside',
  'border-collapse': 'separate', 'border-spacing': '2px',
  'box-shadow': 'none', 'text-shadow': 'none',
  'transition-property': 'all', 'transition-duration': '0s', 'transition-timing-function': 'ease', 'transition-delay': '0s',
  'animation-name': 'none', 'animation-duration': '0s', 'animation-timing-function': 'ease',
  'animation-delay': '0s', 'animation-iteration-count': '1', 'animation-direction': 'normal',
  'animation-fill-mode': 'none', 'animation-play-state': 'running',
  'outline-style': 'none', 'outline-width': 'medium', 'outline-color': 'invert',
  'resize': 'none', 'user-select': 'auto', 'direction': 'ltr',
  'float': 'none', 'clear': 'none', 'table-layout': 'auto',
  'text-overflow': 'clip', 'text-align-last': 'auto',
  'aspect-ratio': 'auto', 'gap': 'normal',
};

const INHERITED = new Set([
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'letter-spacing', 'word-spacing', 'text-align', 'text-transform', 'text-indent',
  'white-space', 'visibility', 'list-style-type', 'list-style-position',
  'cursor', 'direction', 'border-collapse', 'border-spacing', 'empty-cells',
  'user-select', 'text-align-last', 'table-layout',
]);

// ---------------------------------------------------------------------------
// Expansión de shorthands
// ---------------------------------------------------------------------------
const BOX_SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Expande un shorthand a longhands. Devuelve pares [prop, value]. */
export function expandShorthand(prop: string, value: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const s = value.trim();
  switch (prop) {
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
      const comp = s.split(/\s+(?=(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|thin|medium|thick|#[0-9a-f]+|rgb|rgba|hsl|hsla|[a-z]+$))/i);
      let width = 'medium', style = 'none', color = 'currentColor';
      const toks = s.split(/\s+/);
      for (const t of toks) {
        if (/^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(t)) style = t;
        else if (/^(thin|medium|thick)$/i.test(t) || /^[\d.]+(px|em|rem)$/.test(t)) width = t;
        else if (/^#|^rgb|^hsl/i.test(t) || /^[a-z]+$/i.test(t)) color = t;
      }
      if (comp.length === 0) { style = 'none'; }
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
      const toks = s.split(/\s+/);
      let width = 'medium', style = 'none', color = 'currentColor';
      for (const t of toks) {
        if (/^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(t)) style = t;
        else if (/^(thin|medium|thick)$/i.test(t) || /^[\d.]+(px|em|rem)$/.test(t)) width = t;
        else color = t;
      }
      out.push([`border-${side}-width`, width]);
      out.push([`border-${side}-style`, style]);
      out.push([`border-${side}-color`, color]);
      break;
    }
    case 'border-radius': {
      const parts = s.split('/');
      const radii = expandBoxValues(parts[0]);
      const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
      corners.forEach((c, i) => out.push([`border-${c}-radius`, radii[i]]));
      // Vertical (elipses) no soportado por separado — aproximar
      break;
    }
    case 'overflow': {
      const parts = s.split(/\s+/);
      out.push(['overflow-x', parts[0]]);
      out.push(['overflow-y', parts[1] ?? parts[0]]);
      break;
    }
    case 'gap': {
      const parts = s.split(/\s+/);
      out.push(['row-gap', parts[0]]);
      out.push(['column-gap', parts[1] ?? parts[0]]);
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
      const toks = s.split(/\s+/);
      let line = 'none', color = 'currentColor', styleT = 'solid';
      for (const t of toks) {
        if (/^(none|underline|overline|line-through)$/.test(t)) line = t;
        else if (/^(solid|double|dotted|dashed|wavy)$/.test(t)) styleT = t;
        else color = t;
      }
      out.push(['text-decoration-line', line]);
      out.push(['text-decoration-color', color]);
      out.push(['text-decoration-style', styleT]);
      break;
    }
    case 'font': {
      // font: [style]? [weight]? size[/line-height] family
      const tokens = s.split(/\s+/);
      let fontStyle = 'normal', fontWeight = '400', size = '', lineHeight = 'normal';
      let famIdx = 0;
      if (/^(italic|oblique)$/.test(tokens[0])) { fontStyle = tokens[0]; famIdx = 1; }
      else if (/^normal$/.test(tokens[0])) { famIdx = 1; }
      if (tokens[famIdx] && (/^normal$|^bold$|^[1-9]00$|^bolder$|^lighter$/.test(tokens[famIdx]))) {
        fontWeight = tokens[famIdx] === 'bold' ? '700' : tokens[famIdx] === 'normal' ? '400' : tokens[famIdx];
        famIdx++;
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
        out.push(['font-style', fontStyle], ['font-weight', fontWeight],
          ['font-size', size], ['line-height', lineHeight],
          ['font-family', family || 'inherit']);
      }
      break;
    }
    case 'background': {
      // background: color? image? position/size? repeat? … — por capas.
      // Los gradientes con funciones anidadas (rgba, calc) requieren
      // extracción con paréntesis balanceados.
      const layers = splitTopLevelSafe(s);
      const images: string[] = [];
      const repeats: string[] = [];
      const positions: string[] = [];
      const sizes: string[] = [];
      let color = 'rgba(0, 0, 0, 0)';
      for (let li = 0; li < layers.length; li++) {
        const layer = layers[li];
        const fnMatch = matchBalancedImageFn(layer);
        let rest = layer;
        if (fnMatch) {
          images.push(fnMatch);
          rest = layer.replace(fnMatch, ' ').trim();
        }
        const isLast = li === layers.length - 1;
        let position = '0% 0%';
        let size = 'auto';
        let repeat = 'repeat';
        let foundSize = false;
        const restToks = rest.split(/\s+/).filter(Boolean);
        for (const t of restToks) {
          if (/^(repeat|repeat-x|repeat-y|no-repeat|space|round)$/.test(t)) repeat = t;
          else if (t === '/') { foundSize = true; }
          else if (/^(cover|contain)$/.test(t) || (foundSize && /^auto$/.test(t))) { size = t; foundSize = true; }
          else if (foundSize && /^[\d.]+(px|%|em|rem|vw|vh)$|^auto$/.test(t)) { size = size === 'auto' ? t : size + ' ' + t; }
          else if (['top', 'bottom', 'left', 'right', 'center'].includes(t) || /^[\d.]+(px|%|em|rem|vw|vh)$/.test(t)) {
            position = position === '0% 0%' ? t : position + ' ' + t;
          } else if (isLast && isColorToken(t)) { color = t; }
        }
        repeats.push(repeat);
        positions.push(position);
        sizes.push(size);
      }
      out.push(['background-color', color]);
      out.push(['background-image', images.length > 0 ? images.join(', ') : 'none']);
      out.push(['background-repeat', repeats.join(', ')]);
      out.push(['background-position', positions.join(', ')]);
      out.push(['background-size', sizes.join(', ')]);
      // background-attachment/origin/clip: se ignoran (no pintadas aún)
      break;
    }
    case 'transition': {
      // transition: [property] [duration] [timing] [delay] (una transición, simplificado)
      const toks = s.split(/\s+/);
      let property = 'all', duration = '0s', timing = 'ease', delay = '0s';
      for (const t of toks) {
        if (/^[\d.]+m?s$/.test(t)) {
          if (duration === '0s') duration = t; else delay = t;
        } else if (isTimingFunction(t)) timing = t;
        else if (t !== ',' ) property = t;
      }
      out.push(['transition-property', property], ['transition-duration', duration],
        ['transition-timing-function', timing], ['transition-delay', delay]);
      break;
    }
    case 'animation': {
      const toks = s.split(/\s+/);
      let name = 'none', duration = '0s', timing = 'ease', delay = '0s', count = '1', direction = 'normal', fill = 'none';
      for (const t of toks) {
        if (/^[\d.]+m?s$/.test(t)) {
          if (duration === '0s') duration = t; else delay = t;
        } else if (isTimingFunction(t)) timing = t;
        else if (/^[\d.]+$/.test(t) || t === 'infinite') count = t;
        else if (/^(normal|reverse|alternate|alternate-reverse)$/.test(t)) direction = t;
        else if (/^(none|forwards|backwards|both)$/.test(t)) fill = t;
        else name = t;
      }
      out.push(['animation-name', name], ['animation-duration', duration],
        ['animation-timing-function', timing], ['animation-delay', delay],
        ['animation-iteration-count', count], ['animation-direction', direction],
        ['animation-fill-mode', fill]);
      break;
    }
    case 'outline': {
      const toks = s.split(/\s+/);
      let width = 'medium', styleO = 'none', colorO = 'invert';
      for (const t of toks) {
        if (/^(none|solid|dotted|dashed|double|auto)$/.test(t)) styleO = t;
        else if (/^(thin|medium|thick)$/.test(t) || /^[\d.]+px$/.test(t)) width = t;
        else colorO = t;
      }
      out.push(['outline-style', styleO], ['outline-width', width], ['outline-color', colorO]);
      break;
    }
    case 'list-style': {
      const toks = s.split(/\s+/);
      let type = 'disc', position = 'outside';
      for (const t of toks) {
        if (/^(disc|circle|square|decimal|decimal-leading-zero|lower-roman|upper-roman|lower-alpha|upper-alpha|none)$/.test(t)) type = t;
        else if (/^(inside|outside)$/.test(t)) position = t;
      }
      out.push(['list-style-type', type], ['list-style-position', position]);
      break;
    }
    case 'margin-inline': {
      const parts = s.split(/\s+/);
      out.push(['margin-left', parts[0] ?? 'auto']);
      out.push(['margin-right', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'margin-block': {
      const parts = s.split(/\s+/);
      out.push(['margin-top', parts[0] ?? 'auto']);
      out.push(['margin-bottom', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'padding-inline': {
      const parts = s.split(/\s+/);
      out.push(['padding-left', parts[0] ?? '0px']);
      out.push(['padding-right', parts[1] ?? parts[0] ?? '0px']);
      break;
    }
    case 'padding-block': {
      const parts = s.split(/\s+/);
      out.push(['padding-top', parts[0] ?? '0px']);
      out.push(['padding-bottom', parts[1] ?? parts[0] ?? '0px']);
      break;
    }
    case 'inset-inline': {
      const parts = s.split(/\s+/);
      out.push(['left', parts[0] ?? 'auto']);
      out.push(['right', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'inset-block': {
      const parts = s.split(/\s+/);
      out.push(['top', parts[0] ?? 'auto']);
      out.push(['bottom', parts[1] ?? parts[0] ?? 'auto']);
      break;
    }
    case 'grid-area': {
      // <row-start> / <col-start> / <row-end> / <col-end>
      const parts = s.split('/').map(p => p.trim());
      out.push(['grid-row-start', parts[0] ?? 'auto']);
      out.push(['grid-column-start', parts[1] ?? 'auto']);
      out.push(['grid-row-end', parts[2] ?? parts[0] ?? 'auto']);
      out.push(['grid-column-end', parts[3] ?? parts[1] ?? 'auto']);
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
    default:
      out.push([prop, value]);
  }
  return out;
}

function isTimingFunction(t: string): boolean {
  return /^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|steps\(|cubic-bezier\()/.test(t);
}

function isColorToken(t: string): boolean {
  return /^#|^rgb|^rgba|^hsl|^hsla|^transparent$|^currentColor$|^[a-z]+$/i.test(t) &&
    !/^(none|inherit|initial|unset|repeat|no-repeat|repeat-x|repeat-y|cover|contain|auto|solid|dashed|dotted|top|bottom|left|right|center|normal|scroll|fixed|local|border-box|padding-box|content-box|round|space)$/.test(t);
}

/** top right bottom left → 1-4 valores CSS */
function expandBoxValues(s: string): [string, string, string, string] {
  const parts = s.split(/\s+/);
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
export class ComputedStyle {
  longhands: Map<string, string>;
  customProps: Map<string, string>;
  element: Element;
  _parsed: Map<string, any> = new Map();
  _rulesUsed: Array<{ rule: StyleRule; declarations: Array<[string, string]>; pseudo: string | null }> = [];
  _source: 'normal' = 'normal';
  /** Derivado de un estilo inline blockificado (layout flex/grid). */
  _blockified = false;

  constructor(el: Element, longhands: Map<string, string>, customProps: Map<string, string>) {
    this.element = el;
    this.longhands = longhands;
    this.customProps = customProps;
  }

  get(prop: string): string {
    return this.longhands.get(prop) ?? INITIAL_VALUES[prop] ?? '';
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
    return resolveLength(len, { fontSize: this.fontSizePx, rootFontSize: this.rootFontSizeRef ?? 16, viewportW: this.viewportRef?.width ?? 1280, viewportH: this.viewportRef?.height ?? 800 }) ?? null;
  }
  get whiteSpace(): string { return this.get('white-space'); }
  get textTransform(): string { return this.get('text-transform'); }
  get textAlign(): string { return this.get('text-align'); }
  get textDecorationLine(): string { return this.get('text-decoration-line'); }

  get overflowX(): string { return this.get('overflow-x'); }
  get overflowY(): string { return this.get('overflow-y'); }

  get createsStackingContext(): boolean {
    if (this.position !== 'static' && this.zIndex !== 'auto') return true;
    if (this.opacity < 1) return true;
    if (this.get('transform') !== 'none' && this.get('transform') !== '') return true;
    if (this.get('isolation') === 'isolate') return true;
    return false;
  }
  get isPositioned(): boolean {
    const p = this.position;
    return p === 'relative' || p === 'absolute' || p === 'fixed' || p === 'sticky';
  }
  get transformMatrix(): Matrix2D {
    return this._cache('transform', () => parseTransform(this.get('transform')) ?? { ...IDENTITY });
  }

  /** background-image → lista de gradientes/urls */
  get backgroundImages(): Array<GradientImage | { type: 'url'; url: string }> {
    return this._cache('bg-images', () => {
      const raw = this.get('background-image');
      if (!raw || raw === 'none') return [];
      const out: Array<GradientImage | { type: 'url'; url: string }> = [];
      for (const part of splitImageList(raw)) {
        const grad = parseGradient(part);
        if (grad) { out.push(grad); continue; }
        const urlMatch = part.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
        if (urlMatch) out.push({ type: 'url', url: urlMatch[1] });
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

  get boxShadowList(): Array<{ x: number; y: number; blur: number; spread: number; color: Color; inset: boolean }> {
    return this._cache('box-shadow', () => {
      const raw = this.get('box-shadow');
      if (!raw || raw === 'none') return [];
      const out: any[] = [];
      for (const shadowStr of splitTopLevelSafe(raw)) {
        const inset = /(^|\s)inset(\s|$)/.test(shadowStr);
        const colorMatch = shadowStr.match(/(#[0-9a-fA-F]+|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-z]+)/g);
        let color = parseColor('rgba(0,0,0,0.5)')!;
        let rest = shadowStr.replace(/(#[0-9a-fA-F]+|rgba?\([^)]*\)|hsla?\([^)]*\))/g, '').replace(/inset/g, '').trim();
        for (const cm of colorMatch ?? []) {
          const c = parseColor(cm);
          if (c) { color = c; break; }
        }
        const nums = rest.split(/\s+/).filter(t => /^[-\d.]+(px|em|rem)?$/.test(t)).map(t => parseFloat(t));
        out.push({
          x: nums[0] ?? 0, y: nums[1] ?? 0, blur: Math.max(0, nums[2] ?? 0),
          spread: nums[3] ?? 0, color, inset,
        });
      }
      return out;
    });
  }

  get textShadowList(): Array<{ x: number; y: number; blur: number; color: Color }> {
    return this._cache('text-shadow', () => {
      const raw = this.get('text-shadow');
      if (!raw || raw === 'none') return [];
      const out: any[] = [];
      for (const shadowStr of splitTopLevelSafe(raw)) {
        const colorMatch = shadowStr.match(/(#[0-9a-fA-F]+|rgba?\([^)]*\)|hsla?\([^)]*\))/);
        let color = parseColor('rgba(0,0,0,0.5)')!;
        if (colorMatch) {
          const c = parseColor(colorMatch[1]);
          if (c) color = c;
        }
        const rest = shadowStr.replace(/(#[0-9a-fA-F]+|rgba?\([^)]*\)|hsla?\([^)]*\))/g, '').trim();
        const nums = rest.split(/\s+/).filter(t => /^[-\d.]+(px|em|rem)?$/.test(t)).map(t => parseFloat(t));
        out.push({ x: nums[0] ?? 0, y: nums[1] ?? 0, blur: Math.max(0, nums[2] ?? 0), color });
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

function splitImageList(raw: string): string[] {
  return splitTopLevelSafe(raw);
}

// ---------------------------------------------------------------------------
// Motor de cascada
// ---------------------------------------------------------------------------
export class StyleEngine {
  ctx: StyleContext;
  private uaSheet: StyleSheet;

  constructor(ctx: StyleContext) {
    this.ctx = ctx;
    this.uaSheet = ctx.uaSheet;
  }

  /**
   * Calcula el estilo computado de un elemento.
   * @param parentStyle estilo computado del padre (para herencia), null para raíz
   */
  computeStyle(el: Element, parentStyle: ComputedStyle | null, extraContext?: { viewport?: { width: number; height: number } }): ComputedStyle {
    const viewport = extraContext?.viewport ?? this.ctx.viewport;
    const pseudo = null;
    // 1. Recopilar declaraciones
    const decls = this.collectDeclarations(el, pseudo);
    // 2. Separar custom properties
    const customProps = new Map<string, string>(parentStyle?.customProps ?? []);
    const normalDecls: CollectedDecl[] = [];
    for (const d of decls) {
      if (d.prop.startsWith('--')) {
        customProps.set(d.prop, d.value);
      } else {
        normalDecls.push(d);
      }
    }
    // Resolver var() dentro de custom props (una pasada, sin recursión profunda)
    for (const [k, v] of [...customProps.entries()]) {
      customProps.set(k, this.resolveVars(v, customProps, new Set()));
    }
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
    const fsDecl = winner.get('font-size');
    let fontSizePx: number;
    if (!fsDecl) {
      fontSizePx = parentFontSize;
    } else {
      fontSizePx = this.resolveFontSize(fsDecl.value, parentFontSize, rootFs, viewport);
    }
    // 4b. Resolver el resto
    const selfCs = new ComputedStyle(el, computed, customProps);
    selfCs.parentFontSize = parentFontSize;
    selfCs.parentWeight = parentWeight;
    selfCs.viewportRef = viewport;
    selfCs.rootFontSizeRef = rootFs;

    const resolveCtx: ResolveContext = {
      fontSize: fontSizePx, rootFontSize: rootFs,
      viewportW: viewport.width, viewportH: viewport.height,
      containerW: 0, containerH: 0,
    };

    // Herencia: empezar con props heredables del padre
    if (parentStyle) {
      for (const [p, v] of parentStyle.longhands) {
        if (INHERITED.has(p)) computed.set(p, v);
      }
      if (!computed.has('color')) computed.set('color', parentStyle.get('color'));
    }
    if (!computed.has('color')) computed.set('color', '#000000');

    const varResolved = new Map<string, string>();
    for (const [prop, d] of winner) {
      const value = this.resolveVars(d.value, customProps, new Set());
      varResolved.set(prop, value);
    }
    // Expansión de shorthands respetando la cascada. Una longhand declarada
    // directamente compite con las que provienen de una shorthand y gana la de
    // mayor prioridad (importancia, origen, especificidad y orden), no la que
    // se expandió al final. Así `h1 { margin: 0 }` (reset) ya no pisa
    // `.hero-title { margin-bottom: 1.1rem }`: antes se aplicaba el shorthand
    // después y perdía el margen de la clase.
    const expandedWinner = new Map<string, CascadeCandidate>();
    for (const [prop, d] of winner) {
      const base: CascadeCandidate = {
        value: '', important: d.important, origin: d.origin,
        spec: d.specificity, order: d.order, inlineOrder: d.inlineOrder,
      };
      if (isShorthand(prop)) {
        for (const [lp, lv] of expandShorthandCached(prop, varResolved.get(prop) ?? d.value)) {
          const cand = { ...base, value: lv };
          const cur = expandedWinner.get(lp);
          if (!cur || winsCascade(cand, cur)) expandedWinner.set(lp, cand);
        }
      } else {
        const cand = { ...base, value: varResolved.get(prop) ?? d.value };
        const cur = expandedWinner.get(prop);
        if (!cur || winsCascade(cand, cur)) expandedWinner.set(prop, cand);
      }
    }

    for (const [prop, item] of expandedWinner) {
      let value = item.value;
      if (value === 'inherit') {
        const parentVal = parentStyle?.get(prop) ?? INITIAL_VALUES[prop] ?? '';
        value = parentVal;
      } else if (value === 'initial') {
        value = INITIAL_VALUES[prop] ?? '';
      } else if (value === 'unset') {
        value = INHERITED.has(prop) ? (parentStyle?.get(prop) ?? INITIAL_VALUES[prop] ?? '') : (INITIAL_VALUES[prop] ?? '');
      } else {
        value = this.computeValue(prop, value, resolveCtx, computed, parentStyle);
      }
      if (value !== null && value !== undefined && value !== '') computed.set(prop, value);
    }

    // font-size computado
    computed.set('font-size', `${round2(fontSizePx)}px`);
    // Valores que siempre deben existir
    for (const [p, v] of Object.entries(INITIAL_VALUES)) {
      if (!computed.has(p)) {
        // defaults derivados del contexto
        if (p === 'font-size') continue;
        computed.set(p, v);
      }
    }

    selfCs.longhands = computed;
    (selfCs as any)._winner = winner;
    return selfCs;
  }

  /** Resuelve font-size con unidades relativas. */
  private resolveFontSize(value: string, parentPx: number, rootPx: number, viewport: { width: number; height: number }): number {
    const s = value.trim();
    if (/^[\d.]+(px)?$/.test(s)) return parseFloat(s) || 16;
    const ctx: ResolveContext = {
      fontSize: parentPx, rootFontSize: rootPx, viewportW: viewport.width, viewportH: viewport.height,
      containerW: parentPx, containerH: parentPx,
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
      case 'smaller': return parentPx * 0.85;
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
    if (!value.includes('var(')) return value;
    let out = '';
    let i = 0;
    while (i < value.length) {
      const idx = value.indexOf('var(', i);
      if (idx < 0) { out += value.slice(i); break; }
      out += value.slice(i, idx);
      // Encontrar el paréntesis de cierre
      let depth = 0;
      let j = idx + 4;
      for (; j < value.length; j++) {
        if (value[j] === '(') depth++;
        else if (value[j] === ')') {
          if (depth === 0) break;
          depth--;
        }
      }
      const inner = value.slice(idx + 4, j);
      const commaIdx = findTopLevelComma(inner);
      const name = (commaIdx >= 0 ? inner.slice(0, commaIdx) : inner).trim();
      const fallback = commaIdx >= 0 ? inner.slice(commaIdx + 1).trim() : null;
      let replacement: string | null = customProps.get(name) ?? null;
      if (replacement !== null && seen.has(name)) replacement = null;
      if (replacement === null && fallback !== null) {
        replacement = this.resolveVars(fallback, customProps, new Set([...seen, name]));
      }
      if (replacement === null) {
        replacement = ''; // propiedad inválida → valor inicial (aprox: vacío)
      } else {
        replacement = this.resolveVars(replacement, customProps, new Set([...seen, name]));
      }
      out += replacement;
      i = j + 1;
    }
    return out;
  }

  /** Calcula un valor de propiedad a su valor computado. */
  private computeValue(prop: string, value: string, ctx: ResolveContext, computed: Map<string, string>, parentStyle: ComputedStyle | null): string {
    // Colores
    if (prop.endsWith('color') || prop === 'color' || prop === 'outline-color' || prop === 'text-decoration-color' || prop === 'caret-color') {
      if (value === 'currentColor') return computed.get('color') ?? parentStyle?.get('color') ?? '#000000';
      if (value === 'transparent') return 'rgba(0, 0, 0, 0)';
      // memorización: los mismos pocos colores se repiten cientos de veces
      const memo = COLOR_MEMO.get(value);
      if (memo !== undefined) return memo;
      const c = parseColor(value);
      if (c) {
        if (c.kind === 'currentColor') return computed.get('color') ?? '#000000';
        const str = rgbaStr(c);
        if (COLOR_MEMO.size < 4096) COLOR_MEMO.set(value, str);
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

  private ruleIndex() {
    const sheets = this.ctx.sheets;
    const fingerprint = (s: StyleSheet) => `${s.url ?? ''}#${s.rules.length}#${(s.rules[0] as StyleRule)?.selectorText ?? ''}`;
    const key = fingerprint(this.uaSheet) + '|' + sheets.map(fingerprint).join(',');
    const cached = this.ruleIndexCache;
    if (cached && cached.key === key) return cached.byKey;
    const byKey = new Map<string, Array<{ rule: StyleRule; sel: number; origin: 'ua' | 'author' }>>();
    const addSheet = (sheet: StyleSheet, origin: 'ua' | 'author') => {
      for (const rule of sheet.rules as StyleRule[]) {
        if (rule.selectorText === undefined) continue; // keyframes/fontface/import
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
    return byKey;
  }

  /** Candidatos (regla + índice de selector) para un elemento, por prefiltro. */  private candidatesFor(el: Element) {
    const byKey = this.ruleIndex();
    const out: Array<{ rule: StyleRule; sel: number; origin: 'ua' | 'author' }> = [];
    const generic = byKey.get('*');
    if (generic) out.push(...generic);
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

  /** ¿Alguna regla del documento usa un selector de atributo [name]? */
  usesAttributeSelector(name: string): boolean {
    const byKey = this.ruleIndex();
    const token = '[' + name.toLowerCase();
    for (const bucket of byKey.values()) {
      for (const { rule } of bucket) {
        const txt = rule.selectorText.toLowerCase();
        if (txt.includes(token)) return true;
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
  hasPseudoRules(el: Element, kind: 'before' | 'after'): boolean {
    for (const { rule, sel } of this.candidatesFor(el)) {
      if (rule.media && !this.ctx.mediaActive(rule.media)) continue;
      const complex = rule.selectors[sel];
      const last = complex.compounds[complex.compounds.length - 1];
      const pe = last?.simples.find(s => s.kind === 'pseudoElement');
      if (!pe) continue;
      if (pe.name !== kind) continue;
      // Solo cuenta si la regla define `content`: sin él el pseudoelemento no
      // existe. La regla universal `*::before { box-sizing }` hacía que TODOS
      // los elementos pareciesen tener pseudo y se calculaba su estilo entero.
      let hasContent = false;
      for (const d of rule.declarations) {
        if (d.prop !== 'content') continue;
        const v = d.value.trim();
        if (v !== 'none' && v !== 'normal' && v !== 'initial' && v !== 'unset') { hasContent = true; break; }
      }
      if (!hasContent) continue;
      const res = matchForStyle(el, complex);
      if (res === kind) return true;
    }
    return false;
  }

  private collectDeclarations(el: Element, pseudo: string | null): Array<CollectedDecl & { pseudo: string | null }> {
    const out: Array<CollectedDecl & { pseudo: string | null }> = [];
    // Reglas candidatas: UA primero y luego autor (el orden real de la cascada
    // lo fija `origin` + `order`, no el recorrido).
    for (const { rule, sel, origin } of this.candidatesFor(el)) {
      if (rule.media && !this.ctx.mediaActive(rule.media)) continue;
      this.matchRule(el, rule, origin, out, sel, pseudo);
    }
    // Pistas de presentación del HTML (width/height en <img>, bgcolor, align…).
    // Van por debajo del CSS del autor, así una regla como `img { width: 100% }`
    // gana al atributo `width="560"`, como en un navegador real.
    if (pseudo === null && (el as any)._presHints) {
      let hintOrder = 0;
      for (const [prop, value] of (el as any)._presHints as Map<string, string>) {
        out.push({
          prop, value, important: false, origin: 'presentational',
          specificity: [0, 0, 0], order: -1000 + hintOrder++, inlineOrder: 0, pseudo: null,
        });
      }
    }
    // Inline (solo para el elemento real)
    if (pseudo === null && el.style) {
      let inlineOrder = 0;
      for (const [prop, value] of (el.style as any).entries()) {
        out.push({
          prop, value: value.replace(/\s*!important\s*$/i, ''), important: /!\s*important\s*$/i.test(value),
          origin: 'inline', specificity: [1, 0, 0], order: 0, inlineOrder: inlineOrder++, pseudo: null,
        });
      }
    }
    return out;
  }

  private matchRule(el: Element, rule: StyleRule, origin: 'ua' | 'author', out: any[], selIndex: number, wantedPseudo: string | null) {
    const complex = rule.selectors[selIndex];
    const pe = matchForStyle(el, complex);
    if (pe === false) return; // el selector no coincide con este elemento
    if (pe !== wantedPseudo) {
      // regla para otro pseudoelemento (o para el elemento cuando buscamos pseudo)
      return;
    }
    if (pe !== null && pe !== 'before' && pe !== 'after') {
      return;
    }
    const spec = rule.specificities[selIndex] ?? [0, 0, 0];
    for (const d of rule.declarations) {
      out.push({
        prop: d.prop, value: d.value, important: d.important,
        origin, specificity: spec, order: rule.order * 1000 + selIndex, inlineOrder: 0,
        pseudo: pe,
      });
    }
    // Registrar uso para devtools (solo reglas sin pseudoelemento)
    if (pe === null) {
      el._usedRules = el._usedRules ?? [];
      el._usedRules.push({ rule, specificity: spec, declarations: rule.declarations });
    }
  }

  /** Calcula el estilo computado de un pseudoelemento (::before / ::after). */
  computePseudoStyle(el: Element, parentCs: ComputedStyle | null, kind: 'before' | 'after'): ComputedStyle | null {
    const decls = this.collectDeclarations(el, kind);
    if (decls.length === 0) return null;
    // cascada igual que computeStyle
    const customProps = new Map<string, string>(parentCs?.customProps ?? []);
    const normalDecls: CollectedDecl[] = [];
    for (const d of decls) {
      if (d.prop.startsWith('--')) customProps.set(d.prop, d.value);
      else normalDecls.push(d);
    }
    const winner = new Map<string, CollectedDecl>();
    for (const d of normalDecls) {
      const cur = winner.get(d.prop);
      if (!cur || betterThan(d, cur)) winner.set(d.prop, d);
    }
    if (winner.size === 0) return null;
    const viewport = this.ctx.viewport;
    const rootFs = this.ctx.rootFontSize;
    const parentFontSize = parentCs?.fontSizePx ?? 16;
    const fontSizePx = winner.has('font-size')
      ? this.resolveFontSize(winner.get('font-size')!.value, parentFontSize, rootFs, viewport)
      : parentFontSize;
    const pseudoEl = elementForPseudo(el, kind);
    const computed = new Map<string, string>();
    if (parentCs) {
      for (const [p, v] of parentCs.longhands) {
        if (INHERITED.has(p)) computed.set(p, v);
      }
    }
    computed.set('color', parentCs?.get('color') ?? '#000000');
    const selfCs = new ComputedStyle(pseudoEl as Element, computed, customProps);
    selfCs.parentFontSize = parentFontSize;
    selfCs.parentWeight = parentCs?.fontWeight ?? 400;
    selfCs.viewportRef = viewport;
    selfCs.rootFontSizeRef = rootFs;
    const resolveCtx: ResolveContext = {
      fontSize: fontSizePx, rootFontSize: rootFs,
      viewportW: viewport.width, viewportH: viewport.height,
    };
    // Igual que en la cascada del elemento: shorthands y longhands compiten
    // por prioridad real (ver comentario en computeStyle).
    const expandedW = new Map<string, { value: string; cand: CascadeCandidate }>();
    for (const [prop, d] of winner) {
      const value = this.resolveVars(d.value, customProps, new Set());
      const base: CascadeCandidate = {
        value: '', important: d.important, origin: d.origin,
        spec: d.specificity, order: d.order, inlineOrder: d.inlineOrder,
      };
      if (isShorthand(prop)) {
        for (const [lp, lv] of expandShorthandCached(prop, value)) {
          const cand = { ...base, value: lv };
          const cur = expandedW.get(lp);
          if (!cur || winsCascade(cand, cur.cand)) expandedW.set(lp, { value: lv, cand });
        }
      } else {
        const cand = { ...base, value };
        const cur = expandedW.get(prop);
        if (!cur || winsCascade(cand, cur.cand)) expandedW.set(prop, { value, cand });
      }
    }
    const expanded = new Map<string, string>();
    for (const [prop, entry] of expandedW) expanded.set(prop, entry.value);
    for (const [prop, value] of expanded) {
      const finalValue = value === 'inherit' ? (parentCs?.get(prop) ?? INITIAL_VALUES[prop] ?? '')
        : value === 'initial' ? (INITIAL_VALUES[prop] ?? '')
        : this.computeValue(prop, value, resolveCtx, computed, parentCs);
      if (finalValue) computed.set(prop, finalValue);
    }
    computed.set('font-size', `${Math.round(fontSizePx * 100) / 100}px`);
    for (const [p, v] of Object.entries(INITIAL_VALUES)) {
      if (!computed.has(p) && p !== 'font-size') computed.set(p, v);
    }
    selfCs.longhands = computed;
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
}

// Nivel de origen+importancia, de menor a mayor prioridad:
// normal UA < normal autor < normal inline < !important UA < !important autor
// < !important inline. (CSS Cascading 4, §6.1)
function originLevel(c: CascadeCandidate): number {
  // Las pistas de presentación (atributos width/height/bgcolor/align del HTML)
  // quedan por debajo del CSS del autor pero por encima de la hoja del UA,
  // igual que en los navegadores.
  if (c.important) {
    if (c.origin === 'inline') return 7;
    if (c.origin === 'author') return 6;
    if (c.origin === 'presentational') return 5;
    return 4;
  }
  if (c.origin === 'inline') return 3;
  if (c.origin === 'author') return 2;
  if (c.origin === 'presentational') return 1;
  return 0;
}

function cascadeRank(c: CascadeCandidate): number[] {
  return [
    originLevel(c),
    c.spec[0], c.spec[1], c.spec[2],
    c.order,
    c.inlineOrder,
  ];
}

function winsCascade(a: CascadeCandidate, b: CascadeCandidate): boolean {
  const ra = cascadeRank(a), rb = cascadeRank(b);
  for (let i = 0; i < ra.length; i++) {
    if (ra[i] !== rb[i]) return ra[i] > rb[i];
  }
  return false;
}

const LENGTH_PROPS = new Set([
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'text-indent', 'outline-width', 'top', 'right', 'bottom', 'left',
  'row-gap', 'column-gap', 'flex-basis', 'column-width', 'border-spacing',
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
    { value: a.value, important: a.important, origin: a.origin, spec: a.specificity, order: a.order, inlineOrder: a.inlineOrder },
    { value: b.value, important: b.important, origin: b.origin, spec: b.specificity, order: b.order, inlineOrder: b.inlineOrder },
  );
}

export function isShorthand(prop: string): boolean {
  return SHORTHANDS.has(prop);
}

const SHORTHANDS = new Set([
  'margin', 'padding', 'inset', 'border', 'border-width', 'border-style', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-radius', 'overflow', 'gap', 'flex', 'flex-flow', 'place-items',
  'place-content', 'place-self', 'text-decoration', 'font', 'background',
  'transition', 'animation', 'outline', 'list-style', 'grid-area', 'grid-row', 'grid-column',
  'border-block', 'border-inline', 'margin-block', 'margin-inline', 'padding-block', 'padding-inline',
  'inset-block', 'inset-inline',
]);

function findTopLevelComma(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) return i;
  }
  return -1;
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

/** Evalúa una condición @media contra el viewport actual. */
export function evaluateMedia(cond: MediaCondition | null, viewport: { width: number; height: number }): boolean {
  if (!cond) return true;
  switch (cond.kind) {
    case 'always': return true;
    case 'and': return cond.of.every(c => evaluateMedia(c, viewport));
    case 'or': return cond.of.some(c => evaluateMedia(c, viewport));
    case 'not': return !evaluateMedia(cond.of, viewport);
    case 'mediaType': return cond.type === 'screen';
    case 'feature': {
      const { name, value } = cond.feature;
      const num = parseFloat(value);
      switch (name) {
        case 'min-width': return viewport.width >= num;
        case 'max-width': return viewport.width <= num;
        case 'min-height': return viewport.height >= num;
        case 'max-height': return viewport.height <= num;
        case 'width': return viewport.width === num;
        case 'height': return viewport.height === num;
        case 'orientation': return value === 'landscape' ? viewport.width >= viewport.height : viewport.height > viewport.width;
        case 'prefers-color-scheme': return true; // light siempre activo
        case 'hover': return true;
        case 'pointer': return true;
        case 'min-resolution': case 'max-resolution': return true;
        case 'display-mode': return value === 'browser';
        default: return false;
      }
    }
  }
}


/** Parsea y evalúa una condición @media desde string (para matchMedia). */
export function evaluateMediaQueryString(query: string, viewport: { width: number; height: number }): boolean {
  const s = query.trim().toLowerCase().replace(/^@media\s*/, '');
  if (!s || s === 'all' || s === 'screen') return true;
  // lista separada por comas = OR
  return s.split(',').some(part => evalMediaAnd(part.trim(), viewport));
}

function evalMediaAnd(part: string, viewport: { width: number; height: number }): boolean {
  let negate = false;
  let body = part.trim();
  if (body.startsWith('not ')) {
    negate = true;
    body = body.slice(4).trim();
  }
  // separar por ' and '
  const features = body.split(/\s+and\s+/);
  let result = true;
  for (const f of features) {
    result = evalMediaFeature(f.trim(), viewport);
    if (!result) break;
  }
  return negate ? !result : result;
}

function evalMediaFeature(f: string, viewport: { width: number; height: number }): boolean {
  const m = f.match(/\(\s*([\w-]+)\s*(?::\s*([^)]+))?\s*\)/);
  if (!m) {
    // tipo de medio
    return f === 'screen' || f === 'all';
  }
  const name = m[1].toLowerCase();
  const value = (m[2] ?? '').trim();
  const num = parseFloat(value);
  switch (name) {
    case 'min-width': return viewport.width >= num;
    case 'max-width': return viewport.width <= num;
    case 'min-height': return viewport.height >= num;
    case 'max-height': return viewport.height <= num;
    case 'orientation': return value === 'landscape' ? viewport.width >= viewport.height : viewport.height > viewport.width;
    case 'prefers-color-scheme': return value === 'light';
    case 'hover': case 'pointer': case 'any-hover': case 'any-pointer': return true;
    case 'min-resolution': case 'max-resolution': case 'resolution': return true;
    case 'display-mode': return value === 'browser';
    case 'grid': return false;
    default: return false;
  }
}

export const evaluateMediaQuerySyntax = evaluateMedia;
export const evaluateMediaConditionString = evaluateMediaQueryString;

/** Busca una función de imagen (gradiente/url) con paréntesis balanceados. */
function matchBalancedImageFn(s: string): string | null {
  const re = /(?:repeating-)?(?:linear|radial|conic)-gradient\(|url\(/i;
  const m = re.exec(s);
  if (!m) return null;
  let depth = 0;
  for (let i = m.index; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return s.slice(m.index, i + 1);
    }
  }
  return null;
}
