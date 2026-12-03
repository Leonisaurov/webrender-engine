// Animaciones — transiciones CSS y animaciones @keyframes.
// El motor interpola los valores computados antes de cada layout/paint.

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { parseColor, Color, parseTransform, Matrix2D, interpolateMatrix, mixColors, parseLengthValue, resolveLength, ResolveContext } from '../css/values';

export interface EasingFn { (t: number): number }

export function easingFor(name: string): EasingFn {
  switch (name) {
    case 'linear': return t => t;
    case 'ease': return cubicBezier(0.25, 0.1, 0.25, 1);
    case 'ease-in': return cubicBezier(0.42, 0, 1, 1);
    case 'ease-out': return cubicBezier(0, 0, 0.58, 1);
    case 'ease-in-out': return cubicBezier(0.42, 0, 0.58, 1);
    default: {
      const m = name.match(/cubic-bezier\(([^)]+)\)/);
      if (m) {
        const parts = m[1].split(',').map(parseFloat);
        if (parts.length === 4) return cubicBezier(parts[0], parts[1], parts[2], parts[3]);
      }
      return t => t;
    }
  }
}

function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFn {
  // Newton-Raphson para x; luego y
  return (t: number): number => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let lo = 0, hi = 1;
    let x = t;
    for (let i = 0; i < 12; i++) {
      const cx = bezierX(x1, x2, x);
      if (Math.abs(cx - t) < 1e-5) break;
      if (cx < t) lo = x;
      else hi = x;
      x = (lo + hi) / 2;
    }
    return bezierY(y1, y2, x);
  };
}
function bezierX(x1: number, x2: number, t: number): number {
  return 3 * t * (1 - t) * (1 - t) * x1 + 3 * t * t * (1 - t) * x2 + t * t * t;
}
function bezierY(y1: number, y2: number, t: number): number {
  return 3 * t * (1 - t) * (1 - t) * y1 + 3 * t * t * (1 - t) * y2 + t * t * t;
}

export function parseDuration(v: string): number {
  const s = (v ?? '0s').trim();
  if (s.endsWith('ms')) return parseFloat(s) || 0;
  if (s.endsWith('s')) return (parseFloat(s) || 0) * 1000;
  return 0;
}

/** ¿La propiedad se puede interpolar numéricamente? */
const INTERPOLABLE_PROPS = new Set([
  'opacity', 'color', 'background-color', 'border-top-color', 'border-right-color',
  'border-bottom-color', 'border-left-color', 'transform', 'top', 'left', 'right', 'bottom',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'width', 'height', 'letter-spacing', 'font-size', 'line-height', 'box-shadow',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'max-height', 'max-width', 'min-height', 'min-width', 'outline-width', 'outline-color',
  'row-gap', 'column-gap', 'flex-basis', 'flex-grow', 'flex-shrink', 'text-shadow',
]);

interface Transition {
  el: Element;
  prop: string;
  from: string;
  to: string;
  start: number;
  duration: number;
  delay: number;
  easing: EasingFn;
}

interface KeyframeAnim {
  el: Element;
  name: string;
  frames: Array<{ offset: number; declarations: Array<{ prop: string; value: string }> }>;
  startTime: number;
  duration: number;
  delay: number;
  iterations: number;   // -1 = infinite
  direction: string;
  fill: string;
  easing: EasingFn;
  playState: string;
  /** 'running' mientras avanza; 'finished' conserva el efecto (fill) sin reiniciar */
  state: 'running' | 'finished';
}

export class AnimationEngine {
  private transitions: Transition[] = [];
  private anims: KeyframeAnim[] = [];
  private keyframesLookup: Map<string, Array<{ offset: number; declarations: Array<{ prop: string; value: string }> }>> = new Map();
  engine: any;

  setKeyframes(lookup: Map<string, any>) {
    this.keyframesLookup = lookup;
  }

  /** Llamado tras recalcular estilos: detecta cambios transicionables. */
  detectTransitions(oldValues: Map<Element, Map<string, string>>, newStyles: Map<Element, ComputedStyle>, now: number) {
    for (const [el, olds] of oldValues) {
      const cs = newStyles.get(el);
      if (!cs) continue;
      const durationRaw = cs.get('transition-duration');
      const dur = parseDuration(durationRaw);
      if (dur <= 0) continue;
      const delay = parseDuration(cs.get('transition-delay'));
      const easing = easingFor(cs.get('transition-timing-function'));
      const propsRaw = cs.get('transition-property');
      const props = propsRaw === 'all'
        ? [...INTERPOLABLE_PROPS]
        : propsRaw.split(/[\s,]+/).filter(p => p && p !== 'none');
      for (const prop of props) {
        if (!INTERPOLABLE_PROPS.has(prop)) continue;
        const from = olds.get(prop);
        const to = cs.get(prop);
        if (from === undefined || to === undefined) continue;
        if (from === to) continue;
        // reemplazar transición activa de la misma prop
        this.transitions = this.transitions.filter(t => !(t.el === el && t.prop === prop));
        this.transitions.push({ el, prop, from, to, start: now + delay, duration: dur, delay, easing });
      }
    }
  }

