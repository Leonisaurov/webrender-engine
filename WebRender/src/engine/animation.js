import { cubicBezierProgress, interpolateColor, parseColor, parseNumber, parseOpacity, parseTransform, splitSpaceTopLevel } from './css/values.js';
import { expandDeclarations } from './css/parser.js';

const ANIMATABLE = new Set(['opacity', 'transform', 'color', 'background-color', 'border-color', 'box-shadow', 'width', 'height', 'translate']);

export class AnimationEngine {
  constructor(styleEngine, environment = {}) {
    this.styleEngine = styleEngine;
    this.environment = environment;
    this.previous = new Map();
    this.transitions = new Map();
    this.animations = new Map();
  }

  beginUpdate() {
    this.previous.clear();
    for (const element of this.elements()) {
      if (element.computedStyle) this.previous.set(element, { ...element.computedStyle });
    }
  }

  afterUpdate(now = performance.now()) {
    if (this.environment.reducedMotion) return;
    for (const element of this.elements()) {
      const before = this.previous.get(element);
      const after = element.computedStyle;
      if (!after) continue;
      if (before) {
        const properties = transitionProperties(after, before);
        const duration = durationSeconds(after['transition-duration']);
        const delay = durationSeconds(after['transition-delay']);
        if (duration > 0) {
          for (const property of properties) {
            if (ANIMATABLE.has(property) && before[property] !== after[property]) {
              this.transitions.set(element, {
                property,
                from: before[property],
                to: after[property],
                start: now + delay * 1000,
                duration: duration * 1000,
                timing: after['transition-timing-function'] || 'ease',
              });
            }
          }
        }
      }
      const animation = parseAnimation(after.animation);
      if (animation.name && animation.name !== 'none') {
        this.animations.set(element, {
          ...animation,
          start: now,
          iteration: 0,
          finished: false,
        });
      } else this.animations.delete(element);
    }
  }

  elements() {
    const output = [];
    const visit = (node) => {
      for (const child of node.children || []) { output.push(child); visit(child); }
    };
    visit(this.styleEngine.document);
    return output;
  }

  styleFor(box, now = performance.now()) {
    const element = box.element;
    if (!element || box.pseudo) return box.style;
    let output = null;
    const transition = this.transitions.get(element);
    if (transition && now >= transition.start) {
      const rawProgress = transition.duration ? (now - transition.start) / transition.duration : 1;
      if (rawProgress >= 1) this.transitions.delete(element);
      else {
        output ||= { ...box.style };
        output[transition.property] = interpolateValue(transition.from, transition.to, eased(rawProgress, transition.timing));
      }
    }
    const animation = this.animations.get(element);
    if (animation && !animation.finished && !this.environment.reducedMotion) {
      const frames = this.styleEngine.getKeyframes(animation.name);
      if (frames.length) {
        const value = sampleAnimation(animation, frames, now);
        if (value) {
          output ||= { ...box.style };
          Object.assign(output, value);
        }
      }
    }
    return output || box.style;
  }

  apply(layout, now = performance.now()) {
    const visit = (box) => {
      const base = box._baseStyle || box.style;
      box._baseStyle = base;
      box.style = this.styleFor({ ...box, style: base }, now);
      for (const child of box.children) visit(child);
    };
    if (layout.rootBox) visit(layout.rootBox);
  }
}

function transitionProperties(after, before) {
  const value = after['transition-property'] || 'all';
  if (value === 'none') return [];
  if (value === 'all') return Object.keys(after).filter((property) => ANIMATABLE.has(property));
  return value.split(',').map((property) => property.trim());
}

function durationSeconds(value) {
  const first = String(value || '0s').split(',')[0].trim();
  if (first.endsWith('ms')) return Number.parseFloat(first) / 1000;
  return Number.parseFloat(first) || 0;
}

function parseAnimation(value) {
  const parts = splitSpaceTopLevel(String(value || 'none'));
  if (!parts.length || parts[0] === 'none') return { name: 'none' };
  const time = parts.find((part) => /^[\d.]+m?s$/.test(part));
  const name = parts.find((part) => !/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|infinite|normal|reverse|alternate|alternate-reverse|forwards|backwards|both|running|paused|[\d.]+m?s)$/.test(part)) || 'none';
  return {
    name,
    duration: time ? durationSeconds(time) : 0,
    delay: 0,
    iteration: parts.includes('infinite') ? Infinity : 1,
    direction: parts.includes('reverse') ? 'reverse' : parts.includes('alternate') ? 'alternate' : 'normal',
    fill: parts.includes('forwards') ? 'forwards' : parts.includes('both') ? 'both' : 'none',
    playState: parts.includes('paused') ? 'paused' : 'running',
  };
}

