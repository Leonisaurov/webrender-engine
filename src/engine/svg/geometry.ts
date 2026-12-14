import { Element } from '../dom/nodes';
import { isInlineStyleAttributeAllowed } from '../scripting/content-security-policy';
import { svgPathBounds } from './path-bounds';

export interface SvgGeometryBounds { x: number; y: number; width: number; height: number }
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
type Affine = [number, number, number, number, number, number];

const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

function multiply(a: Affine, b: Affine): Affine {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function numbers(raw: string | null, fallback = 0): number[] {
  if (raw === null) return [fallback];
  return (raw.match(/[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?%?/gi) ?? [])
    .map(token => Number.parseFloat(token));
}

function length(raw: string | null, basis: number, fallback = 0): number {
  if (raw === null) return fallback;
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.trim().endsWith('%') ? value * basis / 100 : value;
}

function attributeOrStyle(el: Element, name: string): string | null {
  const declaration = isInlineStyleAttributeAllowed(el) ? el.getAttribute('style') : null;
  const inline = declaration?.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i'));
  const computed = el._computedStyle?.get?.(name);
  const hasRule = el._computedStyle?._declaredProperties?.has(name) ?? false;
  if ((inline || hasRule) && typeof computed === 'string' && computed !== '') return computed;
  const attr = el.getAttribute(name);
  if (attr !== null) return attr;
  return typeof computed === 'string' && computed !== '' ? computed : null;
}

function svgTransform(raw: string | null): Affine {
  if (!raw) return [...IDENTITY];
  let result = [...IDENTITY] as Affine;
  const functions = raw.match(/([a-zA-Z]+)\s*\(([^)]*)\)/g) ?? [];
  for (const fn of functions) {
    const match = fn.match(/^([a-zA-Z]+)\s*\(([^)]*)\)$/);
    if (!match) continue;
    const name = match[1].toLowerCase();
    const args = numbers(match[2]);
    let next: Affine | null = null;
    if (name === 'matrix' && args.length === 6) next = args as Affine;
    else if (name === 'translate' && args.length >= 1) next = [1, 0, 0, 1, args[0], args[1] ?? 0];
    else if (name === 'scale' && args.length >= 1) next = [args[0], 0, 0, args[1] ?? args[0], 0, 0];
    else if (name === 'rotate' && args.length >= 1) {
      const angle = args[0] * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
      const rotation: Affine = [cos, sin, -sin, cos, 0, 0];
      if (args.length >= 3) {
        const cx = args[1], cy = args[2];
        next = multiply([1, 0, 0, 1, cx, cy], multiply(rotation, [1, 0, 0, 1, -cx, -cy]));
      } else next = rotation;
    } else if (name === 'skewx' && args.length >= 1) next = [1, 0, Math.tan(args[0] * Math.PI / 180), 1, 0, 0];
    else if (name === 'skewy' && args.length >= 1) next = [1, Math.tan(args[0] * Math.PI / 180), 0, 1, 0, 0];
    if (next) result = multiply(result, next);
  }
  return result;
}

function transformed(bounds: Bounds, matrix: Affine): Bounds {
  const points = [
    [bounds.minX, bounds.minY], [bounds.maxX, bounds.minY],
    [bounds.maxX, bounds.maxY], [bounds.minX, bounds.maxY],
  ].map(([x, y]) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]]);
  return {
    minX: Math.min(...points.map(point => point[0])), minY: Math.min(...points.map(point => point[1])),
    maxX: Math.max(...points.map(point => point[0])), maxY: Math.max(...points.map(point => point[1])),
  };
}

