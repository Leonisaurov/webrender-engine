// Animaciones — transiciones CSS y animaciones @keyframes.
// El motor interpola los valores computados antes de cada layout/paint.

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { parseColor, Color, IDENTITY4, Matrix2D, Matrix4, interpolateMatrix, interpolateMatrix4,
  mixColors, parseLengthValue, parseTransform, parseTransformMatrix4, resolveLength, ResolveContext,
  interpolateTransformMatrix4, resolveCssTransformOrigin, splitTopLevel, splitWhitespaceTopLevel } from '../css/values';

export interface EasingFn { (t: number): number }

export function easingFor(name: string): EasingFn {
  const value = name.trim().toLowerCase();
  switch (value) {
    case 'linear': return t => t;
    case 'ease': return cubicBezier(0.25, 0.1, 0.25, 1);
    case 'ease-in': return cubicBezier(0.42, 0, 1, 1);
    case 'ease-out': return cubicBezier(0, 0, 0.58, 1);
    case 'ease-in-out': return cubicBezier(0.42, 0, 0.58, 1);
    case 'step-start': return stepsEasing(1, 'jump-start');
    case 'step-end': return stepsEasing(1, 'jump-end');
    default: {
      const steps = value.match(/^steps\(\s*(\d+)\s*(?:,\s*(start|end|jump-start|jump-end|jump-none|jump-both)\s*)?\)$/);
      if (steps) {
        const count = Number(steps[1]);
        const position = (steps[2] ?? 'end').replace(/^start$/, 'jump-start').replace(/^end$/, 'jump-end');
        if (count > 0 && (position !== 'jump-none' || count > 1)) return stepsEasing(count, position);
      }
      if (value.startsWith('linear(') && value.endsWith(')')) {
        const linear = linearEasing(value.slice(7, -1));
        if (linear) return linear;
      }
      const m = value.match(/^cubic-bezier\(([^)]+)\)$/);
      if (m) {
        const parts = m[1].split(',').map(parseFloat);
        if (parts.length === 4 && parts.every(Number.isFinite) && parts[0] >= 0 && parts[0] <= 1 && parts[2] >= 0 && parts[2] <= 1) {
          return cubicBezier(parts[0], parts[1], parts[2], parts[3]);
        }
      }
      return t => t;
    }
  }
}

function stepsEasing(count: number, position: string): EasingFn {
  return t => {
    if (t <= 0) return position === 'jump-start' || position === 'jump-both' ?
      (position === 'jump-both' ? 1 / (count + 1) : 1 / count) : 0;
    if (t >= 1) return 1;
    if (position === 'jump-start') return (Math.floor(t * count) + 1) / count;
    if (position === 'jump-none') return Math.floor(t * count) / (count - 1);
    if (position === 'jump-both') return (Math.floor(t * count) + 1) / (count + 1);
    return Math.floor(t * count) / count;
  };
}

function linearEasing(source: string): EasingFn | null {
  const stops: Array<{ value: number; position: number | null }> = [];
  for (const raw of splitTopLevel(source, ',')) {
    const tokens = splitWhitespaceTopLevel(raw.trim());
    if (!tokens.length || tokens.length > 3) return null;
    const output = Number(tokens[0]);
    if (!Number.isFinite(output)) return null;
    const positions = tokens.slice(1).map(token => token.endsWith('%') ? Number(token.slice(0, -1)) / 100 : NaN);
    if (positions.some(position => !Number.isFinite(position))) return null;
    if (!positions.length) stops.push({ value: output, position: null });
    else for (const position of positions) stops.push({ value: output, position });
  }
  if (stops.length < 2) return null;
  if (stops[0].position === null) stops[0].position = 0;
  if (stops[stops.length - 1].position === null) stops[stops.length - 1].position = 1;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].position !== null) {
      stops[i].position = Math.max(stops[i - 1].position!, stops[i].position!);
      continue;
    }
    let end = i + 1;
    while (end < stops.length && stops[end].position === null) end++;
    const startPosition = stops[i - 1].position!;
    const endPosition = stops[end].position!;
    const span = end - i + 1;
    for (let j = i; j < end; j++) {
      stops[j].position = startPosition + (endPosition - startPosition) * (j - i + 1) / span;
    }
    i = end - 1;
  }
  return t => {
    if (t <= stops[0].position!) return stops[0].value;
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1], to = stops[i];
      if (t <= to.position!) {
        const span = to.position! - from.position!;
        return span > 0 ? from.value + (to.value - from.value) * ((t - from.position!) / span) : to.value;
      }
    }
    return stops[stops.length - 1].value;
  };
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

