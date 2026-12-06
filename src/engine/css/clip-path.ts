import { Box } from '../layout/box';
import { GradientImage, normalizedGradientStops, parseGradient, parseLengthValue, resolveLength, splitTopLevel } from './values';
import { parseCssShapeFunction } from './shape-function';
import { renderSvgClipPathElement, svgViewBoxMapping, traceSvgPathData } from '../svg/svgrender';
import { svgGeometryBounds } from '../svg/geometry';
import { resolveSvgCssReference } from './svg-reference';

const svgClipHitCache = new WeakMap<object, { key: string; canvas: HTMLCanvasElement }>();
let pathHitContext: CanvasRenderingContext2D | null = null;
interface ShapeImageRows { width: number; height: number; left: Int32Array; right: Int32Array }
const shapeImageRows = new WeakMap<HTMLImageElement, Map<number, ShapeImageRows>>();
const unreadableShapeImages = new WeakSet<HTMLImageElement>();
const shapeGradientRows = new Map<string, ShapeImageRows>();
const shapeCrossFadeRows = new Map<string, ShapeImageRows>();

type ClipFrame = { originX: number; originY: number };
type ClipRadii = [[number, number], [number, number], [number, number], [number, number]];
type ClipShape =
  | ({ kind: 'inset'; x: number; y: number; width: number; height: number; radii: ClipRadii } & ClipFrame)
  | ({ kind: 'circle'; x: number; y: number; radius: number } & ClipFrame)
  | ({ kind: 'ellipse'; x: number; y: number; rx: number; ry: number } & ClipFrame)
  | ({ kind: 'polygon'; points: Array<[number, number]>; rule: 'nonzero' | 'evenodd' } & ClipFrame)
  | ({ kind: 'path'; data: string; rule: 'nonzero' | 'evenodd' } & ClipFrame);

/** Prepares horizontal line intervals for a CSS shape, parsing it once per float. */
export function createBasicShapeLineBounds(box: Box, raw: string, margin = 0): ((absoluteY: number) => { left: number; right: number } | null) | null {
  const value = raw.trim();
  if (!value) return null;
  const hasBox = /\s+(?:border|padding|content|margin|fill|stroke|view)-box\s*$/i.test(value);
  const shape = parseBasicClip(hasBox ? value : `${value} margin-box`, box);
  if (!shape) return null;
  const originX = box.x + shape.originX, originY = box.y + shape.originY;
  let path: Path2D | null = null;
  let pathWidth = 0;
  if (shape.kind === 'path') {
    if (!pathHitContext) pathHitContext = document.createElement('canvas').getContext('2d');
    if (!pathHitContext) return null;
    try { path = new Path2D(shape.data); } catch { return null; }
    pathWidth = Math.max(box.width + box.marginLeft + box.marginRight, 0);
  }
  return (absoluteY: number) => {
    const y = absoluteY - originY;
    if (shape.kind === 'circle') {
      const radius = shape.radius + margin, dy = y - shape.y;
      if (radius <= 0 || Math.abs(dy) > radius) return null;
      const dx = Math.sqrt(Math.max(0, radius * radius - dy * dy));
      return { left: originX + shape.x - dx, right: originX + shape.x + dx };
    }
    if (shape.kind === 'ellipse') {
      const rx = shape.rx + margin, ry = shape.ry + margin, dy = y - shape.y;
      if (rx <= 0 || ry <= 0 || Math.abs(dy) > ry) return null;
      const dx = rx * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ry * ry)));
      return { left: originX + shape.x - dx, right: originX + shape.x + dx };
    }
    if (shape.kind === 'inset') {
      const leftEdge = shape.x - margin, rightEdge = shape.x + shape.width + margin;
      const top = shape.y - margin, bottom = shape.y + shape.height + margin;
      if (y < top || y > bottom) return null;
      const [topLeft, topRight, bottomRight, bottomLeft] = shape.radii.map(([rx, ry]) => [rx + margin, ry + margin]) as ClipRadii;
      let left = leftEdge, right = rightEdge;
      const cornerInset = (center: number, radiusX: number, radiusY: number) => {
        if (radiusX <= 0 || radiusY <= 0) return 0;
        const dy = (y - center) / radiusY;
        return Math.abs(dy) >= 1 ? radiusX : radiusX * (1 - Math.sqrt(Math.max(0, 1 - dy * dy)));
      };
      if (y < top + topLeft[1]) left = Math.max(left, leftEdge + cornerInset(top + topLeft[1], topLeft[0], topLeft[1]));
      if (y < top + topRight[1]) right = Math.min(right, rightEdge - cornerInset(top + topRight[1], topRight[0], topRight[1]));
      if (y > bottom - bottomLeft[1]) left = Math.max(left, leftEdge + cornerInset(bottom - bottomLeft[1], bottomLeft[0], bottomLeft[1]));
      if (y > bottom - bottomRight[1]) right = Math.min(right, rightEdge - cornerInset(bottom - bottomRight[1], bottomRight[0], bottomRight[1]));
      return right > left ? { left: originX + left, right: originX + right } : null;
    }
    if (shape.kind === 'polygon') {
      const intervals = (sampleY: number) => {
        const intersections: number[] = [];
        for (let index = 0; index < shape.points.length; index++) {
          const [x1, y1] = shape.points[index];
          const [x2, y2] = shape.points[(index + 1) % shape.points.length];
          if (Math.abs(y1 - y2) < 1e-9) {
            if (Math.abs(sampleY - y1) < 1e-9) intersections.push(x1, x2);
            continue;
          }
          if ((y1 <= sampleY && sampleY < y2) || (y2 <= sampleY && sampleY < y1)) intersections.push(x1 + (x2 - x1) * ((sampleY - y1) / (y2 - y1)));
        }
        return intersections.length < 2 ? null : { left: Math.min(...intersections), right: Math.max(...intersections) };
      };
      const slices = (margin > 0 ? [y - margin, y, y + margin] : [y]).map(intervals).filter(Boolean) as Array<{ left: number; right: number }>;
      if (!slices.length) return null;
      return { left: originX + Math.min(...slices.map(slice => slice.left)) - margin,
        right: originX + Math.max(...slices.map(slice => slice.right)) + margin };
    }
    if (shape.kind === 'path') {
      if (!pathHitContext || !path) return null;
      let left = Infinity, right = -Infinity;
      for (let x = -margin; x <= pathWidth + margin; x += 1) {
        let inside = false;
        for (const dy of margin > 0 ? [-margin, 0, margin] : [0]) {
          try { if (pathHitContext.isPointInPath(path, x, y - dy, shape.rule)) { inside = true; break; } }
          catch { if (pathHitContext.isPointInPath(path, x, y - dy)) { inside = true; break; } }
        }
        if (inside) { left = Math.min(left, x); right = Math.max(right, x); }
      }
      return Number.isFinite(left) ? { left: originX + left, right: originX + right } : null;
    }
    return null;
  };
}