  /** Registra las animaciones CSS (animation-name != none).
   * Las animaciones TERMINADAS se conservan mientras el elemento siga
   * teniendo la misma animation-name: se re-aplica su fotograma final
   * (fill) y JAMÁS se reinician. Solo se eliminan (y reiniciarían) si el
   * elemento deja de tener esa animation-name y vuelve a tenerla. */
  syncAnimations(elements: Iterable<Element>, now: number) {
    // quitar animaciones de elementos que ya no la tienen
    const wanted = new Map<string, { el: Element; cs: ComputedStyle }>();
    for (const el of elements) {
      const cs = el._computedStyle;
      if (!cs) continue;
      const name = cs.get('animation-name');
      if (name && name !== 'none') {
        wanted.set(el.uid + '::' + name, { el, cs });
      }
    }
    this.anims = this.anims.filter(a => wanted.has(a.el.uid + '::' + a.name));
    for (const [key, { el, cs }] of wanted) {
      if (this.anims.some(a => a.el.uid + '::' + a.name === key)) continue;
      const frames = this.keyframesLookup.get(cs.get('animation-name'));
      if (!frames || frames.length === 0) continue;
      const dur = parseDuration(cs.get('animation-duration'));
      if (dur <= 0) continue;
      const iterRaw = cs.get('animation-iteration-count');
      const iterations = iterRaw === 'infinite' ? -1 : (parseFloat(iterRaw) || 1);
      const delay = parseDuration(cs.get('animation-delay'));
      this.anims.push({
        el, name: cs.get('animation-name'), frames,
        startTime: now + delay,
        duration: dur, delay,
        iterations,
        direction: cs.get('animation-direction'),
        fill: cs.get('animation-fill-mode'),
        easing: easingFor(cs.get('animation-timing-function')),
        playState: cs.get('animation-play-state'),
        state: 'running',
      });
    }
  }

  /** Devuelve los overrides de estilos para este instante. */
  applyAt(now: number): Map<Element, Array<[string, string]>> {
    const overrides = new Map<Element, Array<[string, string]>>();
    const addOverride = (el: Element, prop: string, value: string) => {
      let list = overrides.get(el);
      if (!list) { list = []; overrides.set(el, list); }
      list.push([prop, value]);
    };

    // transiciones
    const stillActive: Transition[] = [];
    for (const t of this.transitions) {
      if (now < t.start) {
        stillActive.push(t);
        addOverride(t.el, t.prop, t.from);
        continue;
      }
      const raw = t.duration > 0 ? (now - t.start) / t.duration : 1;
      if (raw >= 1) {
        addOverride(t.el, t.prop, t.to);
        continue; // terminada
      }
      stillActive.push(t);
      const p = t.easing(Math.max(0, raw));
      const value = this.interpolate(t.prop, t.from, t.to, p, t.el);
      if (value !== null) addOverride(t.el, t.prop, value);
    }
    this.transitions = stillActive;

    // keyframes: las terminadas permanecen (efecto fill) y no se reinician
    for (const a of this.anims) {
      if (a.state === 'finished' || a.playState === 'paused') {
        if (a.state === 'finished' && (a.fill === 'forwards' || a.fill === 'both')) {
          this.applyFrame(a, 1, addOverride);
        }
        continue;
      }
      if (now < a.startTime) {
        if (a.fill === 'backwards' || a.fill === 'both') {
          this.applyFrame(a, 0, addOverride);
        }
        continue;
      }
      const elapsed = now - a.startTime;
      let progress: number;
      if (a.iterations < 0) {
        progress = (elapsed % a.duration) / a.duration;
      } else {
        const total = a.duration * a.iterations;
        if (elapsed >= total) {
          a.state = 'finished';
          if (a.fill === 'forwards' || a.fill === 'both') {
            this.applyFrame(a, 1, addOverride);
          }
          continue; // terminada: conservar para no reiniciarla
        }
        const iterationIndex = Math.floor(elapsed / a.duration);
        progress = (elapsed % a.duration) / a.duration;
        if (a.direction === 'reverse' || (a.direction === 'alternate' && iterationIndex % 2 === 1) ||
            (a.direction === 'alternate-reverse' && iterationIndex % 2 === 0)) {
          progress = 1 - progress;
        }
      }
      this.applyFrame(a, progress, addOverride);
    }
    return overrides;
  }