function cssList(value: string): string[] {
  const values = splitTopLevel(value ?? '', ',').map(item => item.trim());
  return values.length ? values : [''];
}

function cssListAt(value: string, index: number): string {
  const values = cssList(value);
  return values[index % values.length];
}

function transformInterpolationContext(engine: any, el: Element) {
  const box = (el as any)._primaryBox;
  const reference = box?.transformReferenceBox?.();
  const width = reference?.width ?? box?.width ?? 0;
  const height = reference?.height ?? box?.height ?? 0;
  const style = el._computedStyle;
  const viewport = engine.viewport ?? { width: 1280, height: 800 };
  const context: ResolveContext = {
    fontSize: style?.fontSizePx ?? 16,
    rootFontSize: engine.rootFontSize ?? 16,
    viewportW: viewport.width, viewportH: viewport.height,
    containerW: width, containerH: height,
    queryContainerW: style?.queryContainerSizes?.width,
    queryContainerH: style?.queryContainerSizes?.height,
    queryContainerI: style?.queryContainerSizes?.inline,
    queryContainerB: style?.queryContainerSizes?.block,
  };
  const resolve = (raw: string, axis: 'x' | 'y' | 'z') => {
    const node = parseLengthValue(raw);
    if (!node || node.type === 'keyword' || node.type === 'number' && node.num !== 0 || axis === 'z' && /%/.test(raw)) return null;
    return resolveLength(node, context, axis === 'y' ? 'y' : 'x');
  };
  return { width, height, context, resolve };
}

function angleInRadians(raw: string, context: ResolveContext): number | null {
  const value = raw.trim().toLowerCase();
  if (/^[+-]?0(?:\.0*)?$/.test(value)) return 0;
  const simple = value.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(deg|rad|grad|turn)$/);
  if (simple) {
    const amount = Number(simple[1]);
    return simple[2] === 'deg' ? amount * Math.PI / 180
      : simple[2] === 'grad' ? amount * Math.PI / 200
      : simple[2] === 'turn' ? amount * Math.PI * 2 : amount;
  }
  const node = parseLengthValue(value);
  if (node?.type !== 'calc') return null;
  const degrees = resolveLength(node, context, 'x');
  return degrees === null ? null : degrees * Math.PI / 180;
}

function rotateValueParts(raw: string, context: ResolveContext): { axis: [number, number, number]; angle: number } | null {
  const parts = raw.trim().toLowerCase() === 'none' ? [] : splitWhitespaceTopLevel(raw);
  let axis: [number, number, number] = [0, 0, 1], angleRaw = '0';
  if (!parts.length) {
    // `none` is the identity rotation for interpolation.
  } else if (parts.length === 1) angleRaw = parts[0];
  else if (parts.length === 2 && /^[xyz]$/.test(parts[0])) {
    axis = parts[0] === 'x' ? [1, 0, 0] : parts[0] === 'y' ? [0, 1, 0] : [0, 0, 1];
    angleRaw = parts[1];
  } else if (parts.length === 4) {
    const vector = parts.slice(0, 3).map(Number);
    if (!vector.every(Number.isFinite)) return null;
    const length = Math.hypot(...vector);
    if (!length) return null;
    axis = [vector[0] / length, vector[1] / length, vector[2] / length];
    angleRaw = parts[3];
  } else return null;
  const angle = angleInRadians(angleRaw, context);
  return angle === null ? null : { axis, angle };
}