/** Builds line intervals from a CSS shape image's alpha channel. */
export function createImageShapeLineBounds(box: Box, image: HTMLImageElement, threshold: number,
  margin = 0, geometryBox = 'margin-box'): ((absoluteY: number) => { left: number; right: number } | null) | null {
  const reference = parseBasicClip(`inset(0) ${geometryBox}`, box);
  if (!reference || reference.kind !== 'inset' || reference.width <= 0 || reference.height <= 0) return null;
  const alphaThreshold = Math.max(0, Math.min(1, threshold));
  let cached = shapeImageRows.get(image)?.get(alphaThreshold);
  if (!cached) {
    if (unreadableShapeImages.has(image)) return null;
    const sourceWidth = image.naturalWidth || image.width, sourceHeight = image.naturalHeight || image.height;
    if (!(sourceWidth > 0 && sourceHeight > 0)) return null;
    const scale = Math.min(1, Math.sqrt(8_000_000 / (sourceWidth * sourceHeight)));
    const width = Math.max(1, Math.floor(sourceWidth * scale));
    const height = Math.max(1, Math.floor(sourceHeight * scale));
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    try {
      context.drawImage(image, 0, 0, width, height);
      const alpha = context.getImageData(0, 0, width, height).data;
      const left = new Int32Array(height).fill(-1), right = new Int32Array(height).fill(-1);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (alpha[(y * width + x) * 4 + 3] / 255 > alphaThreshold) {
            if (left[y] < 0) left[y] = x;
            right[y] = x;
          }
        }
      }
      cached = { width, height, left, right };
      let byThreshold = shapeImageRows.get(image);
      if (!byThreshold) { byThreshold = new Map(); shapeImageRows.set(image, byThreshold); }
      byThreshold.set(alphaThreshold, cached);
    } catch {
      unreadableShapeImages.add(image);
      return null;
    }
  }
  const originX = box.x + reference.originX, originY = box.y + reference.originY;
  return (absoluteY: number) => {
    const localY = absoluteY - originY;
    let left = Infinity, right = -Infinity;
    const steps = margin > 0 ? Math.min(64, Math.max(1, Math.ceil(margin * 2))) : 0;
    for (let index = 0; index <= steps; index++) {
      const deltaY = steps ? -margin + 2 * margin * index / steps : 0;
      const sampleY = localY + deltaY;
      if (sampleY < 0 || sampleY >= reference.height) continue;
      const row = Math.min(cached!.height - 1, Math.floor(sampleY / reference.height * cached!.height));
      if (cached!.left[row] < 0) continue;
      const horizontalReach = Math.sqrt(Math.max(0, margin * margin - deltaY * deltaY));
      left = Math.min(left, reference.x + cached!.left[row] / cached!.width * reference.width - horizontalReach);
      right = Math.max(right, reference.x + (cached!.right[row] + 1) / cached!.width * reference.width + horizontalReach);
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
    return { left: originX + left, right: originX + right };
  };
}

