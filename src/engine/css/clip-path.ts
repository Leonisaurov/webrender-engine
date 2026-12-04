import { Box } from '../layout/box';
import { parseLengthValue, resolveLength, splitTopLevel } from './values';
import { renderSvgClipPathElement } from '../svg/svgrender';

const svgClipHitCache = new WeakMap<object, { key: string; canvas: HTMLCanvasElement }>();

type ClipShape =
  | { kind: 'inset'; x: number; y: number; width: number; height: number; rx: number; ry: number }
  | { kind: 'circle'; x: number; y: number; radius: number }
  | { kind: 'ellipse'; x: number; y: number; rx: number; ry: number }
  | { kind: 'polygon'; points: Array<[number, number]>; rule: 'nonzero' | 'evenodd' };

/** Analiza las formas básicas de clip-path sobre el border-box. */
function parseBasicClip(raw: string, box: Box): ClipShape | null {
  const match = raw.trim().match(/^(inset|circle|ellipse|polygon)\((.*)\)(?:\s+(?:border-box|padding-box|content-box))?$/i);
  if (!match) return null;
  const kind = match[1].toLowerCase();
  const body = match[2].trim();
  const width = box.width, height = box.height;
  const style = box.style;
  const context = {
    fontSize: style.fontSizePx,
    rootFontSize: Number(style.rootFontSizeRef) || 16,
    viewportW: Number(style.viewportRef?.width) || 0,
    viewportH: Number(style.viewportRef?.height) || 0,
    containerW: width,
    containerH: height,
  };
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

  if (kind === 'inset') {
    const roundAt = body.toLowerCase().indexOf(' round ');
    const insetText = roundAt < 0 ? body : body.slice(0, roundAt).trim();
    const radiusText = roundAt < 0 ? '' : body.slice(roundAt + 7).trim();
    const insetTokens = tokens(insetText);
    if (insetTokens.length < 1 || insetTokens.length > 4) return null;
    const insetVals = insetTokens.map((token, i) => len(token, i % 2 === 0 ? 'y' : 'x', i % 2 === 0 ? height : width));
    if (insetVals.some(value => value === null)) return null;
    const [top, right, bottom, left] = expand(insetVals as number[]);
    let rx = 0, ry = 0;
    if (radiusText) {
      const slash = splitTopLevel(radiusText, '/');
      const rxVals = tokens(slash[0]);
      const ryVals = slash[1] ? tokens(slash[1]) : rxVals;
      const x = rxVals.map(token => len(token, 'x', width));
      const y = ryVals.map(token => len(token, 'y', height));
      if (x.some(value => value === null) || y.some(value => value === null)) return null;
      rx = Math.max(0, ...x as number[]);
      ry = Math.max(0, ...y as number[]);
    }
    return { kind: 'inset', x: left, y: top, width: width - left - right, height: height - top - bottom, rx, ry };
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
      return radius === null || radius === undefined || !Number.isFinite(radius) ? null : { kind: 'circle', x, y, radius: Math.max(0, radius) };
    }
    const defaults = sizes.length === 0 ? ['closest-side', 'closest-side'] : sizes.length === 1 ? [sizes[0], sizes[0]] : sizes;
    if (defaults.length !== 2) return null;
    const rx = defaults[0] === 'closest-side' ? Math.min(x, width - x)
      : defaults[0] === 'farthest-side' ? Math.max(x, width - x) : len(defaults[0], 'x', width);
    const ry = defaults[1] === 'closest-side' ? Math.min(y, height - y)
      : defaults[1] === 'farthest-side' ? Math.max(y, height - y) : len(defaults[1], 'y', height);
    return rx === null || ry === null || !Number.isFinite(rx) || !Number.isFinite(ry)
      ? null : { kind: 'ellipse', x, y, rx: Math.max(0, rx), ry: Math.max(0, ry) };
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
  return { kind: 'polygon', points: parsed as Array<[number, number]>, rule };
}

/** Clip de pintura; false indica que el valor no es una forma implementada. */
export function applyBasicClipPath(ctx: CanvasRenderingContext2D, box: Box, raw: string): boolean {
  const shape = parseBasicClip(raw, box);
  if (!shape) return false;
  ctx.beginPath();
  if (shape.kind === 'inset') {
    const x = box.x + shape.x, y = box.y + shape.y;
    const w = shape.width, h = shape.height;
    const rx = Math.min(shape.rx, Math.max(0, w / 2)), ry = Math.min(shape.ry, Math.max(0, h / 2));
    ctx.moveTo(x + rx, y);
    ctx.lineTo(x + w - rx, y); ctx.quadraticCurveTo(x + w, y, x + w, y + ry);
    ctx.lineTo(x + w, y + h - ry); ctx.quadraticCurveTo(x + w, y + h, x + w - rx, y + h);
    ctx.lineTo(x + rx, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - ry);
    ctx.lineTo(x, y + ry); ctx.quadraticCurveTo(x, y, x + rx, y); ctx.closePath();
  } else if (shape.kind === 'circle') {
    ctx.arc(box.x + shape.x, box.y + shape.y, shape.radius, 0, Math.PI * 2);
  } else if (shape.kind === 'ellipse') {
    ctx.ellipse(box.x + shape.x, box.y + shape.y, shape.rx, shape.ry, 0, 0, Math.PI * 2);
  } else {
    ctx.moveTo(box.x + shape.points[0][0], box.y + shape.points[0][1]);
    for (let i = 1; i < shape.points.length; i++) ctx.lineTo(box.x + shape.points[i][0], box.y + shape.points[i][1]);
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
  const x = absoluteX - boxX, y = absoluteY - boxY;
  if (shape.kind === 'inset') {
    const left = shape.x, top = shape.y, right = left + shape.width, bottom = top + shape.height;
    if (x < left || x > right || y < top || y > bottom) return false;
    const rx = Math.min(shape.rx, Math.max(0, shape.width / 2)), ry = Math.min(shape.ry, Math.max(0, shape.height / 2));
    if (!rx || !ry) return true;
    const cx = x < left + rx ? left + rx : x > right - rx ? right - rx : x;
    const cy = y < top + ry ? top + ry : y > bottom - ry ? bottom - ry : y;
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

/** Raster hit-test for local SVG clip-path references; null means unsupported or unresolved. */
export function pointInsideSvgClipPath(
  box: Box,
  raw: string,
  absoluteX: number,
  absoluteY: number,
  boxX = box.x,
  boxY = box.y,
): boolean | null {
  const urlMatch = raw.trim().match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/i);
  const url = (urlMatch?.[1] ?? urlMatch?.[2] ?? urlMatch?.[3] ?? '').trim();
  if (!url.startsWith('#') || !box.element.ownerDocument) return null;
  let id: string;
  try { id = decodeURIComponent(url.slice(1)); }
  catch { id = url.slice(1); }
  const clipPath = box.element.ownerDocument.getElementById(id);
  if (!clipPath || clipPath.namespace !== 'svg' || clipPath.tagName !== 'clipPath') return null;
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