  private applyFrame(a: KeyframeAnim, progress: number, add: (el: Element, prop: string, v: string) => void) {
    const frames = a.frames;
    if (frames.length === 0) return;
    const sorted = [...frames].sort((x, y) => x.offset - y.offset);
    // buscar el par de keyframes que rodea el progreso
    let from = sorted[0], to = sorted[sorted.length - 1];
    for (let i = 0; i < sorted.length - 1; i++) {
      if (progress >= sorted[i].offset && progress <= sorted[i + 1].offset) {
        from = sorted[i];
        to = sorted[i + 1];
        break;
      }
    }
    if (progress <= sorted[0].offset) { from = to = sorted[0]; }
    if (progress >= sorted[sorted.length - 1].offset) { from = to = sorted[sorted.length - 1]; }
    const span = to.offset - from.offset;
    const local = span > 0 ? (progress - from.offset) / span : 0;
    const eased = a.easing(Math.max(0, Math.min(1, local)));
    // aplicar todas las declaraciones de ambos keyframes
    const props = new Map<string, { from?: string; to?: string }>();
    for (const d of from.declarations) props.set(d.prop, { from: d.value, to: props.get(d.prop)?.to });
    for (const d of to.declarations) {
      const cur = props.get(d.prop) ?? {};
      cur.to = d.value;
      props.set(d.prop, cur);
    }
    for (const [prop, pair] of props) {
      let value: string;
      if (pair.from === undefined) value = pair.to!;
      else if (pair.to === undefined) value = pair.from;
      else if (from === to) value = pair.from;
      else {
        const interp = this.interpolate(prop, pair.from, pair.to, eased, a.el);
        value = interp ?? (local < 1 ? pair.from : pair.to!);
      }
      add(a.el, prop, value);
    }
  }

  /** ¿La propiedad se puede interpolar numéricamente? */
  static isInterpolable(prop: string): boolean {
    return INTERPOLABLE_PROPS.has(prop);
  }

  /** Hay objetos de animación/transición registrados (aunque terminados con fill). */
  hasActiveAnimations(): boolean {
    return this.transitions.length > 0 || this.anims.length > 0;
  }

  /** Hay animación/transición AVANZANDO en este instante (requiere tick). */
  hasRunningAnimations(): boolean {
    if (this.transitions.length > 0) return true;
    return this.anims.some(a => a.state === 'running' && a.playState !== 'paused');
  }

  /** Elimina todo (recarga de documento / congelado de pruebas). */
  clearAll() {
    this.transitions = [];
    this.anims = [];
  }

  /** Interpola dos valores computados de una propiedad. */
  interpolate(prop: string, from: string, to: string, t: number, el: Element): string | null {
    const engine = this.engine;
    // colores
    if (prop.endsWith('color') || prop === 'color' || prop === 'outline-color') {
      const c1 = parseColor(from);
      const c2 = parseColor(to);
      if (c1 && c2) {
        const mixed = mixColors(c1, c2, t);
        return `rgba(${mixed.r}, ${mixed.g}, ${mixed.b}, ${Math.round(mixed.a * 1000) / 1000})`;
      }
      return t < 0.5 ? from : to;
    }
    // transform
    if (prop === 'transform') {
      const resolveTransformLength = (raw: string) => {
        const node = parseLengthValue(raw);
        return node?.type === 'length' ? this.resolveLen(node, el, 'transform') : null;
      };
      const m1 = parseTransform(from, 0, 0, resolveTransformLength) ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      const m2 = parseTransform(to, 0, 0, resolveTransformLength) ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      const m = interpolateMatrix(m1, m2, t);
      return `matrix(${round(m.a)}, ${round(m.b)}, ${round(m.c)}, ${round(m.d)}, ${round(m.e)}, ${round(m.f)})`;
    }
    // longitudes
    const lenProps = new Set(['top', 'left', 'right', 'bottom', 'width', 'height',
      'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
      'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
      'letter-spacing', 'font-size', 'line-height', 'row-gap', 'column-gap',
      'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
      'max-height', 'max-width', 'min-height', 'min-width', 'outline-width', 'flex-basis']);
    if (lenProps.has(prop)) {
      const l1 = parseLengthValue(from);
      const l2 = parseLengthValue(to);
      if (l1 && l2) {
        const v1 = this.resolveLen(l1, el, prop);
        const v2 = this.resolveLen(l2, el, prop);
        if (v1 !== null && v2 !== null) {
          return `${round(v1 + (v2 - v1) * t)}px`;
        }
      }
      return t < 0.5 ? from : to;
    }
    if (prop === 'opacity' || prop === 'flex-grow' || prop === 'flex-shrink') {
      const a = parseFloat(from) || 0;
      const b = parseFloat(to) || 0;
      return `${a + (b - a) * t}`;
    }
    // sombras: interpolar componente a componente (simplificado: crossfade)
    if (prop === 'box-shadow' || prop === 'text-shadow') {
      return t < 0.5 ? from : to;
    }
    return null;
  }

  private resolveLen(node: any, el: Element, prop: string): number | null {
    const engine = this.engine;
    const viewport = engine.viewport ?? { width: 1280, height: 800 };
    const cs = el._computedStyle;
    const fontSize = cs?.fontSizePx ?? 16;
    const ctx: ResolveContext = {
      fontSize,
      rootFontSize: engine.rootFontSize ?? 16,
      viewportW: viewport.width, viewportH: viewport.height,
      containerW: prop === 'width' || prop === 'left' || prop === 'right' || prop.startsWith('margin') || prop.startsWith('padding') ? (cs ? viewport.width : 0) : 0,
      containerH: 0,
      queryContainerW: cs?.queryContainerSizes?.width,
      queryContainerH: cs?.queryContainerSizes?.height,
      queryContainerI: cs?.queryContainerSizes?.inline,
      queryContainerB: cs?.queryContainerSizes?.block,
    };
    return resolveLength(node, ctx);
  }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