function sampleAnimation(animation, frames, now) {
  if (animation.playState === 'paused') return null;
  if (!animation.duration) return null;
  const elapsed = Math.max(0, now - animation.start);
  let elapsedIterations = elapsed / (animation.duration * 1000);
  if (elapsedIterations >= animation.iteration) {
    if (animation.fill !== 'forwards' && animation.fill !== 'both') { animation.finished = true; return null; }
    elapsedIterations = animation.iteration;
  }
  const iteration = Math.floor(elapsedIterations);
  let progress = elapsedIterations - iteration;
  if (animation.direction === 'reverse' || (animation.direction === 'alternate' && iteration % 2 === 1)) progress = 1 - progress;
  const parsed = frames.map((frame) => ({
    positions: frame.selector.split(',').map((selector) => selector.trim() === 'from' ? 0 : selector.trim() === 'to' ? 1 : Number.parseFloat(selector) / 100),
    declarations: Object.fromEntries(expandDeclarations(frame.declarations).map((declaration) => [declaration.property, declaration.value])),
  })).sort((left, right) => Math.min(...left.positions) - Math.min(...right.positions));
  let from = parsed[0];
  let to = parsed.at(-1);
  for (let index = 0; index < parsed.length - 1; index++) {
    if (progress >= Math.max(...parsed[index].positions) && progress <= Math.min(...parsed[index + 1].positions)) { from = parsed[index]; to = parsed[index + 1]; break; }
  }
  const fromPosition = Math.max(...from.positions);
  const toPosition = Math.min(...to.positions);
  const localProgress = toPosition === fromPosition ? 1 : (progress - fromPosition) / (toPosition - fromPosition);
  const output = {};
  for (const property of new Set([...Object.keys(from.declarations), ...Object.keys(to.declarations)])) {
    if (ANIMATABLE.has(property)) output[property] = interpolateValue(from.declarations[property], to.declarations[property], Math.max(0, Math.min(1, localProgress)));
  }
  return output;
}

function eased(progress, timing) {
  if (timing === 'linear' || timing === 'ease') return cubicBezierProgress(progress, timing === 'linear' ? [0, 0, 1, 1] : [0.25, 0.1, 0.25, 1]);
  if (timing === 'ease-in') return cubicBezierProgress(progress, [0.42, 0, 1, 1]);
  if (timing === 'ease-out') return cubicBezierProgress(progress, [0, 0, 0.58, 1]);
  if (timing === 'ease-in-out') return cubicBezierProgress(progress, [0.42, 0, 0.58, 1]);
  return progress;
}

function interpolateValue(from, to, progress) {
  if (from == null) return to;
  if (to == null) return from;
  const leftColor = parseColor(from);
  const rightColor = parseColor(to);
  if (leftColor && rightColor) return `rgba(${interpolateColor(leftColor, rightColor, progress).map((value, index) => index === 3 ? value : Math.round(value)).join(',')})`;
  if (String(from).startsWith('transform') || String(to).startsWith('transform')) {
    const left = parseTransform(from);
    const right = parseTransform(to);
    const length = Math.max(left.length, right.length);
    const transforms = [];
    for (let index = 0; index < length; index++) {
      const a = left[index] || right[index];
      const b = right[index] || left[index];
      transforms.push(`${a.name}(${a.args.map((value, argIndex) => value + ((b.args[argIndex] ?? value) - value) * progress).join(',')})`);
    }
    return `transform: ${transforms.join(' ')}`;
  }
  const numberFrom = Number.parseFloat(from);
  const numberTo = Number.parseFloat(to);
  if (Number.isFinite(numberFrom) && Number.isFinite(numberTo)) {
    const unit = String(to).replace(/^[+-]?[\d.]+/, '') || String(from).replace(/^[+-]?[\d.]+/, '');
    return `${numberFrom + (numberTo - numberFrom) * progress}${unit}`;
  }
  return progress < 1 ? from : to;
}