function pathBounds(data: string, viewportWidth: number, viewportHeight: number): Bounds | null {
  const tokens = data.match(/[a-zA-Z]|[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?/gi) ?? [];
  let index = 0, command = '';
  let x = 0, y = 0, startX = 0, startY = 0;
  let bounds: Bounds | null = null;
  const point = (px: number, py: number) => {
    if (!Number.isFinite(px + py)) return;
    if (!bounds) bounds = { minX: px, minY: py, maxX: px, maxY: py };
    else {
      bounds.minX = Math.min(bounds.minX, px); bounds.minY = Math.min(bounds.minY, py);
      bounds.maxX = Math.max(bounds.maxX, px); bounds.maxY = Math.max(bounds.maxY, py);
    }
  };
  const next = () => Number(tokens[index++]);
  const hasNumber = () => index < tokens.length && !/^[a-z]/i.test(tokens[index]);
  while (index < tokens.length) {
    if (/^[a-z]$/i.test(tokens[index])) command = tokens[index++];
    if (command.toLowerCase() === 'z') {
      x = startX; y = startY; point(x, y); command = '';
      continue;
    }
    if (!command || !hasNumber()) continue;
    const relative = command === command.toLowerCase();
    switch (command.toLowerCase()) {
      case 'm': case 'l': case 't': {
        const nx = next(), ny = next();
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        point(x, y); if (command.toLowerCase() === 'm') { startX = x; startY = y; command = relative ? 'l' : 'L'; }
        break;
      }
      case 'h': {
        const nx = next(); x = relative ? x + nx : nx; point(x, y); break;
      }
      case 'v': {
        const ny = next(); y = relative ? y + ny : ny; point(x, y); break;
      }
      case 'q': {
        const cx = next(), cy = next(), nx = next(), ny = next();
        point(relative ? x + cx : cx, relative ? y + cy : cy);
        x = relative ? x + nx : nx; y = relative ? y + ny : ny; point(x, y); break;
      }
      case 'c': {
        const c1x = next(), c1y = next(), c2x = next(), c2y = next(), nx = next(), ny = next();
        point(relative ? x + c1x : c1x, relative ? y + c1y : c1y);
        point(relative ? x + c2x : c2x, relative ? y + c2y : c2y);
        x = relative ? x + nx : nx; y = relative ? y + ny : ny; point(x, y); break;
      }
      case 's': {
        const c2x = next(), c2y = next(), nx = next(), ny = next();
        point(relative ? x + c2x : c2x, relative ? y + c2y : c2y);
        x = relative ? x + nx : nx; y = relative ? y + ny : ny; point(x, y); break;
      }
      case 'a': {
        const rx = next(), ry = next(); next(); next(); next();
        const nx = next(), ny = next();
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
        point(x, y); point(x - Math.abs(rx), y - Math.abs(ry)); point(x + Math.abs(rx), y + Math.abs(ry));
        break;
      }
      case 'z': {
        x = startX; y = startY; point(x, y); command = ''; break;
      }
      default: index++; break;
    }
  }
  void viewportWidth; void viewportHeight;
  return bounds;
}

function shapeBounds(el: Element, viewportWidth: number, viewportHeight: number): Bounds | null {
  const tag = el.tagName.toLowerCase();
  let x = 0, y = 0, width = 0, height = 0;
  if (tag === 'rect' || tag === 'image') {
    x = length(el.getAttribute('x'), viewportWidth); y = length(el.getAttribute('y'), viewportHeight);
    width = length(el.getAttribute('width'), viewportWidth); height = length(el.getAttribute('height'), viewportHeight);
  } else if (tag === 'circle') {
    const cx = length(el.getAttribute('cx'), viewportWidth), cy = length(el.getAttribute('cy'), viewportHeight);
    const radius = length(el.getAttribute('r'), Math.hypot(viewportWidth, viewportHeight) / Math.SQRT2);
    x = cx - radius; y = cy - radius; width = height = radius * 2;
  } else if (tag === 'ellipse') {
    const cx = length(el.getAttribute('cx'), viewportWidth), cy = length(el.getAttribute('cy'), viewportHeight);
    const rx = length(el.getAttribute('rx'), viewportWidth), ry = length(el.getAttribute('ry'), viewportHeight);
    x = cx - rx; y = cy - ry; width = rx * 2; height = ry * 2;
  } else if (tag === 'line') {
    const x1 = length(el.getAttribute('x1'), viewportWidth), y1 = length(el.getAttribute('y1'), viewportHeight);
    const x2 = length(el.getAttribute('x2'), viewportWidth), y2 = length(el.getAttribute('y2'), viewportHeight);
    x = Math.min(x1, x2); y = Math.min(y1, y2); width = Math.abs(x2 - x1); height = Math.abs(y2 - y1);
  } else if (tag === 'polyline' || tag === 'polygon') {
    const points = numbers(el.getAttribute('points'));
    if (points.length < 2) return null;
    const xs = points.filter((_value, index) => index % 2 === 0);
    const ys = points.filter((_value, index) => index % 2 === 1);
    x = Math.min(...xs); y = Math.min(...ys); width = Math.max(...xs) - x; height = Math.max(...ys) - y;
  } else if (tag === 'path') {
    const precise = svgPathBounds(el.getAttribute('d') ?? '');
    if (precise) return {
      minX: precise.x, minY: precise.y,
      maxX: precise.x + precise.width, maxY: precise.y + precise.height,
    };
    return pathBounds(el.getAttribute('d') ?? '', viewportWidth, viewportHeight);
  } else return null;
  if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) return null;
  return { minX: x, minY: y, maxX: x + width, maxY: y + height };
}