/** Resolves alpha silhouettes for CSS gradient images used by shape-outside. */
export function createGradientShapeLineBounds(box: Box, gradient: GradientImage, raw: string,
  threshold: number, margin = 0, geometryBox = 'margin-box'):
  ((absoluteY: number) => { left: number; right: number } | null) | null {
  const reference = parseBasicClip(`inset(0) ${geometryBox}`, box);
  if (!reference || reference.kind !== 'inset' || reference.width <= 0 || reference.height <= 0) return null;
  const alphaThreshold = Math.max(0, Math.min(1, threshold));
  const style = box.style;
  const styleKey = `${style.fontSizePx}:${style.rootFontSizeRef ?? 16}:${style.viewportRef?.width ?? 1280},${style.viewportRef?.height ?? 800}:` +
    `${style.queryContainerSizes?.width ?? ''},${style.queryContainerSizes?.height ?? ''},${style.queryContainerSizes?.inline ?? ''},${style.queryContainerSizes?.block ?? ''}`;
  const key = `${raw}:${reference.width}x${reference.height}:${alphaThreshold}:${styleKey}`;
  let rows = shapeGradientRows.get(key);
  if (!rows) {
    const scale = Math.min(1, Math.sqrt(8_000_000 / (reference.width * reference.height)));
    const width = Math.max(1, Math.floor(reference.width * scale));
    const height = Math.max(1, Math.floor(reference.height * scale));
    const lineLength = gradient.type === 'linear'
      ? Math.abs(reference.width * Math.sin(gradient.angle * Math.PI / 180)) + Math.abs(reference.height * Math.cos(gradient.angle * Math.PI / 180))
      : gradient.type === 'radial' ? gradientShapeRadii(gradient, reference.width, reference.height, style)[4] : 1;
    const stops = normalizedGradientStops(gradient.stops, lineLength, style, !!gradient.repeating);
    const alphaAt = (position: number): number => {
      if (!stops.length) return 0;
      let before = -1;
      for (let index = 0; index < stops.length; index++) {
        if (stops[index].pos <= position) before = index;
        else break;
      }
      if (before < 0) return stops[0].color.a;
      let after = before + 1;
      while (after < stops.length && stops[after].pos === stops[before].pos) after++;
      if (after >= stops.length) return stops[before].color.a;
      const span = stops[after].pos - stops[before].pos;
      const progress = span > 0 ? Math.max(0, Math.min(1, (position - stops[before].pos) / span)) : 1;
      return stops[before].color.a + (stops[after].color.a - stops[before].color.a) * progress;
    };
    const linearPosition = (x: number, y: number): number => {
      const angle = gradient.type === 'linear' ? gradient.angle * Math.PI / 180 : 0;
      const length = Math.max(0.001, lineLength);
      const dx = Math.sin(angle), dy = -Math.cos(angle);
      return 0.5 + ((x - reference.width / 2) * dx + (y - reference.height / 2) * dy) / length;
    };
    const radial = gradient.type === 'radial'
      ? gradientShapeRadii(gradient, reference.width, reference.height, style) : null;
    const conicAngle = gradient.type === 'conic' ? gradient.from * Math.PI / 180 : 0;
    const alphaThresholdRows = new Int32Array(height).fill(-1);
    const right = new Int32Array(height).fill(-1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const localX = (x + 0.5) * reference.width / width;
        const localY = (y + 0.5) * reference.height / height;
        let position: number;
        if (gradient.type === 'linear') position = linearPosition(localX, localY);
        else if (gradient.type === 'radial' && radial) {
          const [cx, cy, rx, ry] = radial;
          position = Math.hypot((localX - cx) / Math.max(rx, 1e-6), (localY - cy) / Math.max(ry, 1e-6));
        } else {
          const conic = gradient as Extract<GradientImage, { type: 'conic' }>;
          const dx = localX - reference.width * conic.posX / 100;
          const dy = localY - reference.height * conic.posY / 100;
          const angle = (Math.atan2(dx, -dy) - conicAngle) / (Math.PI * 2);
          position = ((angle % 1) + 1) % 1;
        }
        if (alphaAt(position) > alphaThreshold) {
          if (alphaThresholdRows[y] < 0) alphaThresholdRows[y] = x;
          right[y] = x;
        }
      }
    }
    rows = { width, height, left: alphaThresholdRows, right };
    if (shapeGradientRows.size >= 64) shapeGradientRows.delete(shapeGradientRows.keys().next().value!);
    shapeGradientRows.set(key, rows);
  }
  const originX = box.x + reference.originX, originY = box.y + reference.originY;
  return (absoluteY: number) => {
    const localY = absoluteY - originY;
    let left = Infinity, right = -Infinity;
    const steps = margin > 0 ? Math.min(64, Math.max(1, Math.ceil(margin * 2))) : 0;
    for (let index = 0; index <= steps; index++) {
      const deltaY = steps ? -margin + 2 * margin * index / steps : 0;
      const sampleY = localY + deltaY;
      if (sampleY < 0 || sampleY >= reference.height) continue;
      const row = Math.min(rows.height - 1, Math.floor(sampleY / reference.height * rows.height));
      if (rows.left[row] < 0) continue;
      const horizontalReach = Math.sqrt(Math.max(0, margin * margin - deltaY * deltaY));
      left = Math.min(left, reference.x + rows.left[row] / rows.width * reference.width - horizontalReach);
      right = Math.max(right, reference.x + (rows.right[row] + 1) / rows.width * reference.width + horizontalReach);
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
    return { left: originX + left, right: originX + right };
  };
}

function gradientShapeRadii(gradient: Extract<GradientImage, { type: 'radial' }>, width: number, height: number,
  style: Box['style']): [number, number, number, number, number] {
  const cx = width * gradient.posX / 100, cy = height * gradient.posY / 100;
  const left = Math.max(0, cx), right = Math.max(0, width - cx);
  const top = Math.max(0, cy), bottom = Math.max(0, height - cy);
  const explicit = splitTopLevel(gradient.size, ' ').filter(Boolean);
  const explicitLength = !['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'].includes(gradient.size)
    ? explicit : [];
  let rx: number, ry: number;
  if (explicitLength.length) {
    const resolveRadius = (raw: string, axis: 'x' | 'y') => {
      const node = parseLengthValue(raw);
      if (!node) return 0;
      return resolveLength(node, {
        fontSize: style.fontSizePx, rootFontSize: style.rootFontSizeRef ?? 16,
        viewportW: style.viewportRef?.width ?? 1280, viewportH: style.viewportRef?.height ?? 800,
        containerW: axis === 'x' ? width : height, containerH: axis === 'y' ? height : width,
        queryContainerW: style.queryContainerSizes?.width, queryContainerH: style.queryContainerSizes?.height,
        queryContainerI: style.queryContainerSizes?.inline, queryContainerB: style.queryContainerSizes?.block,
      }, axis) ?? 0;
    };
    rx = resolveRadius(explicitLength[0], 'x');
    ry = explicitLength[1] ? resolveRadius(explicitLength[1], 'y') : rx;
  } else {
    const radius = (side: number, other: number) => gradient.size === 'closest-side' || gradient.size === 'closest-corner'
      ? Math.min(side, other) : Math.max(side, other);
    rx = radius(left, right); ry = radius(top, bottom);
    if (gradient.shape === 'circle') {
      const distances = [left, right].flatMap(dx => [top, bottom].map(dy => Math.hypot(dx, dy)));
      rx = ry = gradient.size === 'closest-side' ? Math.min(left, right, top, bottom)
        : gradient.size === 'farthest-side' ? Math.max(left, right, top, bottom)
          : gradient.size === 'closest-corner' ? Math.min(...distances) : Math.max(...distances);
    }
  }
  return [cx, cy, Math.max(0.01, rx), Math.max(0.01, ry), Math.max(rx, ry)];
}