function slerpRotation(
  a: { axis: [number, number, number]; angle: number },
  b: { axis: [number, number, number]; angle: number },
  t: number,
) {
  const quaternion = ({ axis, angle }: typeof a): [number, number, number, number] => {
    const half = angle / 2, sine = Math.sin(half);
    return [Math.cos(half), axis[0] * sine, axis[1] * sine, axis[2] * sine];
  };
  const qa = quaternion(a), qb = quaternion(b);
  let dot = qa.reduce((sum, value, index) => sum + value * qb[index], 0);
  if (dot < 0) { dot = -dot; for (let index = 0; index < 4; index++) qb[index] = -qb[index]; }
  let q: [number, number, number, number];
  if (dot > 0.9995) {
    q = qa.map((value, index) => value + (qb[index] - value) * t) as typeof qa;
    const length = Math.hypot(...q);
    q = q.map(value => value / length) as typeof qa;
  } else {
    const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
    const sine = Math.sin(angle);
    const wa = Math.sin((1 - t) * angle) / sine, wb = Math.sin(t * angle) / sine;
    q = qa.map((value, index) => value * wa + qb[index] * wb) as typeof qa;
  }
  const halfAngle = Math.acos(Math.max(-1, Math.min(1, q[0])));
  const sine = Math.sin(halfAngle);
  const axis: [number, number, number] = Math.abs(sine) < 1e-8
    ? [0, 0, 1] : [q[1] / sine, q[2] / sine, q[3] / sine];
  return { axis, angle: halfAngle * 2 };
}

/** ¿La propiedad se puede interpolar numéricamente? */
const INTERPOLABLE_PROPS = new Set([
  'opacity', 'color', 'background-color', 'border-top-color', 'border-right-color',
  'border-bottom-color', 'border-left-color', 'transform', 'transform-origin', 'translate', 'rotate', 'scale', 'perspective', 'top', 'left', 'right', 'bottom',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'width', 'height', 'letter-spacing', 'font-size', 'line-height', 'box-shadow',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'max-height', 'max-width', 'min-height', 'min-width', 'outline-width', 'outline-color',
  'row-gap', 'column-gap', 'flex-basis', 'flex-grow', 'flex-shrink', 'text-shadow',
]);
const DISCRETE_TRANSITION_PROPS = new Set(['display']);
const VISIBILITY_TRANSITION_PROPS = new Set(['visibility']);
const TRANSITIONABLE_PROPS = new Set([...INTERPOLABLE_PROPS, ...DISCRETE_TRANSITION_PROPS, ...VISIBILITY_TRANSITION_PROPS]);

interface Transition {
  el: Element;
  prop: string;
  from: string;
  to: string;
  start: number;
  duration: number;
  delay: number;
  easing: EasingFn;
  discrete: boolean;
  currentValue?: string;
}