/** Fill/stroke geometry for an inline SVG viewport, in its viewBox coordinates. */
export function svgGeometryBounds(root: Element, includeStroke = false,
  textBounds?: (element: Element) => SvgGeometryBounds | null): SvgGeometryBounds | null {
  let viewport: Element | null = root;
  while (viewport && !(viewport.namespace === 'svg' && viewport.tagName === 'svg')) viewport = viewport.parentElement;
  const viewBox = (viewport?.getAttribute('viewBox') ?? root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const viewportWidth = viewBox.length === 4 && viewBox[2] > 0 ? viewBox[2] : Number.parseFloat(root.getAttribute('width') ?? '') || 300;
  const viewportHeight = viewBox.length === 4 && viewBox[3] > 0 ? viewBox[3] : Number.parseFloat(root.getAttribute('height') ?? '') || 150;
  const aggregate: { bounds: Bounds | null } = { bounds: null };
  const combine = (bounds: Bounds) => {
    if (!aggregate.bounds) aggregate.bounds = { ...bounds };
    else {
      aggregate.bounds.minX = Math.min(aggregate.bounds.minX, bounds.minX); aggregate.bounds.minY = Math.min(aggregate.bounds.minY, bounds.minY);
      aggregate.bounds.maxX = Math.max(aggregate.bounds.maxX, bounds.maxX); aggregate.bounds.maxY = Math.max(aggregate.bounds.maxY, bounds.maxY);
    }
  };
  const visit = (el: Element, parentMatrix: Affine, inheritedStrokeWidth: number, isRoot = false) => {
    const display = attributeOrStyle(el, 'display')?.toLowerCase();
    const visibility = attributeOrStyle(el, 'visibility')?.toLowerCase();
    if (display === 'none' || visibility === 'hidden' || visibility === 'collapse') return;
    const transform = isRoot ? [...IDENTITY] as Affine : svgTransform(el.getAttribute('transform') ?? attributeOrStyle(el, 'transform'));
    const matrix = multiply(parentMatrix, transform);
    const strokeWidth = length(attributeOrStyle(el, 'stroke-width'), 0, inheritedStrokeWidth);
    const preciseTransformedPath = !includeStroke && el.tagName === 'path'
      ? svgPathBounds(el.getAttribute('d') ?? '', matrix) : null;
    if (preciseTransformedPath) {
      combine({
        minX: preciseTransformedPath.x, minY: preciseTransformedPath.y,
        maxX: preciseTransformedPath.x + preciseTransformedPath.width,
        maxY: preciseTransformedPath.y + preciseTransformedPath.height,
      });
    }
    const measuredText = el.tagName === 'text' ? textBounds?.(el) : null;
    const own = preciseTransformedPath ? null : measuredText
      ? { minX: measuredText.x, minY: measuredText.y,
        maxX: measuredText.x + measuredText.width, maxY: measuredText.y + measuredText.height }
      : shapeBounds(el, viewportWidth, viewportHeight);
    if (own) {
      if (includeStroke && (attributeOrStyle(el, 'stroke') ?? 'none').toLowerCase() !== 'none') {
        const outset = Math.max(0, strokeWidth) / 2;
        own.minX -= outset; own.minY -= outset; own.maxX += outset; own.maxY += outset;
      }
      combine(transformed(own, matrix));
    }
    for (const child of el.children) {
      if (['defs', 'symbol', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern'].includes(child.tagName)) continue;
      visit(child, matrix, strokeWidth);
    }
  };
  visit(root, [...IDENTITY], 1, true);
  const result = aggregate.bounds;
  return result ? {
    x: result.minX, y: result.minY,
    width: result.maxX - result.minX, height: result.maxY - result.minY,
  } : null;
}