export type CrossFadeShapeSource =
  | { kind: 'image'; image: HTMLImageElement; weight: number }
  | { kind: 'gradient'; gradient: GradientImage; weight: number };

export function createCrossFadeShapeLineBounds(box: Box, sources: CrossFadeShapeSource[], raw: string,
  threshold: number, margin = 0, geometryBox = 'margin-box'):
  ((absoluteY: number) => { left: number; right: number } | null) | null {
  const reference = parseBasicClip(`inset(0) ${geometryBox}`, box);
  if (!reference || reference.kind !== 'inset' || reference.width <= 0 || reference.height <= 0 || !sources.length) return null;
  const style = box.style;
  const alphaThreshold = Math.max(0, Math.min(1, threshold));
  const styleKey = `${style.fontSizePx}:${style.rootFontSizeRef ?? 16}:${style.viewportRef?.width ?? 1280},${style.viewportRef?.height ?? 800}:` +
    `${style.queryContainerSizes?.width ?? ''},${style.queryContainerSizes?.height ?? ''},${style.queryContainerSizes?.inline ?? ''},${style.queryContainerSizes?.block ?? ''}`;
  const sourceKey = sources.map(source => source.kind === 'image'
    ? `image:${source.image.naturalWidth}x${source.image.naturalHeight}:${source.weight}`
    : `gradient:${JSON.stringify(source.gradient)}:${source.weight}`).join('|');
  const key = `${raw}:${reference.width}x${reference.height}:${alphaThreshold}:${styleKey}:${sourceKey}`;
  let rows = shapeCrossFadeRows.get(key);
  if (!rows) {
    const scale = Math.min(1, Math.sqrt(8_000_000 / (reference.width * reference.height)));
    const width = Math.max(1, Math.floor(reference.width * scale));
    const height = Math.max(1, Math.floor(reference.height * scale));
    const imageAlphas: Array<{ weight: number; data: Uint8ClampedArray }> = [];
    const gradientAlphas: Array<{ weight: number; sample: (x: number, y: number) => number }> = [];
    for (const source of sources) {
      if (source.kind === 'gradient') {
        gradientAlphas.push({ weight: source.weight, sample: createGradientShapeAlphaSampler(source.gradient, reference.width, reference.height, style) });
      } else {
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return null;
        try {
          context.drawImage(source.image, 0, 0, width, height);
          imageAlphas.push({ weight: source.weight, data: context.getImageData(0, 0, width, height).data });
        } catch { return null; }
      }
    }
    const left = new Int32Array(height).fill(-1), right = new Int32Array(height).fill(-1);
    for (let y = 0; y < height; y++) {
      const localY = (y + 0.5) * reference.height / height;
      for (let x = 0; x < width; x++) {
        const localX = (x + 0.5) * reference.width / width;
        const pixel = (y * width + x) * 4;
        let alpha = 0;
        for (const input of imageAlphas) alpha += input.data[pixel + 3] / 255 * input.weight;
        for (const input of gradientAlphas) alpha += input.sample(localX, localY) * input.weight;
        if (alpha > alphaThreshold) {
          if (left[y] < 0) left[y] = x;
          right[y] = x;
        }
      }
    }
    rows = { width, height, left, right };
    if (shapeCrossFadeRows.size >= 64) shapeCrossFadeRows.delete(shapeCrossFadeRows.keys().next().value!);
    shapeCrossFadeRows.set(key, rows);
  }
  const originX = box.x + reference.originX, originY = box.y + reference.originY;
  return (absoluteY: number) => {
    const localY = absoluteY - originY;
    let left = Infinity, right = -Infinity;
    const steps = margin > 0 ? Math.min(64, Math.max(1, Math.ceil(margin * 2))) : 0;
    for (let index = 0; index <= steps; index++) {
      const deltaY = steps ? -margin + 2 * margin * index / steps : 0;
      const sampleY = localY + deltaY;
      if (sampleY < 0 || sampleY >= reference.height) continue;
      const row = Math.min(rows.height - 1, Math.floor(sampleY / reference.height * rows.height));
      if (rows.left[row] < 0) continue;
      const horizontalReach = Math.sqrt(Math.max(0, margin * margin - deltaY * deltaY));
      left = Math.min(left, reference.x + rows.left[row] / rows.width * reference.width - horizontalReach);
      right = Math.max(right, reference.x + (rows.right[row] + 1) / rows.width * reference.width + horizontalReach);
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
    return { left: originX + left, right: originX + right };
  };
}

function createGradientShapeAlphaSampler(gradient: GradientImage, width: number, height: number, style: Box['style']):
  (x: number, y: number) => number {
  const lineLength = gradient.type === 'linear'
    ? Math.abs(width * Math.sin(gradient.angle * Math.PI / 180)) + Math.abs(height * Math.cos(gradient.angle * Math.PI / 180))
    : gradient.type === 'radial' ? gradientShapeRadii(gradient, width, height, style)[4] : 1;
  const stops = normalizedGradientStops(gradient.stops, lineLength, style, !!gradient.repeating);
  const alphaAt = (position: number): number => {
    if (!stops.length) return 0;
    let before = -1;
    for (let index = 0; index < stops.length; index++) {
      if (stops[index].pos <= position) before = index;
      else break;
    }
    if (before < 0) return stops[0].color.a;
    let after = before + 1;
    while (after < stops.length && stops[after].pos === stops[before].pos) after++;
    if (after >= stops.length) return stops[before].color.a;
    const span = stops[after].pos - stops[before].pos;
    const progress = span > 0 ? Math.max(0, Math.min(1, (position - stops[before].pos) / span)) : 1;
    return stops[before].color.a + (stops[after].color.a - stops[before].color.a) * progress;
  };
  const radial = gradient.type === 'radial' ? gradientShapeRadii(gradient, width, height, style) : null;
  const conicAngle = gradient.type === 'conic' ? gradient.from * Math.PI / 180 : 0;
  return (x, y) => {
    let position: number;
    if (gradient.type === 'linear') {
      const angle = gradient.angle * Math.PI / 180;
      const dx = Math.sin(angle), dy = -Math.cos(angle);
      position = 0.5 + ((x - width / 2) * dx + (y - height / 2) * dy) / Math.max(0.001, lineLength);
    } else if (gradient.type === 'radial' && radial) {
      const [cx, cy, rx, ry] = radial;
      position = Math.hypot((x - cx) / Math.max(rx, 1e-6), (y - cy) / Math.max(ry, 1e-6));
    } else {
      const conic = gradient as Extract<GradientImage, { type: 'conic' }>;
      const dx = x - width * conic.posX / 100, dy = y - height * conic.posY / 100;
      const angle = (Math.atan2(dx, -dy) - conicAngle) / (Math.PI * 2);
      position = ((angle % 1) + 1) % 1;
    }
    return alphaAt(position);
  };
}

/** Analiza las formas de clip-path sobre la caja CSS indicada. */
function parseBasicClip(raw: string, box: Box): ClipShape | null {
  const trimmed = raw.trim();
  const geometryBoxes = ['border-box', 'padding-box', 'content-box', 'margin-box', 'fill-box', 'stroke-box', 'view-box'];
  const bareGeometryBox = geometryBoxes.includes(trimmed.toLowerCase()) ? trimmed.toLowerCase() : null;
  const match = trimmed.match(/^(inset|circle|ellipse|polygon|path|rect|xywh|shape)\(([\s\S]*)\)(?:\s+(border-box|padding-box|content-box|margin-box|fill-box|stroke-box|view-box))?$/i);
  if (!match && !bareGeometryBox) return null;
  const kind = match?.[1].toLowerCase() ?? 'inset';
  const body = match?.[2].trim() ?? '0';
  const geometryBox = (match?.[3] ?? bareGeometryBox ?? 'border-box').toLowerCase();
  const topBorder = box.borders[0].width, rightBorder = box.borders[1].width;
  const bottomBorder = box.borders[2].width, leftBorder = box.borders[3].width;
  let originX = geometryBox === 'margin-box' ? -box.marginLeft
    : geometryBox === 'padding-box' ? leftBorder
    : geometryBox === 'content-box' ? leftBorder + box.paddingLeft : 0;
  let originY = geometryBox === 'margin-box' ? -box.marginTop
    : geometryBox === 'padding-box' ? topBorder
    : geometryBox === 'content-box' ? topBorder + box.paddingTop : 0;
  let width = geometryBox === 'margin-box' ? box.width + box.marginLeft + box.marginRight
    : geometryBox === 'padding-box' ? box.width - leftBorder - rightBorder
    : geometryBox === 'content-box' ? box.contentW : box.width;
  let height = geometryBox === 'margin-box' ? box.height + box.marginTop + box.marginBottom
    : geometryBox === 'padding-box' ? box.height - topBorder - bottomBorder
    : geometryBox === 'content-box' ? box.contentH : box.height;
  if (['fill-box', 'stroke-box', 'view-box'].includes(geometryBox) && box.element.namespace === 'svg' && box.element.tagName === 'svg') {
    const svg = box.element;
    const viewportWidth = Math.max(0, box.contentW), viewportHeight = Math.max(0, box.contentH);
    const mapping = svgViewBoxMapping(svg, viewportWidth, viewportHeight);
    const [viewX, viewY, viewWidth, viewHeight] = mapping.viewBox;
    const reference = geometryBox === 'view-box'
      ? { x: viewX, y: viewY, width: viewWidth, height: viewHeight }
      : svgGeometryBounds(svg, geometryBox === 'stroke-box');
    const bounds = reference ?? { x: 0, y: 0, width: 0, height: 0 };
    originX = box.contentX - box.x + mapping.offsetX + (bounds.x - viewX) * mapping.scaleX;
    originY = box.contentY - box.y + mapping.offsetY + (bounds.y - viewY) * mapping.scaleY;
    width = bounds.width * mapping.scaleX;
    height = bounds.height * mapping.scaleY;
  }
  if (kind === 'path') {
    const args = splitTopLevel(body, ',').map(part => part.trim());
    let rule: 'nonzero' | 'evenodd' = 'nonzero';
    let source = args[0] ?? '';
    if (args.length === 2) {
      if (!/^(nonzero|evenodd)$/i.test(args[0])) return null;
      rule = args[0].toLowerCase() as 'nonzero' | 'evenodd';
      source = args[1];
    } else if (args.length !== 1) return null;
    const quote = source[0];
    if ((quote !== '"' && quote !== "'") || source[source.length - 1] !== quote) return null;
    let data = '';
    for (let i = 1; i < source.length - 1; i++) {
      const ch = source[i];
      if (ch === quote) return null;
      if (ch !== '\\') { data += ch; continue; }
      if (i + 1 >= source.length - 1) return null;
      if (source[i + 1] === '\n' || source[i + 1] === '\f') { i++; continue; }
      if (source[i + 1] === '\r') {
        i += source[i + 2] === '\n' ? 2 : 1;
        continue;
      }
      const hex = source.slice(i + 1).match(/^[0-9a-fA-F]{1,6}/)?.[0];
      if (hex) {
        let point = Number.parseInt(hex, 16);
        if (point === 0 || point > 0x10ffff || point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
        data += String.fromCodePoint(point);
        i += hex.length;
        if (i + 1 < source.length - 1 && /[ \t\r\n\f]/.test(source[i + 1])) i++;
      } else {
        data += source[++i];
      }
    }
    return { kind: 'path', data, rule, originX, originY };
  }
  const style = box.style;
  const context = {
    fontSize: style.fontSizePx,
    rootFontSize: Number(style.rootFontSizeRef) || 16,
    viewportW: Number(style.viewportRef?.width) || 0,
    viewportH: Number(style.viewportRef?.height) || 0,
    containerW: width,
    containerH: height,
  };
  if (kind === 'shape') {
    const parsed = parseCssShapeFunction(body, width, height, context);
    return parsed ? { kind: 'path', data: parsed.data, rule: parsed.rule, originX, originY } : null;
  }
  const len = (token: string, axis: 'x' | 'y', basis: number): number | null => {
    const value = token.trim().toLowerCase();
    if (value.endsWith('%')) {
      const n = parseFloat(value);
      return Number.isFinite(n) ? n * basis / 100 : null;
    }
    const ast = parseLengthValue(value);
    return ast ? resolveLength(ast, context, axis) : null;
  };
  const tokens = (value: string) => splitTopLevel(value.trim(), ' ').map(token => token.toLowerCase());
  const expand = (values: number[]): [number, number, number, number] => {
    if (values.length === 1) return [values[0], values[0], values[0], values[0]];
    if (values.length === 2) return [values[0], values[1], values[0], values[1]];
    if (values.length === 3) return [values[0], values[1], values[2], values[1]];
    return [values[0], values[1], values[2], values[3]];
  };
  const borderRadii = (text: string, rectWidth: number, rectHeight: number): ClipRadii | null => {
    const axes = splitTopLevel(text, '/');
    const xTokens = tokens(axes[0] ?? '');
    const yTokens = tokens(axes[1] ?? axes[0] ?? '');
    if (!xTokens.length || !yTokens.length || xTokens.length > 4 || yTokens.length > 4) return null;
    const xValues = xTokens.map(token => len(token, 'x', rectWidth));
    const yValues = yTokens.map(token => len(token, 'y', rectHeight));
    if (xValues.some(value => value === null) || yValues.some(value => value === null)) return null;
    const xs = expand(xValues as number[]), ys = expand(yValues as number[]);
    const values: ClipRadii = [[Math.max(0, xs[0]), Math.max(0, ys[0])],
      [Math.max(0, xs[1]), Math.max(0, ys[1])],
      [Math.max(0, xs[2]), Math.max(0, ys[2])],
      [Math.max(0, xs[3]), Math.max(0, ys[3])]];
    const factor = Math.min(1,
      rectWidth / (values[0][0] + values[1][0] || 1),
      rectWidth / (values[3][0] + values[2][0] || 1),
      rectHeight / (values[0][1] + values[3][1] || 1),
      rectHeight / (values[1][1] + values[2][1] || 1));
    return values.map(([x, y]) => [x * factor, y * factor]) as ClipRadii;
  };
  const position = (rawPosition: string, axis: 'x' | 'y', basis: number): number => {
    const value = rawPosition.trim().toLowerCase();
    if (value === 'center') return basis / 2;
    if (axis === 'x' && value === 'left' || axis === 'y' && value === 'top') return 0;
    if (axis === 'x' && value === 'right' || axis === 'y' && value === 'bottom') return basis;
    return len(value, axis, basis) ?? basis / 2;
  };
  const splitAt = (text: string): [string, string] => {
    const at = text.toLowerCase().lastIndexOf(' at ');
    return at < 0 ? [text.trim(), '50% 50%'] : [text.slice(0, at).trim(), text.slice(at + 4).trim()];
  };

  if (kind === 'rect' || kind === 'xywh') {
    const roundAt = body.toLowerCase().indexOf(' round ');
    const shapeText = roundAt < 0 ? body : body.slice(0, roundAt).trim();
    const values = tokens(shapeText);
    if (values.length !== 4) return null;
    let x: number, y: number, clipWidth: number, clipHeight: number;
    if (kind === 'rect') {
      const [topToken, rightToken, bottomToken, leftToken] = values;
      const top = topToken === 'auto' ? 0 : len(topToken, 'y', height);
      const right = rightToken === 'auto' ? width : len(rightToken, 'x', width);
      const bottom = bottomToken === 'auto' ? height : len(bottomToken, 'y', height);
      const left = leftToken === 'auto' ? 0 : len(leftToken, 'x', width);
      if (top === null || right === null || bottom === null || left === null) return null;
      x = left; y = top; clipWidth = Math.max(0, right - left); clipHeight = Math.max(0, bottom - top);
    } else {
      const [xToken, yToken, widthToken, heightToken] = values;
      const px = len(xToken, 'x', width), py = len(yToken, 'y', height);
      const w = len(widthToken, 'x', width), h = len(heightToken, 'y', height);
      if (px === null || py === null || w === null || h === null) return null;
      x = px; y = py; clipWidth = Math.max(0, w); clipHeight = Math.max(0, h);
    }
    let radii: ClipRadii = [[0, 0], [0, 0], [0, 0], [0, 0]];
    if (roundAt >= 0) {
      const radiusText = body.slice(roundAt + 7).trim();
      const parsedRadii = borderRadii(radiusText, clipWidth, clipHeight);
      if (!parsedRadii) return null;
      radii = parsedRadii;
    }
    return { kind: 'inset', x, y, width: clipWidth, height: clipHeight, radii, originX, originY };
  }

  if (kind === 'inset') {
    const roundAt = body.toLowerCase().indexOf(' round ');
    const insetText = roundAt < 0 ? body : body.slice(0, roundAt).trim();
    const radiusText = roundAt < 0 ? '' : body.slice(roundAt + 7).trim();
    const insetTokens = tokens(insetText);
    if (insetTokens.length < 1 || insetTokens.length > 4) return null;
    const insetVals = insetTokens.map((token, i) => len(token, i % 2 === 0 ? 'y' : 'x', i % 2 === 0 ? height : width));
    if (insetVals.some(value => value === null)) return null;
    const [top, right, bottom, left] = expand(insetVals as number[]);
    let radii: ClipRadii = [[0, 0], [0, 0], [0, 0], [0, 0]];
    if (radiusText) {
      const parsedRadii = borderRadii(radiusText, width - left - right, height - top - bottom);
      if (!parsedRadii) return null;
      radii = parsedRadii;
    }
    return { kind: 'inset', x: left, y: top, width: width - left - right, height: height - top - bottom, radii, originX, originY };
  }

  if (kind === 'circle' || kind === 'ellipse') {
    const [sizeText, atText] = splitAt(body);
    const sizes = tokens(sizeText);
    const [xToken, yToken] = (() => {
      const at = tokens(atText);
      if (at.length === 1 && ['left', 'right'].includes(at[0])) return [at[0], 'center'];
      if (at.length === 1 && ['top', 'bottom'].includes(at[0])) return ['center', at[0]];
      return [at[0] ?? '50%', at[1] ?? '50%'];
    })();
    const x = position(xToken, 'x', width), y = position(yToken, 'y', height);
    if (kind === 'circle') {
      const diagonal = Math.sqrt((width * width + height * height) / 2);
      const token = sizes[0] ?? 'closest-side';
      const side = Math.min(x, width - x, y, height - y);
      const farthestSide = Math.max(x, width - x, y, height - y);
      const farthestCorner = Math.max(
        Math.hypot(x, y), Math.hypot(width - x, y),
        Math.hypot(x, height - y), Math.hypot(width - x, height - y),
      );
      const radius = token === 'closest-side' ? side : token === 'farthest-side' ? farthestSide
        : token === 'closest-corner' ? Math.min(Math.hypot(x, y), Math.hypot(width - x, y), Math.hypot(x, height - y), Math.hypot(width - x, height - y))
        : token === 'farthest-corner' ? farthestCorner
        : token.endsWith('%') ? (parseFloat(token) / 100) * diagonal
        : len(token, 'x', width);
      return radius === null || radius === undefined || !Number.isFinite(radius) ? null : { kind: 'circle', x, y, radius: Math.max(0, radius), originX, originY };
    }
    const defaults = sizes.length === 0 ? ['closest-side', 'closest-side'] : sizes.length === 1 ? [sizes[0], sizes[0]] : sizes;
    if (defaults.length !== 2) return null;
    const rx = defaults[0] === 'closest-side' ? Math.min(x, width - x)
      : defaults[0] === 'farthest-side' ? Math.max(x, width - x) : len(defaults[0], 'x', width);
    const ry = defaults[1] === 'closest-side' ? Math.min(y, height - y)
      : defaults[1] === 'farthest-side' ? Math.max(y, height - y) : len(defaults[1], 'y', height);
    return rx === null || ry === null || !Number.isFinite(rx) || !Number.isFinite(ry)
      ? null : { kind: 'ellipse', x, y, rx: Math.max(0, rx), ry: Math.max(0, ry), originX, originY };
  }

  const points = splitTopLevel(body, ',');
  let rule: 'nonzero' | 'evenodd' = 'nonzero';
  const first = points[0]?.toLowerCase();
  if (first === 'evenodd' || first === 'nonzero') rule = points.shift()!.toLowerCase() as 'nonzero' | 'evenodd';
  const parsed = points.map(point => {
    const pair = tokens(point);
    if (pair.length !== 2) return null;
    const x = len(pair[0], 'x', width), y = len(pair[1], 'y', height);
    return x === null || y === null ? null : [x, y] as [number, number];
  });
  if (parsed.length < 3 || parsed.some(point => point === null)) return null;
  return { kind: 'polygon', points: parsed as Array<[number, number]>, rule, originX, originY };
}

/** Clip de pintura; false indica que el valor no es una forma implementada. */
export function applyBasicClipPath(ctx: CanvasRenderingContext2D, box: Box, raw: string): boolean {
  const shape = parseBasicClip(raw, box);
  if (!shape) return false;
  const originX = box.x + shape.originX, originY = box.y + shape.originY;
  ctx.beginPath();
  if (shape.kind === 'inset') {
    const x = originX + shape.x, y = originY + shape.y;
    const w = shape.width, h = shape.height;
    if (w <= 0 || h <= 0) { ctx.clip(); return true; }
    if (typeof Path2D !== 'undefined') {
      const path = new Path2D();
      path.roundRect(shape.x, shape.y, w, h, shape.radii.map(([rx, ry]) => ({ x: rx, y: ry })));
      ctx.translate(originX, originY);
      try { ctx.clip(path); }
      catch { ctx.translate(-originX, -originY); return false; }
      ctx.translate(-originX, -originY);
      return true;
    }
    const [tl, tr, br, bl] = shape.radii;
    const k = 0.5522847498307936;
    ctx.moveTo(x + tl[0], y);
    ctx.lineTo(x + w - tr[0], y);
    ctx.bezierCurveTo(x + w - tr[0] * (1 - k), y, x + w, y + tr[1] * (1 - k), x + w, y + tr[1]);
    ctx.lineTo(x + w, y + h - br[1]);
    ctx.bezierCurveTo(x + w, y + h - br[1] * (1 - k), x + w - br[0] * (1 - k), y + h, x + w - br[0], y + h);
    ctx.lineTo(x + bl[0], y + h);
    ctx.bezierCurveTo(x + bl[0] * (1 - k), y + h, x, y + h - bl[1] * (1 - k), x, y + h - bl[1]);
    ctx.lineTo(x, y + tl[1]);
    ctx.bezierCurveTo(x, y + tl[1] * (1 - k), x + tl[0] * (1 - k), y, x + tl[0], y);
    ctx.closePath();
  } else if (shape.kind === 'circle') {
    ctx.arc(originX + shape.x, originY + shape.y, shape.radius, 0, Math.PI * 2);
  } else if (shape.kind === 'ellipse') {
    ctx.ellipse(originX + shape.x, originY + shape.y, shape.rx, shape.ry, 0, 0, Math.PI * 2);
  } else if (shape.kind === 'path') {
    let path: Path2D | null = null;
    try {
      path = new Path2D(shape.data);
    } catch { /* use the engine's SVG path parser where Path2D is unavailable */ }
    if (path) {
      ctx.translate(originX, originY);
      try { ctx.clip(path, shape.rule); }
      catch { ctx.translate(-originX, -originY); return false; }
      ctx.translate(-originX, -originY);
      return true;
    }
    ctx.translate(originX, originY);
    const valid = traceSvgPathData(ctx, shape.data);
    if (valid) ctx.clip(shape.rule);
    ctx.translate(-originX, -originY);
    return valid;
  } else {
    ctx.moveTo(originX + shape.points[0][0], originY + shape.points[0][1]);
    for (let i = 1; i < shape.points.length; i++) ctx.lineTo(originX + shape.points[i][0], originY + shape.points[i][1]);
    ctx.closePath();
  }
  if (shape.kind === 'polygon' && shape.rule === 'evenodd') ctx.clip('evenodd');
  else ctx.clip();
  return true;
}

/** Same basic shape test is used by hit-testing so clipped corners are inert. */
export function pointInsideBasicClip(
  box: Box,
  raw: string,
  absoluteX: number,
  absoluteY: number,
  boxX = box.x,
  boxY = box.y,
): boolean | null {
  const shape = parseBasicClip(raw, box);
  if (!shape) return null;
  const x = absoluteX - boxX - shape.originX, y = absoluteY - boxY - shape.originY;
  if (shape.kind === 'path') {
    if (!pathHitContext) pathHitContext = document.createElement('canvas').getContext('2d');
    if (!pathHitContext) return false;
    try { return pathHitContext.isPointInPath(new Path2D(shape.data), x, y, shape.rule); }
    catch {
      if (!traceSvgPathData(pathHitContext, shape.data)) return false;
      try { return pathHitContext.isPointInPath(x, y, shape.rule); }
      catch { return false; }
    }
  }
  if (shape.kind === 'inset') {
    const left = shape.x, top = shape.y, right = left + shape.width, bottom = top + shape.height;
    if (x < left || x > right || y < top || y > bottom) return false;
    const [tl, tr, br, bl] = shape.radii;
    const corner = x < left + tl[0] && y < top + tl[1] ? [tl, left + tl[0], top + tl[1]]
      : x > right - tr[0] && y < top + tr[1] ? [tr, right - tr[0], top + tr[1]]
        : x > right - br[0] && y > bottom - br[1] ? [br, right - br[0], bottom - br[1]]
          : x < left + bl[0] && y > bottom - bl[1] ? [bl, left + bl[0], bottom - bl[1]] : null;
    if (!corner) return true;
    const [[rx, ry], cx, cy] = corner as [[number, number], number, number];
    if (!rx || !ry) return true;
    return Math.pow((x - cx) / rx, 2) + Math.pow((y - cy) / ry, 2) <= 1;
  }
  if (shape.kind === 'circle') return Math.hypot(x - shape.x, y - shape.y) <= shape.radius;
  if (shape.kind === 'ellipse') {
    if (!shape.rx || !shape.ry) return false;
    return Math.pow((x - shape.x) / shape.rx, 2) + Math.pow((y - shape.y) / shape.ry, 2) <= 1;
  }
  let inside = false;
  for (let i = 0, j = shape.points.length - 1; i < shape.points.length; j = i++) {
    const [xi, yi] = shape.points[i], [xj, yj] = shape.points[j];
    const crosses = ((yi > y) !== (yj > y)) && x < (xj - xi) * (y - yi) / ((yj - yi) || Number.EPSILON) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Raster hit-test for SVG clip-path references; null means unsupported or unresolved. */
export function pointInsideSvgClipPath(
  box: Box,
  raw: string,
  absoluteX: number,
  absoluteY: number,
  boxX = box.x,
  boxY = box.y,
): boolean | null {
  const clipPath = resolveSvgCssReference(box.element, raw, 'clipPath');
  if (!clipPath) return null;
  const x = absoluteX - boxX, y = absoluteY - boxY;
  const width = Math.ceil(box.width), height = Math.ceil(box.height);
  if (x < 0 || y < 0 || x >= width || y >= height || width <= 0 || height <= 0) return false;
  if (width * height > 4_000_000) return null;
  const key = `${box.width}x${box.height}|${clipPath.outerHTML}`;
  let cached = svgClipHitCache.get(clipPath);
  if (!cached || cached.key !== key) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || !renderSvgClipPathElement(clipPath, ctx, box.width, box.height)) return null;
    cached = { key, canvas };
    svgClipHitCache.set(clipPath, cached);
  }
  const ctx = cached.canvas.getContext('2d');
  if (!ctx) return null;
  try { return ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3] > 0; }
  catch { return null; }
}