interface KeyframeAnim {
  el: Element;
  key: string;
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
  pausedAt?: number;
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
    const elements = new Set<Element>([...oldValues.keys(), ...newStyles.keys()]);
    for (const el of elements) {
      const cs = newStyles.get(el);
      if (!cs) continue;
      const previousValues = oldValues.get(el);
      const wasUnrendered = !previousValues || previousValues.get('display') === 'none';
      const olds = new Map(previousValues ?? []);
      if (wasUnrendered && cs._startingValues.size > 0) {
        if (!previousValues) olds.set('display', 'none');
        for (const [property, value] of cs._startingValues) olds.set(property, value);
      }
      const properties = cssList(cs.get('transition-property'));
      const configs = new Map<string, { duration: number; delay: number; easing: EasingFn; behavior: string }>();
      for (let i = 0; i < properties.length; i++) {
        const property = properties[i];
        if (property === 'none') continue;
        const config = {
          duration: parseDuration(cssListAt(cs.get('transition-duration'), i)),
          delay: parseDuration(cssListAt(cs.get('transition-delay'), i)),
          easing: easingFor(cssListAt(cs.get('transition-timing-function'), i)),
          behavior: cssListAt(cs.get('transition-behavior'), i),
        };
        const expanded = property === 'all' ? TRANSITIONABLE_PROPS : [property];
        for (const prop of expanded) configs.set(prop, config);
      }
      for (const [prop, from] of olds) {
        const to = cs.get(prop);
        if (to === undefined || from === to) continue;
        const active = this.transitions.find(t => t.el === el && t.prop === prop);
        const displayedFrom = active?.currentValue ?? from;
        this.transitions = this.transitions.filter(t => !(t.el === el && t.prop === prop));
        const config = configs.get(prop);
        const discrete = DISCRETE_TRANSITION_PROPS.has(prop);
        const visibility = VISIBILITY_TRANSITION_PROPS.has(prop);
        if (!config || config.duration <= 0 || !TRANSITIONABLE_PROPS.has(prop) ||
            discrete && config.behavior !== 'allow-discrete') continue;
        this.transitions.push({ el, prop, from: displayedFrom, to, start: now + config.delay,
          duration: config.duration, delay: config.delay, easing: config.easing,
          discrete: discrete || visibility, currentValue: displayedFrom });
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
    const wanted = new Map<string, { el: Element; cs: ComputedStyle; name: string; index: number }>();
    for (const el of elements) {
      const cs = el._computedStyle;
      if (!cs) continue;
      const occurrences = new Map<string, number>();
      const names = cssList(cs.get('animation-name'));
      for (let index = 0; index < names.length; index++) {
        const name = names[index];
        if (!name || name === 'none') continue;
        const duration = parseDuration(cssListAt(cs.get('animation-duration'), index));
        const iterationsRaw = cssListAt(cs.get('animation-iteration-count'), index);
        const iterations = iterationsRaw === 'infinite' ? -1 : Number(iterationsRaw);
        if (!(duration > 0) || !(iterations > 0 || iterations === -1)) continue;
        const occurrence = occurrences.get(name) ?? 0;
        occurrences.set(name, occurrence + 1);
        const key = `${el.uid}::${name}::${occurrence}`;
        wanted.set(key, { el, cs, name, index });
      }
    }
    this.anims = this.anims.filter(a => wanted.has(a.key));
    for (const [key, { el, cs, name, index }] of wanted) {
      const duration = parseDuration(cssListAt(cs.get('animation-duration'), index));
      const iterationsRaw = cssListAt(cs.get('animation-iteration-count'), index);
      const iterations = iterationsRaw === 'infinite' ? -1 : Number(iterationsRaw);
      if (!(duration > 0) || !(iterations > 0 || iterations === -1)) continue;
      const existing = this.anims.find(a => a.key === key);
      if (existing) {
        existing.duration = duration;
        existing.iterations = iterations;
        existing.direction = cssListAt(cs.get('animation-direction'), index);
        existing.fill = cssListAt(cs.get('animation-fill-mode'), index);
        const nextPlayState = cssListAt(cs.get('animation-play-state'), index);
        if (existing.playState !== nextPlayState) {
          if (nextPlayState === 'paused') existing.pausedAt = now;
          else if (existing.pausedAt !== undefined) {
            existing.startTime += now - existing.pausedAt;
            existing.pausedAt = undefined;
          }
          existing.playState = nextPlayState;
        }
        existing.easing = easingFor(cssListAt(cs.get('animation-timing-function'), index));
        continue;
      }
      const frames = this.keyframesLookup.get(name);
      if (!frames || frames.length === 0) continue;
      const delay = parseDuration(cssListAt(cs.get('animation-delay'), index));
      this.anims.push({
        el, key, name, frames,
        startTime: now + delay,
        duration, delay,
        iterations,
        direction: cssListAt(cs.get('animation-direction'), index),
        fill: cssListAt(cs.get('animation-fill-mode'), index),
        easing: easingFor(cssListAt(cs.get('animation-timing-function'), index)),
        playState: cssListAt(cs.get('animation-play-state'), index),
        pausedAt: cssListAt(cs.get('animation-play-state'), index) === 'paused' ? now : undefined,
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
        t.currentValue = t.from;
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
      const value = t.discrete ? interpolateDiscrete(t.prop, t.from, t.to, raw)
        : this.interpolate(t.prop, t.from, t.to, p, t.el);
      if (value !== null) {
        t.currentValue = value;
        addOverride(t.el, t.prop, value);
      }
    }
    this.transitions = stillActive;

    // keyframes: las terminadas permanecen (efecto fill) y no se reinician
    for (const a of this.anims) {
      if (a.state === 'finished') {
        if (a.fill === 'forwards' || a.fill === 'both') {
          this.applyFrame(a, 1, addOverride);
        }
        continue;
      }
      const timelineTime = a.playState === 'paused' ? (a.pausedAt ?? now) : now;
      if (timelineTime < a.startTime) {
        if (a.fill === 'backwards' || a.fill === 'both') {
          this.applyFrame(a, 0, addOverride);
        }
        continue;
      }
      const elapsed = timelineTime - a.startTime;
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
    return TRANSITIONABLE_PROPS.has(prop);
  }

  transitionTargetValue(el: Element, prop: string): string | null {
    return this.transitions.find(transition => transition.el === el && transition.prop === prop)?.to ?? null;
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
      if (/\b(?:matrix3d|translate3d|translatez|scale3d|scalez|rotate3d|rotatex|rotatey|perspective)\s*\(/i.test(from + ' ' + to)) {
        const box = (el as any)._primaryBox;
        const reference = box?.transformReferenceBox?.();
        const width = reference?.width ?? box?.width ?? 0, height = reference?.height ?? box?.height ?? 0;
        const style = el._computedStyle;
        const viewport = engine.viewport ?? { width: 1280, height: 800 };
        const context: ResolveContext = {
          fontSize: style?.fontSizePx ?? 16,
          rootFontSize: engine.rootFontSize ?? 16,
          viewportW: viewport.width, viewportH: viewport.height,
          containerW: width, containerH: height,
          queryContainerW: style?.queryContainerSizes?.width,
          queryContainerH: style?.queryContainerSizes?.height,
          queryContainerI: style?.queryContainerSizes?.inline,
          queryContainerB: style?.queryContainerSizes?.block,
        };
        const resolveTransformLength = (raw: string, axis: 'x' | 'y' | 'z') => {
          const node = parseLengthValue(raw);
          return node && (node.type === 'length' || node.type === 'percent' || node.type === 'calc')
            ? resolveLength(node, context, axis === 'y' ? 'y' : 'x') : null;
        };
        const m1 = parseTransformMatrix4(from, width, height, resolveTransformLength) ?? [...IDENTITY4] as Matrix4;
        const m2 = parseTransformMatrix4(to, width, height, resolveTransformLength) ?? [...IDENTITY4] as Matrix4;
        const compatible = interpolateTransformMatrix4(from, to, t, width, height, resolveTransformLength);
        return `matrix3d(${(compatible ?? interpolateMatrix4(m1, m2, t)).map(round).join(', ')})`;
      }
      const box = (el as any)._primaryBox;
      const reference = box?.transformReferenceBox?.();
      const width = reference?.width ?? box?.width ?? 0, height = reference?.height ?? box?.height ?? 0;
      const style = el._computedStyle;
      const viewport = engine.viewport ?? { width: 1280, height: 800 };
      const context: ResolveContext = {
        fontSize: style?.fontSizePx ?? 16,
        rootFontSize: engine.rootFontSize ?? 16,
        viewportW: viewport.width, viewportH: viewport.height,
        containerW: width, containerH: height,
        queryContainerW: style?.queryContainerSizes?.width,
        queryContainerH: style?.queryContainerSizes?.height,
        queryContainerI: style?.queryContainerSizes?.inline,
        queryContainerB: style?.queryContainerSizes?.block,
      };
      const resolveTransformLength = (raw: string, axis: 'x' | 'y' | 'z' = 'x') => {
        const node = parseLengthValue(raw);
        if (node?.type === 'length') return this.resolveLen(node, el, 'transform');
        if (node?.type === 'calc') return resolveLength(node, context, axis === 'y' ? 'y' : 'x');
        return null;
      };
      const compatible = interpolateTransformMatrix4(from, to, t, width, height, resolveTransformLength);
      if (compatible) return `matrix(${round(compatible[0])}, ${round(compatible[1])}, ${round(compatible[4])}, ${round(compatible[5])}, ${round(compatible[12])}, ${round(compatible[13])})`;
      const resolveLength2D = (raw: string) => resolveTransformLength(raw, 'x');
      const m1 = parseTransform(from, width, height, resolveLength2D) ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      const m2 = parseTransform(to, width, height, resolveLength2D) ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      const m = interpolateMatrix(m1, m2, t);
      return `matrix(${round(m.a)}, ${round(m.b)}, ${round(m.c)}, ${round(m.d)}, ${round(m.e)}, ${round(m.f)})`;
    }
    if (prop === 'translate') {
      const { resolve } = transformInterpolationContext(engine, el);
      const parse = (raw: string): [number, number, number] | null => {
        const parts = raw.trim().toLowerCase() === 'none' ? [] : splitWhitespaceTopLevel(raw);
        if (parts.length > 3) return null;
        const values = [0, 0, 0];
        for (let index = 0; index < parts.length; index++) {
          const resolved = resolve(parts[index], index === 0 ? 'x' : index === 1 ? 'y' : 'z');
          if (resolved === null) return null;
          values[index] = resolved;
        }
        return values as [number, number, number];
      };
      const a = parse(from), b = parse(to);
      if (a && b) return a.map((value, index) => `${round(value + (b[index] - value) * t)}px`).join(' ');
      return null;
    }
    if (prop === 'scale') {
      const parse = (raw: string): [number, number, number] | null => {
        const parts = raw.trim().toLowerCase() === 'none' ? [] : splitWhitespaceTopLevel(raw);
        if (parts.length > 3 || parts.some(part => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(part))) return null;
        if (!parts.length) return [1, 1, 1];
        const x = Number(parts[0]), y = parts.length > 1 ? Number(parts[1]) : x;
        const z = parts.length > 2 ? Number(parts[2]) : 1;
        return [x, y, z].every(Number.isFinite) ? [x, y, z] : null;
      };
      const a = parse(from), b = parse(to);
      if (a && b) return a.map((value, index) => round(value + (b[index] - value) * t)).join(' ');
      return null;
    }
    if (prop === 'rotate') {
      const { context } = transformInterpolationContext(engine, el);
      const a = rotateValueParts(from, context), b = rotateValueParts(to, context);
      if (a && b) {
        const result = slerpRotation(a, b, t);
        return `${result.axis.map(round).join(' ')} ${round(result.angle)}rad`;
      }
      return null;
    }
    if (prop === 'perspective') {
      const { context } = transformInterpolationContext(engine, el);
      const parse = (raw: string): number | null => {
        const node = parseLengthValue(raw);
        if (!node || node.type === 'percent' || node.type === 'number' || node.type === 'keyword') return null;
        return resolveLength(node, context, 'x');
      };
      const a = parse(from), b = parse(to);
      if (a !== null && b !== null && a > 0 && b > 0) return `${round(a + (b - a) * t)}px`;
      return null;
    }
    if (prop === 'transform-origin') {
      const { width, height, context } = transformInterpolationContext(engine, el);
      const a = resolveCssTransformOrigin(from, width, height, context);
      const b = resolveCssTransformOrigin(to, width, height, context);
      if (a && b) return [
        `${round(a.x + (b.x - a.x) * t)}px`,
        `${round(a.y + (b.y - a.y) * t)}px`,
        `${round(a.z + (b.z - a.z) * t)}px`,
      ].join(' ');
      return null;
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

function interpolateDiscrete(prop: string, from: string, to: string, progress: number): string {
  if (prop === 'display') {
    if (from === 'none' && to !== 'none') return to;
    if (to === 'none' && from !== 'none') return from;
  } else if (prop === 'visibility') {
    if (from === 'hidden' && to === 'visible') return to;
    if (to === 'hidden' && from !== 'hidden') return from;
  }
  return progress < 0.5 ? from : to;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
