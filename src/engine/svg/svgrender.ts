// Renderizador SVG — dibuja árboles de elementos SVG (inline o de <img> en
// archivos .svg) sobre un contexto Canvas 2D. Soporta: rect, circle, ellipse,
// line, polyline, polygon, path (M L H V C S Q T A Z, abs/rel), g, text,
// linearGradient/radialGradient, transforms, fill/stroke/opacity.

import { Element, ELEMENT_NODE, TEXT_NODE } from '../dom/nodes';
import { INITIAL_VALUES } from '../css/cascade';
import { IDENTITY4, Matrix4, GradientImage, colorToCss, matrix4Multiply, matrix4Scale, matrix4Translation, normalizedGradientStops, parseColor, parseGradient, parseLengthValue, resolveCssPosition, resolveCssTransformOrigin, resolveLength, splitTopLevel, splitWhitespaceTopLevel } from '../css/values';
import { hasPreserved3DContext } from '../css/preserve-3d';
import { svgGeometryBounds } from './geometry';
import { svgPathBounds } from './path-bounds';
import { parseCssShapeFunction } from '../css/shape-function';
import { cssReferenceBaseUrl, resolveSvgCssReference } from '../css/svg-reference';
import { orderImageSetImages, parseImageSet } from '../css/image-set';
import { parseBorderImageCrossFade } from '../css/image-functions';
import { FontStyle, measureText, TextBackend } from '../text/metrics';

export interface SvgRenderContext {
  ctx: CanvasRenderingContext2D;
  /** escala global (dpr) ya aplicada en el ctx */
  imageResolver?: (url: string) => HTMLImageElement | null;
}

const SVG_NS = 'svg';
let vectorEffectPathContext: CanvasRenderingContext2D | null = null;
let svgTextMeasureContext: CanvasRenderingContext2D | null = null;
let svgProjectedTextSourceCanvas: HTMLCanvasElement | null = null;
let svgProjectedTextTargetCanvas: HTMLCanvasElement | null = null;
let svgProjectedTextImageData: ImageData | null = null;
let svgProjectedPatternDepth = 0;
const svgProjectedPatternCanvases: HTMLCanvasElement[] = [];

function svgCanvasTransformMatrix(ctx: CanvasRenderingContext2D): Matrix4 {
  const transform = ctx.getTransform();
  const matrix = [...IDENTITY4] as Matrix4;
  matrix[0] = transform.a; matrix[1] = transform.b;
  matrix[4] = transform.c; matrix[5] = transform.d;
  matrix[12] = transform.e; matrix[13] = transform.f;
  return matrix;
}

function svgCanvasPixelRatio(ctx: CanvasRenderingContext2D): number {
  const isolatedRatio = (ctx.canvas as HTMLCanvasElement & { __svgPixelRatio?: number }).__svgPixelRatio;
  if (isolatedRatio !== undefined) return isolatedRatio;
  const cssWidth = ctx.canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
  return cssWidth > 0 ? ctx.canvas.width / cssWidth : 1;
}

function num(v: string | null | undefined, def = 0): number {
  if (v === null || v === undefined) return def;
  const n = parseFloat(v);
  return isNaN(n) ? def : n;
}

export interface SvgViewBoxMapping {
  viewBox: [number, number, number, number];
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}

/** Maps an SVG viewBox to its CSS viewport using all preserveAspectRatio alignments. */
export function svgViewBoxMapping(svg: Element, width: number, height: number): SvgViewBoxMapping {
  const values = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const valid = values?.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0;
  const viewBox: [number, number, number, number] = valid
    ? [values![0], values![1], values![2], values![3]]
    : [0, 0, width, height];
  let scaleX = width / viewBox[2], scaleY = height / viewBox[3], offsetX = 0, offsetY = 0;
  if (valid) {
    const preserve = (svg.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet').trim();
    if (!/\bnone\b/i.test(preserve)) {
      const slice = /\bslice\b/i.test(preserve);
      const scale = slice ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
      scaleX = scale; scaleY = scale;
      const align = preserve.match(/x(min|mid|max)y(min|mid|max)/i);
      const factor = (axis: string | undefined) => axis?.toLowerCase() === 'min' ? 0 : axis?.toLowerCase() === 'max' ? 1 : 0.5;
      offsetX = (width - viewBox[2] * scaleX) * factor(align?.[1]);
      offsetY = (height - viewBox[3] * scaleY) * factor(align?.[2]);
    }
  }
  return { viewBox, scaleX, scaleY, offsetX, offsetY };
}

interface SvgGradientCoordinate {
  value: number;
  raw: string;
  percentage: boolean;
}

interface GradientDef {
  type: 'linear' | 'radial';
  x1: SvgGradientCoordinate; y1: SvgGradientCoordinate; x2: SvgGradientCoordinate; y2: SvgGradientCoordinate;
  cx: SvgGradientCoordinate; cy: SvgGradientCoordinate; r: SvgGradientCoordinate;
  fx: SvgGradientCoordinate; fy: SvgGradientCoordinate; fr: SvgGradientCoordinate;
  stops: Array<{ offset: number; color: string }>;
  units: 'objectBoundingBox' | 'userSpaceOnUse';
  transform: Matrix4;
  spreadMethod: 'pad' | 'repeat' | 'reflect';
}

interface PatternDef { type: 'pattern'; element: Element }
type SvgPaintServer = GradientDef | PatternDef;

export function renderSvgElement(el: Element, ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
  inheritedGradients?: Map<string, SvgPaintServer>, svgRoot?: Element, useStack?: Set<string>, textBackend?: TextBackend) {
  const vbAttr = el.getAttribute('viewBox');
  if (vbAttr) {
    const mapping = svgViewBoxMapping(el, width, height);
    const [vbX, vbY] = mapping.viewBox;
    if (mapping.viewBox[2] > 0 && mapping.viewBox[3] > 0) {
      // desplazar por el origen del viewBox
      ctx.save();
      ctx.translate(x + mapping.offsetX, y + mapping.offsetY);
      ctx.scale(mapping.scaleX, mapping.scaleY);
      ctx.translate(-vbX, -vbY);
      const gradients = inheritedGradients ?? collectGradients(el);
      renderChildren(el, ctx, gradients, 1, svgRoot ?? el, useStack ?? new Set(), null, 1, textBackend);
      ctx.restore();
      return;
    }
  }
  ctx.save();
  ctx.translate(x, y);
  const gradients = inheritedGradients ?? collectGradients(el);
  renderChildren(el, ctx, gradients, 1, svgRoot ?? el, useStack ?? new Set(), null, 1, textBackend);
  ctx.restore();
}

let svgHitContext: CanvasRenderingContext2D | null = null;
let svgMarkerHitContext: CanvasRenderingContext2D | null = null;
const svgOpacityLayers: HTMLCanvasElement[] = [];
let svgOpacityLayerDepth = 0;
const svgClipRuleLayers: HTMLCanvasElement[] = [];
const svgClipRuleMasks: HTMLCanvasElement[] = [];
let svgClipRuleLayerDepth = 0;
const svgMaskLayers: HTMLCanvasElement[] = [];
const svgMaskBitmaps: HTMLCanvasElement[] = [];
const svgMaskSourceLayers: HTMLCanvasElement[][] = [];
let svgMaskLayerDepth = 0;
const svgRadialGradientTiles = new WeakMap<GradientDef, Map<string, HTMLCanvasElement>>();
const svgFilterLayers: HTMLCanvasElement[] = [];
const svgFilterStageLayers: HTMLCanvasElement[][] = [];
let svgFilterLayerDepth = 0;
let svgMarkerContextPaint: { fill: string; stroke: string } | null = null;
const svgMarkerStack = new Set<Element>();
let svgNativeFilterDefs: SVGDefsElement | null = null;
let svgNativeFilterSequence = 0;
const svgNativeFilterCache = new WeakMap<Element, { signature: string; id: string; node: SVGFilterElement }>();
const SVG_FILTER_STYLE_PROPERTIES = ['color', 'color-interpolation-filters', 'flood-color', 'flood-opacity', 'lighting-color'];
const SVG_URL_FUNCTION = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi;

/** Rasteriza un elemento con opacity como una sola unidad, como requiere SVG/CSS. */
function renderSvgOpacityLayer(
  el: Element, ctx: CanvasRenderingContext2D, opacity: number,
  gradients: Map<string, SvgPaintServer>, parentOpacity: number, svgRoot: Element,
  useStack: Set<string>, parentProjection: Matrix4 | null, maskAlreadyApplied = false,
  filterAlreadyApplied = false, textBackend?: TextBackend,
): boolean {
  const width = ctx.canvas.width, height = ctx.canvas.height;
  if (!(width > 0 && height > 0) || width * height > 32_000_000 || typeof ctx.getTransform !== 'function') return false;
  const depth = svgOpacityLayerDepth++;
  try {
    let canvas = svgOpacityLayers[depth];
    if (!canvas) {
      canvas = document.createElement('canvas');
      svgOpacityLayers[depth] = canvas;
    }
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const layer = canvas.getContext('2d');
    if (!layer) return false;
    layer.save();
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.clearRect(0, 0, width, height);
    layer.restore();
    layer.setTransform(ctx.getTransform());
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    try { layer.filter = 'none'; } catch { /* CanvasFilter may be unavailable */ }
    layer.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
    (canvas as HTMLCanvasElement & { __svgPixelRatio?: number }).__svgPixelRatio = svgCanvasPixelRatio(ctx);
    renderShape(el, layer, gradients, parentOpacity, svgRoot, useStack, parentProjection,
      true, maskAlreadyApplied, filterAlreadyApplied, textBackend);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= opacity;
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
    return true;
  } finally {
    svgOpacityLayerDepth = depth;
  }
}

function svgUserSpaceSize(element: Element): [number, number] {
  let viewport: Element | null = element;
  while (viewport && !(viewport.namespace === 'svg' && viewport.tagName === 'svg')) viewport = viewport.parentElement;
  const values = (viewport?.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (values.length === 4 && values[2] > 0 && values[3] > 0) return [values[2], values[3]];
  return [num(viewport?.getAttribute('width'), 300), num(viewport?.getAttribute('height'), 150)];
}

function applySvgMaskLuminance(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  try {
    const pixels = ctx.getImageData(0, 0, width, height);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
      const luminance = 0.2125 * data[index] + 0.7154 * data[index + 1] + 0.0721 * data[index + 2];
      data[index + 3] = Math.round(data[index + 3] * luminance / 255);
    }
    ctx.putImageData(pixels, 0, 0);
  } catch { /* A tainted mask still contributes its alpha channel. */ }
}

/** Project a locally rendered SVG mask into the same 3D plane as its target. */
function projectSvgMaskBitmap(
  sourceContext: CanvasRenderingContext2D, targetContext: CanvasRenderingContext2D,
  projection: Matrix4, element: Element,
): boolean {
  const canvas = sourceContext.canvas;
  const width = canvas.width, height = canvas.height;
  const bounds = svgGeometryBounds(element, true) ?? svgGeometryBounds(element);
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return false;
  const stroke = getInheritedStroke(element);
  const pad = Math.max(2, stroke && stroke !== 'none' ? getInheritedStrokeWidth(element) / 2 : 0);
  const localBounds = { x: bounds.x - pad, y: bounds.y - pad,
    width: bounds.width + pad * 2, height: bounds.height + pad * 2 };
  const corners: Array<[number, number]> = [
    [localBounds.x, localBounds.y], [localBounds.x + localBounds.width, localBounds.y],
    [localBounds.x + localBounds.width, localBounds.y + localBounds.height],
    [localBounds.x, localBounds.y + localBounds.height],
  ];
  const base = targetContext.getTransform();
  const baseMatrix = svgCanvasTransformMatrix(targetContext);
  const deviceProjection = matrix4Multiply(baseMatrix, projection);
  const projected = projectSvgClosedPolygon(deviceProjection, corners);
  if (projected.length < 3) return true;
  const left = Math.max(0, Math.floor(Math.min(...projected.map(point => point[0])) - 2));
  const top = Math.max(0, Math.floor(Math.min(...projected.map(point => point[1])) - 2));
  const right = Math.min(width, Math.ceil(Math.max(...projected.map(point => point[0])) + 2));
  const bottom = Math.min(height, Math.ceil(Math.max(...projected.map(point => point[1])) + 2));
  const outputWidth = right - left, outputHeight = bottom - top;
  if (outputWidth <= 0 || outputHeight <= 0) return true;
  if (outputWidth * outputHeight > 8_000_000) return false;

  const sourceCorners = corners.map(([x, y]) => [
    base.a * x + base.c * y + base.e, base.b * x + base.d * y + base.f,
  ] as [number, number]);
  const sourceLeft = Math.max(0, Math.floor(Math.min(...sourceCorners.map(point => point[0])) - 3));
  const sourceTop = Math.max(0, Math.floor(Math.min(...sourceCorners.map(point => point[1])) - 3));
  const sourceRight = Math.min(width, Math.ceil(Math.max(...sourceCorners.map(point => point[0])) + 3));
  const sourceBottom = Math.min(height, Math.ceil(Math.max(...sourceCorners.map(point => point[1])) + 3));
  const sourceWidth = sourceRight - sourceLeft, sourceHeight = sourceBottom - sourceTop;
  if (sourceWidth <= 0 || sourceHeight <= 0) return true;
  let sourcePixels: Uint8ClampedArray;
  try { sourcePixels = sourceContext.getImageData(sourceLeft, sourceTop, sourceWidth, sourceHeight).data; }
  catch { return false; }

  const inverse = invertSvgHomography([
    deviceProjection[0], deviceProjection[4], deviceProjection[12],
    deviceProjection[1], deviceProjection[5], deviceProjection[13],
    deviceProjection[3], deviceProjection[7], deviceProjection[15],
  ]);
  if (!inverse) return false;
  const warped = sourceContext.createImageData(outputWidth, outputHeight);
  const sample = (x: number, y: number, channel: number) => {
    if (x < 0 || y < 0 || x >= sourceWidth || y >= sourceHeight) return 0;
    return sourcePixels[(Math.floor(y) * sourceWidth + Math.floor(x)) * 4 + channel];
  };
  for (let y = 0; y < outputHeight; y++) {
    for (let x = 0; x < outputWidth; x++) {
      const deviceX = left + x + 0.5, deviceY = top + y + 0.5;
      const denominator = inverse[6] * deviceX + inverse[7] * deviceY + inverse[8];
      if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-10) continue;
      const localX = (inverse[0] * deviceX + inverse[1] * deviceY + inverse[2]) / denominator;
      const localY = (inverse[3] * deviceX + inverse[4] * deviceY + inverse[5]) / denominator;
      const sourceX = base.a * localX + base.c * localY + base.e - sourceLeft - 0.5;
      const sourceY = base.b * localX + base.d * localY + base.f - sourceTop - 0.5;
      const x0 = Math.floor(sourceX), y0 = Math.floor(sourceY);
      const fx = sourceX - x0, fy = sourceY - y0;
      const offset = (y * outputWidth + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        const a = sample(x0, y0, channel), b = sample(x0 + 1, y0, channel);
        const c = sample(x0, y0 + 1, channel), d = sample(x0 + 1, y0 + 1, channel);
        warped.data[offset + channel] = Math.round((a * (1 - fx) + b * fx) * (1 - fy) +
          (c * (1 - fx) + d * fx) * fy);
      }
    }
  }
  sourceContext.setTransform(1, 0, 0, 1, 0, 0);
  sourceContext.clearRect(0, 0, width, height);
  sourceContext.putImageData(warped, left, top);
  return true;
}

function paintSvgMaskGradient(ctx: CanvasRenderingContext2D, gradient: GradientImage, x: number, y: number,
  width: number, height: number, element: Element): boolean {
  if (!(width > 0 && height > 0)) return false;
  const computed = element._computedStyle;
  const style = computed ? {
    fontSizePx: computed.fontSizePx,
    rootFontSizeRef: computed.rootFontSizeRef,
    viewportRef: computed.viewportRef,
    queryContainerSizes: computed.queryContainerSizes,
  } : undefined;
  const addStops = (canvasGradient: CanvasGradient, lineLength: number) => {
    const stops = normalizedGradientStops(gradient.stops, lineLength, style, !!gradient.repeating);
    for (const stop of stops) canvasGradient.addColorStop(Math.max(0, Math.min(1, stop.pos)), colorToCss(stop.color));
    if (gradient.stops.length === 1) canvasGradient.addColorStop(1, colorToCss(gradient.stops[0].color));
  };
  if (gradient.type === 'linear') {
    const angle = gradient.angle * Math.PI / 180;
    const cx = x + width / 2, cy = y + height / 2;
    const lineLength = Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle));
    const dx = Math.sin(angle) * lineLength / 2, dy = -Math.cos(angle) * lineLength / 2;
    const canvasGradient = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    addStops(canvasGradient, lineLength);
    ctx.fillStyle = canvasGradient;
    ctx.fillRect(x, y, width, height);
    return true;
  }
  if (gradient.type === 'conic') {
    if (typeof ctx.createConicGradient !== 'function') return false;
    const cx = x + width * gradient.posX / 100, cy = y + height * gradient.posY / 100;
    const canvasGradient = ctx.createConicGradient((gradient.from - 90) * Math.PI / 180, cx, cy);
    addStops(canvasGradient, 1);
    ctx.fillStyle = canvasGradient;
    ctx.fillRect(x, y, width, height);
    return true;
  }
  const cx = x + width * gradient.posX / 100, cy = y + height * gradient.posY / 100;
  const left = Math.max(0, cx - x), right = Math.max(0, x + width - cx);
  const top = Math.max(0, cy - y), bottom = Math.max(0, y + height - cy);
  const corners = [{ x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom }];
  let radiusX: number, radiusY: number;
  const isKeyword = /^(closest-side|closest-corner|farthest-side|farthest-corner)$/.test(gradient.size);
  const explicit = isKeyword ? [] : splitWhitespaceTopLevel(gradient.size);
  if (explicit.length) {
    const context = {
      fontSize: style?.fontSizePx ?? 16, rootFontSize: style?.rootFontSizeRef ?? 16,
      viewportW: style?.viewportRef?.width ?? 1280, viewportH: style?.viewportRef?.height ?? 800,
      queryContainerW: style?.queryContainerSizes?.width, queryContainerH: style?.queryContainerSizes?.height,
      queryContainerI: style?.queryContainerSizes?.inline, queryContainerB: style?.queryContainerSizes?.block,
      containerW: width, containerH: height,
    };
    const radius = (raw: string, axis: 'x' | 'y') => {
      const node = parseLengthValue(raw);
      return node ? Math.max(0, resolveLength(node, context, axis) ?? 0) : 0;
    };
    radiusX = radius(explicit[0], 'x'); radiusY = explicit[1] ? radius(explicit[1], 'y') : radiusX;
  } else if (gradient.shape === 'circle') {
    const distances = corners.map(corner => Math.hypot(corner.x, corner.y));
    const value = gradient.size === 'closest-side' ? Math.min(left, right, top, bottom)
      : gradient.size === 'farthest-side' ? Math.max(left, right, top, bottom)
        : gradient.size === 'closest-corner' ? Math.min(...distances) : Math.max(...distances);
    radiusX = radiusY = value;
  } else if (gradient.size === 'closest-side') {
    radiusX = Math.min(left, right); radiusY = Math.min(top, bottom);
  } else if (gradient.size === 'farthest-side') {
    radiusX = Math.max(left, right); radiusY = Math.max(top, bottom);
  } else if (gradient.size === 'closest-corner') {
    const nearest = corners.reduce((best, corner) => Math.hypot(corner.x, corner.y) < Math.hypot(best.x, best.y) ? corner : best);
    radiusX = nearest.x; radiusY = nearest.y;
  } else if (gradient.size === 'farthest-corner') {
    const farthest = corners.reduce((best, corner) => Math.hypot(corner.x, corner.y) > Math.hypot(best.x, best.y) ? corner : best);
    radiusX = farthest.x; radiusY = farthest.y;
  } else {
    radiusX = Math.max(left, right); radiusY = Math.max(top, bottom);
  }
  radiusX = Math.max(0.01, radiusX); radiusY = Math.max(0.01, radiusY);
  ctx.save(); ctx.translate(cx, cy); ctx.scale(radiusX, radiusY);
  const canvasGradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  addStops(canvasGradient, Math.max(radiusX, radiusY));
  ctx.fillStyle = canvasGradient;
  ctx.fillRect((x - cx) / radiusX, (y - cy) / radiusY, width / radiusX, height / radiusY);
  ctx.restore();
  return true;
}

function resolveSvgMaskRasterImage(element: Element, rawUrl: string): HTMLImageElement | null {
  const engine = (element.ownerDocument as any)?._engine;
  const resources = engine?.resources;
  if (!resources?.resolveUrl || !resources?.getCachedImage) return null;
  const baseUrl = cssReferenceBaseUrl(element, ['mask-image', '-webkit-mask-image', 'mask']);
  const url = resources.resolveUrl(rawUrl, baseUrl || engine.baseUrl || '/');
  const cached = resources.getCachedImage(url);
  if (cached?.complete && cached.naturalWidth > 0 && cached.naturalHeight > 0) return cached;
  if (resources.loadImage) {
    void resources.loadImage(url).then((image: HTMLImageElement | null) => {
      if (image) engine.invalidate?.('paint');
    });
  }
  return null;
}

function paintSvgMaskRaster(ctx: CanvasRenderingContext2D, image: HTMLImageElement | null, resolution: number,
  bounds: { x: number; y: number; width: number; height: number }, element: Element,
  rawSize = 'auto', rawRepeat = 'repeat', rawPosition = '0% 0%'): boolean {
  if (!image?.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0 ||
      bounds.width <= 0 || bounds.height <= 0) return false;
  const width = bounds.width, height = bounds.height;
  const style = element._computedStyle;
  const context = {
    fontSize: style?.fontSizePx ?? 16,
    rootFontSize: style?.rootFontSizeRef ?? 16,
    viewportW: style?.viewportRef?.width ?? 1280,
    viewportH: style?.viewportRef?.height ?? 800,
    containerW: width,
    containerH: height,
    queryContainerW: style?.queryContainerSizes?.width,
    queryContainerH: style?.queryContainerSizes?.height,
    queryContainerI: style?.queryContainerSizes?.inline,
    queryContainerB: style?.queryContainerSizes?.block,
  };
  const imageWidth = image.naturalWidth / Math.max(0.01, resolution);
  const imageHeight = image.naturalHeight / Math.max(0.01, resolution);
  const sizeTokens = splitWhitespaceTopLevel(rawSize);
  let tileWidth = imageWidth, tileHeight = imageHeight;
  const resolveSize = (token: string, axis: 'x' | 'y', basis: number): number | null => {
    const value = token.trim().toLowerCase();
    if (value === 'auto') return null;
    if (value.endsWith('%')) return basis * Number.parseFloat(value) / 100;
    const parsed = parseLengthValue(value);
    return parsed ? resolveLength(parsed, context, axis) : null;
  };
  if (sizeTokens[0] === 'cover' || sizeTokens[0] === 'contain') {
    const ratio = sizeTokens[0] === 'cover'
      ? Math.max(width / imageWidth, height / imageHeight)
      : Math.min(width / imageWidth, height / imageHeight);
    tileWidth = imageWidth * ratio; tileHeight = imageHeight * ratio;
  } else {
    const specifiedWidth = resolveSize(sizeTokens[0] ?? 'auto', 'x', width);
    const specifiedHeight = resolveSize(sizeTokens[1] ?? 'auto', 'y', height);
    if (specifiedWidth !== null && specifiedHeight !== null) {
      tileWidth = specifiedWidth; tileHeight = specifiedHeight;
    } else if (specifiedWidth !== null) {
      tileWidth = specifiedWidth; tileHeight = specifiedWidth * imageHeight / imageWidth;
    } else if (specifiedHeight !== null) {
      tileHeight = specifiedHeight; tileWidth = specifiedHeight * imageWidth / imageHeight;
    }
  }
  if (!(tileWidth > 0 && tileHeight > 0) || !Number.isFinite(tileWidth + tileHeight)) return false;
  let repeatTokens = splitWhitespaceTopLevel(rawRepeat);
  if (repeatTokens.length === 1 && repeatTokens[0] === 'repeat-x') repeatTokens = ['repeat', 'no-repeat'];
  else if (repeatTokens.length === 1 && repeatTokens[0] === 'repeat-y') repeatTokens = ['no-repeat', 'repeat'];
  const repeatX = repeatTokens[0] ?? 'repeat', repeatY = repeatTokens[1] ?? repeatX;
  const positionTokens = splitWhitespaceTopLevel(rawPosition.toLowerCase());
  let positionX = positionTokens[0] ?? '0%', positionY = positionTokens[1] ?? '50%';
  if (positionTokens.length === 1 && ['top', 'bottom'].includes(positionX)) {
    positionY = positionX; positionX = '50%';
  }
  const positionOffset = (raw: string, axis: 'x' | 'y', area: number, tile: number) => {
    const value = raw.trim().toLowerCase();
    if (value === 'center') return (area - tile) / 2;
    if (value === 'right' || value === 'bottom') return area - tile;
    if (value === 'left' || value === 'top') return 0;
    if (value.endsWith('%')) return (area - tile) * Number.parseFloat(value) / 100;
    const parsed = parseLengthValue(value);
    return parsed ? resolveLength(parsed, context, axis) ?? 0 : 0;
  };
  let offsetX = positionOffset(positionX, 'x', width, tileWidth);
  let offsetY = positionOffset(positionY, 'y', height, tileHeight);
  if (positionTokens.length === 4) {
    const horizontal = (value: string) => value === 'left' || value === 'right';
    const vertical = (value: string) => value === 'top' || value === 'bottom';
    let xEdge = positionTokens[0], xOffset = positionTokens[1];
    let yEdge = positionTokens[2], yOffset = positionTokens[3];
    if (vertical(xEdge) && horizontal(yEdge)) {
      [xEdge, yEdge] = [yEdge, xEdge];
      [xOffset, yOffset] = [yOffset, xOffset];
    }
    if (horizontal(xEdge) && vertical(yEdge)) {
      const horizontalOffset = resolveSize(xOffset, 'x', width) ?? 0;
      const verticalOffset = resolveSize(yOffset, 'y', height) ?? 0;
      offsetX = xEdge === 'right' ? width - tileWidth - horizontalOffset : horizontalOffset;
      offsetY = yEdge === 'bottom' ? height - tileHeight - verticalOffset : verticalOffset;
    }
  } else if (positionTokens.length === 3) {
    const resolved = resolveCssPosition(rawPosition, width - tileWidth, height - tileHeight, context);
    if (resolved) { offsetX = resolved.x; offsetY = resolved.y; }
  }
  const layoutAxis = (area: number, tile: number, repeat: string, offset: number) => {
    if (repeat === 'round') {
      const count = Math.max(1, Math.round(area / tile));
      return { size: area / count, gap: 0, start: 0, count };
    }
    if (repeat === 'space') {
      const count = Math.floor(area / tile);
      if (count > 1) return { size: tile, gap: (area - count * tile) / (count - 1), start: 0, count };
      return { size: tile, gap: 0, start: offset, count: 1 };
    }
    if (repeat === 'no-repeat') return { size: tile, gap: 0, start: offset, count: 1 };
    let start = offset;
    while (start > 0) start -= tile;
    while (start + tile <= 0) start += tile;
    return { size: tile, gap: 0, start, count: Math.ceil((area - start) / tile) + 1 };
  };
  const xAxis = layoutAxis(width, tileWidth, repeatX, offsetX);
  const yAxis = layoutAxis(height, tileHeight, repeatY, offsetY);
  if (repeatX === 'round') tileWidth = xAxis.size;
  if (repeatY === 'round') tileHeight = yAxis.size;
  ctx.save();
  ctx.beginPath(); ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height); ctx.clip();
  if (repeatX === 'repeat' && repeatY === 'repeat' && xAxis.count * yAxis.count > 8192) {
    const pattern = ctx.createPattern(image, 'repeat');
    if (pattern?.setTransform && typeof DOMMatrix !== 'undefined') {
      pattern.setTransform(new DOMMatrix([tileWidth / imageWidth, 0, 0, tileHeight / imageHeight,
        bounds.x + offsetX, bounds.y + offsetY]));
      ctx.fillStyle = pattern;
      ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
      ctx.restore();
      return true;
    }
    ctx.restore();
    return false;
  }
  for (let yi = 0; yi < yAxis.count; yi++) {
    const y = bounds.y + yAxis.start + yi * (yAxis.size + yAxis.gap);
    for (let xi = 0; xi < xAxis.count; xi++) {
      const x = bounds.x + xAxis.start + xi * (xAxis.size + xAxis.gap);
      ctx.drawImage(image, x, y, tileWidth, tileHeight);
    }
  }
  ctx.restore();
  return true;
}

/** Applies SVG mask references to a shape or group as one isolated paint unit. */
function renderSvgMaskLayer(
  el: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, parentOpacity: number,
  svgRoot: Element, useStack: Set<string>, parentProjection: Matrix4 | null, filterAlreadyApplied: boolean,
  textBackend?: TextBackend,
): boolean {
  const maskValue = getOwnSvgProperty(el, 'mask-image') ?? getOwnSvgProperty(el, '-webkit-mask-image') ??
    getOwnSvgProperty(el, 'mask');
  if (!maskValue || maskValue.trim().toLowerCase() === 'none') return false;
  const maskValues = splitTopLevel(maskValue, ',').map(value => value.trim());
  const resolveUrlLayer = (url: string, resolution = 1) => {
    const svgReference = url.startsWith('#') || /\.svg(?:\?[^#]*)?#/i.test(url) || /^data:image\/svg\+xml(?:,|;)[\s\S]*#/i.test(url);
    if (svgReference) {
      const mask = resolveSvgCssReference(el, `url("${url.replace(/"/g, '\\"')}")`, 'mask', undefined, undefined,
        ['mask-image', '-webkit-mask-image', 'mask']);
      return { kind: 'svg' as const, mask };
    }
    return { kind: 'image' as const, image: resolveSvgMaskRasterImage(el, url), resolution };
  };
  const maskLayers = maskValues.map(value => {
    if (value.toLowerCase() === 'none') return { kind: 'none' as const };
    const gradient = parseGradient(value);
    if (gradient) return { kind: 'gradient' as const, gradient };
    const crossFade = parseBorderImageCrossFade(value);
    if (crossFade) {
      const inputs = crossFade.map(input => {
        const component = input.image;
        if (component.kind === 'gradient') return { source: { kind: 'gradient' as const, gradient: component.gradient }, weight: input.weight };
        const candidates = component.kind === 'image-set'
          ? orderImageSetImages(component.candidates, svgCanvasPixelRatio(ctx))
          : [{ kind: 'url' as const, url: component.url, resolution: 1 }];
        for (const candidate of candidates) {
          if (candidate.kind === 'gradient') return { source: { kind: 'gradient' as const, gradient: candidate.gradient }, weight: input.weight };
          const source = resolveUrlLayer(candidate.url, candidate.resolution);
          if (source.kind === 'svg' || source.kind === 'image' && source.image) return { source, weight: input.weight };
        }
        const fallback = candidates[0];
        return fallback && fallback.kind === 'url'
          ? { source: resolveUrlLayer(fallback.url, fallback.resolution), weight: input.weight }
          : null;
      }).filter((input): input is NonNullable<typeof input> => input !== null);
      return { kind: 'cross-fade' as const, inputs };
    }
    const imageSet = parseImageSet(value);
    if (imageSet) {
      let fallback: ReturnType<typeof resolveUrlLayer> | null = null;
      for (const candidate of orderImageSetImages(imageSet, svgCanvasPixelRatio(ctx))) {
        if (candidate.kind === 'gradient') return { kind: 'gradient' as const, gradient: candidate.gradient };
        const resolved = resolveUrlLayer(candidate.url, candidate.resolution);
        if (resolved?.kind === 'svg' || resolved?.kind === 'image' && resolved.image) return resolved;
        fallback ??= resolved;
      }
      return fallback;
    }
    const urlMatch = value.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/i);
    if (!urlMatch) return null;
    return resolveUrlLayer((urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '').trim().replace(/\\(.)/g, '$1'));
  });
  if (!maskLayers.length || maskLayers.some(mask => !mask)) return false;

  const width = ctx.canvas.width, height = ctx.canvas.height;
  if (width <= 0 || height <= 0 || width * height > 32_000_000 || typeof ctx.getTransform !== 'function') return false;
  const bounds = svgGeometryBounds(el);
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return false;
  const depth = svgMaskLayerDepth++;
  try {
    let layerCanvas = svgMaskLayers[depth];
    if (!layerCanvas) svgMaskLayers[depth] = layerCanvas = document.createElement('canvas');
    if (layerCanvas.width !== width) layerCanvas.width = width;
    if (layerCanvas.height !== height) layerCanvas.height = height;
    let maskCanvas = svgMaskBitmaps[depth];
    if (!maskCanvas) svgMaskBitmaps[depth] = maskCanvas = document.createElement('canvas');
    if (maskCanvas.width !== width) maskCanvas.width = width;
    if (maskCanvas.height !== height) maskCanvas.height = height;
    const layer = layerCanvas.getContext('2d'), maskContext = maskCanvas.getContext('2d');
    if (!layer || !maskContext) return false;

    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    layer.filter = 'none';
    layer.clearRect(0, 0, width, height);
    layer.setTransform(ctx.getTransform());
    layer.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
    (layerCanvas as HTMLCanvasElement & { __svgPixelRatio?: number }).__svgPixelRatio = svgCanvasPixelRatio(ctx);
    renderShape(el, layer, gradients, parentOpacity, svgRoot, useStack, parentProjection,
      false, true, filterAlreadyApplied, textBackend);

    maskContext.setTransform(1, 0, 0, 1, 0, 0);
    maskContext.globalAlpha = 1;
    maskContext.globalCompositeOperation = 'source-over';
    maskContext.filter = 'none';
    maskContext.clearRect(0, 0, width, height);
    const modes = splitTopLevel(getOwnSvgProperty(el, 'mask-mode') ?? 'match-source', ',').map(value => value.trim().toLowerCase());
    const sizes = splitTopLevel(getOwnSvgProperty(el, 'mask-size') ?? 'auto', ',');
    const repeats = splitTopLevel(getOwnSvgProperty(el, 'mask-repeat') ?? 'repeat', ',');
    const positions = splitTopLevel(getOwnSvgProperty(el, 'mask-position') ?? '0% 0%', ',');
    const composites = splitTopLevel(getOwnSvgProperty(el, 'mask-composite') ?? 'add', ',').map(value => value.trim().toLowerCase());
    let sourceLayers = svgMaskSourceLayers[depth];
    if (!sourceLayers) svgMaskSourceLayers[depth] = sourceLayers = [];
    for (let index = maskLayers.length - 1; index >= 0; index--) {
      const maskLayer = maskLayers[index]!;
      let sourceCanvas = sourceLayers[index];
      if (!sourceCanvas) sourceLayers[index] = sourceCanvas = document.createElement('canvas');
      if (sourceCanvas.width !== width) sourceCanvas.width = width;
      if (sourceCanvas.height !== height) sourceCanvas.height = height;
      const sourceContext = sourceCanvas.getContext('2d');
      if (!sourceContext) return false;
      sourceContext.setTransform(1, 0, 0, 1, 0, 0);
      sourceContext.globalAlpha = 1;
      sourceContext.globalCompositeOperation = 'source-over';
      sourceContext.filter = 'none';
      sourceContext.clearRect(0, 0, width, height);
      const baseTransform = ctx.getTransform();
      sourceContext.setTransform(baseTransform);
      const maskProjection = parentProjection
        ? matrix4Multiply(parentProjection, svgElementTransformMatrix(el))
        : svgElementTransformMatrix(el);
      const needsProjection = !applySvgMatrix2D(sourceContext, maskProjection);
      if (needsProjection) sourceContext.setTransform(baseTransform);

      let maskType = 'alpha';
      if (maskLayer.kind === 'svg') {
        const mask = maskLayer.mask;
        if (mask) {
          const objectBoundingBox = (mask.getAttribute('maskUnits') ?? 'objectBoundingBox') !== 'userSpaceOnUse';
          if (!isSvgGeometryHidden(mask)) {
            const rendered = objectBoundingBox
              ? (sourceContext.translate(bounds.x, bounds.y), renderSvgMaskElement(mask, sourceContext, bounds.width, bounds.height, textBackend))
              : renderSvgMaskElement(mask, sourceContext, ...svgUserSpaceSize(el), textBackend);
            if (!rendered) return false;
          }
          maskType = (getOwnSvgProperty(mask, 'mask-type') ?? mask.getAttribute('mask-type') ?? 'luminance').trim().toLowerCase();
        }
      } else if (maskLayer.kind === 'gradient') {
        if (!paintSvgMaskGradient(sourceContext, maskLayer.gradient,
          bounds.x, bounds.y, bounds.width, bounds.height, el)) return false;
      } else if (maskLayer.kind === 'image') {
        if (maskLayer.image && !paintSvgMaskRaster(sourceContext, maskLayer.image, maskLayer.resolution,
          bounds, el, sizes[index % sizes.length] ?? 'auto', repeats[index % repeats.length] ?? 'repeat',
          positions[index % positions.length] ?? '0% 0%')) return false;
      } else if (maskLayer.kind === 'cross-fade') {
        sourceContext.save();
        sourceContext.globalCompositeOperation = 'lighter';
        for (const input of maskLayer.inputs) {
          sourceContext.save();
          sourceContext.globalAlpha *= input.weight;
          const source = input.source;
          if (source.kind === 'gradient') {
            if (!paintSvgMaskGradient(sourceContext, source.gradient, bounds.x, bounds.y, bounds.width, bounds.height, el)) {
              sourceContext.restore(); sourceContext.restore(); return false;
            }
          } else if (source.kind === 'image') {
            if (source.image && !paintSvgMaskRaster(sourceContext, source.image, source.resolution, bounds, el,
              sizes[index % sizes.length] ?? 'auto', repeats[index % repeats.length] ?? 'repeat',
              positions[index % positions.length] ?? '0% 0%')) {
              sourceContext.restore(); sourceContext.restore(); return false;
            }
          } else if (source.kind === 'svg' && source.mask) {
            const objectBoundingBox = (source.mask.getAttribute('maskUnits') ?? 'objectBoundingBox') !== 'userSpaceOnUse';
            const rendered = objectBoundingBox
              ? (sourceContext.translate(bounds.x, bounds.y), renderSvgMaskElement(source.mask, sourceContext, bounds.width, bounds.height, textBackend))
              : renderSvgMaskElement(source.mask, sourceContext, ...svgUserSpaceSize(el), textBackend);
            if (!rendered) { sourceContext.restore(); sourceContext.restore(); return false; }
          }
          sourceContext.restore();
        }
        sourceContext.restore();
      }
      if (needsProjection && !projectSvgMaskBitmap(sourceContext, ctx, maskProjection, el)) return false;
      const mode = modes[index % modes.length] ?? 'match-source';
      if (mode === 'luminance' || mode === 'match-source' && maskType !== 'alpha') {
        applySvgMaskLuminance(sourceContext, width, height);
      }

      maskContext.globalCompositeOperation = index < maskLayers.length - 1
        ? composites[index % composites.length] === 'subtract' ? 'source-out'
          : composites[index % composites.length] === 'intersect' ? 'source-in'
            : composites[index % composites.length] === 'exclude' ? 'xor' : 'source-over'
        : 'source-over';
      maskContext.drawImage(sourceCanvas, 0, 0);
    }
    maskContext.globalCompositeOperation = 'source-over';

    layer.save();
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'destination-in';
    layer.filter = 'none';
    layer.drawImage(maskCanvas, 0, 0);
    layer.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(layerCanvas, 0, 0);
    ctx.restore();
    return true;
  } finally {
    svgMaskLayerDepth = depth;
  }
}

function nativeFilterDefinitions(): SVGDefsElement | null {
  if (svgNativeFilterDefs?.isConnected) return svgNativeFilterDefs;
  if (typeof document === 'undefined') return null;
  const host = document.body ?? document.documentElement;
  if (!host) return null;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'fixed'; svg.style.left = '-10000px'; svg.style.top = '0';
  svg.style.width = '1px'; svg.style.height = '1px'; svg.style.overflow = 'hidden';
  svg.style.visibility = 'hidden'; svg.style.pointerEvents = 'none';
  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  svg.appendChild(defs);
  host.appendChild(svg);
  svgNativeFilterDefs = defs;
  return defs;
}

function nativeFilterMirror(source: Element): string | null {
  if (source.namespace !== 'svg' || source.tagName !== 'filter' || !source.id) return null;
  const defs = nativeFilterDefinitions();
  if (!defs) return null;
  const serialize = (node: any): unknown => [
    node.nodeType === 1 ? node.tagName : node.nodeType,
    node.nodeType === 1 ? node.getAttributeNames().sort().map((name: string) => [name, node.getAttribute(name)]) : String(node.data ?? ''),
    node.nodeType === 1 && node._computedStyle
      ? SVG_FILTER_STYLE_PROPERTIES.map(property => [property, node._computedStyle.get(property)]) : null,
    Array.from(node.childNodes ?? []).map((child: any) => serialize(child)),
  ];
  const signature = JSON.stringify(serialize(source));
  const cached = svgNativeFilterCache.get(source);
  if (cached?.signature === signature && cached.node.isConnected) return cached.id;
  cached?.node.parentNode?.removeChild(cached.node);
  const id = cached?.id ?? `aurora-svg-filter-${++svgNativeFilterSequence}`;
  const ids = new Map<string, string>([[source.id, id]]);
  let idIndex = 0;
  const collectIds = (node: Element) => {
    const childId = node.getAttribute('id');
    if (childId && !ids.has(childId)) ids.set(childId, `${id}-part-${++idIndex}`);
    for (const child of node.children) collectIds(child);
  };
  collectIds(source);
  const rewrite = (value: string): string => {
    const urls = value.replace(SVG_URL_FUNCTION, (whole, doubleQuoted: string | undefined,
      singleQuoted: string | undefined, unquoted: string | undefined) => {
      const reference = (doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim();
      const replacement = reference.startsWith('#') ? ids.get(reference.slice(1)) : null;
      return replacement ? `url(#${replacement})` : whole;
    });
    const trimmed = urls.trim();
    if (trimmed.startsWith('#')) {
      const replacement = ids.get(trimmed.slice(1));
      if (replacement) return `${urls.slice(0, urls.indexOf(trimmed))}#${replacement}`;
    }
    return urls;
  };
  const clone = (node: Element): SVGElement | null => {
    if (node.namespace !== 'svg') return null;
    const output = document.createElementNS('http://www.w3.org/2000/svg', node.tagName) as SVGElement;
    for (const name of node.getAttributeNames()) {
      const value = node.getAttribute(name) ?? '';
      output.setAttribute(name, name === 'id' ? (ids.get(value) ?? value) : rewrite(value));
    }
    const computedStyle = node._computedStyle;
    if (computedStyle) for (const property of SVG_FILTER_STYLE_PROPERTIES) {
      const value = computedStyle.get(property);
      if (value) output.style.setProperty(property, value, 'important');
    }
    for (const child of node.childNodes) {
      if (child.nodeType === ELEMENT_NODE) {
        const nested = clone(child as Element);
        if (nested) output.appendChild(nested);
      } else if (child.nodeType === 3 || child.nodeType === 4) {
        output.appendChild(document.createTextNode(child.textContent ?? ''));
      }
    }
    return output;
  };
  const mirror = clone(source);
  if (!mirror) return null;
  defs.appendChild(mirror);
  svgNativeFilterCache.set(source, { signature, id, node: mirror as SVGFilterElement });
  return id;
}

type SvgFilterComponent = { type: 'function'; value: string } | { type: 'url'; value: string; source: Element };

function resolveNativeFilterList(element: Element, raw: string): SvgFilterComponent[] | null {
  const components: SvgFilterComponent[] = [];
  for (const token of splitWhitespaceTopLevel(raw)) {
    if (!/^url\(/i.test(token)) {
      components.push({ type: 'function', value: token });
      continue;
    }
    const source = resolveSvgCssReference(element, token, 'filter', undefined, undefined, ['filter']);
    const id = source ? nativeFilterMirror(source) : null;
    if (!id || !source) return null;
    components.push({ type: 'url', value: `url(#${id})`, source });
  }
  return components;
}

function convertFilterCanvasColorSpace(canvas: HTMLCanvasElement, toLinear: boolean): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  try {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = image.data;
    for (let index = 0; index < data.length; index += 4) {
      for (let channel = 0; channel < 3; channel++) {
        const value = data[index + channel] / 255;
        const converted = toLinear
          ? value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
          : value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
        data[index + channel] = Math.round(Math.max(0, Math.min(1, converted)) * 255);
      }
    }
    context.putImageData(image, 0, 0);
  } catch { /* A tainted source cannot be color-converted; the canvas filter remains usable. */ }
}

/** Applies CSS filter functions to an SVG shape/group as one rasterized unit. */
function renderSvgFilterLayer(
  el: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, parentOpacity: number,
  svgRoot: Element, useStack: Set<string>, parentProjection: Matrix4 | null,
  maskAlreadyApplied: boolean, opacityAlreadyApplied: boolean, textBackend?: TextBackend,
): boolean {
  const raw = getOwnSvgProperty(el, 'filter')?.trim() ?? '';
  if (!raw || raw === 'none' || !('filter' in ctx)) return false;
  const components = /url\(/i.test(raw) ? resolveNativeFilterList(el, raw) : null;
  if (/url\(/i.test(raw) && !components) return false;
  const width = ctx.canvas.width, height = ctx.canvas.height;
  if (width <= 0 || height <= 0 || width * height > 32_000_000 || typeof ctx.getTransform !== 'function') return false;
  const depth = svgFilterLayerDepth++;
  try {
    let canvas = svgFilterLayers[depth];
    if (!canvas) svgFilterLayers[depth] = canvas = document.createElement('canvas');
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const layer = canvas.getContext('2d');
    if (!layer) return false;
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    layer.filter = 'none';
    layer.clearRect(0, 0, width, height);
    layer.setTransform(ctx.getTransform());
    layer.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
    (canvas as HTMLCanvasElement & { __svgPixelRatio?: number }).__svgPixelRatio = svgCanvasPixelRatio(ctx);
    renderShape(el, layer, gradients, parentOpacity, svgRoot, useStack, parentProjection,
      true, maskAlreadyApplied, true, textBackend);

    let filteredCanvas = canvas;
    const hasSvgUrl = !!components?.some(component => component.type === 'url');
    if (hasSvgUrl) {
      let stageCanvases = svgFilterStageLayers[depth];
      if (!stageCanvases) svgFilterStageLayers[depth] = stageCanvases = [];
      const nextCanvas = () => {
        let stage = stageCanvases!.find(candidate => candidate !== filteredCanvas);
        if (!stage) {
          stage = document.createElement('canvas');
          stageCanvases!.push(stage);
        }
        if (stage.width !== width) stage.width = width;
        if (stage.height !== height) stage.height = height;
        return stage;
      };
      let linear = false;
      let sawSvgUrl = false;
      for (const component of components!) {
        const output = nextCanvas();
        const outputContext = output.getContext('2d');
        if (!outputContext) continue;
        if (component.type === 'url') {
          if (linear) {
            convertFilterCanvasColorSpace(filteredCanvas, false);
            linear = false;
          }
          sawSvgUrl = true;
        } else if (sawSvgUrl && !linear && component.type === 'function') {
          const interpolation = getOwnSvgProperty(components!.find(item => item.type === 'url')!.source,
            'color-interpolation-filters')?.trim().toLowerCase() ?? 'linearrgb';
          if (interpolation !== 'srgb') {
            convertFilterCanvasColorSpace(filteredCanvas, true);
            linear = true;
          }
        }
        outputContext.setTransform(1, 0, 0, 1, 0, 0);
        outputContext.globalAlpha = 1;
        outputContext.globalCompositeOperation = 'source-over';
        outputContext.filter = 'none';
        outputContext.clearRect(0, 0, width, height);
        outputContext.filter = component.value;
        if (outputContext.filter === 'none') return false;
        outputContext.drawImage(filteredCanvas, 0, 0);
        filteredCanvas = output;
      }
      if (linear) convertFilterCanvasColorSpace(filteredCanvas, false);
    } else {
      const output = svgFilterStageLayers[depth]?.[0] ?? (svgFilterStageLayers[depth] ??= [document.createElement('canvas')])[0];
      if (output.width !== width) output.width = width;
      if (output.height !== height) output.height = height;
      const outputContext = output.getContext('2d');
      if (!outputContext) return false;
      outputContext.setTransform(1, 0, 0, 1, 0, 0);
      outputContext.globalAlpha = 1;
      outputContext.globalCompositeOperation = 'source-over';
      outputContext.filter = 'none';
      outputContext.clearRect(0, 0, width, height);
      outputContext.filter = raw;
      if (outputContext.filter === 'none') return false;
      outputContext.drawImage(canvas, 0, 0);
      filteredCanvas = output;
    }
    const dpr = svgCanvasPixelRatio(ctx) || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    if (!opacityAlreadyApplied) ctx.globalAlpha *= svgElementOpacity(el);
    ctx.drawImage(filteredCanvas, 0, 0, width / dpr, height / dpr);
    ctx.restore();
    return true;
  } finally {
    svgFilterLayerDepth = depth;
  }
}

const svgHitClipCache = new WeakMap<Element, { key: string; canvas: HTMLCanvasElement }>();
const svgBasicClipCache = new WeakMap<Element, { key: string; geometry: SvgCssClipGeometry }>();

interface SvgCssClipGeometry {
  bounds: { x: number; y: number; width: number; height: number };
  path: Path2D;
  rule: CanvasFillRule;
  pathData: string;
}

/** Returns painted SVG graphics elements at a point, from top to bottom. */
export function hitTestSvgSubtreeAll(svg: Element, x: number, y: number, width: number, height: number,
  pointX: number, pointY: number): Element[] {
  if (width <= 0 || height <= 0 || typeof Path2D === 'undefined') return [];
  const mapping = svgViewBoxMapping(svg, width, height);
  const [vbX, vbY] = mapping.viewBox;
  let base = matrix4Multiply(matrix4Translation(x + mapping.offsetX, y + mapping.offsetY, 0),
    matrix4Multiply(matrix4Scale(mapping.scaleX, mapping.scaleY, 1), matrix4Translation(-vbX, -vbY, 0)));
  const rootPerspective = svgPerspectiveMatrix(svg);
  if (rootPerspective) base = matrix4Multiply(base, rootPerspective);

  const items: Array<{ element: Element; matrix: Matrix4; clips: Array<{ element: Element; matrix: Matrix4 }>; order: number; depth: number }> = [];
  let order = 0;
  const hiddenForDisplay = (element: Element) => {
    let node: Element | null = element;
    while (node && node.namespace === 'svg') {
      if (getOwnSvgProperty(node, 'display')?.trim().toLowerCase() === 'none') return true;
      node = node.parentElement;
    }
    return false;
  };
  const walk = (element: Element, parent: Matrix4, output: typeof items, parentClips: Array<{ element: Element; matrix: Matrix4 }>) => {
    if (hiddenForDisplay(element)) return;
    const tag = element.tagName;
    if (['defs', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern', 'style', 'title', 'desc'].includes(tag)) return;
    const own = matrix4Multiply(parent, svgElementTransformMatrix(element));
    const clipRaw = getOwnSvgProperty(element, 'clip-path')?.trim() ?? '';
    const hasClip = clipRaw && clipRaw !== 'none' && (clipRaw.toLowerCase().startsWith('url(') || !!svgCssClipGeometry(element, clipRaw));
    const clips = hasClip ? [...parentClips, { element, matrix: own }] : parentClips;
    if (tag === 'g' || tag === 'svg') {
      const start = output.length;
      const perspective = svgPerspectiveMatrix(element);
      const childrenMatrix = perspective ? matrix4Multiply(own, perspective) : own;
      for (const child of element.children) walk(child, childrenMatrix, output, clips);
      if (tag === 'g' && hasPreserved3DContext({ style: element._computedStyle, opacity: svgElementOpacity(element) })) {
        output.splice(start, output.length - start, ...output.slice(start).sort((a, b) => a.depth - b.depth || a.order - b.order));
      }
      return;
    }
    if (!['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text'].includes(tag)) return;
    const bounds = svgGeometryBounds(element);
    const cx = bounds ? bounds.x + bounds.width / 2 : num(element.getAttribute('x'));
    const cy = bounds ? bounds.y + bounds.height / 2 : num(element.getAttribute('y'));
    const w = own[3] * cx + own[7] * cy + own[15];
    const depth = Math.abs(w) > 1e-10 ? (own[2] * cx + own[6] * cy + own[14]) / w : 0;
    output.push({ element, matrix: own, clips, order: order++, depth });
  };
  const rootClip = getOwnSvgProperty(svg, 'clip-path')?.trim() ?? '';
  const initialClips = rootClip && rootClip !== 'none' && rootClip.toLowerCase().startsWith('url(')
    ? [{ element: svg, matrix: base }]
    : [];
  for (const child of svg.children) walk(child, base, items, initialClips);
  if (!items.length) return [];
  if (!svgHitContext) svgHitContext = document.createElement('canvas').getContext('2d');
  const context = svgHitContext;
  if (!context) return [];
  const inversePoint = (matrix: Matrix4): [number, number] | null => {
    const a = matrix[0], b = matrix[4], c = matrix[12];
    const d = matrix[1], e = matrix[5], f = matrix[13];
    const g = matrix[3], h = matrix[7], i = matrix[15];
    const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
    const D = f * g - d * i, E = a * i - c * g, F = c * d - a * f;
    const G = d * h - e * g, H = b * g - a * h, I = a * e - b * d;
    const determinant = a * A + b * D + c * G;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-10) return null;
    const px = (A * pointX + B * pointY + C) / determinant;
    const py = (D * pointX + E * pointY + F) / determinant;
    const pw = (G * pointX + H * pointY + I) / determinant;
    if (!Number.isFinite(px + py + pw) || pw <= 1e-8) return null;
    return [px / pw, py / pw];
  };
  const clipContainsPoint = (clipElement: Element, matrix: Matrix4): boolean | null => {
    const raw = getOwnSvgProperty(clipElement, 'clip-path')?.trim() ?? '';
    if (!raw.toLowerCase().startsWith('url(')) {
      const geometry = svgCssClipGeometry(clipElement, raw);
      if (!geometry) return null;
      const local = inversePoint(matrix);
      if (!local) return false;
      try {
        return context.isPointInPath(geometry.path, local[0] - geometry.bounds.x, local[1] - geometry.bounds.y, geometry.rule);
      } catch { return false; }
    }
    const match = raw.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/i);
    const reference = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
    let id: string;
    try { id = decodeURIComponent(reference.slice(1)); }
    catch { id = reference.slice(1); }
    const clipPath = reference.startsWith('#')
      ? findSvgId(svg, id)
      : resolveSvgCssReference(clipElement, raw, 'clipPath');
    if (!clipPath || clipPath.tagName !== 'clipPath') return null;
    const local = inversePoint(matrix);
    if (!local) return false;
    const objectBoundingBox = (clipPath.getAttribute('clipPathUnits') ?? 'userSpaceOnUse') === 'objectBoundingBox';
    const bounds = objectBoundingBox ? svgGeometryBounds(clipElement) : null;
    if (objectBoundingBox && (!bounds || bounds.width <= 0 || bounds.height <= 0)) return false;
    const viewBox = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    const userX = viewBox?.length === 4 && Number.isFinite(viewBox[0]) ? viewBox[0] : 0;
    const userY = viewBox?.length === 4 && Number.isFinite(viewBox[1]) ? viewBox[1] : 0;
    const userWidth = viewBox?.length === 4 && viewBox[2] > 0 ? viewBox[2] : num(svg.getAttribute('width'), 300);
    const userHeight = viewBox?.length === 4 && viewBox[3] > 0 ? viewBox[3] : num(svg.getAttribute('height'), 150);
    const width = Math.max(1, Math.ceil(objectBoundingBox ? bounds!.width : userWidth));
    const height = Math.max(1, Math.ceil(objectBoundingBox ? bounds!.height : userHeight));
    if (width * height > 4_000_000) return null;
    const styleSignature = (element: Element): string => [
      element.outerHTML,
      ...['display', 'visibility', 'transform', 'clip-rule', 'fill-rule'].map(name => getOwnSvgProperty(element, name) ?? ''),
      ...element.children.map(styleSignature),
    ].join('|');
    const key = `${width}x${height}:${clipPath.outerHTML}:${styleSignature(clipPath)}`;
    let cached = svgHitClipCache.get(clipPath);
    if (!cached || cached.key !== key) {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const clipContext = canvas.getContext('2d');
      if (!clipContext) return null;
      clipContext.setTransform(1, 0, 0, 1, 0, 0);
      clipContext.clearRect(0, 0, width, height);
      if (!objectBoundingBox) clipContext.translate(-userX, -userY);
      if (!renderSvgClipPathElement(clipPath, clipContext, objectBoundingBox ? bounds!.width : userWidth,
        objectBoundingBox ? bounds!.height : userHeight)) return null;
      cached = { key, canvas };
      svgHitClipCache.set(clipPath, cached);
    }
    const sampleX = objectBoundingBox ? local[0] - bounds!.x : local[0] - userX;
    const sampleY = objectBoundingBox ? local[1] - bounds!.y : local[1] - userY;
    if (sampleX < 0 || sampleY < 0 || sampleX >= width || sampleY >= height) return false;
    try { return cached.canvas.getContext('2d')!.getImageData(Math.floor(sampleX), Math.floor(sampleY), 1, 1).data[3] > 0; }
    catch { return null; }
  };
  const makePath = (element: Element): Path2D | null => {
    try {
      const path = new Path2D();
      const attr = (name: string) => num(element.getAttribute(name));
      switch (element.tagName) {
        case 'rect': {
          const rx = Math.max(0, Math.min(attr('rx') || attr('ry'), attr('width') / 2));
          const ry = Math.max(0, Math.min(attr('ry') || attr('rx'), attr('height') / 2));
          if (rx > 0 && ry > 0) path.roundRect(attr('x'), attr('y'), attr('width'), attr('height'), [rx, ry]);
          else path.rect(attr('x'), attr('y'), attr('width'), attr('height'));
          return path;
        }
        case 'circle': path.arc(attr('cx'), attr('cy'), Math.max(0, attr('r')), 0, Math.PI * 2); return path;
        case 'ellipse': path.ellipse(attr('cx'), attr('cy'), Math.max(0, attr('rx')), Math.max(0, attr('ry')), 0, 0, Math.PI * 2); return path;
        case 'line': path.moveTo(attr('x1'), attr('y1')); path.lineTo(attr('x2'), attr('y2')); return path;
        case 'polyline': case 'polygon': {
          const values = (element.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
          if (values.length < 4 || values.length % 2 !== 0 || !values.every(Number.isFinite)) return null;
          for (let index = 0; index < values.length; index += 2) {
            if (index === 0) path.moveTo(values[index], values[index + 1]);
            else path.lineTo(values[index], values[index + 1]);
          }
          if (element.tagName === 'polygon') path.closePath();
          return path;
        }
        case 'path': return new Path2D(element.getAttribute('d') ?? '');
        case 'text': {
          if (!context) return null;
          const glyphs = svgTextGlyphs(element);
          if (!glyphs.length) return null;
          const advances = new Map<SvgTextGlyph, number>();
          let totalWidth = 0;
          for (let index = 0; index < glyphs.length;) {
            const first = glyphs[index], run: SvgTextGlyph[] = [];
            let text = '';
            while (index < glyphs.length && glyphs[index].owner === first.owner && glyphs[index].textPath === first.textPath) {
              run.push(glyphs[index++]);
              text += run[run.length - 1].value;
            }
            svgTextFont(first.owner, context);
            let prefix = '', previousWidth = 0;
            for (const glyph of run) {
              prefix += glyph.value;
              const width = context.measureText(prefix).width;
              advances.set(glyph, Math.max(0, width - previousWidth));
              previousWidth = width;
            }
            totalWidth += context.measureText(text).width;
          }
          const anchor = (getInheritedAttr(element, 'text-anchor') ?? 'start').trim().toLowerCase();
          let cursorX = svgTextCoordinate(svgTextCoordinateList(element, 'x')[0] ?? element.getAttribute('x') ?? '0', element, 'x') ?? 0;
          let cursorY = svgTextCoordinate(svgTextCoordinateList(element, 'y')[0] ?? element.getAttribute('y') ?? '0', element, 'y') ?? 0;
          if (anchor === 'middle') cursorX -= totalWidth / 2;
          else if (anchor === 'end') cursorX -= totalWidth;
          const paths = new Map<Element, { metrics: SvgTextPathMetrics; distance: number; advances: number } | null>();
          const addGlyphCell = (glyph: SvgTextGlyph, x: number, y: number, rotation: number) => {
            svgTextFont(glyph.owner, context);
            const metrics = context.measureText(glyph.value);
            const left = x - (metrics.actualBoundingBoxLeft || 0);
            const right = x + Math.max(metrics.width, metrics.actualBoundingBoxRight || 0);
            const top = y - (metrics.actualBoundingBoxAscent || 0);
            const bottom = y + (metrics.actualBoundingBoxDescent || 0);
            if (right <= left || bottom <= top) return;
            const corners: Array<[number, number]> = [[left, top], [right, top], [right, bottom], [left, bottom]];
            if (rotation) {
              const cosine = Math.cos(rotation), sine = Math.sin(rotation);
              for (const point of corners) {
                const dx = point[0] - x, dy = point[1] - y;
                point[0] = x + dx * cosine - dy * sine;
                point[1] = y + dx * sine + dy * cosine;
              }
            }
            path.moveTo(corners[0][0], corners[0][1]);
            for (let index = 1; index < corners.length; index++) path.lineTo(corners[index][0], corners[index][1]);
            path.closePath();
          };
          for (const glyph of glyphs) {
            if (glyph.textPath) {
              let state = paths.get(glyph.textPath);
              if (!paths.has(glyph.textPath)) {
                const metrics = svgTextPathMetrics(glyph.textPath, element);
                if (!metrics) state = null;
                else {
                  const pathGlyphs = glyphs.filter(item => item.textPath === glyph.textPath);
                  const width = pathGlyphs.reduce((sum, item) => sum + (advances.get(item) ?? 0), 0);
                  const rawOffset = (getOwnSvgProperty(glyph.textPath!, 'startOffset') ?? '0').trim();
                  const offset = rawOffset.endsWith('%') ? Number.parseFloat(rawOffset) * metrics.length / 100
                    : (svgTextCoordinate(rawOffset, glyph.textPath!, 'x') ?? 0) * metrics.distanceScale;
                  const pathAnchor = (getInheritedAttr(glyph.textPath!, 'text-anchor') ?? 'start').trim().toLowerCase();
                  state = { metrics, distance: offset - (pathAnchor === 'middle' ? width / 2 : pathAnchor === 'end' ? width : 0), advances: width };
                }
                paths.set(glyph.textPath, state ?? null);
              }
              if (!state) continue;
              let dy = 0;
              for (const scope of glyph.positions) {
                const dxRaw = svgTextCoordinateList(scope.element, 'dx')[scope.index];
                const dyRaw = svgTextCoordinateList(scope.element, 'dy')[scope.index];
                const dx = dxRaw === undefined ? null : svgTextCoordinate(dxRaw, scope.element, 'x');
                const offsetY = dyRaw === undefined ? null : svgTextCoordinate(dyRaw, scope.element, 'y');
                if (dx !== null) state.distance += dx;
                if (offsetY !== null) dy += offsetY;
              }
              if (state.distance >= 0 && state.distance <= state.metrics.length) {
                const point = state.metrics.pointAtLength(state.distance);
                const before = state.metrics.pointAtLength(Math.max(0, state.distance - 0.25));
                const after = state.metrics.pointAtLength(Math.min(state.metrics.length, state.distance + 0.25));
                const angle = Math.atan2(after.y - before.y, after.x - before.x);
                addGlyphCell(glyph, point.x - Math.sin(angle) * dy, point.y + Math.cos(angle) * dy,
                  angle + svgTextGlyphRotation(glyph));
                state.distance += advances.get(glyph) ?? 0;
              }
              continue;
            }
            for (const scope of glyph.positions) {
              for (const axis of ['x', 'y', 'dx', 'dy'] as const) {
                const raw = svgTextCoordinateList(scope.element, axis)[scope.index];
                if (raw === undefined || scope.element === element && scope.index === 0 && (axis === 'x' || axis === 'y')) continue;
                const coordinate = svgTextCoordinate(raw, scope.element, axis === 'x' || axis === 'dx' ? 'x' : 'y');
                if (coordinate === null) continue;
                if (axis === 'x') cursorX = coordinate;
                else if (axis === 'y') cursorY = coordinate;
                else if (axis === 'dx') cursorX += coordinate;
                else cursorY += coordinate;
              }
            }
            addGlyphCell(glyph, cursorX, cursorY, svgTextGlyphRotation(glyph));
            cursorX += advances.get(glyph) ?? 0;
          }
          return path;
        }
        default: return null;
      }
    } catch { return null; }
  };
  const hits: Element[] = [];
  const seen = new Set<Element>();
  const recordHit = (element: Element) => {
    if (!seen.has(element)) { seen.add(element); hits.push(element); }
  };
  for (let index = items.length - 1; index >= 0; index--) {
    const { element, matrix, clips } = items[index];
    const pointerEvents = (getInheritedAttr(element, 'pointer-events') ?? getInheritedStyleAttr(element, 'pointer-events') ?? 'visiblePainted').trim().toLowerCase();
    if (pointerEvents === 'none') continue;
    const visibility = (getInheritedAttr(element, 'visibility') ?? getInheritedStyleAttr(element, 'visibility') ?? 'visible').toLowerCase();
    if (visibility !== 'visible' && pointerEvents.startsWith('visible')) continue;
    const local = inversePoint(matrix);
    if (!local) continue;
    let clipped = false;
    for (const clip of clips) {
      const inside = clipContainsPoint(clip.element, clip.matrix);
      if (inside === false) { clipped = true; break; }
    }
    if (clipped) continue;
    if (pointerEvents === 'bounding-box') {
      const bounds = svgGeometryBounds(element);
      if (bounds && local[0] >= bounds.x && local[0] <= bounds.x + bounds.width && local[1] >= bounds.y && local[1] <= bounds.y + bounds.height) recordHit(element);
      continue;
    }
    if (svgMarkerContainsPoint(element, local[0], local[1], svg)) {
      recordHit(element);
      continue;
    }
    const path = makePath(element);
    if (!path) continue;
    const fill = getInheritedFill(element) ?? '#000';
    const stroke = getInheritedStroke(element);
    const fillPainted = fill !== 'none';
    const strokeWidth = getInheritedStrokeWidth(element);
    const strokePainted = !!stroke && stroke !== 'none' && strokeWidth > 0;
    const rule = (getInheritedAttr(element, 'fill-rule') ?? getInheritedStyleAttr(element, 'fill-rule') ?? 'nonzero').toLowerCase();
    const wantsFill = ['fill', 'all', 'visible', 'visiblefill', 'visiblepainted', 'painted', 'auto'].includes(pointerEvents);
    const wantsStroke = ['stroke', 'all', 'visible', 'visiblestroke', 'visiblepainted', 'painted', 'auto'].includes(pointerEvents);
    if (wantsFill && (fillPainted || ['fill', 'all', 'visible', 'visiblefill'].includes(pointerEvents))) {
      try { if (context.isPointInPath(path, local[0], local[1], rule === 'evenodd' ? 'evenodd' : 'nonzero')) recordHit(element); }
      catch { if (context.isPointInPath(path, local[0], local[1])) recordHit(element); }
    }
    if (wantsStroke && (strokePainted || ['stroke', 'all', 'visible', 'visiblestroke'].includes(pointerEvents))) {
      context.save(); context.setTransform(1, 0, 0, 1, 0, 0);
      context.lineWidth = strokeWidth;
      context.lineCap = (getInheritedAttr(element, 'stroke-linecap') ?? 'butt') as CanvasLineCap;
      context.lineJoin = (getInheritedAttr(element, 'stroke-linejoin') ?? 'miter') as CanvasLineJoin;
      context.miterLimit = Number.parseFloat(getInheritedAttr(element, 'stroke-miterlimit') ?? '4') || 4;
      const hit = context.isPointInStroke(path, local[0], local[1]);
      context.restore();
      if (hit) recordHit(element);
    }
  }
  return hits;
}

/** Returns the topmost painted SVG graphics element at an inline SVG viewport point. */
export function hitTestSvgSubtree(svg: Element, x: number, y: number, width: number, height: number,
  pointX: number, pointY: number): Element | null {
  return hitTestSvgSubtreeAll(svg, x, y, width, height, pointX, pointY)[0] ?? null;
}

/** Rasteriza los hijos de una referencia SVG <mask> sobre la caja enmascarada. */
export function renderSvgMaskElement(mask: Element, ctx: CanvasRenderingContext2D, width: number, height: number, textBackend?: TextBackend): boolean {
  if (mask.namespace !== 'svg' || mask.tagName !== 'mask' || width <= 0 || height <= 0) return false;
  let svgRoot: Element | null = mask;
  while (svgRoot && !(svgRoot.namespace === 'svg' && svgRoot.tagName === 'svg')) svgRoot = svgRoot.parentElement;
  if (!svgRoot) return false;

  const objectBoundingBox = (mask.getAttribute('maskUnits') ?? 'objectBoundingBox') !== 'userSpaceOnUse';
  const objectBoundingContent = (mask.getAttribute('maskContentUnits') ?? 'userSpaceOnUse') === 'objectBoundingBox';
  const coordinate = (raw: string | null, basis: number, fallback: number) => {
    if (raw === null || !raw.trim()) return fallback;
    const value = raw.trim();
    const number = parseFloat(value);
    if (!Number.isFinite(number)) return fallback;
    if (value.endsWith('%')) return basis * number / 100;
    return objectBoundingBox ? basis * number : number;
  };
  const x = coordinate(mask.getAttribute('x'), width, -width * 0.1);
  const y = coordinate(mask.getAttribute('y'), height, -height * 0.1);
  const w = coordinate(mask.getAttribute('width'), width, width * 1.2);
  const h = coordinate(mask.getAttribute('height'), height, height * 1.2);
  if (w <= 0 || h <= 0) return true;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  if (objectBoundingContent) ctx.scale(width, height);
  renderChildren(mask, ctx, collectGradients(svgRoot), 1, svgRoot, new Set(), null, 1, textBackend);
  ctx.restore();
  return true;
}

/** Rasteriza la geometría SVG que aporta el área alfa de un <clipPath>. */
export function renderSvgClipPathElement(clipPath: Element, ctx: CanvasRenderingContext2D, width: number, height: number, textBackend?: TextBackend): boolean {
  if (clipPath.namespace !== 'svg' || clipPath.tagName !== 'clipPath' || width <= 0 || height <= 0) return false;
  if (isSvgGeometryHidden(clipPath)) return true;
  let svgRoot: Element | null = clipPath;
  while (svgRoot && !(svgRoot.namespace === 'svg' && svgRoot.tagName === 'svg')) svgRoot = svgRoot.parentElement;
  if (!svgRoot) return false;

  let renderRoot = svgRoot;
  let clone = clipPath.cloneNode(true) as Element;
  const usesReference = (element: Element): boolean => element.tagName === 'use' || element.children.some(usesReference);
  const forceClipGeometry = (element: Element) => {
    // Clip paths use shape geometry, independent of fill/stroke paint and
    // opacity. Force opaque fills so `fill="none"` still clips to the shape.
    element.setAttribute('fill', '#000');
    element.setAttribute('stroke', 'none');
    element.setAttribute('opacity', '1');
    const clipRule = getInheritedStyleAttr(element, 'clip-rule') ?? getInheritedAttr(element, 'clip-rule');
    if (clipRule) element.setAttribute('fill-rule', clipRule);
    for (const child of element.children) forceClipGeometry(child);
  };
  if (usesReference(clipPath)) {
    const clonedRoot = svgRoot.cloneNode(true) as Element;
    const id = clipPath.getAttribute('id');
    const clonedClip = id ? findSvgId(clonedRoot, id) : null;
    if (clonedClip) {
      renderRoot = clonedRoot;
      clone = clonedClip;
      forceClipGeometry(clonedRoot);
    } else {
      for (const child of clone.children) forceClipGeometry(child);
    }
  } else {
    for (const child of clone.children) forceClipGeometry(child);
  }

  const units = clipPath.getAttribute('clipPathUnits') ?? 'userSpaceOnUse';
  if (units !== 'userSpaceOnUse' && units !== 'objectBoundingBox') return false;
  const objectBoundingBox = units === 'objectBoundingBox';
  for (const child of clone.children) resolveClipPathPercentages(child, width, height, objectBoundingBox);
  if (renderRoot !== svgRoot) {
    const resolveReferencedUseGeometry = (element: Element, seen = new Set<Element>()) => {
      for (const child of element.children) {
        if (child.tagName === 'use') {
          const href = child.getAttribute('href') ?? child.getAttribute('xlink:href') ?? '';
          if (href.startsWith('#')) {
            const source = findSvgId(renderRoot, href.slice(1));
            if (source && !seen.has(source)) {
              seen.add(source);
              resolveClipPathPercentages(source, width, height, objectBoundingBox);
              resolveReferencedUseGeometry(source, seen);
            }
          }
        }
        resolveReferencedUseGeometry(child, seen);
      }
    };
    resolveReferencedUseGeometry(clone);
  }

  ctx.save();
  // clipPath transform is expressed in the clip path's user coordinate system;
  // for objectBoundingBox that system is normalized before mapping to the box.
  if (objectBoundingBox) ctx.scale(width, height);
  applyTransform(ctx, clipPath.getAttribute('transform'));
  renderChildren(clone, ctx, collectGradients(renderRoot), 1, renderRoot, new Set(), null, 1, textBackend);
  ctx.restore();
  return true;
}

/** Builds CSS basic-shape clips in the local fill/stroke box of an SVG element. */
function svgCssClipGeometry(element: Element, raw: string): SvgCssClipGeometry | null {
  if (typeof Path2D === 'undefined') return null;
  const value = raw.trim();
  const geometryBoxes = ['fill-box', 'stroke-box', 'border-box', 'padding-box', 'content-box', 'margin-box', 'view-box'];
  const bareBox = geometryBoxes.includes(value.toLowerCase()) ? value.toLowerCase() : null;
  const match = value.match(/^(inset|circle|ellipse|polygon|path|rect|xywh|shape)\(([\s\S]*)\)(?:\s+(fill-box|stroke-box|border-box|padding-box|content-box|margin-box|view-box))?$/i);
  if (!match && !bareBox) return null;
  const boxName = (match?.[3] ?? bareBox ?? 'fill-box').toLowerCase();
  let viewport: Element | null = element;
  while (viewport && !(viewport.namespace === 'svg' && viewport.tagName === 'svg')) viewport = viewport.parentElement;
  const signature = (node: Element): string => [node.outerHTML,
    ...['display', 'transform', 'transform-box', 'transform-origin', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap']
      .map(name => getOwnSvgProperty(node, name) ?? ''),
    ...node.children.map(signature)].join('|');
  const key = `${value}:${viewport?.getAttribute('viewBox') ?? ''}:${signature(element)}`;
  const cached = svgBasicClipCache.get(element);
  if (cached?.key === key) return cached.geometry;
  let bounds = svgGeometryBounds(element, boxName === 'stroke-box') ?? { x: 0, y: 0, width: 0, height: 0 };
  if (boxName === 'view-box') {
    if (!viewport) return null;
    const values = viewport.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    if (values?.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0) {
      bounds = { x: values[0], y: values[1], width: values[2], height: values[3] };
    } else {
      bounds = { x: 0, y: 0, width: num(viewport.getAttribute('width'), 300), height: num(viewport.getAttribute('height'), 150) };
    }
  }
  const context = { ...svgDashLengthContext(element), containerW: bounds.width, containerH: bounds.height };
  const length = (token: string, axis: 'x' | 'y', basis: number): number | null => {
    const value = token.trim().toLowerCase();
    if (value.endsWith('%')) {
      const number = Number.parseFloat(value);
      return Number.isFinite(number) ? basis * number / 100 : null;
    }
    const node = parseLengthValue(value);
    return node ? resolveLength(node, context, axis) : null;
  };
  const words = (source: string) => splitWhitespaceTopLevel(source.trim());
  const expand = (values: number[]): [number, number, number, number] => values.length === 1
    ? [values[0], values[0], values[0], values[0]]
    : values.length === 2 ? [values[0], values[1], values[0], values[1]]
      : values.length === 3 ? [values[0], values[1], values[2], values[1]]
        : [values[0], values[1], values[2], values[3]];
  const position = (token: string, axis: 'x' | 'y', basis: number): number | null => {
    const value = token.toLowerCase();
    if (value === 'center') return basis / 2;
    if (axis === 'x' && value === 'left' || axis === 'y' && value === 'top') return 0;
    if (axis === 'x' && value === 'right' || axis === 'y' && value === 'bottom') return basis;
    return length(value, axis, basis);
  };
  const path = new Path2D();
  let rule: CanvasFillRule = 'nonzero';
  let pathData = '';
  const polygonData = (points: Array<[number, number]>) => points.length
    ? `M${points[0][0]} ${points[0][1]}${points.slice(1).map(point => `L${point[0]} ${point[1]}`).join('')}Z`
    : '';
  const ellipseData = (cx: number, cy: number, rx: number, ry: number) => polygonData(
    Array.from({ length: 96 }, (_, index) => {
      const angle = index * Math.PI * 2 / 96;
      return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry] as [number, number];
    }));
  if (bareBox) {
    path.rect(0, 0, bounds.width, bounds.height);
    pathData = `M0 0H${bounds.width}V${bounds.height}H0Z`;
  }
  else {
    const kind = match![1].toLowerCase();
    const body = match![2].trim();
    if (kind === 'shape') {
      const parsed = parseCssShapeFunction(body, bounds.width, bounds.height, context);
      if (!parsed) return null;
      path.addPath(new Path2D(parsed.data));
      pathData = parsed.data;
      rule = parsed.rule;
    } else if (kind === 'inset' || kind === 'rect' || kind === 'xywh') {
      const roundIndex = body.toLowerCase().indexOf(' round ');
      const shapeTokens = words(roundIndex < 0 ? body : body.slice(0, roundIndex));
      let x: number, y: number, width: number, height: number;
      if (kind === 'inset') {
        if (shapeTokens.length < 1 || shapeTokens.length > 4) return null;
        const insetValues = shapeTokens.map((token, index) => length(token, index % 2 === 0 ? 'y' : 'x', index % 2 === 0 ? bounds.height : bounds.width));
        if (insetValues.some(item => item === null)) return null;
        const [top, right, bottom, left] = expand(insetValues as number[]);
        x = left; y = top; width = bounds.width - left - right; height = bounds.height - top - bottom;
      } else if (kind === 'rect') {
        if (shapeTokens.length !== 4) return null;
        const [topToken, rightToken, bottomToken, leftToken] = shapeTokens;
        const top = topToken === 'auto' ? 0 : length(topToken, 'y', bounds.height);
        const right = rightToken === 'auto' ? bounds.width : length(rightToken, 'x', bounds.width);
        const bottom = bottomToken === 'auto' ? bounds.height : length(bottomToken, 'y', bounds.height);
        const left = leftToken === 'auto' ? 0 : length(leftToken, 'x', bounds.width);
        if (top === null || right === null || bottom === null || left === null) return null;
        x = left; y = top; width = Math.max(0, right - left); height = Math.max(0, bottom - top);
      } else {
        if (shapeTokens.length !== 4) return null;
        const [xToken, yToken, widthToken, heightToken] = shapeTokens;
        const px = length(xToken, 'x', bounds.width), py = length(yToken, 'y', bounds.height);
        const w = length(widthToken, 'x', bounds.width), h = length(heightToken, 'y', bounds.height);
        if (px === null || py === null || w === null || h === null) return null;
        x = px; y = py; width = Math.max(0, w); height = Math.max(0, h);
      }
      if (width > 0 && height > 0) {
        if (roundIndex < 0) {
          path.rect(x, y, width, height);
          pathData = `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
        }
        else {
          const radiusText = body.slice(roundIndex + 7).trim();
          const axes = splitTopLevel(radiusText, '/');
          const xTokens = words(axes[0] ?? '');
          const yTokens = words(axes[1] ?? axes[0] ?? '');
          if (!xTokens.length || !yTokens.length || xTokens.length > 4 || yTokens.length > 4) return null;
          const rx = xTokens.map(token => length(token, 'x', width));
          const ry = yTokens.map(token => length(token, 'y', height));
          if (rx.some(item => item === null) || ry.some(item => item === null)) return null;
          const xr = expand(rx as number[]), yr = expand(ry as number[]);
          const factor = Math.min(1,
            width / (Math.max(0, xr[0]) + Math.max(0, xr[1]) || 1),
            width / (Math.max(0, xr[3]) + Math.max(0, xr[2]) || 1),
            height / (Math.max(0, yr[0]) + Math.max(0, yr[3]) || 1),
            height / (Math.max(0, yr[1]) + Math.max(0, yr[2]) || 1));
          path.roundRect(x, y, width, height, [
            { x: Math.max(0, xr[0]) * factor, y: Math.max(0, yr[0]) * factor },
            { x: Math.max(0, xr[1]) * factor, y: Math.max(0, yr[1]) * factor },
            { x: Math.max(0, xr[2]) * factor, y: Math.max(0, yr[2]) * factor },
            { x: Math.max(0, xr[3]) * factor, y: Math.max(0, yr[3]) * factor },
          ]);
          const roundX = xr.map(value => Math.max(0, value) * factor), roundY = yr.map(value => Math.max(0, value) * factor);
          const points: Array<[number, number]> = [];
          const corners = [
            { cx: x + width - roundX[1], cy: y + roundY[1], radiusX: roundX[1], radiusY: roundY[1], start: -Math.PI / 2 },
            { cx: x + width - roundX[2], cy: y + height - roundY[2], radiusX: roundX[2], radiusY: roundY[2], start: 0 },
            { cx: x + roundX[3], cy: y + height - roundY[3], radiusX: roundX[3], radiusY: roundY[3], start: Math.PI / 2 },
            { cx: x + roundX[0], cy: y + roundY[0], radiusX: roundX[0], radiusY: roundY[0], start: Math.PI },
          ];
          for (const corner of corners) for (let segment = 0; segment <= 8; segment++) {
            const angle = corner.start + Math.PI / 16 * segment;
            points.push([corner.cx + Math.cos(angle) * corner.radiusX,
              corner.cy + Math.sin(angle) * corner.radiusY]);
          }
          pathData = polygonData(points);
        }
      }
    } else if (kind === 'circle' || kind === 'ellipse') {
      const at = body.toLowerCase().lastIndexOf(' at ');
      const radiusTokens = words(at < 0 ? body : body.slice(0, at));
      const positionTokens = words(at < 0 ? 'center' : body.slice(at + 4));
      let xToken = positionTokens[0] ?? '50%', yToken = positionTokens[1] ?? '50%';
      if (positionTokens.length === 1 && ['left', 'right'].includes(xToken)) yToken = 'center';
      else if (positionTokens.length === 1 && ['top', 'bottom'].includes(xToken)) { yToken = xToken; xToken = 'center'; }
      const cx = position(xToken, 'x', bounds.width), cy = position(yToken, 'y', bounds.height);
      if (cx === null || cy === null) return null;
      if (kind === 'circle') {
        const token = radiusTokens[0] ?? 'closest-side';
        const closestSide = Math.min(cx, bounds.width - cx, cy, bounds.height - cy);
        const farthestSide = Math.max(cx, bounds.width - cx, cy, bounds.height - cy);
        const cornerDistances = [Math.hypot(cx, cy), Math.hypot(bounds.width - cx, cy),
          Math.hypot(cx, bounds.height - cy), Math.hypot(bounds.width - cx, bounds.height - cy)];
        const radius = token === 'closest-side' ? closestSide : token === 'farthest-side' ? farthestSide
          : token === 'closest-corner' ? Math.min(...cornerDistances) : token === 'farthest-corner' ? Math.max(...cornerDistances)
            : token.endsWith('%') ? Number.parseFloat(token) * Math.hypot(bounds.width, bounds.height) / Math.SQRT2 / 100
              : length(token, 'x', bounds.width);
        if (radius === null || radius === undefined || !Number.isFinite(radius)) return null;
        path.arc(cx, cy, Math.max(0, radius), 0, Math.PI * 2);
        pathData = ellipseData(cx, cy, Math.max(0, radius), Math.max(0, radius));
      } else {
        const radii = radiusTokens.length === 0 ? ['closest-side', 'closest-side']
          : radiusTokens.length === 1 ? [radiusTokens[0], radiusTokens[0]] : radiusTokens;
        if (radii.length !== 2) return null;
        const rx = radii[0] === 'closest-side' ? Math.min(cx, bounds.width - cx)
          : radii[0] === 'farthest-side' ? Math.max(cx, bounds.width - cx) : length(radii[0], 'x', bounds.width);
        const ry = radii[1] === 'closest-side' ? Math.min(cy, bounds.height - cy)
          : radii[1] === 'farthest-side' ? Math.max(cy, bounds.height - cy) : length(radii[1], 'y', bounds.height);
        if (rx === null || ry === null || rx === undefined || ry === undefined) return null;
        path.ellipse(cx, cy, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2);
        pathData = ellipseData(cx, cy, Math.max(0, rx), Math.max(0, ry));
      }
    } else if (kind === 'polygon') {
      const points = splitTopLevel(body, ',');
      if (points[0]?.toLowerCase() === 'evenodd' || points[0]?.toLowerCase() === 'nonzero') rule = points.shift()!.toLowerCase() as CanvasFillRule;
      const parsed = points.map(point => {
        const pair = words(point);
        if (pair.length !== 2) return null;
        const px = length(pair[0], 'x', bounds.width), py = length(pair[1], 'y', bounds.height);
        return px === null || py === null ? null : [px, py] as [number, number];
      });
      if (parsed.length < 3 || parsed.some(point => point === null)) return null;
      path.moveTo(parsed[0]![0], parsed[0]![1]);
      for (let index = 1; index < parsed.length; index++) path.lineTo(parsed[index]![0], parsed[index]![1]);
      path.closePath();
      pathData = polygonData(parsed as Array<[number, number]>);
    } else {
      const args = splitTopLevel(body, ',');
      let source = args[0] ?? '';
      if (args.length === 2 && /^(evenodd|nonzero)$/i.test(args[0])) {
        rule = args[0].toLowerCase() as CanvasFillRule;
        source = args[1];
      } else if (args.length !== 1) return null;
      const quote = source[0];
      if ((quote !== '"' && quote !== "'") || source[source.length - 1] !== quote) return null;
      try { path.addPath(new Path2D(source.slice(1, -1))); }
      catch { return null; }
      pathData = source.slice(1, -1);
    }
  }
  const geometry = { bounds, path, rule, pathData };
  svgBasicClipCache.set(element, { key, geometry });
  return geometry;
}

/** Applies a local CSS `clip-path: url(#...)` to one SVG graphics element. */
function applySvgClipPath(ctx: CanvasRenderingContext2D, element: Element, svgRoot: Element, projection?: Matrix4): boolean {
  const raw = getOwnSvgProperty(element, 'clip-path')?.trim() ?? '';
  if (!raw.toLowerCase().startsWith('url(')) {
    const geometry = svgCssClipGeometry(element, raw);
    if (!geometry) return false;
    if (projection) {
      if (!geometry.pathData) {
        ctx.beginPath(); ctx.rect(0, 0, 0, 0); ctx.clip();
        return true;
      }
      if (!vectorEffectPathContext) vectorEffectPathContext = document.createElement('canvas').getContext('2d');
      if (!vectorEffectPathContext) return false;
      const projectedPath = new Path2D();
      const localProjection = matrix4Multiply(projection,
        matrix4Translation(geometry.bounds.x, geometry.bounds.y, 0));
      if (!pathD(vectorEffectPathContext, geometry.pathData, localProjection, undefined, projectedPath)) return false;
      const original = ctx.getTransform();
      const combined = new Path2D();
      combined.addPath(projectedPath, original);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      try { ctx.clip(combined, geometry.rule); }
      catch { ctx.clip(combined); }
      ctx.setTransform(original);
      return true;
    }
    ctx.translate(geometry.bounds.x, geometry.bounds.y);
    try { ctx.clip(geometry.path, geometry.rule); }
    catch { ctx.translate(-geometry.bounds.x, -geometry.bounds.y); return false; }
    ctx.translate(-geometry.bounds.x, -geometry.bounds.y);
    return true;
  }
  const match = raw.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/i);
  const reference = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
  let id: string;
  try { id = decodeURIComponent(reference.slice(1)); }
  catch { id = reference.slice(1); }
  const clipPath = reference.startsWith('#')
    ? findSvgId(svgRoot, id)
    : resolveSvgCssReference(element, raw, 'clipPath');
  if (!clipPath || clipPath.tagName !== 'clipPath') return false;
  const applyEmptyClip = () => {
    ctx.beginPath(); ctx.rect(0, 0, 0, 0); ctx.clip();
    return true;
  };
  if (isSvgGeometryHidden(clipPath)) return applyEmptyClip();
  const shapes = clipPath.children.filter(child => !isSvgGeometryHidden(child));
  if (shapes.length === 0) return applyEmptyClip();
  if (typeof Path2D === 'undefined') return false;

  const objectBoundingBox = (clipPath.getAttribute('clipPathUnits') ?? 'userSpaceOnUse') === 'objectBoundingBox';
  const bounds = objectBoundingBox ? svgGeometryBounds(element) : null;
  if (objectBoundingBox && (!bounds || bounds.width <= 0 || bounds.height <= 0)) return false;
  const viewport = (() => {
    let node: Element | null = element;
    while (node && !(node.namespace === 'svg' && node.tagName === 'svg')) node = node.parentElement;
    return node;
  })();
  const viewBox = viewport?.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const userWidth = viewBox?.length === 4 && viewBox[2] > 0 ? viewBox[2] : num(viewport?.getAttribute('width'), 300);
  const userHeight = viewBox?.length === 4 && viewBox[3] > 0 ? viewBox[3] : num(viewport?.getAttribute('height'), 150);
  const coord = (element: Element, name: string, basis: number, fallback = 0): number => {
    const rawValue = element.getAttribute(name);
    if (rawValue === null) return fallback;
    const value = rawValue.trim();
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed)) return fallback;
    return value.endsWith('%') ? parsed * (objectBoundingBox ? 0.01 : basis / 100) : parsed;
  };
  const original = ctx.getTransform();
  const combined = new Path2D();
  const rules: string[] = [];
  let traced = false;
  if (objectBoundingBox && bounds) {
    ctx.translate(bounds.x, bounds.y);
    ctx.scale(bounds.width, bounds.height);
  }
  if (projection) {
    let clipProjection = projection;
    if (objectBoundingBox && bounds) {
      clipProjection = matrix4Multiply(clipProjection,
        matrix4Multiply(matrix4Translation(bounds.x, bounds.y, 0), matrix4Scale(bounds.width, bounds.height, 1)));
    }
    clipProjection = matrix4Multiply(clipProjection, svgElementTransformMatrix(clipPath));
    const projectedPath = (d: string, matrix: Matrix4, target: Path2D) => {
      if (!vectorEffectPathContext) vectorEffectPathContext = document.createElement('canvas').getContext('2d');
      const scratch = vectorEffectPathContext;
      if (!scratch) return false;
      return pathD(scratch, d, matrix, undefined, target) !== null;
    };
    const projectedVisit = (node: Element, matrix: Matrix4, useStack = new Set<string>()) => {
      if (isSvgGeometryHidden(node)) return;
      const nodeMatrix = matrix4Multiply(matrix, svgElementTransformMatrix(node));
      if (node.tagName === 'g') {
        for (const child of node.children) projectedVisit(child, nodeMatrix, useStack);
        return;
      }
      if (node.tagName === 'use') {
        const href = node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';
        let ref = '';
        if (href.startsWith('#')) {
          try { ref = decodeURIComponent(href.slice(1)); } catch { ref = href.slice(1); }
        }
        const source = ref && !useStack.has(ref) ? findSvgId(svgRoot, ref) : null;
        if (source) {
          const nextStack = new Set(useStack); nextStack.add(ref);
          projectedVisit(source, matrix4Multiply(nodeMatrix,
            matrix4Translation(num(node.getAttribute('x')), num(node.getAttribute('y')), 0)), nextStack);
        }
        return;
      }
      const path = new Path2D();
      const basisX = objectBoundingBox ? 1 : userWidth;
      const basisY = objectBoundingBox ? 1 : userHeight;
      let d = '';
      const point = (value: string, basis: number) => {
        const parsed = Number.parseFloat(value);
        if (!Number.isFinite(parsed)) return NaN;
        return value.trim().endsWith('%') ? parsed * (objectBoundingBox ? 0.01 : basis / 100) : parsed;
      };
      switch (node.tagName) {
        case 'rect': {
          const x = coord(node, 'x', userWidth), y = coord(node, 'y', userHeight);
          const width = coord(node, 'width', userWidth), height = coord(node, 'height', userHeight);
          if (width < 0 || height < 0) return;
          const rx = Math.min(width / 2, Math.max(0, coord(node, 'rx', userWidth, coord(node, 'ry', userHeight))));
          const ry = Math.min(height / 2, Math.max(0, coord(node, 'ry', userHeight, coord(node, 'rx', userWidth))));
          d = rx > 0 && ry > 0
            ? `M${x + rx} ${y}H${x + width - rx}Q${x + width} ${y} ${x + width} ${y + ry}V${y + height - ry}Q${x + width} ${y + height} ${x + width - rx} ${y + height}H${x + rx}Q${x} ${y + height} ${x} ${y + height - ry}V${y + ry}Q${x} ${y} ${x + rx} ${y}Z`
            : `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
          break;
        }
        case 'circle': case 'ellipse': {
          const cx = coord(node, 'cx', userWidth), cy = coord(node, 'cy', userHeight);
          const rx = node.tagName === 'circle' ? coord(node, 'r', Math.hypot(userWidth, userHeight) / Math.SQRT2) : coord(node, 'rx', userWidth);
          const ry = node.tagName === 'circle' ? rx : coord(node, 'ry', userHeight);
          if (rx < 0 || ry < 0) return;
          const segments = Math.max(32, Math.min(256, Math.ceil(Math.PI * Math.max(rx, ry) / 2)));
          d = Array.from({ length: segments }, (_, index) => {
            const angle = 2 * Math.PI * index / segments;
            return `${index ? 'L' : 'M'}${cx + Math.cos(angle) * rx} ${cy + Math.sin(angle) * ry}`;
          }).join('') + 'Z';
          break;
        }
        case 'polygon': case 'polyline': {
          const values = (node.getAttribute('points') ?? '').trim().split(/[\s,]+/).filter(Boolean);
          if (values.length < 4 || values.length % 2 !== 0) return;
          const points = values.map((value, index) => point(value, index % 2 ? basisY : basisX));
          if (points.some(value => !Number.isFinite(value))) return;
          d = `M${points[0]} ${points[1]}`;
          for (let index = 2; index < points.length; index += 2) d += `L${points[index]} ${points[index + 1]}`;
          d += 'Z';
          break;
        }
        case 'path': d = node.getAttribute('d') ?? ''; break;
        default: return;
      }
      if (projectedPath(d, nodeMatrix, path)) {
        // The projected coordinates are SVG user-space values. Convert them
        // through the active viewBox/device transform before clipping.
        combined.addPath(path, original);
        rules.push((getInheritedAttr(node, 'clip-rule') ?? getInheritedStyleAttr(node, 'clip-rule') ?? 'nonzero').toLowerCase());
        traced = true;
      }
    };
    for (const shape of shapes) projectedVisit(shape, clipProjection);
  } else {
  applyTransform(ctx, clipPath.getAttribute('transform'));
  const visit = (node: Element, useStack = new Set<string>()) => {
    if (isSvgGeometryHidden(node)) return;
    const before = ctx.getTransform();
    applySvgElementTransform(ctx, node);
    if (node.tagName === 'g') {
      for (const child of node.children) visit(child, useStack);
      ctx.setTransform(before);
      return;
    }
    if (node.tagName === 'use') {
      const href = node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';
      let ref = '';
      if (href.startsWith('#')) {
        try { ref = decodeURIComponent(href.slice(1)); }
        catch { ref = href.slice(1); }
      }
      const source = ref && !useStack.has(ref) ? findSvgId(svgRoot, ref) : null;
      if (source) {
        ctx.translate(num(node.getAttribute('x')), num(node.getAttribute('y')));
        const nextStack = new Set(useStack); nextStack.add(ref);
        visit(source, nextStack);
      }
      ctx.setTransform(before);
      return;
    }
    const path = new Path2D();
    let valid = true;
    switch (node.tagName) {
      case 'rect': {
        const x = coord(node, 'x', userWidth), y = coord(node, 'y', userHeight);
        const width = coord(node, 'width', userWidth), height = coord(node, 'height', userHeight);
        if (width < 0 || height < 0) { valid = false; break; }
        const rx = Math.min(width / 2, Math.max(0, coord(node, 'rx', userWidth, coord(node, 'ry', userHeight))));
        const ry = Math.min(height / 2, Math.max(0, coord(node, 'ry', userHeight, coord(node, 'rx', userWidth))));
        if (rx > 0 && ry > 0) {
          path.moveTo(x + rx, y); path.lineTo(x + width - rx, y); path.quadraticCurveTo(x + width, y, x + width, y + ry);
          path.lineTo(x + width, y + height - ry); path.quadraticCurveTo(x + width, y + height, x + width - rx, y + height);
          path.lineTo(x + rx, y + height); path.quadraticCurveTo(x, y + height, x, y + height - ry);
          path.lineTo(x, y + ry); path.quadraticCurveTo(x, y, x + rx, y); path.closePath();
        } else path.rect(x, y, width, height);
        break;
      }
      case 'circle': {
        const radius = coord(node, 'r', Math.hypot(userWidth, userHeight) / Math.SQRT2);
        if (radius < 0) valid = false;
        else path.arc(coord(node, 'cx', userWidth), coord(node, 'cy', userHeight), radius, 0, Math.PI * 2);
        break;
      }
      case 'ellipse': {
        const rx = coord(node, 'rx', userWidth), ry = coord(node, 'ry', userHeight);
        if (rx < 0 || ry < 0) valid = false;
        else path.ellipse(coord(node, 'cx', userWidth), coord(node, 'cy', userHeight), rx, ry, 0, 0, Math.PI * 2);
        break;
      }
      case 'polygon': case 'polyline': {
        const values = (node.getAttribute('points') ?? '').trim().split(/[\s,]+/).filter(Boolean);
        if (values.length < 4 || values.length % 2 !== 0) { valid = false; break; }
        for (let index = 0; index < values.length; index += 2) {
          const convert = (value: string, basis: number) => {
            const parsed = Number.parseFloat(value);
            return Number.isFinite(parsed) ? value.endsWith('%')
              ? parsed * (objectBoundingBox ? 0.01 : basis / 100) : parsed : NaN;
          };
          const x = convert(values[index], userWidth), y = convert(values[index + 1], userHeight);
          if (!Number.isFinite(x + y)) { valid = false; break; }
          if (index === 0) path.moveTo(x, y); else path.lineTo(x, y);
        }
        if (valid && node.tagName === 'polygon') path.closePath();
        break;
      }
      case 'path': {
        try { const parsed = new Path2D(node.getAttribute('d') ?? ''); combined.addPath(parsed, ctx.getTransform()); }
        catch { valid = false; }
        break;
      }
      default: valid = false;
    }
    if (valid) {
      if (node.tagName !== 'path') combined.addPath(path, ctx.getTransform());
      rules.push((getInheritedAttr(node, 'clip-rule') ?? getInheritedStyleAttr(node, 'clip-rule') ?? 'nonzero').toLowerCase());
      traced = true;
    }
    ctx.setTransform(before);
  };
  for (const shape of shapes) visit(shape);
  }
  ctx.setTransform(original);
  if (traced) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    try { ctx.clip(combined, rules.length && rules.every(rule => rule === 'evenodd') ? 'evenodd' : 'nonzero'); }
    catch { ctx.clip(combined); }
  }
  ctx.setTransform(original);
  return traced;
}

/** Resolve SVG percentages against the referencing element before rasterizing a clip. */
function resolveClipPathPercentages(element: Element, width: number, height: number, objectBoundingBox: boolean) {
  const diagonal = Math.sqrt((width * width + height * height) / 2);
  const basisFor = (name: string) => /^(?:y|cy|y1|y2|height|ry)$/.test(name) ? height
    : name === 'r' ? diagonal : width;
  const convert = (raw: string, basis: number) => {
    const match = raw.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/i);
    if (!match) return raw;
    const number = Number(match[1]);
    return String(number * (objectBoundingBox ? 0.01 : basis / 100));
  };
  for (const name of ['x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height']) {
    const raw = element.getAttribute(name);
    if (raw !== null && raw.includes('%')) element.setAttribute(name, convert(raw, basisFor(name)));
  }
  const points = element.getAttribute('points');
  if (points?.includes('%')) {
    let index = 0;
    element.setAttribute('points', points.replace(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?/gi, value => {
      const converted = convert(value, index % 2 === 0 ? width : height);
      index++;
      return converted;
    }));
  }
  for (const child of element.children) resolveClipPathPercentages(child, width, height, objectBoundingBox);
}

function collectGradients(el: Element): Map<string, SvgPaintServer> {
  const map = new Map<string, SvgPaintServer>();
  const definitions = new Map<string, Element>();
  const walk = (node: Element) => {
    if (node.tagName === 'linearGradient' || node.tagName === 'radialGradient') {
      const id = node.getAttribute('id');
      if (id) definitions.set(id, node);
    } else if (node.tagName === 'pattern') {
      const id = node.getAttribute('id');
      if (id) map.set(id, { type: 'pattern', element: node });
    }
    for (const c of node.children) {
      if (c.tagName === 'defs' || c.tagName === 'linearGradient' || c.tagName === 'radialGradient' || c.tagName === 'pattern') walk(c);
    }
  };
  walk(el);
  const resolving = new Set<string>();
  const resolve = (id: string): GradientDef | null => {
    const cached = map.get(id);
    if (cached?.type === 'linear' || cached?.type === 'radial') return cached;
    const node = definitions.get(id);
    if (!node || resolving.has(id)) return null;
    resolving.add(id);
    const href = node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';
    let parent: GradientDef | null = null;
    if (href.startsWith('#')) {
      let parentId = href.slice(1);
      try { parentId = decodeURIComponent(parentId); } catch { /* Keep partially escaped gradient IDs. */ }
      const parentNode = definitions.get(parentId);
      if (parentNode?.tagName === node.tagName) parent = resolve(parentId);
    }
    const attribute = (name: string, fallback: string) => {
      let current: Element | undefined = node;
      const seen = new Set<Element>();
      while (current && !seen.has(current)) {
        seen.add(current);
        const value = current.getAttribute(name);
        if (value !== null) return value;
        const reference = current.getAttribute('href') ?? current.getAttribute('xlink:href') ?? '';
        if (!reference.startsWith('#')) break;
        let referenceId = reference.slice(1);
        try { referenceId = decodeURIComponent(referenceId); } catch { /* Keep partially escaped IDs. */ }
        const next = definitions.get(referenceId);
        current = next?.tagName === node.tagName ? next : undefined;
      }
      return fallback;
    };
    const stopNodes = node.children.filter(child => child.tagName === 'stop');
    const stops = stopNodes.length ? stopNodes.map(child => {
      const offsetRaw = child.getAttribute('offset') ?? '0';
      const offset = offsetRaw.endsWith('%') ? parseFloat(offsetRaw) / 100 : parseFloat(offsetRaw) || 0;
      let color = getOwnSvgProperty(child, 'stop-color') ?? child.getAttribute('stop-color') ?? '#000';
      if (color.trim().toLowerCase() === 'currentcolor') color = getInheritedAttr(child, 'color') ?? '#000';
      const stopOpacity = svgAlpha(getOwnSvgProperty(child, 'stop-opacity') ?? child.getAttribute('stop-opacity'));
      const parsedColor = parseColor(color);
      if (parsedColor && stopOpacity < 1) color = colorToCss({ ...parsedColor, a: parsedColor.a * stopOpacity });
      return { offset, color };
    }) : parent?.stops ?? [];
    const type = node.tagName === 'linearGradient' ? 'linear' : 'radial';
    const cx = parseCoord(attribute('cx', '50%'));
    const cy = parseCoord(attribute('cy', '50%'));
    const result: GradientDef = {
      type,
      x1: parseCoord(attribute('x1', '0%')),
      y1: parseCoord(attribute('y1', '0%')),
      x2: parseCoord(attribute('x2', '100%')),
      y2: parseCoord(attribute('y2', '0%')),
      cx, cy,
      r: parseCoord(attribute('r', '50%')),
      fx: parseCoord(attribute('fx', cx.raw)),
      fy: parseCoord(attribute('fy', cy.raw)),
      fr: parseCoord(attribute('fr', '0%')),
      stops,
      units: attribute('gradientUnits', 'objectBoundingBox') === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox',
      transform: svgAttributeTransformMatrix(attribute('gradientTransform', '')),
      spreadMethod: attribute('spreadMethod', 'pad').toLowerCase() === 'repeat' ? 'repeat'
        : attribute('spreadMethod', 'pad').toLowerCase() === 'reflect' ? 'reflect' : 'pad',
    };
    resolving.delete(id);
    map.set(id, result);
    return result;
  };
  for (const id of definitions.keys()) resolve(id);
  return map;
}

function parseCoord(v: string): SvgGradientCoordinate {
  const raw = v.trim();
  const percentage = raw.endsWith('%');
  const n = parseFloat(raw);
  const value = Number.isFinite(n) ? percentage ? n / 100 : n : 0;
  return { value, raw, percentage };
}

function patternLength(raw: string, basis: number, objectUnits: boolean, target: Element, axis: 'x' | 'y'): number | null {
  const value = raw.trim();
  if (value.endsWith('%')) {
    const number = Number.parseFloat(value);
    return Number.isFinite(number) ? number * (objectUnits ? 0.01 : basis / 100) : null;
  }
  if (objectUnits) {
    const number = Number.parseFloat(value);
    return Number.isFinite(number) ? number : null;
  }
  const node = parseLengthValue(value);
  if (!node) return null;
  const style = target._computedStyle;
  const context = {
    fontSize: style?.fontSizePx ?? 16,
    rootFontSize: style?.rootFontSizeRef ?? 16,
    viewportW: style?.viewportRef?.width ?? 1280,
    viewportH: style?.viewportRef?.height ?? 800,
    containerW: basis,
    containerH: basis,
  };
  return resolveLength(node, context, axis);
}

function patternPaint(
  ctx: CanvasRenderingContext2D, pattern: PatternDef, servers: Map<string, SvgPaintServer>,
  bbox: { x: number; y: number; w: number; h: number }, target: Element, svgRoot: Element, useStack: Set<string>,
  projection?: Matrix4,
): CanvasPattern | null {
  const chain: Element[] = [];
  const seen = new Set<Element>();
  let current: Element | null = pattern.element;
  let patternRoot: Element | null = current;
  while (patternRoot?.parentElement?.namespace === 'svg') patternRoot = patternRoot.parentElement;
  if (patternRoot?.tagName !== 'svg') patternRoot = svgRoot;
  while (current && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    const href = current.getAttribute('href') ?? current.getAttribute('xlink:href') ?? '';
    if (!href.startsWith('#')) break;
    let id = href.slice(1);
    try { id = decodeURIComponent(id); } catch { /* Keep a partially escaped SVG fragment. */ }
    const parent = findSvgId(patternRoot, id) ?? findSvgId(svgRoot, id);
    current = parent?.tagName === 'pattern' ? parent : null;
  }
  const inheritedAttribute = (name: string): string | null => {
    for (const definition of chain) {
      const value = definition.getAttribute(name);
      if (value !== null) return value;
    }
    return null;
  };
  const contentElement = chain.find(definition => definition.childNodes.some(child => child.nodeType === ELEMENT_NODE)) ?? chain[chain.length - 1];
  if (!contentElement) return null;
  const element = chain[0];
  const objectUnits = (inheritedAttribute('patternUnits') ?? 'objectBoundingBox') !== 'userSpaceOnUse';
  if (objectUnits && (!(bbox.w > 0) || !(bbox.h > 0))) return null;
  const [viewportWidth, viewportHeight] = svgUserSpaceSize(target);
  const basisX = objectUnits ? bbox.w : viewportWidth;
  const basisY = objectUnits ? bbox.h : viewportHeight;
  const x = patternLength(inheritedAttribute('x') ?? '0', basisX, objectUnits, target, 'x');
  const y = patternLength(inheritedAttribute('y') ?? '0', basisY, objectUnits, target, 'y');
  const rawWidth = patternLength(inheritedAttribute('width') ?? '0', basisX, objectUnits, target, 'x');
  const rawHeight = patternLength(inheritedAttribute('height') ?? '0', basisY, objectUnits, target, 'y');
  if (x === null || y === null || rawWidth === null || rawHeight === null || rawWidth <= 0 || rawHeight <= 0) return null;
  const tileWidth = objectUnits ? rawWidth * bbox.w : rawWidth;
  const tileHeight = objectUnits ? rawHeight * bbox.h : rawHeight;
  if (!(tileWidth > 0 && tileHeight > 0) || tileWidth * tileHeight > 4_000_000) return null;
  const originX = objectUnits ? bbox.x + x * bbox.w : x;
  const originY = objectUnits ? bbox.y + y * bbox.h : y;
  const dpr = Math.max(1, svgCanvasPixelRatio(ctx));
  const width = Math.max(1, Math.ceil(tileWidth * dpr)), height = Math.max(1, Math.ceil(tileHeight * dpr));
  if (width * height > 4_000_000) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const tile = canvas.getContext('2d');
  if (!tile) return null;
  tile.clearRect(0, 0, tileWidth, tileHeight);
  const viewBox = (inheritedAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    const viewBoxElement = element.cloneNode(false) as Element;
    const preserveAspectRatio = inheritedAttribute('preserveAspectRatio');
    if (preserveAspectRatio !== null) viewBoxElement.setAttribute('preserveAspectRatio', preserveAspectRatio);
    viewBoxElement.setAttribute('viewBox', viewBox.join(' '));
    const mapping = svgViewBoxMapping(viewBoxElement, tileWidth, tileHeight);
    tile.setTransform(dpr, 0, 0, dpr, 0, 0);
    tile.translate(mapping.offsetX, mapping.offsetY);
    tile.scale(mapping.scaleX, mapping.scaleY);
    tile.translate(-viewBox[0], -viewBox[1]);
  } else if ((inheritedAttribute('patternContentUnits') ?? 'userSpaceOnUse') === 'objectBoundingBox') {
    tile.setTransform(dpr * bbox.w, 0, 0, dpr * bbox.h,
      dpr * (bbox.x - originX), dpr * (bbox.y - originY));
  } else {
    tile.setTransform(dpr, 0, 0, dpr, -dpr * originX, -dpr * originY);
  }
  (canvas as HTMLCanvasElement & { __svgPixelRatio?: number }).__svgPixelRatio = dpr;
  const patternKey = `pattern:${element.id || element.uid}`;
  if (useStack.has(patternKey)) return null;
  const nextStack = new Set(useStack); nextStack.add(patternKey);
  const patternServers = patternRoot === svgRoot ? servers : new Map([...collectGradients(patternRoot), ...servers]);
  renderChildren(contentElement, tile, patternServers, 1, patternRoot, nextStack);
  const result = ctx.createPattern(canvas, 'repeat');
  if (!result) return null;
  const transform = svgAttributeTransformMatrix(inheritedAttribute('patternTransform') ?? '');
  result.setTransform({
    a: transform[0] / dpr, b: transform[1] / dpr,
    c: transform[4] / dpr, d: transform[5] / dpr,
    e: originX + transform[12], f: originY + transform[13],
  });
  if (projection) {
    const depth = svgProjectedPatternDepth++;
    try {
      let sourceCanvas = svgProjectedPatternCanvases[depth];
      if (!sourceCanvas) svgProjectedPatternCanvases[depth] = sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = ctx.canvas.width;
      sourceCanvas.height = ctx.canvas.height;
      if (sourceCanvas.width <= 0 || sourceCanvas.height <= 0 || sourceCanvas.width * sourceCanvas.height > 32_000_000) return null;
      const source = sourceCanvas.getContext('2d');
      if (!source) return null;
      source.setTransform(1, 0, 0, 1, 0, 0);
      source.globalAlpha = 1;
      source.globalCompositeOperation = 'source-over';
      source.filter = 'none';
      source.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
      source.setTransform(ctx.getTransform());
      source.fillStyle = result;
      source.fillRect(bbox.x, bbox.y, bbox.w, bbox.h);
      if (!projectSvgMaskBitmap(source, ctx, projection, target)) return null;
      const projected = ctx.createPattern(sourceCanvas, 'no-repeat');
      if (!projected) return null;
      const base = ctx.getTransform();
      const determinant = base.a * base.d - base.b * base.c;
      if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-10) return null;
      projected.setTransform({
        a: base.d / determinant, b: -base.b / determinant,
        c: -base.c / determinant, d: base.a / determinant,
        e: (base.c * base.f - base.d * base.e) / determinant,
        f: (base.b * base.e - base.a * base.f) / determinant,
      });
      return projected;
    } finally {
      svgProjectedPatternDepth = depth;
    }
  }
  return result;
}

/** Rasterizes an objectBoundingBox radial gradient before mapping it into the target box. */
function objectBoundingRadialGradientPaint(
  ctx: CanvasRenderingContext2D, gradient: GradientDef, bbox: { x: number; y: number; w: number; h: number },
): CanvasPattern | null {
  if (!(bbox.w > 0 && bbox.h > 0)) return null;
  const matrix = gradient.transform;
  const determinant = matrix[0] * matrix[5] - matrix[4] * matrix[1];
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-10) return null;
  const inversePoint = (x: number, y: number): [number, number] => {
    const px = x - matrix[12], py = y - matrix[13];
    return [(matrix[5] * px - matrix[4] * py) / determinant,
      (-matrix[1] * px + matrix[0] * py) / determinant];
  };
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => inversePoint(x, y));
  const qx = corners.map(point => point[0]), qy = corners.map(point => point[1]);
  const minX = Math.min(...qx), maxX = Math.max(...qx), minY = Math.min(...qy), maxY = Math.max(...qy);
  const rangeX = maxX - minX, rangeY = maxY - minY;
  if (!(rangeX > 0 && rangeY > 0) || !Number.isFinite(rangeX + rangeY)) return null;
  let resolution = Math.max(bbox.w, bbox.h) * Math.max(1, svgCanvasPixelRatio(ctx));
  resolution = Math.min(resolution, Math.sqrt(4_000_000 / (rangeX * rangeY)));
  const width = Math.max(1, Math.ceil(rangeX * resolution));
  const height = Math.max(1, Math.ceil(rangeY * resolution));
  if (width * height > 4_000_000) return null;
  const key = `${width}x${height}`;
  let tiles = svgRadialGradientTiles.get(gradient);
  let canvas = tiles?.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const tile = canvas.getContext('2d');
    if (!tile) return null;
    const xScale = width / rangeX, yScale = height / rangeY;
    if (gradient.spreadMethod === 'pad') {
      const radial = tile.createRadialGradient(
        (gradient.fx.value - minX) * xScale, (gradient.fy.value - minY) * yScale, gradient.fr.value * Math.sqrt(xScale * yScale),
        (gradient.cx.value - minX) * xScale, (gradient.cy.value - minY) * yScale, gradient.r.value * Math.sqrt(xScale * yScale),
      );
      try {
        for (const stop of gradient.stops) radial.addColorStop(Math.max(0, Math.min(1, stop.offset)), stop.color);
      } catch { return null; }
      tile.fillStyle = radial;
      tile.fillRect(0, 0, width, height);
    } else {
      const stops = gradient.stops.map(stop => ({
        offset: Math.max(0, Math.min(1, stop.offset)), color: parseColor(stop.color),
      })).filter((stop): stop is { offset: number; color: NonNullable<typeof stop.color> } => !!stop.color);
      if (!stops.length) return null;
      let previous = 0;
      for (const stop of stops) { stop.offset = Math.max(previous, stop.offset); previous = stop.offset; }
      const pixels = tile.createImageData(width, height);
      const dx = gradient.cx.value - gradient.fx.value, dy = gradient.cy.value - gradient.fy.value;
      const dr = gradient.r.value - gradient.fr.value;
      const qa = dx * dx + dy * dy - dr * dr;
      const spread = (value: number) => {
        if (gradient.spreadMethod === 'repeat') return value - Math.floor(value);
        const phase = ((value % 2) + 2) % 2;
        return phase <= 1 ? phase : 2 - phase;
      };
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const px = minX + (x + 0.5) / xScale - gradient.fx.value;
        const py = minY + (y + 0.5) / yScale - gradient.fy.value;
        const qb = -2 * (px * dx + py * dy + gradient.fr.value * dr);
        const qc = px * px + py * py - gradient.fr.value * gradient.fr.value;
        let parameter: number;
        if (Math.abs(qa) < 1e-12) parameter = Math.abs(qb) > 1e-12 ? -qc / qb : 0;
        else {
          const discriminant = qb * qb - 4 * qa * qc;
          if (discriminant < 0) parameter = 1;
          else {
            const root = Math.sqrt(discriminant);
            parameter = Math.max((-qb - root) / (2 * qa), (-qb + root) / (2 * qa));
          }
        }
        const t = spread(Number.isFinite(parameter) ? parameter : 1);
        let lower = stops[0], upper = stops[stops.length - 1];
        for (let index = 1; index < stops.length; index++) {
          if (t <= stops[index].offset) { upper = stops[index]; lower = stops[index - 1]; break; }
        }
        const interval = upper.offset - lower.offset;
        const amount = interval > 0 ? Math.max(0, Math.min(1, (t - lower.offset) / interval)) : 1;
        const alphaA = lower.color.a, alphaB = upper.color.a;
        const alpha = alphaA + (alphaB - alphaA) * amount;
        const mix = (a: number, b: number) => alpha > 0
          ? (a * alphaA * (1 - amount) + b * alphaB * amount) / alpha : 0;
        const offset = (y * width + x) * 4;
        pixels.data[offset] = Math.round(mix(lower.color.r, upper.color.r));
        pixels.data[offset + 1] = Math.round(mix(lower.color.g, upper.color.g));
        pixels.data[offset + 2] = Math.round(mix(lower.color.b, upper.color.b));
        pixels.data[offset + 3] = Math.round(alpha * 255);
      }
      tile.putImageData(pixels, 0, 0);
    }
    if (!tiles) svgRadialGradientTiles.set(gradient, tiles = new Map());
    if (tiles.size >= 2) tiles.delete(tiles.keys().next().value!);
    tiles.set(key, canvas);
  }
  const pattern = ctx.createPattern(canvas, 'no-repeat');
  if (!pattern) return null;
  const pixelToGradientX = rangeX / width, pixelToGradientY = rangeY / height;
  pattern.setTransform({
    a: bbox.w * matrix[0] * pixelToGradientX,
    b: bbox.h * matrix[1] * pixelToGradientX,
    c: bbox.w * matrix[4] * pixelToGradientY,
    d: bbox.h * matrix[5] * pixelToGradientY,
    e: bbox.x + bbox.w * (matrix[0] * minX + matrix[4] * minY + matrix[12]),
    f: bbox.y + bbox.h * (matrix[1] * minX + matrix[5] * minY + matrix[13]),
  });
  return pattern;
}

function radialGradientParameter(
  x: number, y: number, gradient: GradientDef,
  coordinates = { fx: gradient.fx.value, fy: gradient.fy.value, fr: gradient.fr.value,
    cx: gradient.cx.value, cy: gradient.cy.value, r: gradient.r.value },
): number {
  const dx = coordinates.cx - coordinates.fx, dy = coordinates.cy - coordinates.fy;
  const dr = coordinates.r - coordinates.fr;
  const qx = x - coordinates.fx, qy = y - coordinates.fy;
  const a = dx * dx + dy * dy - dr * dr;
  const b = -2 * (qx * dx + qy * dy + coordinates.fr * dr);
  const c = qx * qx + qy * qy - coordinates.fr * coordinates.fr;
  if (Math.abs(a) < 1e-12) return Math.abs(b) > 1e-12 ? -c / b : 0;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return 1;
  const root = Math.sqrt(discriminant);
  return Math.max((-b - root) / (2 * a), (-b + root) / (2 * a));
}

function sampleSvgGradientStops(
  parameter: number, gradient: GradientDef,
  stops: Array<{ offset: number; color: NonNullable<ReturnType<typeof parseColor>> }>,
): [number, number, number, number] {
  let value = parameter;
  if (gradient.spreadMethod === 'repeat') value -= Math.floor(value);
  else if (gradient.spreadMethod === 'reflect') {
    const phase = ((value % 2) + 2) % 2;
    value = phase <= 1 ? phase : 2 - phase;
  }
  if (value <= stops[0].offset) {
    const color = stops[0].color;
    return [color.r, color.g, color.b, color.a * 255];
  }
  let upperIndex = 1;
  while (upperIndex < stops.length && value > stops[upperIndex].offset) upperIndex++;
  if (upperIndex >= stops.length) {
    const color = stops[stops.length - 1].color;
    return [color.r, color.g, color.b, color.a * 255];
  }
  const lower = stops[upperIndex - 1], upper = stops[upperIndex];
  const span = upper.offset - lower.offset;
  const amount = span > 0 ? Math.max(0, Math.min(1, (value - lower.offset) / span)) : 1;
  const alpha = lower.color.a + (upper.color.a - lower.color.a) * amount;
  const blend = (a: number, b: number) => alpha > 0
    ? (a * lower.color.a * (1 - amount) + b * upper.color.a * amount) / alpha : 0;
  return [blend(lower.color.r, upper.color.r), blend(lower.color.g, upper.color.g),
    blend(lower.color.b, upper.color.b), alpha * 255];
}

/** Paints gradients in projected SVG coordinates by sampling their source plane. */
function projectedSvgGradientPaint(
  ctx: CanvasRenderingContext2D, gradient: GradientDef,
  projectedBox: { x: number; y: number; w: number; h: number },
  sourceBox: { x: number; y: number; w: number; h: number },
  target: Element, projection: Matrix4,
): CanvasPattern | null {
  if (!(projectedBox.w > 0 && projectedBox.h > 0 && sourceBox.w > 0 && sourceBox.h > 0)) return null;
  // Invert the 3x3 homography acting on the SVG z=0 plane.
  const a = projection[0], b = projection[4], c = projection[12];
  const d = projection[1], e = projection[5], f = projection[13];
  const g = projection[3], h = projection[7], i = projection[15];
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
  const D = f * g - d * i, E = a * i - c * g, F = c * d - a * f;
  const G = d * h - e * g, H = b * g - a * h, I = a * e - b * d;
  const determinant = a * A + b * D + c * G;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-10) return null;
  const sourcePoint = (x: number, y: number): [number, number] | null => {
    const px = (A * x + B * y + C) / determinant;
    const py = (D * x + E * y + F) / determinant;
    const pw = (G * x + H * y + I) / determinant;
    if (!Number.isFinite(px + py + pw) || pw <= 1e-8) return null;
    return [px / pw, py / pw];
  };
  const transform = gradient.transform;
  const transformDeterminant = transform[0] * transform[5] - transform[4] * transform[1];
  if (!Number.isFinite(transformDeterminant) || Math.abs(transformDeterminant) < 1e-10) return null;
  const gradientPoint = (x: number, y: number): [number, number] => {
    const px = x - transform[12], py = y - transform[13];
    return [(transform[5] * px - transform[4] * py) / transformDeterminant,
      (-transform[1] * px + transform[0] * py) / transformDeterminant];
  };
  const units = gradient.units;
  const coordinates = {
    x1: svgGradientCoordinateValue(gradient.x1, 'x', target, units),
    y1: svgGradientCoordinateValue(gradient.y1, 'y', target, units),
    x2: svgGradientCoordinateValue(gradient.x2, 'x', target, units),
    y2: svgGradientCoordinateValue(gradient.y2, 'y', target, units),
    fx: svgGradientCoordinateValue(gradient.fx, 'x', target, units),
    fy: svgGradientCoordinateValue(gradient.fy, 'y', target, units),
    fr: svgGradientCoordinateValue(gradient.fr, 'r', target, units),
    cx: svgGradientCoordinateValue(gradient.cx, 'x', target, units),
    cy: svgGradientCoordinateValue(gradient.cy, 'y', target, units),
    r: svgGradientCoordinateValue(gradient.r, 'r', target, units),
  };
  const stops = gradient.stops.map(stop => ({
    offset: Math.max(0, Math.min(1, stop.offset)), color: parseColor(stop.color),
  })).filter((stop): stop is { offset: number; color: NonNullable<ReturnType<typeof parseColor>> } => !!stop.color);
  if (!stops.length) return null;
  let previous = 0;
  for (const stop of stops) { stop.offset = Math.max(previous, stop.offset); previous = stop.offset; }

  const current = ctx.getTransform();
  const resolution = Math.max(1, Math.hypot(current.a, current.b), Math.hypot(current.c, current.d));
  let width = Math.max(1, Math.ceil(projectedBox.w * resolution));
  let height = Math.max(1, Math.ceil(projectedBox.h * resolution));
  if (width * height > 4_000_000) {
    const shrink = Math.sqrt(4_000_000 / (width * height));
    width = Math.max(1, Math.floor(width * shrink));
    height = Math.max(1, Math.floor(height * shrink));
  }
  const key = `projected:${target.uid}:${width}x${height}:${projectedBox.x},${projectedBox.y},${projectedBox.w},${projectedBox.h}:` +
    `${sourceBox.x},${sourceBox.y},${sourceBox.w},${sourceBox.h}:${projection.join(',')}:${Object.values(coordinates).join(',')}`;
  let tiles = svgRadialGradientTiles.get(gradient);
  let canvas = tiles?.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const tile = canvas.getContext('2d');
    if (!tile) return null;
    const pixels = tile.createImageData(width, height);
    const objectUnits = units === 'objectBoundingBox';
    const linearDx = coordinates.x2 - coordinates.x1, linearDy = coordinates.y2 - coordinates.y1;
    const linearLength = linearDx * linearDx + linearDy * linearDy;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const projectedX = projectedBox.x + (x + 0.5) * projectedBox.w / width;
      const projectedY = projectedBox.y + (y + 0.5) * projectedBox.h / height;
      const point = sourcePoint(projectedX, projectedY);
      if (!point) continue;
      const unitX = objectUnits ? (point[0] - sourceBox.x) / sourceBox.w : point[0];
      const unitY = objectUnits ? (point[1] - sourceBox.y) / sourceBox.h : point[1];
      const [gx, gy] = gradientPoint(unitX, unitY);
      const parameter = gradient.type === 'linear'
        ? linearLength > 1e-12
          ? ((gx - coordinates.x1) * linearDx + (gy - coordinates.y1) * linearDy) / linearLength : 0
        : radialGradientParameter(gx, gy, gradient, coordinates);
      const rgba = sampleSvgGradientStops(parameter, gradient, stops);
      const offset = (y * width + x) * 4;
      pixels.data[offset] = Math.max(0, Math.min(255, Math.round(rgba[0])));
      pixels.data[offset + 1] = Math.max(0, Math.min(255, Math.round(rgba[1])));
      pixels.data[offset + 2] = Math.max(0, Math.min(255, Math.round(rgba[2])));
      pixels.data[offset + 3] = Math.max(0, Math.min(255, Math.round(rgba[3])));
    }
    tile.putImageData(pixels, 0, 0);
    if (!tiles) svgRadialGradientTiles.set(gradient, tiles = new Map());
    if (tiles.size >= 2) tiles.delete(tiles.keys().next().value!);
    tiles.set(key, canvas);
  }
  const pattern = ctx.createPattern(canvas, 'no-repeat');
  if (!pattern) return null;
  pattern.setTransform({ a: projectedBox.w / width, d: projectedBox.h / height,
    e: projectedBox.x, f: projectedBox.y });
  return pattern;
}

function svgRadialGradientRasterPaint(
  ctx: CanvasRenderingContext2D, gradient: GradientDef, bbox: { x: number; y: number; w: number; h: number }, target: Element,
): CanvasPattern | null {
  const objectBoundingBox = gradient.units === 'objectBoundingBox';
  const matrix = gradient.transform;
  const determinant = matrix[0] * matrix[5] - matrix[4] * matrix[1];
  if (!(bbox.w > 0 && bbox.h > 0) || Math.abs(determinant) < 1e-10) return null;
  let resolution = Math.max(1, svgCanvasPixelRatio(ctx));
  if (bbox.w * bbox.h * resolution * resolution > 4_000_000) {
    resolution = Math.sqrt(4_000_000 / (bbox.w * bbox.h));
  }
  const width = Math.max(1, Math.ceil(bbox.w * resolution));
  const height = Math.max(1, Math.ceil(bbox.h * resolution));
  if (width * height > 4_000_000) return null;
  const origin = objectBoundingBox ? '' : `:${bbox.x}:${bbox.y}`;
  const key = `radial-spread:${width}x${height}:${bbox.w}x${bbox.h}${origin}`;
  let tiles = svgRadialGradientTiles.get(gradient);
  let canvas = tiles?.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const tile = canvas.getContext('2d');
    if (!tile) return null;
    const stops = gradient.stops.map(stop => ({
      offset: Math.max(0, Math.min(1, stop.offset)), color: parseColor(stop.color),
    })).filter((stop): stop is { offset: number; color: NonNullable<ReturnType<typeof parseColor>> } => !!stop.color);
    if (!stops.length) return null;
    let previous = 0;
    for (const stop of stops) { stop.offset = Math.max(previous, stop.offset); previous = stop.offset; }
    const pixels = tile.createImageData(width, height);
    const coordinates = {
      fx: svgGradientCoordinateValue(gradient.fx, 'x', target, gradient.units),
      fy: svgGradientCoordinateValue(gradient.fy, 'y', target, gradient.units),
      fr: svgGradientCoordinateValue(gradient.fr, 'r', target, gradient.units),
      cx: svgGradientCoordinateValue(gradient.cx, 'x', target, gradient.units),
      cy: svgGradientCoordinateValue(gradient.cy, 'y', target, gradient.units),
      r: svgGradientCoordinateValue(gradient.r, 'r', target, gradient.units),
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const px = objectBoundingBox ? (x + 0.5) / width : bbox.x + (x + 0.5) * bbox.w / width;
      const py = objectBoundingBox ? (y + 0.5) / height : bbox.y + (y + 0.5) * bbox.h / height;
      const gx = matrix[5] * (px - matrix[12]) - matrix[4] * (py - matrix[13]);
      const gy = -matrix[1] * (px - matrix[12]) + matrix[0] * (py - matrix[13]);
      const parameter = radialGradientParameter(gx / determinant, gy / determinant, gradient, coordinates);
      const rgba = sampleSvgGradientStops(parameter, gradient, stops);
      const index = (y * width + x) * 4;
      pixels.data[index] = Math.max(0, Math.min(255, Math.round(rgba[0])));
      pixels.data[index + 1] = Math.max(0, Math.min(255, Math.round(rgba[1])));
      pixels.data[index + 2] = Math.max(0, Math.min(255, Math.round(rgba[2])));
      pixels.data[index + 3] = Math.max(0, Math.min(255, Math.round(rgba[3])));
    }
    tile.putImageData(pixels, 0, 0);
    if (!tiles) svgRadialGradientTiles.set(gradient, tiles = new Map());
    if (tiles.size >= 2) tiles.delete(tiles.keys().next().value!);
    tiles.set(key, canvas);
  }
  const pattern = ctx.createPattern(canvas, 'no-repeat');
  if (!pattern) return null;
  pattern.setTransform({ a: bbox.w / width, d: bbox.h / height, e: bbox.x, f: bbox.y });
  return pattern;
}

function svgGradientCoordinateValue(
  coordinate: SvgGradientCoordinate, axis: 'x' | 'y' | 'r', target: Element,
  units: GradientDef['units'],
): number {
  if (units === 'objectBoundingBox') return coordinate.value;
  const [viewportWidth, viewportHeight] = svgUserSpaceSize(target);
  if (coordinate.percentage) {
    const basis = axis === 'x' ? viewportWidth : axis === 'y' ? viewportHeight
      : Math.sqrt((viewportWidth * viewportWidth + viewportHeight * viewportHeight) / 2);
    return coordinate.value * basis;
  }
  const raw = coordinate.raw;
  const number = raw.match(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i);
  if (number) return coordinate.value;
  const length = parseLengthValue(raw);
  if (!length) return coordinate.value;
  const style = target._computedStyle;
  const context = {
    fontSize: style?.fontSizePx ?? 16,
    rootFontSize: style?.rootFontSizeRef ?? 16,
    viewportW: style?.viewportRef?.width ?? viewportWidth,
    viewportH: style?.viewportRef?.height ?? viewportHeight,
    queryContainerW: style?.queryContainerSizes?.width,
    queryContainerH: style?.queryContainerSizes?.height,
    queryContainerI: style?.queryContainerSizes?.inline,
    queryContainerB: style?.queryContainerSizes?.block,
    containerW: viewportWidth,
    containerH: viewportHeight,
  };
  return resolveLength(length, context, axis === 'y' ? 'y' : 'x') ?? coordinate.value;
}

function addSvgGradientStops(gradient: CanvasGradient, definition: GradientDef, start = 0, end = 1): void {
  const stops = definition.stops.map(stop => ({
    offset: Math.max(0, Math.min(1, stop.offset)), color: stop.color,
  })).reduce<Array<{ offset: number; color: string }>>((result, stop) => {
    stop.offset = Math.max(result[result.length - 1]?.offset ?? 0, stop.offset);
    result.push(stop);
    return result;
  }, []);
  if (!stops.length) return;
  if (definition.spreadMethod === 'pad' || !(end > start)) {
    for (const stop of stops) gradient.addColorStop(stop.offset, stop.color);
    return;
  }
  const first = stops[0], last = stops[stops.length - 1];
  const firstCycle = Math.floor(start), lastCycle = Math.ceil(end);
  const cycles = Math.max(1, lastCycle - firstCycle);
  if (cycles > 256 || cycles * stops.length > 8192) {
    const parsed = stops.map(stop => parseColor(stop.color)).filter((color): color is NonNullable<ReturnType<typeof parseColor>> => !!color);
    const average = parsed.length ? colorToCss({
      r: parsed.reduce((sum, color) => sum + color.r, 0) / parsed.length,
      g: parsed.reduce((sum, color) => sum + color.g, 0) / parsed.length,
      b: parsed.reduce((sum, color) => sum + color.b, 0) / parsed.length,
      a: parsed.reduce((sum, color) => sum + color.a, 0) / parsed.length,
    }) : last.color;
    gradient.addColorStop(0, average);
    gradient.addColorStop(1, average);
    return;
  }
  const events: Array<{ position: number; color: string; order: number }> = [];
  let order = 0;
  for (let cycle = firstCycle; cycle < lastCycle; cycle++) {
    const reversed = definition.spreadMethod === 'reflect' && Math.abs(cycle % 2) === 1;
    events.push({ position: cycle, color: reversed ? last.color : first.color, order: order++ });
    for (const stop of stops) events.push({
      position: cycle + (reversed ? 1 - stop.offset : stop.offset), color: stop.color, order: order++,
    });
    events.push({ position: cycle + 1, color: reversed ? first.color : last.color, order: order++ });
  }
  events.sort((a, b) => a.position - b.position || a.order - b.order);
  const span = lastCycle - firstCycle;
  for (const event of events) {
    if (event.position < firstCycle || event.position > lastCycle) continue;
    gradient.addColorStop(Math.max(0, Math.min(1, (event.position - firstCycle) / span)), event.color);
  }
}

function applyPaint(
  ctx: CanvasRenderingContext2D, paint: string | null, gradients: Map<string, SvgPaintServer>,
  bbox: { x: number; y: number; w: number; h: number } | null, defaultPaint: string,
  svgRoot: Element, useStack: Set<string>, target: Element, projectedMatrix?: Matrix4 | null,
): string | CanvasGradient | CanvasPattern {
  if (paint === null) return defaultPaint;
  paint = paint.trim();
  if (paint === 'none') return 'rgba(0,0,0,0)';
  const urlMatch = paint.match(/url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^)]*)\s*\)/i);
  if (urlMatch) {
    const fallbackPaint = paint.slice(urlMatch.index! + urlMatch[0].length).trim() || defaultPaint;
    const fragment = urlMatch[0].match(/#([^)'"\s]+)/)?.[1];
    let id = fragment ?? '';
    try { id = decodeURIComponent(id); } catch { /* Keep partially escaped IDs. */ }
    let paintServer = gradients.get(id);
    if (!paintServer && fragment) {
      const externalPattern = resolveSvgCssReference(target, urlMatch[0], 'pattern', undefined, undefined, ['fill', 'stroke']);
      if (externalPattern) paintServer = { type: 'pattern', element: externalPattern };
    }
    if (paintServer?.type === 'pattern' && bbox) return patternPaint(ctx, paintServer, gradients, bbox, target, svgRoot, useStack, projectedMatrix ?? undefined) ?? fallbackPaint;
    if (paintServer && paintServer.type !== 'pattern' && bbox) {
      const grad = paintServer;
      if (projectedMatrix) {
        const source = svgGeometryBounds(target);
        const sourceBox = source ? { x: source.x, y: source.y, w: source.width, h: source.height } : bbox;
        return projectedSvgGradientPaint(ctx, grad, bbox, sourceBox, target, projectedMatrix) ?? fallbackPaint;
      }
      const objectBoundingBox = grad.units === 'objectBoundingBox';
      const gradientPoint = (x: number, y: number): [number, number] => {
        const transformedX = grad.transform[0] * x + grad.transform[4] * y + grad.transform[12];
        const transformedY = grad.transform[1] * x + grad.transform[5] * y + grad.transform[13];
        const userX = objectBoundingBox ? bbox.x + transformedX * bbox.w : transformedX;
        const userY = objectBoundingBox ? bbox.y + transformedY * bbox.h : transformedY;
        return [userX, userY];
      };
      try {
        let gradient: CanvasGradient;
        if (grad.type === 'radial' && objectBoundingBox) {
          return (grad.spreadMethod === 'pad'
            ? objectBoundingRadialGradientPaint(ctx, grad, bbox)
            : svgRadialGradientRasterPaint(ctx, grad, bbox, target)) ?? fallbackPaint;
        }
        if (grad.type === 'radial' && (grad.spreadMethod !== 'pad' ||
            Math.abs(Math.hypot(grad.transform[0], grad.transform[1]) - Math.hypot(grad.transform[4], grad.transform[5])) > 1e-8 ||
            Math.abs(grad.transform[0] * grad.transform[4] + grad.transform[1] * grad.transform[5]) > 1e-8)) {
          return svgRadialGradientRasterPaint(ctx, grad, bbox, target) ?? fallbackPaint;
        }
        if (grad.type === 'linear') {
          const x1Value = svgGradientCoordinateValue(grad.x1, 'x', target, grad.units);
          const y1Value = svgGradientCoordinateValue(grad.y1, 'y', target, grad.units);
          const x2Value = svgGradientCoordinateValue(grad.x2, 'x', target, grad.units);
          const y2Value = svgGradientCoordinateValue(grad.y2, 'y', target, grad.units);
          const [x1, y1] = gradientPoint(x1Value, y1Value);
          const [x2, y2] = gradientPoint(x2Value, y2Value);
          let start = 0, end = 1;
          if (grad.spreadMethod !== 'pad' && bbox) {
            const dx = x2 - x1, dy = y2 - y1, lengthSquared = dx * dx + dy * dy;
            if (lengthSquared > 1e-12) {
              const parameters = [
                [bbox.x, bbox.y], [bbox.x + bbox.w, bbox.y],
                [bbox.x, bbox.y + bbox.h], [bbox.x + bbox.w, bbox.y + bbox.h],
              ].map(([x, y]) => ((x - x1) * dx + (y - y1) * dy) / lengthSquared);
              start = Math.min(...parameters);
              end = Math.max(...parameters);
            }
          }
          const repeatStart = grad.spreadMethod === 'pad' ? 0 : Math.floor(start);
          const repeatEnd = grad.spreadMethod === 'pad' ? 1 : Math.ceil(end);
          const gradientStart = repeatEnd > repeatStart ? repeatStart : repeatStart + 1;
          const gradientEnd = repeatEnd > repeatStart ? repeatEnd : repeatStart + 1;
          gradient = ctx.createLinearGradient(x1 + (x2 - x1) * gradientStart, y1 + (y2 - y1) * gradientStart,
            x1 + (x2 - x1) * gradientEnd, y1 + (y2 - y1) * gradientEnd);
          addSvgGradientStops(gradient, grad, gradientStart, gradientEnd);
        } else {
          const fxValue = svgGradientCoordinateValue(grad.fx, 'x', target, grad.units);
          const fyValue = svgGradientCoordinateValue(grad.fy, 'y', target, grad.units);
          const cxValue = svgGradientCoordinateValue(grad.cx, 'x', target, grad.units);
          const cyValue = svgGradientCoordinateValue(grad.cy, 'y', target, grad.units);
          const frValue = svgGradientCoordinateValue(grad.fr, 'r', target, grad.units);
          const rValue = svgGradientCoordinateValue(grad.r, 'r', target, grad.units);
          const [fx, fy] = gradientPoint(fxValue, fyValue);
          const [cx, cy] = gradientPoint(cxValue, cyValue);
          const [originX, originY] = gradientPoint(0, 0);
          const [axisXX, axisXY] = gradientPoint(1, 0);
          const [axisYX, axisYY] = gradientPoint(0, 1);
          const scale = Math.sqrt(Math.abs((axisXX - originX) * (axisYY - originY) - (axisXY - originY) * (axisYX - originX)));
          gradient = ctx.createRadialGradient(fx, fy, frValue * scale, cx, cy, Math.max(0, rValue * scale));
        }
        if (grad.type !== 'linear') addSvgGradientStops(gradient, grad);
        return gradient;
      } catch {
        return fallbackPaint;
      }
    }
    return fallbackPaint;
  }
  return paint;
}

function applyTransform(ctx: CanvasRenderingContext2D, transformAttr: string | null): boolean {
  if (!transformAttr) return false;
  const saved = ctx.getTransform();
  const fns = transformAttr.match(/(\w+)\s*\(([^)]*)\)/g);
  if (fns) {
    for (const fn of fns) {
      const m = fn.match(/(\w+)\s*\(([^)]*)\)/)!;
      const name = m[1];
      const args = m[2].split(/[,\s]+/).map(parseFloat).filter(n => !isNaN(n));
      switch (name) {
        case 'translate': ctx.translate(args[0] ?? 0, args[1] ?? 0); break;
        case 'scale': ctx.scale(args[0] ?? 1, args[1] ?? args[0] ?? 1); break;
        case 'rotate': {
          const a = (args[0] ?? 0) * Math.PI / 180;
          const cx = args[1] ?? 0, cy = args[2] ?? 0;
          if (args.length >= 3) {
            ctx.translate(cx, cy);
            ctx.rotate(a);
            ctx.translate(-cx, -cy);
          } else {
            ctx.rotate(a);
          }
          break;
        }
        case 'matrix':
          ctx.transform(args[0] ?? 1, args[1] ?? 0, args[2] ?? 0, args[3] ?? 1, args[4] ?? 0, args[5] ?? 0);
          break;
        case 'skewX': ctx.transform(1, 0, Math.tan((args[0] ?? 0) * Math.PI / 180), 1, 0, 0); break;
        case 'skewY': ctx.transform(1, Math.tan((args[0] ?? 0) * Math.PI / 180), 0, 1, 0, 0); break;
      }
    }
  }
  return true;
  void saved;
}

function hasSvgCssProperty(el: Element, ...properties: string[]): boolean {
  const style = el.getAttribute('style') ?? '';
  if (properties.some(property => new RegExp(`(?:^|;)\\s*${property}\\s*:`, 'i').test(style))) return true;
  const computed = el._computedStyle;
  return properties.some(property => computed?._declaredProperties?.has(property) ?? false);
}

function svgAttributeTransformMatrix(raw: string): Matrix4 {
  let result = [...IDENTITY4] as Matrix4;
  const functions = raw.match(/([a-zA-Z]+)\s*\(([^)]*)\)/g) ?? [];
  for (const fn of functions) {
    const match = fn.match(/^([a-zA-Z]+)\s*\(([^)]*)\)$/);
    if (!match) continue;
    const name = match[1].toLowerCase();
    const args = (match[2].match(/[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?/gi) ?? []).map(Number);
    let next = [...IDENTITY4] as Matrix4;
    if (name === 'matrix' && args.length === 6) {
      next = [args[0], args[1], 0, 0, args[2], args[3], 0, 0, 0, 0, 1, 0, args[4], args[5], 0, 1];
    } else if (name === 'translate' && args.length >= 1) {
      next = matrix4Translation(args[0], args[1] ?? 0, 0);
    } else if (name === 'scale' && args.length >= 1) {
      next[0] = args[0]; next[5] = args[1] ?? args[0];
    } else if (name === 'rotate' && args.length >= 1) {
      const rotation = [...IDENTITY4] as Matrix4;
      const angle = args[0] * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
      rotation[0] = cos; rotation[1] = sin; rotation[4] = -sin; rotation[5] = cos;
      next = args.length >= 3
        ? matrix4Multiply(matrix4Translation(args[1], args[2], 0), matrix4Multiply(rotation, matrix4Translation(-args[1], -args[2], 0)))
        : rotation;
    } else if (name === 'skewx' && args.length >= 1) {
      next[4] = Math.tan(args[0] * Math.PI / 180);
    } else if (name === 'skewy' && args.length >= 1) {
      next[1] = Math.tan(args[0] * Math.PI / 180);
    } else continue;
    result = matrix4Multiply(result, next);
  }
  return result;
}

function svgTransformReferenceBox(el: Element, box: string): { x: number; y: number; width: number; height: number } {
  if (box === 'fill-box' || box === 'content-box') {
    const bounds = el.tagName === 'text' ? svgTextElementBounds(el) : svgGeometryBounds(el, false, svgTextElementBounds);
    if (bounds) return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  } else if (box === 'stroke-box' || box === 'border-box') {
    const bounds = el.tagName === 'text' ? svgTextElementBounds(el) : svgGeometryBounds(el, true, svgTextElementBounds);
    if (bounds) {
      const strokeWidth = el.tagName === 'text' && (getInheritedStroke(el) ?? 'none') !== 'none'
        ? getInheritedStrokeWidth(el) / 2 : 0;
      return { x: bounds.x - strokeWidth, y: bounds.y - strokeWidth,
        width: bounds.width + strokeWidth * 2, height: bounds.height + strokeWidth * 2 };
    }
  }
  let viewport: Element | null = el.parentElement;
  while (viewport && !(viewport.namespace === 'svg' && viewport.tagName === 'svg')) viewport = viewport.parentElement;
  const viewBox = (viewport?.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] >= 0 && viewBox[3] >= 0) {
    return { x: viewBox[0], y: viewBox[1], width: viewBox[2], height: viewBox[3] };
  }
  return {
    x: 0, y: 0,
    width: num(viewport?.getAttribute('width'), 300), height: num(viewport?.getAttribute('height'), 150),
  };
}

function svgCssTransformInfo(el: Element) {
  const computed = el._computedStyle;
  if (!computed?.transformMatrix4ForSize || !hasSvgCssProperty(el, 'transform', 'translate', 'rotate', 'scale')) return null;
  const reference = svgTransformReferenceBox(el, computed.get('transform-box') || 'view-box');
  const explicitOrigin = hasSvgCssProperty(el, 'transform-origin');
  const origin = explicitOrigin
    ? resolveCssTransformOrigin(computed.get('transform-origin'), reference.width, reference.height, {
      fontSize: computed.fontSizePx,
      rootFontSize: computed.rootFontSizeRef ?? 16,
      viewportW: computed.viewportRef?.width ?? 1280,
      viewportH: computed.viewportRef?.height ?? 800,
      queryContainerW: computed.queryContainerSizes?.width,
      queryContainerH: computed.queryContainerSizes?.height,
      queryContainerI: computed.queryContainerSizes?.inline,
      queryContainerB: computed.queryContainerSizes?.block,
      containerW: reference.width, containerH: reference.height,
    })
    : { x: 0, y: 0, z: 0 };
  if (!origin) return null;
  let matrix = computed.transformMatrix4ForSize(reference.width, reference.height, reference.width, reference.height) as Matrix4;
  if (!hasSvgCssProperty(el, 'transform')) {
    const attrTransform = el.getAttribute('transform');
    if (attrTransform) matrix = matrix4Multiply(matrix, svgAttributeTransformMatrix(attrTransform));
  }
  return { computed, reference, origin, matrix };
}

function svgCssTransformAroundMatrix(info: NonNullable<ReturnType<typeof svgCssTransformInfo>>): Matrix4 {
  const x = info.reference.x + info.origin.x, y = info.reference.y + info.origin.y, z = info.origin.z;
  return matrix4Multiply(matrix4Translation(x, y, z),
    matrix4Multiply(info.matrix, matrix4Translation(-x, -y, -z)));
}

function svgElementTransformMatrix(el: Element): Matrix4 {
  const info = svgCssTransformInfo(el);
  if (info) return svgCssTransformAroundMatrix(info);
  const attribute = el.getAttribute('transform');
  return attribute ? svgAttributeTransformMatrix(attribute) : [...IDENTITY4] as Matrix4;
}

function svgPerspectiveMatrix(el: Element): Matrix4 | null {
  const style = el._computedStyle;
  const raw = style?.get('perspective')?.trim();
  if (!raw || raw === 'none') return null;
  const node = parseLengthValue(raw);
  if (!node || node.type === 'percent' || node.type === 'keyword') return null;
  const bounds = svgGeometryBounds(el);
  const reference = bounds ?? svgTransformReferenceBox(el, style.get('transform-box') || 'view-box');
  const context = {
    fontSize: style.fontSizePx,
    rootFontSize: style.rootFontSizeRef ?? 16,
    viewportW: style.viewportRef?.width ?? 1280,
    viewportH: style.viewportRef?.height ?? 800,
    queryContainerW: style.queryContainerSizes?.width,
    queryContainerH: style.queryContainerSizes?.height,
    queryContainerI: style.queryContainerSizes?.inline,
    queryContainerB: style.queryContainerSizes?.block,
    containerW: reference.width,
    containerH: reference.height,
  };
  const distance = resolveLength(node, context, 'x');
  if (distance === null || distance <= 0) return null;
  const origin = resolveCssPosition(style.get('perspective-origin') || '50% 50%', reference.width, reference.height, context)
    ?? { x: reference.width / 2, y: reference.height / 2 };
  const perspective: Matrix4 = [...IDENTITY4];
  perspective[11] = -1 / distance;
  const ox = reference.x + origin.x, oy = reference.y + origin.y;
  return matrix4Multiply(matrix4Translation(ox, oy, 0),
    matrix4Multiply(perspective, matrix4Translation(-ox, -oy, 0)));
}

function svgDepth(el: Element, parentPerspective: Matrix4 | null): number {
  const bounds = svgGeometryBounds(el);
  if (!bounds) return 0;
  const own = svgElementTransformMatrix(el);
  const world = parentPerspective ? matrix4Multiply(parentPerspective, own) : own;
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  const z = world[2] * x + world[6] * y + world[14];
  const w = world[3] * x + world[7] * y + world[15];
  return Number.isFinite(z + w) && Math.abs(w) > 1e-10 ? z / w : 0;
}

interface SvgDepthItem {
  element: Element;
  projection: Matrix4;
  order: number;
}

function collectSvgDepthItems(el: Element, projection: Matrix4, output: SvgDepthItem[], nextOrder: { value: number }): void {
  if (isSvgGeometryHidden(el)) return;
  const style = el._computedStyle;
  const opacity = svgElementOpacity(el);
  const preservesDepth = el.tagName === 'g' && hasPreserved3DContext({
    style,
    opacity: Number.isFinite(opacity) ? opacity : 1,
  });
  if (preservesDepth) {
    let childProjection = matrix4Multiply(projection, svgElementTransformMatrix(el));
    const perspective = svgPerspectiveMatrix(el);
    if (perspective) childProjection = matrix4Multiply(childProjection, perspective);
    for (const child of el.childNodes) {
      if (child.nodeType === ELEMENT_NODE) collectSvgDepthItems(child as Element, childProjection, output, nextOrder);
    }
    return;
  }
  output.push({ element: el, projection, order: nextOrder.value++ });
}

function applySvgMatrix2D(ctx: CanvasRenderingContext2D, matrix: Matrix4): boolean {
  if (Math.abs(matrix[3]) > 1e-10 || Math.abs(matrix[7]) > 1e-10 || Math.abs(matrix[15]) < 1e-10) return false;
  const inverseW = 1 / matrix[15];
  ctx.transform(matrix[0] * inverseW, matrix[1] * inverseW, matrix[4] * inverseW,
    matrix[5] * inverseW, matrix[12] * inverseW, matrix[13] * inverseW);
  return true;
}

interface SvgProjectedGeometry {
  points: Array<[number, number]>;
  close: boolean;
  subpaths?: Array<{ points: Array<[number, number]>; close: boolean }>;
  strokeContours?: Array<Array<[number, number]>>;
  strokeFillRule?: CanvasFillRule;
}

function projectSvgPoints(matrix: Matrix4, points: Array<[number, number]>): Array<[number, number]> | null {
  const projected: Array<[number, number]> = [];
  for (const [x, y] of points) {
    const point = projectSvgPoint(matrix, x, y);
    if (!point) return null;
    projected.push(point);
  }
  return projected;
}

// CSS clips projected content at the perspective camera plane. Keep a small
// positive homogeneous w so paths close to the horizon remain finite; the
// rest of the clipped polygon lies far outside any practical viewport.
const SVG_CAMERA_NEAR_W = 0.005;

function projectSvgClosedPolygon(matrix: Matrix4, points: Array<[number, number]>): Array<[number, number]> {
  const homogeneous = points.map(([x, y]) => ({
    x, y, w: matrix[3] * x + matrix[7] * y + matrix[15],
  }));
  if (homogeneous.some(point => !Number.isFinite(point.w))) return [];
  const clipped: typeof homogeneous = [];
  for (let i = 0; i < homogeneous.length; i++) {
    const start = homogeneous[i], end = homogeneous[(i + 1) % homogeneous.length];
    const startInside = start.w >= SVG_CAMERA_NEAR_W, endInside = end.w >= SVG_CAMERA_NEAR_W;
    if (startInside) clipped.push(start);
    if (startInside !== endInside) {
      const t = (SVG_CAMERA_NEAR_W - start.w) / (end.w - start.w);
      clipped.push({
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
        w: SVG_CAMERA_NEAR_W,
      });
    }
  }
  const projected: Array<[number, number]> = [];
  for (const point of clipped) {
    const x = (matrix[0] * point.x + matrix[4] * point.y + matrix[12]) / point.w;
    const y = (matrix[1] * point.x + matrix[5] * point.y + matrix[13]) / point.w;
    if (!Number.isFinite(x + y)) return [];
    projected.push([x, y]);
  }
  return projected;
}

function projectSvgSegmentClipped(matrix: Matrix4, a: [number, number], b: [number, number]): Array<[number, number]> {
  let [ax, ay] = a, [bx, by] = b;
  let aw = matrix[3] * ax + matrix[7] * ay + matrix[15];
  let bw = matrix[3] * bx + matrix[7] * by + matrix[15];
  if (!Number.isFinite(aw + bw) || aw < SVG_CAMERA_NEAR_W && bw < SVG_CAMERA_NEAR_W) return [];
  if (aw < SVG_CAMERA_NEAR_W || bw < SVG_CAMERA_NEAR_W) {
    const t = (SVG_CAMERA_NEAR_W - aw) / (bw - aw);
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    if (aw < SVG_CAMERA_NEAR_W) { ax = x; ay = y; aw = SVG_CAMERA_NEAR_W; }
    else { bx = x; by = y; bw = SVG_CAMERA_NEAR_W; }
  }
  const project = (x: number, y: number, w: number): [number, number] => [
    (matrix[0] * x + matrix[4] * y + matrix[12]) / w,
    (matrix[1] * x + matrix[5] * y + matrix[13]) / w,
  ];
  const projected = [project(ax, ay, aw), project(bx, by, bw)];
  return projected.every(point => Number.isFinite(point[0] + point[1])) ? projected : [];
}

function projectSvgPolylineClipped(matrix: Matrix4, source: Array<[number, number]>): Array<Array<[number, number]>> {
  const paths: Array<Array<[number, number]>> = [];
  let path: Array<[number, number]> = [];
  const finish = () => {
    if (path.length >= 2) paths.push(path);
    path = [];
  };
  for (let i = 1; i < source.length; i++) {
    const a = source[i - 1], b = source[i];
    const aw = matrix[3] * a[0] + matrix[7] * a[1] + matrix[15];
    const bw = matrix[3] * b[0] + matrix[7] * b[1] + matrix[15];
    const aInside = Number.isFinite(aw) && aw >= SVG_CAMERA_NEAR_W;
    const bInside = Number.isFinite(bw) && bw >= SVG_CAMERA_NEAR_W;
    if (aInside && bInside) {
      const pa = projectSvgPoint(matrix, a[0], a[1], SVG_CAMERA_NEAR_W);
      const pb = projectSvgPoint(matrix, b[0], b[1], SVG_CAMERA_NEAR_W);
      if (!pa || !pb) { finish(); continue; }
      if (!path.length) path.push(pa);
      else if (Math.hypot(path[path.length - 1][0] - pa[0], path[path.length - 1][1] - pa[1]) > 1e-6) path.push(pa);
      path.push(pb);
    } else if (aInside !== bInside) {
      const t = (SVG_CAMERA_NEAR_W - aw) / (bw - aw);
      const intersection: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const projectedIntersection = projectSvgPoint(matrix, intersection[0], intersection[1], SVG_CAMERA_NEAR_W);
      if (aInside) {
        const pa = projectSvgPoint(matrix, a[0], a[1], SVG_CAMERA_NEAR_W);
        if (pa && !path.length) path.push(pa);
        if (projectedIntersection) path.push(projectedIntersection);
        finish();
      } else {
        const pb = projectSvgPoint(matrix, b[0], b[1], SVG_CAMERA_NEAR_W);
        if (projectedIntersection && pb) path = [projectedIntersection, pb];
        else finish();
      }
    } else finish();
  }
  finish();
  return paths;
}

function projectSvgPoint(matrix: Matrix4, x: number, y: number, minW = 1e-8): [number, number] | null {
  const w = matrix[3] * x + matrix[7] * y + matrix[15];
  if (!Number.isFinite(w) || w < minW) return null;
  const px = (matrix[0] * x + matrix[4] * y + matrix[12]) / w;
  const py = (matrix[1] * x + matrix[5] * y + matrix[13]) / w;
  return Number.isFinite(px + py) ? [px, py] : null;
}

function svgStrokeContours(points: Array<[number, number]>, width: number, closed: boolean,
  linecap: string, linejoin: string, miterLimit: number, projection: Matrix4): Array<Array<[number, number]>> {
  if (points.length < 2 || width <= 0) return [];
  const half = width / 2;
  const contours: Array<Array<[number, number]>> = [];
  const normalize = (contour: Array<[number, number]>) => {
    let area = 0;
    for (let i = 0; i < contour.length; i++) {
      const a = contour[i], b = contour[(i + 1) % contour.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    return area < 0 ? contour.reverse() : contour;
  };
  const addSourceContour = (contour: Array<[number, number]>) => {
    const projected = projectSvgClosedPolygon(projection, normalize(contour));
    if (projected.length >= 3) contours.push(normalize(projected));
  };
  const addCircle = (cx: number, cy: number) => {
    const segments = svgCurveSegments(projection, cx, cy, half);
    addSourceContour(Array.from({ length: segments }, (_, i) => {
      const angle = i * Math.PI * 2 / segments;
      return [cx + Math.cos(angle) * half, cy + Math.sin(angle) * half] as [number, number];
    }));
  };
  const segmentCount = closed ? points.length : points.length - 1;
  const directions: Array<{ x: number; y: number } | null> = [];
  for (let i = 0; i < segmentCount; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    if (length <= 1e-10) { directions.push(null); continue; }
    const ux = dx / length, uy = dy / length;
    directions.push({ x: ux, y: uy });
    const startExtension = !closed && i === 0 && linecap === 'square' ? half : 0;
    const endExtension = !closed && i === segmentCount - 1 && linecap === 'square' ? half : 0;
    const sx = a[0] - ux * startExtension, sy = a[1] - uy * startExtension;
    const ex = b[0] + ux * endExtension, ey = b[1] + uy * endExtension;
    const nx = -uy * half, ny = ux * half;
    addSourceContour([[sx + nx, sy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [sx - nx, sy - ny]]);
  }
  if (!closed && linecap === 'round') {
    addCircle(points[0][0], points[0][1]);
    addCircle(points[points.length - 1][0], points[points.length - 1][1]);
  }
  const firstJoin = closed ? 0 : 1;
  const lastJoin = closed ? points.length : points.length - 1;
  for (let i = firstJoin; i < lastJoin; i++) {
    const previous = directions[(i - 1 + segmentCount) % segmentCount];
    const next = directions[i % segmentCount];
    if (!previous || !next) continue;
    const cross = previous.x * next.y - previous.y * next.x;
    if (Math.abs(cross) <= 1e-9) continue;
    const vertex = points[i % points.length];
    if (linejoin === 'round') { addCircle(vertex[0], vertex[1]); continue; }
    const side = cross > 0 ? -1 : 1;
    const prevNormal: [number, number] = [-previous.y * half * side, previous.x * half * side];
    const nextNormal: [number, number] = [-next.y * half * side, next.x * half * side];
    const a: [number, number] = [vertex[0] + prevNormal[0], vertex[1] + prevNormal[1]];
    const b: [number, number] = [vertex[0] + nextNormal[0], vertex[1] + nextNormal[1]];
    if (linejoin === 'miter') {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const along = (dx * next.y - dy * next.x) / cross;
      const miter: [number, number] = [a[0] + previous.x * along, a[1] + previous.y * along];
      if (Math.hypot(miter[0] - vertex[0], miter[1] - vertex[1]) <= Math.max(1, miterLimit) * half) {
        addSourceContour([a, miter, b]);
        continue;
      }
    }
    addSourceContour([[vertex[0], vertex[1]], a, b]);
  }
  return contours;
}

function splitSvgDashValues(raw: string): string[] {
  const values: string[] = [];
  let start = 0, depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '(') depth++;
    else if (raw[i] === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (raw[i] === ',' || /\s/.test(raw[i]))) {
      const value = raw.slice(start, i).trim();
      if (value) values.push(value);
      start = i + 1;
    }
  }
  const last = raw.slice(start).trim();
  if (last) values.push(last);
  return values;
}

function svgDashLengthContext(el: Element) {
  const style = el._computedStyle;
  let viewportW = style?.viewportRef?.width ?? 1280;
  let viewportH = style?.viewportRef?.height ?? 800;
  let svg: Element | null = el;
  while (svg && !(svg.namespace === 'svg' && svg.tagName === 'svg')) svg = svg.parentElement;
  if (svg) {
    const viewBox = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    if (viewBox?.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
      viewportW = viewBox[2];
      viewportH = viewBox[3];
    } else {
      const width = Number.parseFloat(svg.getAttribute('width') ?? '');
      const height = Number.parseFloat(svg.getAttribute('height') ?? '');
      if (Number.isFinite(width) && width > 0) viewportW = width;
      if (Number.isFinite(height) && height > 0) viewportH = height;
    }
  }
  const normalizedDiagonal = Math.hypot(viewportW, viewportH) / Math.SQRT2;
  return {
    fontSize: style?.fontSizePx ?? 16,
    rootFontSize: style?.rootFontSizeRef ?? 16,
    viewportW: style?.viewportRef?.width ?? 1280,
    viewportH: style?.viewportRef?.height ?? 800,
    queryContainerW: style?.queryContainerSizes?.width,
    queryContainerH: style?.queryContainerSizes?.height,
    queryContainerI: style?.queryContainerSizes?.inline,
    queryContainerB: style?.queryContainerSizes?.block,
    // SVG dash percentages are based on the normalized diagonal of the
    // current SVG viewport rather than the CSS layout viewport.
    containerW: normalizedDiagonal,
    containerH: normalizedDiagonal,
  };
}

function resolveSvgDashValue(raw: string, el: Element): number | null {
  const node = parseLengthValue(raw);
  return node ? resolveLength(node, svgDashLengthContext(el), 'x') : null;
}

function svgDashPattern(raw: string | null, el: Element): number[] | null {
  if (!raw || raw.trim().toLowerCase() === 'none') return null;
  const resolved = splitSvgDashValues(raw).map(value => resolveSvgDashValue(value, el));
  if (!resolved.length || resolved.some(value => value === null)) return null;
  let pattern = resolved as number[];
  if (pattern.some(value => !Number.isFinite(value) || value < 0)) return null;
  if (!pattern.some(value => value > 0)) return null;
  if (pattern.length % 2) pattern = pattern.concat(pattern);
  return pattern;
}

function svgDashOffset(raw: string | null, el: Element): number {
  if (!raw) return 0;
  const value = resolveSvgDashValue(raw, el);
  return value !== null && Number.isFinite(value) ? value : 0;
}

function splitSvgDashedPath(points: Array<[number, number]>, closed: boolean, pattern: number[], offset: number): Array<{ points: Array<[number, number]>; closed: boolean }> {
  if (points.length < 2) return [];
  const path = points.map(point => [point[0], point[1]] as [number, number]);
  if (closed && (path[0][0] !== path[path.length - 1][0] || path[0][1] !== path[path.length - 1][1])) path.push(path[0]);
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) cumulative.push(cumulative[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const totalLength = cumulative[cumulative.length - 1];
  const patternLength = pattern.reduce((sum, value) => sum + value, 0);
  if (totalLength <= 1e-10 || patternLength <= 1e-10) return [];
  const pointAt = (distance: number): [number, number] => {
    if (distance <= 0) return path[0];
    if (distance >= totalLength) return path[path.length - 1];
    let segment = 1;
    while (segment < cumulative.length - 1 && cumulative[segment] < distance) segment++;
    const start = path[segment - 1], end = path[segment];
    const length = cumulative[segment] - cumulative[segment - 1];
    const ratio = length > 0 ? (distance - cumulative[segment - 1]) / length : 0;
    return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio];
  };
  const intervals: Array<[number, number]> = [];
  let phase = ((offset % patternLength) + patternLength) % patternLength;
  let patternIndex = 0;
  let guard = 0;
  while (guard++ < pattern.length && phase >= pattern[patternIndex] && pattern[patternIndex] >= 0) {
    if (pattern[patternIndex] > 0) phase -= pattern[patternIndex];
    patternIndex = (patternIndex + 1) % pattern.length;
    if (pattern[patternIndex] === 0 && pattern.every(value => value === 0)) break;
  }
  let remaining = Math.max(0, pattern[patternIndex] - phase);
  let distance = 0;
  guard = 0;
  while (distance < totalLength - 1e-10 && guard++ < 100000) {
    if (remaining <= 1e-10) {
      patternIndex = (patternIndex + 1) % pattern.length;
      remaining = pattern[patternIndex];
      continue;
    }
    const length = Math.min(remaining, totalLength - distance);
    if (patternIndex % 2 === 0 && length > 1e-10) intervals.push([distance, distance + length]);
    distance += length;
    remaining -= length;
  }
  const paths = intervals.map(([start, end]) => {
    const result: Array<[number, number]> = [pointAt(start)];
    for (let i = 1; i < cumulative.length - 1; i++) {
      if (cumulative[i] > start + 1e-10 && cumulative[i] < end - 1e-10) result.push(path[i]);
    }
    result.push(pointAt(end));
    return { points: result, closed: false };
  });
  if (closed && paths.length === 1 && intervals[0][0] <= 1e-10 && intervals[0][1] >= totalLength - 1e-10) {
    paths[0].closed = true;
  } else if (closed && paths.length > 1 && intervals[0][0] <= 1e-10 && intervals.at(-1)![1] >= totalLength - 1e-10) {
    const merged = { points: [...paths.at(-1)!.points, ...paths[0].points.slice(1)], closed: false };
    paths.splice(paths.length - 1, 1);
    paths.splice(0, 1, merged);
  }
  return paths;
}

function projectedSvgStrokeContours(points: Array<[number, number]>, width: number, closed: boolean,
  linecap: string, linejoin: string, miterLimit: number, dashArray: number[] | null, dashOffset: number, projection: Matrix4,
  nonScalingStroke = false): Array<Array<[number, number]>> {
  const pattern = dashArray;
  const paths = pattern ? splitSvgDashedPath(points, closed, pattern, dashOffset) : [{ points, closed }];
  return paths.flatMap(path => {
    if (!nonScalingStroke) return svgStrokeContours(path.points, width, path.closed, linecap, linejoin, miterLimit, projection);
    const projected = path.points.map(point => projectSvgPoint(projection, point[0], point[1]));
    if (projected.every((point): point is [number, number] => point !== null)) {
      return svgStrokeContours(projected, width, path.closed, linecap, linejoin, miterLimit, IDENTITY4);
    }
    const clippedCenterline = path.closed && (path.points[0][0] !== path.points.at(-1)?.[0] || path.points[0][1] !== path.points.at(-1)?.[1])
      ? [...path.points, path.points[0]]
      : path.points;
    return projectSvgPolylineClipped(projection, clippedCenterline).flatMap(points =>
      svgStrokeContours(points, width, false, linecap, linejoin, miterLimit, IDENTITY4));
  });
}

function svgCurveSegments(matrix: Matrix4, cx: number, cy: number, radius: number): number {
  const center = projectSvgPoint(matrix, cx, cy);
  const alongX = projectSvgPoint(matrix, cx + 1, cy);
  const alongY = projectSvgPoint(matrix, cx, cy + 1);
  if (!center || !alongX || !alongY) return 128;
  // Bound the projected curve error to about 0.2 CSS px. The Frobenius norm
  // overestimates the largest local scale, keeping this adaptive mesh safe.
  const scale = Math.hypot(Math.hypot(alongX[0] - center[0], alongX[1] - center[1]),
    Math.hypot(alongY[0] - center[0], alongY[1] - center[1]));
  const projectedRadius = radius * scale;
  if (!Number.isFinite(projectedRadius) || projectedRadius <= 0.2) return 16;
  const angle = Math.acos(Math.max(-1, Math.min(1, 1 - 0.2 / projectedRadius)));
  return Math.max(16, Math.min(256, Math.ceil(Math.PI / Math.max(angle, 1e-4))));
}

function projectSvgPrimitive(el: Element, matrix: Matrix4, strokeWidth = 0, hasStroke = false, dashArray: number[] | null = null,
  linecap = 'butt', linejoin = 'miter', miterLimit = 4, dashOffset = 0, nonScalingStroke = false): SvgProjectedGeometry | null {
  const tag = el.tagName;
  let points: Array<[number, number]>;
  let close = false;
  let strokeSourceContours: Array<Array<[number, number]>> = [];
  if (tag === 'rect') {
    const x = num(el.getAttribute('x')), y = num(el.getAttribute('y'));
    const width = num(el.getAttribute('width')), height = num(el.getAttribute('height'));
    const rawRx = el.getAttribute('rx'), rawRy = el.getAttribute('ry');
    const rx = Math.max(0, Math.min(width / 2, num(rawRx, num(rawRy))));
    const ry = Math.max(0, Math.min(height / 2, num(rawRy, num(rawRx))));
    if (rx <= 0 || ry <= 0) {
      points = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
    } else {
      const quarterSegments = Math.max(4, Math.ceil(svgCurveSegments(matrix, x + width / 2, y + height / 2, Math.max(rx, ry)) / 4));
      points = [[x + rx, y], [x + width - rx, y]];
      const corners: Array<{ cx: number; cy: number; start: number }> = [
        { cx: x + width - rx, cy: y + ry, start: -Math.PI / 2 },
        { cx: x + width - rx, cy: y + height - ry, start: 0 },
        { cx: x + rx, cy: y + height - ry, start: Math.PI / 2 },
        { cx: x + rx, cy: y + ry, start: Math.PI },
      ];
      for (let corner = 0; corner < corners.length; corner++) {
        const { cx, cy, start } = corners[corner];
        for (let i = 1; i <= quarterSegments; i++) {
          const angle = start + Math.PI / 2 * i / quarterSegments;
          points.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
        }
        if (corner === 0) points.push([x + width, y + height - ry]);
        else if (corner === 1) points.push([x + rx, y + height]);
        else if (corner === 2) points.push([x, y + ry]);
      }
    }
    close = true;
  } else if (tag === 'circle' || tag === 'ellipse') {
    const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy'));
    const rx = tag === 'circle' ? num(el.getAttribute('r')) : num(el.getAttribute('rx'));
    const ry = tag === 'circle' ? rx : num(el.getAttribute('ry'));
    if (rx < 0 || ry < 0) return null;
    const segments = svgCurveSegments(matrix, cx, cy, Math.max(rx, ry));
    points = Array.from({ length: segments }, (_, i) => {
      const angle = i * Math.PI * 2 / segments;
      return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry];
    });
    if (hasStroke && strokeWidth > 0 && !dashArray && !nonScalingStroke) {
      const half = strokeWidth / 2;
      const radii = [[rx + half, ry + half], [Math.max(0, rx - half), Math.max(0, ry - half)]];
      strokeSourceContours = radii.filter(([sx, sy]) => sx > 0 && sy > 0).map(([sx, sy]) =>
        Array.from({ length: segments }, (_, i) => {
          const angle = i * Math.PI * 2 / segments;
          return [cx + Math.cos(angle) * sx, cy + Math.sin(angle) * sy] as [number, number];
        }));
    }
    close = true;
  } else if (tag === 'line') {
    points = [[num(el.getAttribute('x1')), num(el.getAttribute('y1'))],
      [num(el.getAttribute('x2')), num(el.getAttribute('y2'))]];
  } else if (tag === 'polyline' || tag === 'polygon') {
    const values = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
    if (values.length < 4 || values.length % 2 !== 0 || !values.every(Number.isFinite)) return null;
    points = [];
    for (let i = 0; i < values.length; i += 2) points.push([values[i], values[i + 1]]);
    close = tag === 'polygon';
  } else return null;
  const hasProjectedStroke = hasStroke && strokeWidth > 0 &&
    (tag === 'rect' || tag === 'line' || tag === 'polyline' || tag === 'polygon' ||
      ((tag === 'circle' || tag === 'ellipse') && (dashArray !== null || nonScalingStroke)));
  const solidStrokeContours = hasProjectedStroke
    ? projectedSvgStrokeContours(points, strokeWidth, tag === 'rect' || tag === 'polygon' || tag === 'circle' || tag === 'ellipse',
      linecap, linejoin, miterLimit, dashArray, dashOffset, matrix, nonScalingStroke)
    : [];
  if (tag === 'polyline') {
    const subpaths = projectSvgPolylineClipped(matrix, points).map(path => ({ points: path, close: false }));
    return { points: subpaths.flatMap(path => path.points), close: false, subpaths,
      strokeContours: solidStrokeContours.length ? solidStrokeContours : undefined,
      strokeFillRule: solidStrokeContours.length ? 'nonzero' : undefined };
  }
  const projected = close
    ? projectSvgClosedPolygon(matrix, points)
    : tag === 'line'
      ? projectSvgSegmentClipped(matrix, points[0], points[1])
      : projectSvgPoints(matrix, points);
  const strokeContours = strokeSourceContours.map(contour => projectSvgClosedPolygon(matrix, contour))
    .filter(contour => contour.length >= 3);
  strokeContours.push(...solidStrokeContours);
  return projected ? { points: projected, close, strokeContours: strokeContours.length ? strokeContours : undefined,
    strokeFillRule: solidStrokeContours.length ? 'nonzero' : strokeContours.length ? 'evenodd' : undefined } : null;
}

function svgProjectedBounds(points: Array<[number, number]>): { x: number; y: number; w: number; h: number } {
  const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Apply CSS transforms to SVG graphics in SVG user coordinates. */
function applySvgElementTransform(ctx: CanvasRenderingContext2D, el: Element): boolean {
  const info = svgCssTransformInfo(el);
  if (!info) return applyTransform(ctx, el.getAttribute('transform'));
  const matrix = svgCssTransformAroundMatrix(info);
  if (matrix.every((value, index) => Math.abs(value - IDENTITY4[index]) <= 1e-10)) return false;
  const x = matrix[12], y = matrix[13];
  ctx.transform(matrix[0], matrix[1], matrix[4], matrix[5], x, y);
  return true;
}

interface PathBuilder { x: number; y: number; startX: number; startY: number; lastCp: { x: number; y: number } | null; lastCpType: 'cubic' | 'quadratic' | null }

interface SvgPathStrokeOptions {
  width: number;
  linecap: string;
  linejoin: string;
  miterLimit: number;
  dashArray: number[] | null;
  dashOffset: number;
  nonScalingStroke: boolean;
}

function pathD(ctx: CanvasRenderingContext2D, d: string, projection?: Matrix4, strokeOptions?: SvgPathStrokeOptions,
  projectedOutput?: Path2D):
  { x: number; y: number; w: number; h: number; strokeContours?: Array<Array<[number, number]>> } | null {
  const tokens = d.match(/[a-zA-Z]|-?[\d.]+(?:e[-+]?\d+)?/g) ?? [];
  let i = 0;
  const p: PathBuilder = { x: 0, y: 0, startX: 0, startY: 0, lastCp: null, lastCpType: null };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let projectionFailed = false;
  const projectedSourcePaths: Array<{ points: Array<[number, number]>; close: boolean }> = [];
  const projected = (x: number, y: number): [number, number] | null => projection ? projectSvgPoint(projection, x, y) : [x, y];
  const trackProjected = (x: number, y: number) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  const track = (x: number, y: number) => {
    const point = projected(x, y);
    if (point) trackProjected(point[0], point[1]);
    else if (!projection) projectionFailed = true;
  };
  const moveTo = (x: number, y: number) => {
    if (projection) {
      projectedSourcePaths.push({ points: [[x, y]], close: false });
      return;
    }
    const point = projected(x, y);
    if (!point) { projectionFailed = true; return; }
    ctx.moveTo(point[0], point[1]); trackProjected(point[0], point[1]);
  };
  const lineTo = (x: number, y: number) => {
    if (projection) {
      projectedSourcePaths.at(-1)?.points.push([x, y]);
      return;
    }
    const point = projected(x, y);
    if (!point) { projectionFailed = true; return; }
    ctx.lineTo(point[0], point[1]); trackProjected(point[0], point[1]);
  };
  const cubicTo = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => {
    if (!projection) {
      ctx.bezierCurveTo(x1, y1, x2, y2, x, y);
      track(x1, y1); track(x2, y2); track(x, y);
      return;
    }
    const controlRadius = Math.max(Math.hypot(x1 - p.x, y1 - p.y), Math.hypot(x2 - p.x, y2 - p.y), Math.hypot(x - p.x, y - p.y));
    const segments = svgCurveSegments(projection, (p.x + x) / 2, (p.y + y) / 2, controlRadius);
    const x0 = p.x, y0 = p.y;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments, u = 1 - t;
      lineTo(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
        u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y);
    }
  };
  const quadraticTo = (cx: number, cy: number, x: number, y: number) => {
    if (!projection) {
      ctx.quadraticCurveTo(cx, cy, x, y);
      track(cx, cy); track(x, y);
      return;
    }
    const controlRadius = Math.max(Math.hypot(cx - p.x, cy - p.y), Math.hypot(x - p.x, y - p.y));
    const segments = svgCurveSegments(projection, (p.x + x) / 2, (p.y + y) / 2, controlRadius);
    const x0 = p.x, y0 = p.y;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments, u = 1 - t;
      lineTo(u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y);
    }
  };
  const next = () => tokens[i++];
  const nextNum = () => parseFloat(next() ?? '0') || 0;

  ctx.beginPath();
  let curCmd = '';
  while (i < tokens.length) {
    const t = tokens[i];
    if (/[a-zA-Z]/.test(t)) {
      curCmd = t;
      i++;
    }
    switch (curCmd) {
      case 'M': {
        p.x = nextNum(); p.y = nextNum();
        p.startX = p.x; p.startY = p.y;
        p.lastCp = null; p.lastCpType = null;
        moveTo(p.x, p.y);
        curCmd = 'L';
        break;
      }
      case 'm': {
        p.x += nextNum(); p.y += nextNum();
        p.startX = p.x; p.startY = p.y;
        p.lastCp = null; p.lastCpType = null;
        moveTo(p.x, p.y);
        curCmd = 'l';
        break;
      }
      case 'L': {
        p.x = nextNum(); p.y = nextNum();
        p.lastCp = null; p.lastCpType = null;
        lineTo(p.x, p.y);
        break;
      }
      case 'l': {
        p.x += nextNum(); p.y += nextNum();
        p.lastCp = null; p.lastCpType = null;
        lineTo(p.x, p.y);
        break;
      }
      case 'H': {
        p.x = nextNum();
        p.lastCp = null; p.lastCpType = null;
        lineTo(p.x, p.y);
        break;
      }
      case 'h': {
        p.x += nextNum();
        p.lastCp = null; p.lastCpType = null;
        lineTo(p.x, p.y);
        break;
      }
      case 'V': {
        p.y = nextNum();
        p.lastCp = null; p.lastCpType = null;
        lineTo(p.x, p.y);
        break;
      }
      case 'v': {
        p.y += nextNum();
        p.lastCp = null; p.lastCpType = null;
        lineTo(p.x, p.y);
        break;
      }
      case 'C': {
        const x1 = nextNum(), y1 = nextNum(), x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
        cubicTo(x1, y1, x2, y2, x, y);
        p.lastCp = { x: x2, y: y2 };
        p.lastCpType = 'cubic';
        p.x = x; p.y = y;
        break;
      }
      case 'c': {
        const x1 = p.x + nextNum(), y1 = p.y + nextNum(), x2 = p.x + nextNum(), y2 = p.y + nextNum(), x = p.x + nextNum(), y = p.y + nextNum();
        cubicTo(x1, y1, x2, y2, x, y);
        p.lastCp = { x: x2, y: y2 };
        p.lastCpType = 'cubic';
        p.x = x; p.y = y;
        break;
      }
      case 'S': {
        const x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
        const c1x = p.lastCpType === 'cubic' && p.lastCp ? 2 * p.x - p.lastCp.x : p.x;
        const c1y = p.lastCpType === 'cubic' && p.lastCp ? 2 * p.y - p.lastCp.y : p.y;
        cubicTo(c1x, c1y, x2, y2, x, y);
        p.lastCp = { x: x2, y: y2 };
        p.lastCpType = 'cubic';
        p.x = x; p.y = y;
        break;
      }
      case 's': {
        const x2 = p.x + nextNum(), y2 = p.y + nextNum(), x = p.x + nextNum(), y = p.y + nextNum();
        const c1x = p.lastCpType === 'cubic' && p.lastCp ? 2 * p.x - p.lastCp.x : p.x;
        const c1y = p.lastCpType === 'cubic' && p.lastCp ? 2 * p.y - p.lastCp.y : p.y;
        cubicTo(c1x, c1y, x2, y2, x, y);
        p.lastCp = { x: x2, y: y2 }; p.lastCpType = 'cubic';
        p.x = x; p.y = y;
        break;
      }
      case 'Q': {
        const cx = nextNum(), cy = nextNum(), x = nextNum(), y = nextNum();
        quadraticTo(cx, cy, x, y);
        p.lastCp = { x: cx, y: cy }; p.lastCpType = 'quadratic';
        p.x = x; p.y = y;
        break;
      }
      case 'q': {
        const cx = p.x + nextNum(), cy = p.y + nextNum(), x = p.x + nextNum(), y = p.y + nextNum();
        quadraticTo(cx, cy, x, y);
        p.lastCp = { x: cx, y: cy }; p.lastCpType = 'quadratic';
        p.x = x; p.y = y;
        break;
      }
      case 'T': {
        const x = nextNum(), y = nextNum();
        const cx = p.lastCpType === 'quadratic' && p.lastCp ? 2 * p.x - p.lastCp.x : p.x;
        const cy = p.lastCpType === 'quadratic' && p.lastCp ? 2 * p.y - p.lastCp.y : p.y;
        quadraticTo(cx, cy, x, y);
        p.lastCp = { x: cx, y: cy }; p.lastCpType = 'quadratic';
        p.x = x; p.y = y;
        break;
      }
      case 't': {
        const x = p.x + nextNum(), y = p.y + nextNum();
        const cx = p.lastCpType === 'quadratic' && p.lastCp ? 2 * p.x - p.lastCp.x : p.x;
        const cy = p.lastCpType === 'quadratic' && p.lastCp ? 2 * p.y - p.lastCp.y : p.y;
        quadraticTo(cx, cy, x, y);
        p.lastCp = { x: cx, y: cy }; p.lastCpType = 'quadratic';
        p.x = x; p.y = y;
        break;
      }
      case 'A': case 'a': {
        const rx = nextNum(), ry = nextNum(), rot = nextNum(), laf = nextNum(), sf = nextNum();
        const ex = curCmd === 'a' ? p.x + nextNum() : nextNum();
        const ey = curCmd === 'a' ? p.y + nextNum() : nextNum();
        if (projection) {
          const points = svgArcPoints(p.x, p.y, rx, ry, rot, laf === 1, sf === 1, ex, ey, projection);
          if (points) for (const [x, y] of points) lineTo(x, y);
          else projectionFailed = true;
        } else {
          drawArc(ctx, p.x, p.y, rx, ry, rot, laf === 1, sf === 1, ex, ey);
          track(ex, ey);
        }
        p.lastCp = null; p.lastCpType = null;
        p.x = ex; p.y = ey;
        curCmd = curCmd === 'a' ? 'a' : 'A';
        if (curCmd === 'A') curCmd = 'A';
        break;
      }
      case 'Z': case 'z': {
        if (projection) {
          const lastPath = projectedSourcePaths.at(-1);
          if (lastPath) lastPath.close = true;
        } else ctx.closePath();
        p.x = p.startX; p.y = p.startY;
        p.lastCp = null; p.lastCpType = null;
        curCmd = '';
        break;
      }
      default: {
        // token no consumido por el comando actual: avanzar para no colgar
        i++;
        break;
      }
    }
    if (curCmd === 'Z' || curCmd === 'z') curCmd = '';
    void curCmd;
  }
  if (projectionFailed) return null;
  if (projection) {
    for (const sourcePath of projectedSourcePaths) {
      const paths = sourcePath.close
        ? [projectSvgClosedPolygon(projection, sourcePath.points)]
        : projectSvgPolylineClipped(projection, sourcePath.points);
      for (const points of paths) {
        if (points.length < (sourcePath.close ? 3 : 2)) continue;
        const target = projectedOutput ?? ctx;
        target.moveTo(points[0][0], points[0][1]);
        for (let index = 1; index < points.length; index++) target.lineTo(points[index][0], points[index][1]);
        if (sourcePath.close) target.closePath();
        for (const [x, y] of points) trackProjected(x, y);
      }
    }
    if (minX === Infinity) return null;
    const strokeContours = strokeOptions && strokeOptions.width > 0
      ? projectedSourcePaths.flatMap(path => projectedSvgStrokeContours(path.points, strokeOptions.width, path.close,
        strokeOptions.linecap, strokeOptions.linejoin, strokeOptions.miterLimit, strokeOptions.dashArray, strokeOptions.dashOffset,
        projection, strokeOptions.nonScalingStroke))
      : [];
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY,
      strokeContours: strokeContours.length ? strokeContours : undefined };
  }
  const precise = svgPathBounds(d);
  if (precise) return { x: precise.x, y: precise.y, w: precise.width, h: precise.height };
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Añade un path de SVG al current path del canvas para CSS clip-path:path(). */
export function traceSvgPathData(ctx: CanvasRenderingContext2D, data: string): boolean {
  return pathD(ctx, data) !== null || data.trim() === '';
}

function drawArc(ctx: CanvasRenderingContext2D, x1: number, y1: number, rx: number, ry: number, angleDeg: number, largeArc: boolean, sweep: boolean, x2: number, y2: number) {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) {
    ctx.lineTo(x2, y2);
    return;
  }
  const phi = angleDeg * Math.PI / 180;
  const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s; ry *= s;
  }
  let sign = largeArc !== sweep ? 1 : -1;
  let numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  let denom = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, sign * numerator / denom));
  const cxp = (co * rx * y1p) / ry;
  const cyp = (-co * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;
  const theta1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
  const theta2 = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx);
  let delta = theta2 - theta1;
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(phi);
  ctx.scale(1, ry / rx);
  ctx.arc(0, 0, rx, theta1, theta1 + delta, !sweep);
  ctx.restore();
}

function svgArcPoints(x1: number, y1: number, rx: number, ry: number, angleDeg: number,
  largeArc: boolean, sweep: boolean, x2: number, y2: number, projection: Matrix4): Array<[number, number]> | null {
  if (rx === 0 || ry === 0 || x1 === x2 && y1 === y2) return [[x2, y2]];
  const phi = angleDeg * Math.PI / 180;
  const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy, y1p = -sinPhi * dx + cosPhi * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
  if (lambda > 1) { const scale = Math.sqrt(lambda); rx *= scale; ry *= scale; }
  const sign = largeArc !== sweep ? 1 : -1;
  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coefficient = Math.sqrt(Math.max(0, sign * numerator / denominator));
  const cxp = coefficient * rx * y1p / ry, cyp = -coefficient * ry * x1p / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;
  const theta1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
  const theta2 = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx);
  let delta = theta2 - theta1;
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  else if (sweep && delta < 0) delta += Math.PI * 2;
  const segments = svgCurveSegments(projection, cx, cy, Math.max(rx, ry));
  const points: Array<[number, number]> = [];
  for (let i = 1; i <= segments; i++) {
    const theta = theta1 + delta * i / segments;
    points.push([cx + cosPhi * rx * Math.cos(theta) - sinPhi * ry * Math.sin(theta),
      cy + sinPhi * rx * Math.cos(theta) + cosPhi * ry * Math.sin(theta)]);
  }
  return points;
}

function renderChildren(
  el: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, opacity: number,
  svgRoot: Element, useStack: Set<string>, inheritedProjection: Matrix4 | null = null,
  groupingOpacity = opacity, textBackend?: TextBackend,
) {
  const children = el.childNodes.filter(child => child.nodeType === ELEMENT_NODE) as Element[];
  const preserve3D = hasPreserved3DContext({ style: el._computedStyle, opacity: groupingOpacity });
  const perspective = svgPerspectiveMatrix(el);
  let childProjection = perspective ?? (preserve3D ? IDENTITY4 : null);
  if (inheritedProjection) childProjection = matrix4Multiply(inheritedProjection, childProjection ?? IDENTITY4);
  // SVG graphics children share the parent's 3D rendering context. CSS paints
  // farther planes first, then nearer planes; DOM order breaks equal-depth ties.
  if (preserve3D) {
    const items: SvgDepthItem[] = [];
    const nextOrder = { value: 0 };
    for (const child of children) collectSvgDepthItems(child, childProjection ?? IDENTITY4, items, nextOrder);
    items.sort((a, b) => {
      const difference = svgDepth(a.element, a.projection) - svgDepth(b.element, b.projection);
      return Math.abs(difference) > 1e-8 ? difference : a.order - b.order;
    });
    for (const item of items) renderShape(item.element, ctx, gradients, opacity, svgRoot, useStack, item.projection,
      false, false, false, textBackend);
    return;
  }
  for (const child of children) renderShape(child, ctx, gradients, opacity, svgRoot, useStack, childProjection,
    false, false, false, textBackend);
}

function findSvgId(root: Element, id: string): Element | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findSvgId(child, id);
    if (found) return found;
  }
  return null;
}

function copyUseInheritance(source: Element, use: Element, clone: Element) {
  // SVG presentation properties inherited by a referenced subtree. Explicit
  // values on the referenced element win; values on <use> fill the gaps.
  const attrs = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'paint-order', 'marker-start', 'marker-mid', 'marker-end', 'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'visibility'];
  for (const attr of attrs) {
    if (source.hasAttribute(attr)) continue;
    const useValue = getInheritedAttr(use, attr) ?? getInheritedStyleAttr(use, attr);
    const sourceValue = getInheritedAttr(source, attr) ?? getInheritedStyleAttr(source, attr);
    const value = useValue ?? sourceValue;
    if (value !== null) clone.setAttribute(attr, value);
  }
}

function getInheritedFill(el: Element): string | null {
  const fill = getInheritedAttr(el, 'fill');
  if (fill?.trim().toLowerCase() === 'context-fill') return svgMarkerContextPaint?.fill ?? 'none';
  if (fill?.trim().toLowerCase() === 'context-stroke') return svgMarkerContextPaint?.stroke ?? 'none';
  return fill?.trim().toLowerCase() === 'currentcolor' ? (getInheritedAttr(el, 'color') ?? '#000') : fill;
}
function getInheritedStroke(el: Element): string | null {
  const stroke = getInheritedAttr(el, 'stroke');
  if (stroke?.trim().toLowerCase() === 'context-fill') return svgMarkerContextPaint?.fill ?? 'none';
  if (stroke?.trim().toLowerCase() === 'context-stroke') return svgMarkerContextPaint?.stroke ?? 'none';
  return stroke?.trim().toLowerCase() === 'currentcolor' ? (getInheritedAttr(el, 'color') ?? '#000') : stroke;
}
function getInheritedStrokeWidth(el: Element): number {
  const width = resolveSvgDashValue(getInheritedAttr(el, 'stroke-width') ?? '1', el);
  return width !== null && Number.isFinite(width) && width >= 0 ? width : 1;
}

function svgPaintOrder(el: Element): Array<'fill' | 'stroke' | 'markers'> {
  const normal: Array<'fill' | 'stroke' | 'markers'> = ['fill', 'stroke', 'markers'];
  const raw = (getInheritedAttr(el, 'paint-order') ?? getInheritedStyleAttr(el, 'paint-order') ?? 'normal').trim().toLowerCase();
  if (raw === 'normal') return normal;
  const parts = splitWhitespaceTopLevel(raw);
  if (!parts.length || parts.some(part => !normal.includes(part as typeof normal[number])) || new Set(parts).size !== parts.length) {
    return normal;
  }
  return [...parts, ...normal.filter(part => !parts.includes(part))] as Array<'fill' | 'stroke' | 'markers'>;
}

interface SvgMarkerVertex { x: number; y: number; incoming: number | null; outgoing: number | null }
interface SvgMarkerSubpath { vertices: SvgMarkerVertex[]; closed: boolean }

function svgVectorAngle(dx: number, dy: number): number | null {
  return Math.hypot(dx, dy) > 1e-9 ? Math.atan2(dy, dx) : null;
}

function svgArcEndpointTangents(x1: number, y1: number, rx: number, ry: number, rotation: number,
  largeArc: boolean, sweep: boolean, x2: number, y2: number): [[number, number], [number, number]] {
  if (rx === 0 || ry === 0 || x1 === x2 && y1 === y2) {
    const chord: [number, number] = [x2 - x1, y2 - y1];
    return [chord, chord];
  }
  const phi = rotation * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (lambda > 1) { const scale = Math.sqrt(lambda); rx *= scale; ry *= scale; }
  const sign = largeArc !== sweep ? 1 : -1;
  const numerator = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const denominator = rx * rx * yp * yp + ry * ry * xp * xp;
  const coefficient = denominator > 0 ? Math.sqrt(Math.max(0, sign * numerator / denominator)) : 0;
  const cxp = coefficient * rx * yp / ry, cyp = -coefficient * ry * xp / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const theta1 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
  const theta2 = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx);
  let delta = theta2 - theta1;
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  else if (sweep && delta < 0) delta += Math.PI * 2;
  const tangent = (theta: number): [number, number] => {
    const direction = delta < 0 ? -1 : 1;
    return [direction * (-cos * rx * Math.sin(theta) - sin * ry * Math.cos(theta)),
      direction * (-sin * rx * Math.sin(theta) + cos * ry * Math.cos(theta))];
  };
  return [tangent(theta1), tangent(theta1 + delta)];
}

function svgBisectAngle(incoming: number | null, outgoing: number | null): number {
  if (incoming === null) return outgoing ?? 0;
  if (outgoing === null) return incoming;
  const x = Math.cos(incoming) + Math.cos(outgoing), y = Math.sin(incoming) + Math.sin(outgoing);
  return Math.hypot(x, y) > 1e-7 ? Math.atan2(y, x) : outgoing;
}

/** Collects the authored SVG path vertices and endpoint tangents for markers. */
function svgPathMarkerSubpaths(data: string): SvgMarkerSubpath[] {
  const tokens = data.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi) ?? [];
  const paths: SvgMarkerSubpath[] = [];
  let index = 0, command = '', x = 0, y = 0, startX = 0, startY = 0;
  let cubicControl: [number, number] | null = null, quadraticControl: [number, number] | null = null;
  let previousKind = '';
  let current: SvgMarkerSubpath | null = null;
  const isCommand = (value: string | undefined) => !!value && /^[a-z]$/i.test(value);
  const take = () => Number.parseFloat(tokens[index++] ?? '0') || 0;
  const addMove = (nx: number, ny: number) => {
    x = nx; y = ny; startX = x; startY = y;
    current = { vertices: [{ x, y, incoming: null, outgoing: null }], closed: false };
    paths.push(current);
    cubicControl = quadraticControl = null; previousKind = 'M';
  };
  const addSegment = (nx: number, ny: number, startTangent: [number, number], endTangent: [number, number]) => {
    if (!current) addMove(x, y);
    const vertices = current!.vertices;
    const start = vertices[vertices.length - 1];
    start.outgoing = svgVectorAngle(...startTangent) ?? start.outgoing;
    vertices.push({ x: nx, y: ny, incoming: svgVectorAngle(...endTangent), outgoing: null });
    x = nx; y = ny;
  };
  while (index < tokens.length) {
    if (isCommand(tokens[index])) command = tokens[index++];
    if (!command) { index++; continue; }
    const relative = command === command.toLowerCase(), upper = command.toUpperCase();
    if (upper === 'Z') {
      const activePath = current as SvgMarkerSubpath | null;
      if (activePath?.vertices.length) {
        const first = activePath.vertices[0], last = activePath.vertices[activePath.vertices.length - 1];
        if (activePath.vertices.length > 1 && first.x === last.x && first.y === last.y) {
          first.incoming = last.incoming;
          activePath.vertices.pop();
        } else {
          const closing = svgVectorAngle(first.x - last.x, first.y - last.y);
          if (closing !== null) {
            last.outgoing = closing;
            first.incoming = closing;
          }
        }
        activePath.closed = true;
        x = startX; y = startY;
      }
      cubicControl = quadraticControl = null; previousKind = 'Z'; command = '';
      continue;
    }
    if (upper === 'M') {
      if (index >= tokens.length || isCommand(tokens[index])) { command = ''; continue; }
      const nx = take() + (relative ? x : 0), ny = take() + (relative ? y : 0);
      addMove(nx, ny);
      command = relative ? 'l' : 'L';
      continue;
    }
    if (index >= tokens.length || isCommand(tokens[index])) { command = ''; continue; }
    const sx = x, sy = y;
    let ex = x, ey = y, stx = 0, sty = 0, etx = 0, ety = 0;
    switch (upper) {
      case 'L': {
        ex = take() + (relative ? x : 0); ey = take() + (relative ? y : 0);
        stx = etx = ex - sx; sty = ety = ey - sy; break;
      }
      case 'H': {
        ex = take() + (relative ? x : 0); ey = y;
        stx = etx = ex - sx; break;
      }
      case 'V': {
        ex = x; ey = take() + (relative ? y : 0);
        sty = ety = ey - sy; break;
      }
      case 'C': {
        const c1x = take() + (relative ? x : 0), c1y = take() + (relative ? y : 0);
        const c2x = take() + (relative ? x : 0), c2y = take() + (relative ? y : 0);
        ex = take() + (relative ? x : 0); ey = take() + (relative ? y : 0);
        [stx, sty] = [c1x - sx, c1y - sy]; [etx, ety] = [ex - c2x, ey - c2y];
        if (Math.hypot(stx, sty) < 1e-9) [stx, sty] = [c2x - sx, c2y - sy];
        if (Math.hypot(etx, ety) < 1e-9) [etx, ety] = [ex - c1x, ey - c1y];
        cubicControl = [c2x, c2y]; break;
      }
      case 'S': {
        const c1x = (previousKind === 'C' || previousKind === 'S') && cubicControl ? 2 * x - cubicControl[0] : x;
        const c1y = (previousKind === 'C' || previousKind === 'S') && cubicControl ? 2 * y - cubicControl[1] : y;
        const c2x = take() + (relative ? x : 0), c2y = take() + (relative ? y : 0);
        ex = take() + (relative ? x : 0); ey = take() + (relative ? y : 0);
        [stx, sty] = [c1x - sx, c1y - sy]; [etx, ety] = [ex - c2x, ey - c2y];
        if (Math.hypot(stx, sty) < 1e-9) [stx, sty] = [c2x - sx, c2y - sy];
        if (Math.hypot(etx, ety) < 1e-9) [etx, ety] = [ex - c1x, ey - c1y];
        cubicControl = [c2x, c2y]; break;
      }
      case 'Q': case 'T': {
        const cx = upper === 'Q' ? take() + (relative ? x : 0)
          : (previousKind === 'Q' || previousKind === 'T') && quadraticControl ? 2 * x - quadraticControl[0] : x;
        const cy = upper === 'Q' ? take() + (relative ? y : 0)
          : (previousKind === 'Q' || previousKind === 'T') && quadraticControl ? 2 * y - quadraticControl[1] : y;
        ex = take() + (relative ? x : 0); ey = take() + (relative ? y : 0);
        [stx, sty] = [cx - sx, cy - sy]; [etx, ety] = [ex - cx, ey - cy];
        quadraticControl = [cx, cy]; break;
      }
      case 'A': {
        const rx = take(), ry = take(), rotation = take(), largeArc = take() === 1, sweep = take() === 1;
        ex = take() + (relative ? x : 0); ey = take() + (relative ? y : 0);
        const [startTangent, endTangent] = svgArcEndpointTangents(sx, sy, rx, ry, rotation, largeArc, sweep, ex, ey);
        [stx, sty] = startTangent; [etx, ety] = endTangent; break;
      }
      default:
        command = ''; continue;
    }
    addSegment(ex, ey, [stx, sty], [etx, ety]);
    if (upper !== 'C' && upper !== 'S') cubicControl = null;
    if (upper !== 'Q' && upper !== 'T') quadraticControl = null;
    previousKind = upper;
  }
  return paths.filter(path => path.vertices.length > 1);
}

function svgShapeMarkerSubpaths(el: Element): SvgMarkerSubpath[] {
  const pointPath = (points: Array<[number, number]>, closed: boolean): SvgMarkerSubpath[] => {
    if (points.length < 2) return [];
    const vertices: SvgMarkerVertex[] = points.map(([x, y]) => ({ x, y, incoming: null, outgoing: null }));
    for (let index = 0; index + 1 < vertices.length; index++) {
      const start = vertices[index], end = vertices[index + 1];
      const angle = svgVectorAngle(end.x - start.x, end.y - start.y);
      start.outgoing = angle; end.incoming = angle;
    }
    if (closed) {
      const first = vertices[0], last = vertices[vertices.length - 1];
      const angle = svgVectorAngle(first.x - last.x, first.y - last.y);
      if (angle !== null) { last.outgoing = angle; first.incoming = angle; }
    }
    return [{ vertices, closed }];
  };
  if (el.tagName === 'path') return svgPathMarkerSubpaths(el.getAttribute('d') ?? '');
  if (el.tagName === 'line') return pointPath([
    [num(el.getAttribute('x1')), num(el.getAttribute('y1'))],
    [num(el.getAttribute('x2')), num(el.getAttribute('y2'))],
  ], false);
  if (el.tagName === 'polyline' || el.tagName === 'polygon') {
    const numbers = (el.getAttribute('points') ?? '').match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    const points: Array<[number, number]> = [];
    for (let index = 0; index + 1 < numbers.length; index += 2) points.push([numbers[index], numbers[index + 1]]);
    return pointPath(points, el.tagName === 'polygon');
  }
  if (el.tagName === 'rect') {
    const x = num(el.getAttribute('x')), y = num(el.getAttribute('y'));
    const width = num(el.getAttribute('width')), height = num(el.getAttribute('height'));
    const rx = Math.max(0, num(el.getAttribute('rx'), num(el.getAttribute('ry'))));
    const ry = Math.max(0, num(el.getAttribute('ry'), num(el.getAttribute('rx'))));
    if (rx > 0 || ry > 0) {
      const radiusX = Math.min(rx, width / 2), radiusY = Math.min(ry, height / 2);
      if (!(width > 0 && height > 0 && radiusX > 0 && radiusY > 0)) return [];
      const right = x + width, bottom = y + height;
      const path = `M${x + radiusX} ${y} H${right - radiusX} A${radiusX} ${radiusY} 0 0 1 ${right} ${y + radiusY}` +
        ` V${bottom - radiusY} A${radiusX} ${radiusY} 0 0 1 ${right - radiusX} ${bottom}` +
        ` H${x + radiusX} A${radiusX} ${radiusY} 0 0 1 ${x} ${bottom - radiusY}` +
        ` V${y + radiusY} A${radiusX} ${radiusY} 0 0 1 ${x + radiusX} ${y} Z`;
      return svgPathMarkerSubpaths(path);
    }
    return pointPath([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], true);
  }
  if (el.tagName === 'circle') {
    const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy')), radius = Math.max(0, num(el.getAttribute('r')));
    return pointPath([[cx + radius, cy], [cx, cy + radius], [cx - radius, cy], [cx, cy - radius]], true);
  }
  if (el.tagName === 'ellipse') {
    const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy'));
    const rx = Math.max(0, num(el.getAttribute('rx'))), ry = Math.max(0, num(el.getAttribute('ry')));
    return pointPath([[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]], true);
  }
  return [];
}

function svgMarkerReference(el: Element, property: string): Element | null {
  const value = getInheritedAttr(el, property) ?? getInheritedStyleAttr(el, property) ?? 'none';
  if (value.trim().toLowerCase() === 'none') return null;
  return resolveSvgCssReference(el, value, 'marker', undefined, undefined, [property]);
}

function svgMarkerAngle(raw: string, fallback: number, start: boolean): number {
  const value = raw.trim().toLowerCase();
  if (value === 'auto' || value === 'auto-start-reverse') return fallback + (start && value === 'auto-start-reverse' ? Math.PI : 0);
  const match = value.match(/^([-+]?(?:\d*\.\d+|\d+\.?\d*))(deg|rad|grad|turn)?$/);
  if (!match) return 0;
  const number = Number(match[1]);
  switch (match[2]) {
    case 'rad': return number;
    case 'grad': return number * Math.PI / 200;
    case 'turn': return number * Math.PI * 2;
    default: return number * Math.PI / 180;
  }
}

function svgMarkerLength(raw: string | null, basis: number, fallback: number): number {
  if (!raw) return fallback;
  const value = raw.trim();
  if (value.endsWith('%')) return Number.parseFloat(value) * basis / 100 || 0;
  return Number.parseFloat(value) || 0;
}

function renderSvgMarkerAt(
  marker: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, svgRoot: Element,
  useStack: Set<string>, point: SvgMarkerVertex, angle: number, strokeWidth: number, sourceFill: string, sourceStroke: string,
): void {
  if (svgMarkerStack.has(marker)) return;
  const markerWidth = svgMarkerLength(marker.getAttribute('markerWidth'), 3, 3);
  const markerHeight = svgMarkerLength(marker.getAttribute('markerHeight'), 3, 3);
  const units = (marker.getAttribute('markerUnits') ?? 'strokeWidth').trim();
  const unitScale = units === 'userSpaceOnUse' ? 1 : strokeWidth;
  if (!(markerWidth > 0 && markerHeight > 0 && unitScale > 0)) return;
  const viewBox = marker.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  const map = viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0
    ? svgViewBoxMapping(marker, markerWidth, markerHeight) : null;
  const refX = svgMarkerLength(marker.getAttribute('refX'), map?.viewBox[2] ?? markerWidth, 0);
  const refY = svgMarkerLength(marker.getAttribute('refY'), map?.viewBox[3] ?? markerHeight, 0);
  svgMarkerStack.add(marker);
  const previousPaint = svgMarkerContextPaint;
  svgMarkerContextPaint = { fill: sourceFill, stroke: sourceStroke };
  try {
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(angle);
    ctx.scale(unitScale, unitScale);
    let clipX = 0, clipY = 0, clipWidth = markerWidth, clipHeight = markerHeight;
    if (map) {
      const [vx, vy] = map.viewBox;
      clipX = vx + (0 - map.offsetX) / map.scaleX;
      clipY = vy + (0 - map.offsetY) / map.scaleY;
      clipWidth = markerWidth / map.scaleX;
      clipHeight = markerHeight / map.scaleY;
      ctx.translate(map.offsetX, map.offsetY);
      ctx.scale(map.scaleX, map.scaleY);
      ctx.translate(-vx, -vy);
    }
    ctx.translate(-refX, -refY);
    const overflow = getOwnSvgProperty(marker, 'overflow') ?? marker.getAttribute('overflow');
    if (overflow?.trim().toLowerCase() !== 'visible') {
      ctx.beginPath();
      ctx.rect(clipX, clipY, clipWidth, clipHeight);
      ctx.clip();
    }
    renderShape(marker, ctx, gradients, 1, svgRoot, useStack);
    ctx.restore();
  } finally {
    svgMarkerContextPaint = previousPaint;
    svgMarkerStack.delete(marker);
  }
}

function renderSvgMarkers(el: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>,
  svgRoot: Element, useStack: Set<string>, strokeWidth: number): void {
  const startMarker = svgMarkerReference(el, 'marker-start');
  const midMarker = svgMarkerReference(el, 'marker-mid');
  const endMarker = svgMarkerReference(el, 'marker-end');
  if (!startMarker && !midMarker && !endMarker) return;
  const subpaths = svgShapeMarkerSubpaths(el);
  if (!subpaths.length) return;
  const sourceFill = getInheritedFill(el) ?? 'none';
  const sourceStroke = getInheritedStroke(el) ?? 'none';
  for (const subpath of subpaths) {
    const vertices = subpath.vertices;
    const start = vertices[0], end = vertices[vertices.length - 1];
    if (startMarker) renderSvgMarkerAt(startMarker, ctx, gradients, svgRoot, useStack, start,
      svgMarkerAngle(startMarker.getAttribute('orient') ?? '0', start.outgoing ?? 0, true), strokeWidth, sourceFill, sourceStroke);
    const midLimit = subpath.closed ? vertices.length : vertices.length - 1;
    for (let index = 1; index < midLimit; index++) {
      if (midMarker) renderSvgMarkerAt(midMarker, ctx, gradients, svgRoot, useStack, vertices[index],
        svgMarkerAngle(midMarker.getAttribute('orient') ?? '0', svgBisectAngle(vertices[index].incoming, vertices[index].outgoing), false),
        strokeWidth, sourceFill, sourceStroke);
    }
    if (subpath.closed && endMarker) {
      renderSvgMarkerAt(endMarker, ctx, gradients, svgRoot, useStack, start,
        svgMarkerAngle(endMarker.getAttribute('orient') ?? '0', start.incoming ?? 0, false), strokeWidth, sourceFill, sourceStroke);
    } else if (endMarker) {
      renderSvgMarkerAt(endMarker, ctx, gradients, svgRoot, useStack, end,
        svgMarkerAngle(endMarker.getAttribute('orient') ?? '0', end.incoming ?? 0, false), strokeWidth, sourceFill, sourceStroke);
    }
  }
}

function svgMarkerContainsPoint(element: Element, x: number, y: number, svgRoot: Element): boolean {
  const startMarker = svgMarkerReference(element, 'marker-start');
  const midMarker = svgMarkerReference(element, 'marker-mid');
  const endMarker = svgMarkerReference(element, 'marker-end');
  if (!startMarker && !midMarker && !endMarker) return false;
  const subpaths = svgShapeMarkerSubpaths(element);
  if (!subpaths.length) return false;
  if (!svgMarkerHitContext) {
    const canvas = document.createElement('canvas');
    canvas.width = 3; canvas.height = 3;
    svgMarkerHitContext = canvas.getContext('2d');
  }
  const context = svgMarkerHitContext;
  if (!context) return false;
  const gradients = collectGradients(svgRoot);
  const useStack = new Set<string>();
  const strokeWidth = getInheritedStrokeWidth(element);
  const sourceFill = getInheritedFill(element) ?? 'none';
  const sourceStroke = getInheritedStroke(element) ?? 'none';
  const hitMarker = (marker: Element | null, vertex: SvgMarkerVertex, angle: number) => {
    if (!marker) return false;
    const width = svgMarkerLength(marker.getAttribute('markerWidth'), 3, 3);
    const height = svgMarkerLength(marker.getAttribute('markerHeight'), 3, 3);
    const unitScale = (marker.getAttribute('markerUnits') ?? 'strokeWidth').trim() === 'userSpaceOnUse' ? 1 : strokeWidth;
    const radius = Math.hypot(width, height) * Math.max(1, unitScale);
    if (!(radius > 0) || (x - vertex.x) ** 2 + (y - vertex.y) ** 2 > radius ** 2) return false;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, 3, 3);
    context.save();
    context.translate(1 - x, 1 - y);
    renderSvgMarkerAt(marker, context, gradients, svgRoot, useStack, vertex, angle, strokeWidth, sourceFill, sourceStroke);
    context.restore();
    try { return context.getImageData(1, 1, 1, 1).data[3] > 0; }
    catch { return false; }
  };
  for (const subpath of subpaths) {
    const vertices = subpath.vertices;
    const start = vertices[0], end = vertices[vertices.length - 1];
    if (hitMarker(startMarker, start,
      svgMarkerAngle(startMarker?.getAttribute('orient') ?? '0', start.outgoing ?? 0, true))) return true;
    const midLimit = subpath.closed ? vertices.length : vertices.length - 1;
    for (let index = 1; index < midLimit; index++) {
      if (hitMarker(midMarker, vertices[index],
        svgMarkerAngle(midMarker?.getAttribute('orient') ?? '0', svgBisectAngle(vertices[index].incoming, vertices[index].outgoing), false))) return true;
    }
    if (subpath.closed && endMarker) {
      if (hitMarker(endMarker, start,
        svgMarkerAngle(endMarker.getAttribute('orient') ?? '0', start.incoming ?? 0, false))) return true;
    } else if (endMarker && hitMarker(endMarker, end,
      svgMarkerAngle(endMarker.getAttribute('orient') ?? '0', end.incoming ?? 0, false))) return true;
  }
  return false;
}

function getInheritedStyleAttr(el: Element, prop: string): string | null {
  let node: Element | null = el;
  while (node) {
    const styleAttr = node.getAttribute('style');
    if (styleAttr) {
      const m = styleAttr.match(new RegExp(prop + ':\\s*([^;]+)'));
      if (m) return m[1].trim();
    }
    node = node.parentElement && node.parentElement.namespace === 'svg' ? node.parentElement : null;
  }
  return null;
}

function getInheritedAttr(el: Element, attr: string): string | null {
  let node: Element | null = el;
  while (node) {
    if (node._computedStyle?._declaredProperties?.has(attr)) return node._computedStyle.get(attr);
    const v = node.getAttribute(attr);
    if (v !== null) return v;
    node = node.parentElement && node.parentElement.namespace === 'svg' ? node.parentElement : null;
  }
  return null;
}

function getOwnSvgStyleAttr(el: Element, prop: string): string | null {
  const style = el.getAttribute('style');
  if (!style) return null;
  const match = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'));
  return match?.[1].replace(/\s*!important\s*$/i, '').trim() ?? null;
}

function getOwnSvgProperty(el: Element, prop: string): string | null {
  const style = el._computedStyle;
  if (style?._declaredProperties?.has(prop)) return style.get(prop);
  return getOwnSvgStyleAttr(el, prop) ?? el.getAttribute(prop) ?? null;
}

function svgAlpha(raw: string | null | undefined): number {
  if (raw === null || raw === undefined) return 1;
  const value = raw.trim();
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return 1;
  const alpha = value.endsWith('%') ? number / 100 : number;
  return Math.max(0, Math.min(1, alpha));
}

function svgElementOpacity(el: Element): number {
  return svgAlpha(getOwnSvgProperty(el, 'opacity'));
}

interface SvgTextGlyph {
  value: string;
  owner: Element;
  positions: Array<{ element: Element; index: number }>;
  textPath: Element | null;
}

interface SvgTextPathMetrics {
  data: string;
  authoredLength: string;
  transformKey: string;
  path: SVGPathElement;
  length: number;
  distanceScale: number;
  pointAtLength(distance: number): { x: number; y: number };
}

const svgTextPathCache = new WeakMap<Element, SvgTextPathMetrics>();

function svgTextPathReference(textPath: Element): Element | null {
  const href = textPath.getAttribute('href') ?? textPath.getAttribute('xlink:href') ?? '';
  if (!href) return null;
  if (href.startsWith('#')) {
    let id = href.slice(1);
    try { id = decodeURIComponent(id); } catch { /* Keep partially escaped fragment IDs. */ }
    let root: Element | null = textPath;
    while (root && !(root.namespace === 'svg' && root.tagName === 'svg')) root = root.parentElement;
    const local = root ? findSvgId(root, id) : null;
    if (local?.tagName === 'path') return local;
  }
  return resolveSvgCssReference(textPath, href, 'path', undefined, undefined, ['href']);
}

function svgTextPathRelativeMatrix(pathElement: Element, textElement: Element): Matrix4 {
  const textAncestors = new Set<Element>();
  for (let node: Element | null = textElement; node; node = node.parentElement) textAncestors.add(node);
  let common: Element | null = pathElement;
  while (common && !textAncestors.has(common)) common = common.parentElement;
  if (!common) return [...IDENTITY4] as Matrix4;
  const accumulate = (element: Element): Matrix4 => {
    const chain: Element[] = [];
    for (let node: Element | null = element; node && node !== common; node = node.parentElement) chain.push(node);
    let matrix = [...IDENTITY4] as Matrix4;
    for (let index = chain.length - 1; index >= 0; index--) {
      matrix = matrix4Multiply(matrix, svgElementTransformMatrix(chain[index]));
    }
    return matrix;
  };
  const textMatrix = accumulate(textElement);
  const pathMatrix = accumulate(pathElement);
  const a = textMatrix[0], b = textMatrix[1], c = textMatrix[4], d = textMatrix[5];
  const determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return [...IDENTITY4] as Matrix4;
  const inverse: Matrix4 = [...IDENTITY4] as Matrix4;
  inverse[0] = d / determinant;
  inverse[1] = -b / determinant;
  inverse[4] = -c / determinant;
  inverse[5] = a / determinant;
  inverse[12] = -(inverse[0] * textMatrix[12] + inverse[4] * textMatrix[13]);
  inverse[13] = -(inverse[1] * textMatrix[12] + inverse[5] * textMatrix[13]);
  return matrix4Multiply(inverse, pathMatrix);
}

function svgTextPathMetrics(textPath: Element, textElement: Element): SvgTextPathMetrics | null {
  const pathElement = svgTextPathReference(textPath);
  const data = pathElement?.getAttribute('d') ?? '';
  const authoredLength = pathElement?.getAttribute('pathLength') ?? '';
  if (!pathElement || !data || typeof document.createElementNS !== 'function') return null;
  const relative = svgTextPathRelativeMatrix(pathElement, textElement);
  const transformKey = relative.join(',');
  const cached = svgTextPathCache.get(pathElement);
  if (cached?.data === data && cached.authoredLength === authoredLength && cached.transformKey === transformKey) return cached;
  try {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path') as SVGPathElement;
    path.setAttribute('d', data);
    const localLength = path.getTotalLength();
    if (!Number.isFinite(localLength) || localLength <= 0) return null;
    const a = relative[0], b = relative[1], c = relative[4], d = relative[5];
    const scaleX = Math.hypot(a, b), scaleY = Math.hypot(c, d);
    const uniformScale = Math.abs(scaleX - scaleY) < 1e-8 && Math.abs(a * c + b * d) < 1e-8;
    let length = localLength * (uniformScale ? scaleX : 1);
    let pointAtLength: SvgTextPathMetrics['pointAtLength'];
    const transformPoint = (point: { x: number; y: number }) => ({
      x: a * point.x + c * point.y + relative[12],
      y: b * point.x + d * point.y + relative[13],
    });
    if (uniformScale) {
      pointAtLength = distance => transformPoint(path.getPointAtLength(
        Math.max(0, Math.min(localLength, distance / Math.max(scaleX, 1e-12)))));
    } else {
      const projectedScale = Math.max(scaleX, scaleY, 1e-6);
      const sampleCount = Math.max(1, Math.min(16384, Math.ceil(localLength * projectedScale / 0.5)));
      const samples: Array<{ distance: number; x: number; y: number }> = [];
      let previous = transformPoint(path.getPointAtLength(0));
      samples.push({ distance: 0, ...previous });
      let measuredLength = 0;
      for (let index = 1; index <= sampleCount; index++) {
        const local = path.getPointAtLength(localLength * index / sampleCount);
        const current = transformPoint(local);
        measuredLength += Math.hypot(current.x - previous.x, current.y - previous.y);
        samples.push({ distance: measuredLength, ...current });
        previous = current;
      }
      length = measuredLength;
      pointAtLength = distance => {
        const target = Math.max(0, Math.min(length, distance));
        let low = 0, high = samples.length - 1;
        while (low + 1 < high) {
          const middle = (low + high) >> 1;
          if (samples[middle].distance < target) low = middle;
          else high = middle;
        }
        const before = samples[low], after = samples[high];
        const span = after.distance - before.distance;
        const progress = span > 0 ? (target - before.distance) / span : 0;
        return { x: before.x + (after.x - before.x) * progress, y: before.y + (after.y - before.y) * progress };
      };
    }
    if (!Number.isFinite(length) || length <= 0) return null;
    const authoredLengthNumber = Number.parseFloat(authoredLength);
    const distanceScale = Number.isFinite(authoredLengthNumber) && authoredLengthNumber > 0 ? length / authoredLengthNumber : 1;
    const metrics = { data, authoredLength, transformKey, path, length, distanceScale, pointAtLength };
    svgTextPathCache.set(pathElement, metrics);
    return metrics;
  } catch { return null; }
}

/** Flattens SVG text content while retaining the style and position scope of each tspan. */
function svgTextGlyphs(text: Element): SvgTextGlyph[] {
  const result: SvgTextGlyph[] = [];
  const scopes: Array<{ element: Element; index: number }> = [{ element: text, index: 0 }];
  let pendingSpace: SvgTextGlyph | null = null;
  const walk = (element: Element, textPath: Element | null = null) => {
    for (const child of element.childNodes) {
      if (child.nodeType === TEXT_NODE) {
        const owner = element === text ? text : element;
        let spaceNode: Element | null = owner;
        let preserve = false;
        while (spaceNode && spaceNode.namespace === 'svg') {
          const xmlSpace = spaceNode.getAttribute('xml:space');
          if (xmlSpace) { preserve = xmlSpace === 'preserve'; break; }
          spaceNode = spaceNode.parentElement;
        }
        preserve ||= ['pre', 'pre-wrap', 'break-spaces'].includes(getInheritedAttr(owner, 'white-space') ?? '');
        for (const value of (child as any).data as string) {
          const positions = scopes.map(scope => ({ ...scope }));
          for (const scope of scopes) scope.index++;
          if (!preserve && /[\t\n\r ]/.test(value)) {
            if (result.length) pendingSpace ??= { value: ' ', owner, positions, textPath };
            continue;
          }
          if (pendingSpace) { result.push(pendingSpace); pendingSpace = null; }
          result.push({ value, owner, positions, textPath });
        }
      } else if (child.nodeType === ELEMENT_NODE && (child as Element).namespace === 'svg') {
        const nested = child as Element;
        if (nested.tagName === 'tspan' || nested.tagName === 'a' || nested.tagName === 'textPath') {
          scopes.push({ element: nested, index: 0 });
          walk(nested, nested.tagName === 'textPath' ? nested : textPath);
          scopes.pop();
        }
      }
    }
  };
  walk(text);
  return result;
}

function svgTextCoordinate(raw: string, element: Element, axis: 'x' | 'y'): number | null {
  const value = raw.trim();
  if (value.endsWith('%')) {
    let svg: Element | null = element;
    while (svg && !(svg.namespace === 'svg' && svg.tagName === 'svg')) svg = svg.parentElement;
    const viewBox = svg?.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    const basis = viewBox?.length === 4 && viewBox[axis === 'x' ? 2 : 3] > 0
      ? viewBox[axis === 'x' ? 2 : 3]
      : Number.parseFloat(svg?.getAttribute(axis === 'x' ? 'width' : 'height') ?? '') || (axis === 'x' ? 300 : 150);
    return Number.parseFloat(value) * basis / 100;
  }
  return resolveSvgDashValue(value, element);
}

function svgTextCoordinateList(element: Element, name: string): string[] {
  const raw = element.getAttribute(name)?.trim();
  return raw ? raw.split(/[\s,]+/).filter(Boolean) : [];
}

function svgTextAngle(raw: string): number {
  const match = raw.trim().toLowerCase().match(/^([-+]?(?:\d*\.\d+|\d+\.?\d*))(deg|rad|grad|turn)?$/);
  if (!match) return 0;
  const value = Number(match[1]);
  switch (match[2]) {
    case 'rad': return value;
    case 'grad': return value * Math.PI / 200;
    case 'turn': return value * Math.PI * 2;
    default: return value * Math.PI / 180;
  }
}

function svgTextGlyphRotation(glyph: SvgTextGlyph): number {
  for (let index = glyph.positions.length - 1; index >= 0; index--) {
    const position = glyph.positions[index];
    const values = svgTextCoordinateList(position.element, 'rotate');
    if (values.length) return svgTextAngle(values[Math.min(position.index, values.length - 1)]);
  }
  return 0;
}

function svgTextFont(element: Element, context: CanvasRenderingContext2D): { font: string; size: number } {
  const sizeValue = getInheritedAttr(element, 'font-size') ?? '16px';
  const computedSize = Number(element._computedStyle?.fontSizePx);
  const size = Math.max(0, Number.isFinite(computedSize) && computedSize > 0
    ? computedSize : svgTextCoordinate(sizeValue, element, 'y') ?? (Number.parseFloat(sizeValue) || 16));
  const family = getInheritedAttr(element, 'font-family') ??
    element._computedStyle?.get('font-family') ?? 'Times New Roman, Times, serif';
  const weight = getInheritedAttr(element, 'font-weight') ?? '400';
  const style = getInheritedAttr(element, 'font-style') ?? 'normal';
  const font = `${style} ${weight} ${size}px ${family}`;
  context.font = font;
  return { font, size };
}

function svgTextWidth(text: string, element: Element, context: CanvasRenderingContext2D,
  backend?: TextBackend): number {
  if (!backend) return context.measureText(text).width;
  const { size } = svgTextFont(element, context);
  const rawWeight = getInheritedAttr(element, 'font-weight') ?? '400';
  const weight = Number.parseFloat(rawWeight) || (rawWeight === 'bold' ? 700 : 400);
  const style: FontStyle = {
    family: getInheritedAttr(element, 'font-family') ?? 'sans-serif',
    size,
    weight,
    style: getInheritedAttr(element, 'font-style') ?? 'normal',
    letterSpacing: null,
  };
  return measureText(text, style, backend);
}

/** Approximate the text ink box used by transform-box:fill-box/stroke-box. */
function svgTextElementBounds(element: Element, backend?: TextBackend): { x: number; y: number; width: number; height: number } | null {
  const glyphs = svgTextGlyphs(element);
  if (!glyphs.length) return null;
  if (!svgTextMeasureContext) svgTextMeasureContext = document.createElement('canvas').getContext('2d');
  const context = svgTextMeasureContext;
  if (!context) return null;
  const advances = new Map<SvgTextGlyph, number>();
  let totalWidth = 0;
  for (let index = 0; index < glyphs.length;) {
    const first = glyphs[index], run: SvgTextGlyph[] = [];
    let text = '';
    while (index < glyphs.length && glyphs[index].owner === first.owner && glyphs[index].textPath === first.textPath) {
      run.push(glyphs[index++]);
      text += run[run.length - 1].value;
    }
    svgTextFont(first.owner, context);
    let prefix = '', previousWidth = 0;
    for (const glyph of run) {
      prefix += glyph.value;
      const width = svgTextWidth(prefix, first.owner, context, backend);
      advances.set(glyph, Math.max(0, width - previousWidth));
      previousWidth = width;
    }
    totalWidth += svgTextWidth(text, first.owner, context, backend);
  }
  const adjustments = new Map<SvgTextGlyph, { scale: number; spacing: number }>();
  const scopes = [...new Set(glyphs.flatMap(glyph => glyph.positions.map(position => position.element)))];
  for (const scope of scopes) {
    const rawLength = scope.getAttribute('textLength');
    if (rawLength === null) continue;
    const scopedGlyphs = glyphs.filter(glyph => glyph.positions.some(position => position.element === scope));
    if (!scopedGlyphs.length) continue;
    const targetLength = svgTextCoordinate(rawLength, scope, 'x');
    if (targetLength === null || targetLength < 0) continue;
    let naturalLength = 0;
    for (let index = 0; index < scopedGlyphs.length;) {
      const first = scopedGlyphs[index];
      let run = '';
      while (index < scopedGlyphs.length && scopedGlyphs[index].owner === first.owner && scopedGlyphs[index].textPath === first.textPath) {
        run += scopedGlyphs[index++].value;
      }
      svgTextFont(first.owner, context);
      naturalLength += svgTextWidth(run, first.owner, context, backend);
    }
    if (naturalLength <= 0) continue;
    const lengthAdjust = (scope.getAttribute('lengthAdjust') ?? 'spacing').trim().toLowerCase();
    const scale = lengthAdjust === 'spacingandglyphs' ? targetLength / naturalLength : 1;
    const extraSpacing = lengthAdjust === 'spacing' && scopedGlyphs.length > 1
      ? (targetLength - naturalLength) / (scopedGlyphs.length - 1) : 0;
    scopedGlyphs.forEach((glyph, index) => {
      const adjustment = adjustments.get(glyph) ?? { scale: 1, spacing: 0 };
      adjustment.scale *= scale;
      if (index > 0) adjustment.spacing += extraSpacing;
      adjustments.set(glyph, adjustment);
    });
  }
  if (adjustments.size) {
    totalWidth = glyphs.reduce((sum, glyph) => {
      const adjustment = adjustments.get(glyph) ?? { scale: 1, spacing: 0 };
      return sum + (advances.get(glyph) ?? 0) * adjustment.scale + adjustment.spacing;
    }, 0);
  }
  let cursorX = svgTextCoordinate(svgTextCoordinateList(element, 'x')[0] ?? element.getAttribute('x') ?? '0', element, 'x') ?? 0;
  let cursorY = svgTextCoordinate(svgTextCoordinateList(element, 'y')[0] ?? element.getAttribute('y') ?? '0', element, 'y') ?? 0;
  const anchor = (getInheritedAttr(element, 'text-anchor') ?? 'start').trim().toLowerCase();
  if (anchor === 'middle') cursorX -= totalWidth / 2;
  else if (anchor === 'end') cursorX -= totalWidth;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const pathStates = new Map<Element, {
    metrics: SvgTextPathMetrics;
    distance: number;
    advances: Map<SvgTextGlyph, number>;
  } | null>();
  const pathTextState = (textPath: Element) => {
    if (pathStates.has(textPath)) return pathStates.get(textPath) ?? null;
    const metrics = svgTextPathMetrics(textPath, element);
    if (!metrics) { pathStates.set(textPath, null); return null; }
    const pathGlyphs = glyphs.filter(glyph => glyph.textPath === textPath);
    const pathAdvances = new Map<SvgTextGlyph, number>();
    let pathWidth = 0;
    for (const glyph of pathGlyphs) {
      const adjustment = adjustments.get(glyph) ?? { scale: 1, spacing: 0 };
      const advance = (advances.get(glyph) ?? 0) * adjustment.scale + adjustment.spacing;
      pathAdvances.set(glyph, advance);
      pathWidth += advance;
    }
    const rawOffset = (getOwnSvgProperty(textPath, 'startOffset') ?? '0').trim();
    const offset = rawOffset.endsWith('%') ? Number.parseFloat(rawOffset) * metrics.length / 100
      : (svgTextCoordinate(rawOffset, textPath, 'x') ?? 0) * metrics.distanceScale;
    const anchor = (getInheritedAttr(textPath, 'text-anchor') ?? 'start').trim().toLowerCase();
    const anchorShift = anchor === 'middle' ? pathWidth / 2 : anchor === 'end' ? pathWidth : 0;
    const state = { metrics, distance: offset - anchorShift, advances: pathAdvances };
    pathStates.set(textPath, state);
    return state;
  };
  for (const glyph of glyphs) {
    if (glyph.textPath) {
      const state = pathTextState(glyph.textPath);
      if (!state) continue;
      let dy = 0;
      for (const scope of glyph.positions) {
        for (const axis of ['dx', 'dy'] as const) {
          const raw = svgTextCoordinateList(scope.element, axis)[scope.index];
          if (raw === undefined) continue;
          const offset = svgTextCoordinate(raw, scope.element, axis === 'dx' ? 'x' : 'y');
          if (offset !== null) {
            if (axis === 'dx') state.distance += offset;
            else dy += offset;
          }
        }
      }
      const { metrics: pathMetrics } = state;
      if (state.distance >= 0 && state.distance <= pathMetrics.length) {
        const point = pathMetrics.pointAtLength(state.distance);
        const before = pathMetrics.pointAtLength(Math.max(0, state.distance - 0.25));
        const after = pathMetrics.pointAtLength(Math.min(pathMetrics.length, state.distance + 0.25));
        const angle = Math.atan2(after.y - before.y, after.x - before.x) + svgTextGlyphRotation(glyph);
        const adjustment = adjustments.get(glyph) ?? { scale: 1, spacing: 0 };
        svgTextFont(glyph.owner, context);
        const metrics = context.measureText(glyph.value);
        const hasInkMetrics = !!(metrics.actualBoundingBoxAscent || metrics.actualBoundingBoxDescent ||
          metrics.actualBoundingBoxLeft || metrics.actualBoundingBoxRight);
        if (hasInkMetrics || glyph.value.trim()) {
          const left = -(metrics.actualBoundingBoxLeft || 0) * adjustment.scale;
          const right = Math.max(metrics.width, metrics.actualBoundingBoxRight || 0) * adjustment.scale;
          const top = dy - (metrics.actualBoundingBoxAscent || 0);
          const bottom = dy + (metrics.actualBoundingBoxDescent || 0);
          const cosine = Math.cos(angle), sine = Math.sin(angle);
          for (const [cornerX, cornerY] of [[left, top], [right, top], [right, bottom], [left, bottom]] as Array<[number, number]>) {
            const x = point.x + cornerX * cosine - cornerY * sine;
            const y = point.y + cornerX * sine + cornerY * cosine;
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          }
        }
      }
      state.distance += state.advances.get(glyph) ?? 0;
      continue;
    }
    for (const scope of glyph.positions) {
      for (const axis of ['x', 'y', 'dx', 'dy'] as const) {
        const values = svgTextCoordinateList(scope.element, axis);
        const raw = values[scope.index];
        if (raw === undefined || scope.element === element && scope.index === 0 && (axis === 'x' || axis === 'y')) continue;
        const value = svgTextCoordinate(raw, scope.element, axis === 'x' || axis === 'dx' ? 'x' : 'y');
        if (value === null) continue;
        if (axis === 'x') cursorX = value;
        else if (axis === 'y') cursorY = value;
        else if (axis === 'dx') cursorX += value;
        else cursorY += value;
      }
    }
    svgTextFont(glyph.owner, context);
    const metrics = context.measureText(glyph.value);
    const measuredWidth = svgTextWidth(glyph.value, glyph.owner, context, backend);
    const hasInkMetrics = !!(metrics.actualBoundingBoxAscent || metrics.actualBoundingBoxDescent ||
      metrics.actualBoundingBoxLeft || metrics.actualBoundingBoxRight);
    if (hasInkMetrics || glyph.value.trim()) {
      const fontSize = Number(glyph.owner._computedStyle?.fontSizePx) || 16;
      const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.8;
      const descent = metrics.actualBoundingBoxDescent || fontSize * 0.2;
      const left = metrics.actualBoundingBoxLeft || 0;
      const right = hasInkMetrics ? metrics.actualBoundingBoxRight || measuredWidth : measuredWidth;
      const rotation = svgTextGlyphRotation(glyph), cosine = Math.cos(rotation), sine = Math.sin(rotation);
      for (const [cornerX, cornerY] of [[cursorX - left, cursorY - ascent], [cursorX + right, cursorY - ascent],
        [cursorX + right, cursorY + descent], [cursorX - left, cursorY + descent]] as Array<[number, number]>) {
        const dx = cornerX - cursorX, dy = cornerY - cursorY;
        const rotatedX = cursorX + dx * cosine - dy * sine;
        const rotatedY = cursorY + dx * sine + dy * cosine;
        minX = Math.min(minX, rotatedX); maxX = Math.max(maxX, rotatedX);
        minY = Math.min(minY, rotatedY); maxY = Math.max(maxY, rotatedY);
      }
    }
    const adjustment = adjustments.get(glyph) ?? { scale: 1, spacing: 0 };
    cursorX += (advances.get(glyph) ?? measuredWidth) * adjustment.scale + adjustment.spacing;
  }
  return Number.isFinite(minX + minY + maxX + maxY)
    ? { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) }
    : null;
}

type SvgHomography = [number, number, number, number, number, number, number, number, number];

function multiplySvgHomography(a: SvgHomography, b: SvgHomography): SvgHomography {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

function invertSvgHomography(matrix: SvgHomography): SvgHomography | null {
  const [a, b, c, d, e, f, g, h, i] = matrix;
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
  const D = f * g - d * i, E = a * i - c * g, F = c * d - a * f;
  const G = d * h - e * g, H = b * g - a * h, I = a * e - b * d;
  const determinant = a * A + b * D + c * G;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
  const inverse = 1 / determinant;
  return [A * inverse, B * inverse, C * inverse, D * inverse, E * inverse, F * inverse,
    G * inverse, H * inverse, I * inverse];
}

/** Rasterize SVG text in its local plane, then inverse-map pixels through its 3D transform. */
function renderProjectedSvgText(
  element: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, parentOpacity: number,
  svgRoot: Element, useStack: Set<string>, projection: Matrix4, opacityIsolated: boolean, inheritedAlpha: number,
  textBackend?: TextBackend,
): boolean {
  const targetCanvas = ctx.canvas;
  const width = targetCanvas.width, height = targetCanvas.height;
  if (!width || !height) return true;
  const transform = ctx.getTransform();
  const determinant = transform.a * transform.d - transform.b * transform.c;
  if (Math.abs(determinant) < 1e-12) return false;
  const localFromDevice = (x: number, y: number): [number, number] => [
    (transform.d * (x - transform.e) - transform.c * (y - transform.f)) / determinant,
    (-transform.b * (x - transform.e) + transform.a * (y - transform.f)) / determinant,
  ];
  let localBounds = svgTextElementBounds(element, textBackend);
  if (!localBounds) {
    const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => localFromDevice(x, y));
    const xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
    localBounds = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  const fontSize = Number(element._computedStyle?.fontSizePx) || 16;
  const stroke = getInheritedStroke(element);
  const pad = Math.max(3, fontSize, stroke && stroke !== 'none' ? getInheritedStrokeWidth(element) : 0);
  const sourceCorners: Array<[number, number]> = [
    [localBounds.x - pad, localBounds.y - pad], [localBounds.x + localBounds.width + pad, localBounds.y - pad],
    [localBounds.x + localBounds.width + pad, localBounds.y + localBounds.height + pad],
    [localBounds.x - pad, localBounds.y + localBounds.height + pad],
  ];
  const toDevice = (x: number, y: number): [number, number] => [
    transform.a * x + transform.c * y + transform.e, transform.b * x + transform.d * y + transform.f,
  ];
  const sourceDeviceCorners = sourceCorners.map(point => toDevice(point[0], point[1]));
  const sourceLeft = Math.max(0, Math.floor(Math.min(...sourceDeviceCorners.map(point => point[0])) - 2));
  const sourceTop = Math.max(0, Math.floor(Math.min(...sourceDeviceCorners.map(point => point[1])) - 2));
  const sourceRight = Math.min(width, Math.ceil(Math.max(...sourceDeviceCorners.map(point => point[0])) + 2));
  const sourceBottom = Math.min(height, Math.ceil(Math.max(...sourceDeviceCorners.map(point => point[1])) + 2));
  const sourceWidth = sourceRight - sourceLeft, sourceHeight = sourceBottom - sourceTop;
  if (sourceWidth <= 0 || sourceHeight <= 0) return true;
  if (sourceWidth * sourceHeight > 8_000_000) return false;

  const sourceCanvas = svgProjectedTextSourceCanvas ??= document.createElement('canvas');
  if (sourceCanvas.width !== sourceWidth) sourceCanvas.width = sourceWidth;
  if (sourceCanvas.height !== sourceHeight) sourceCanvas.height = sourceHeight;
  const sourceContext = sourceCanvas.getContext('2d');
  if (!sourceContext) return false;
  sourceContext.setTransform(1, 0, 0, 1, 0, 0);
  sourceContext.globalAlpha = 1;
  sourceContext.globalCompositeOperation = 'source-over';
  sourceContext.filter = 'none';
  sourceContext.clearRect(0, 0, sourceWidth, sourceHeight);
  sourceContext.setTransform(transform.a, transform.b, transform.c, transform.d,
    transform.e - sourceLeft, transform.f - sourceTop);
  sourceContext.globalAlpha = inheritedAlpha;
  renderShape(element, sourceContext, gradients, parentOpacity, svgRoot, useStack, null,
    opacityIsolated, true, true, textBackend, true);
  let sourcePixels: Uint8ClampedArray;
  try { sourcePixels = sourceContext.getImageData(0, 0, sourceWidth, sourceHeight).data; }
  catch { return false; }

  const contextMap: SvgHomography = [transform.a, transform.c, transform.e,
    transform.b, transform.d, transform.f, 0, 0, 1];
  const projectionMap: SvgHomography = [projection[0], projection[4], projection[12],
    projection[1], projection[5], projection[13], projection[3], projection[7], projection[15]];
  const sourceToTarget = multiplySvgHomography(contextMap, projectionMap);
  const targetFromScreen = invertSvgHomography(sourceToTarget);
  if (!targetFromScreen) return false;
  const projectedCorners = sourceCorners.map(([x, y]) => {
    const point = projectSvgPoint(projection, x, y, SVG_CAMERA_NEAR_W);
    return point ? toDevice(point[0], point[1]) : null;
  });
  const clippedByCamera = projectedCorners.some(point => !point);
  const targetLeft = clippedByCamera ? 0 : Math.max(0, Math.floor(Math.min(...(projectedCorners as Array<[number, number]>).map(point => point[0])) - 2));
  const targetTop = clippedByCamera ? 0 : Math.max(0, Math.floor(Math.min(...(projectedCorners as Array<[number, number]>).map(point => point[1])) - 2));
  const targetRight = clippedByCamera ? width : Math.min(width, Math.ceil(Math.max(...(projectedCorners as Array<[number, number]>).map(point => point[0])) + 2));
  const targetBottom = clippedByCamera ? height : Math.min(height, Math.ceil(Math.max(...(projectedCorners as Array<[number, number]>).map(point => point[1])) + 2));
  const targetWidth = targetRight - targetLeft, targetHeight = targetBottom - targetTop;
  if (targetWidth <= 0 || targetHeight <= 0) return true;
  if (targetWidth * targetHeight > 8_000_000) return false;
  const projectedCanvas = svgProjectedTextTargetCanvas ??= document.createElement('canvas');
  if (projectedCanvas.width !== targetWidth) projectedCanvas.width = targetWidth;
  if (projectedCanvas.height !== targetHeight) projectedCanvas.height = targetHeight;
  const projectedContext = projectedCanvas.getContext('2d');
  if (!projectedContext) return false;
  if (!svgProjectedTextImageData || svgProjectedTextImageData.width !== targetWidth || svgProjectedTextImageData.height !== targetHeight) {
    svgProjectedTextImageData = projectedContext.createImageData(targetWidth, targetHeight);
  }
  const output = svgProjectedTextImageData;
  output.data.fill(0);
  const outputPixels = output.data;
  for (let y = 0; y < targetHeight; y++) for (let x = 0; x < targetWidth; x++) {
    const px = targetLeft + x + 0.5, py = targetTop + y + 0.5;
    const denominator = targetFromScreen[6] * px + targetFromScreen[7] * py + targetFromScreen[8];
    if (Math.abs(denominator) < 1e-12) continue;
    const localX = (targetFromScreen[0] * px + targetFromScreen[1] * py + targetFromScreen[2]) / denominator;
    const localY = (targetFromScreen[3] * px + targetFromScreen[4] * py + targetFromScreen[5]) / denominator;
    const cameraW = projection[3] * localX + projection[7] * localY + projection[15];
    if (cameraW < SVG_CAMERA_NEAR_W) continue;
    const sx = transform.a * localX + transform.c * localY + transform.e - sourceLeft - 0.5;
    const sy = transform.b * localX + transform.d * localY + transform.f - sourceTop - 0.5;
    if (sx < -1 || sy < -1 || sx > sourceWidth || sy > sourceHeight) continue;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    const samples = [
      [x0, y0, (1 - fx) * (1 - fy)], [x0 + 1, y0, fx * (1 - fy)],
      [x0, y0 + 1, (1 - fx) * fy], [x0 + 1, y0 + 1, fx * fy],
    ] as const;
    let alpha = 0, red = 0, green = 0, blue = 0;
    for (const [sampleX, sampleY, weight] of samples) {
      if (sampleX < 0 || sampleY < 0 || sampleX >= sourceWidth || sampleY >= sourceHeight || weight <= 0) continue;
      const offset = (sampleY * sourceWidth + sampleX) * 4;
      const sampleAlpha = sourcePixels[offset + 3] / 255;
      const contribution = weight * sampleAlpha;
      alpha += contribution;
      red += sourcePixels[offset] * contribution;
      green += sourcePixels[offset + 1] * contribution;
      blue += sourcePixels[offset + 2] * contribution;
    }
    if (alpha <= 0) continue;
    const outputOffset = (y * targetWidth + x) * 4;
    outputPixels[outputOffset] = Math.round(red / alpha);
    outputPixels[outputOffset + 1] = Math.round(green / alpha);
    outputPixels[outputOffset + 2] = Math.round(blue / alpha);
    outputPixels[outputOffset + 3] = Math.round(alpha * 255);
  }
  projectedContext.putImageData(output, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.drawImage(projectedCanvas, targetLeft, targetTop);
  ctx.restore();
  return true;
}

function isSvgGeometryHidden(el: Element): boolean {
  let node: Element | null = el;
  let visibility: string | null = null;
  while (node && node.namespace === 'svg') {
    const display = getOwnSvgProperty(node, 'display')?.toLowerCase();
    if (display === 'none') return true;
    visibility ??= getOwnSvgProperty(node, 'visibility')?.toLowerCase() ?? null;
    node = node.parentElement;
  }
  return visibility === 'hidden' || visibility === 'collapse';
}

function referencedSvgClipPath(element: Element, svgRoot: Element): Element | null {
  const raw = getOwnSvgProperty(element, 'clip-path')?.trim() ?? '';
  if (!raw.toLowerCase().startsWith('url(')) return null;
  const match = raw.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/i);
  const reference = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
  if (!reference) return null;
  let id = reference.slice(1);
  try { id = decodeURIComponent(id); } catch { /* Keep partially escaped clip IDs. */ }
  const clipPath = reference.startsWith('#')
    ? findSvgId(svgRoot, id)
    : resolveSvgCssReference(element, raw, 'clipPath');
  return clipPath?.tagName === 'clipPath' ? clipPath : null;
}

function hasMixedSvgClipRules(clipPath: Element): boolean {
  const rules = new Set<string>();
  const graphics = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'use']);
  const visit = (node: Element) => {
    if (isSvgGeometryHidden(node)) return;
    if (graphics.has(node.tagName)) {
      rules.add((getInheritedStyleAttr(node, 'clip-rule') ?? getInheritedAttr(node, 'clip-rule') ?? 'nonzero').trim().toLowerCase());
    }
    for (const child of node.children) visit(child);
  };
  for (const child of clipPath.children) visit(child);
  return rules.has('evenodd') && rules.has('nonzero');
}

/** Rasterizes mixed clip-rule children separately, then unions their alpha masks. */
function renderSvgMixedClipRuleLayer(
  el: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, parentOpacity: number,
  svgRoot: Element, useStack: Set<string>, parentProjection: Matrix4 | null, opacityIsolated: boolean,
  maskAlreadyApplied: boolean, filterAlreadyApplied: boolean, forceLocalText: boolean,
): boolean {
  const clipPath = referencedSvgClipPath(el, svgRoot);
  if (!clipPath || !hasMixedSvgClipRules(clipPath)) return false;
  const clipProjection = parentProjection
    ? matrix4Multiply(parentProjection, svgElementTransformMatrix(el))
    : null;
  const units = clipPath.getAttribute('clipPathUnits') ?? 'userSpaceOnUse';
  if (units !== 'userSpaceOnUse' && units !== 'objectBoundingBox') return false;
  const width = ctx.canvas.width, height = ctx.canvas.height;
  if (width <= 0 || height <= 0 || width * height > 32_000_000 || typeof ctx.getTransform !== 'function') return false;
  const bounds = units === 'objectBoundingBox' ? svgGeometryBounds(el) : null;
  if (units === 'objectBoundingBox' && (!bounds || bounds.width <= 0 || bounds.height <= 0)) return false;

  const depth = svgClipRuleLayerDepth++;
  try {
    let layerCanvas = svgClipRuleLayers[depth];
    if (!layerCanvas) svgClipRuleLayers[depth] = layerCanvas = document.createElement('canvas');
    if (layerCanvas.width !== width) layerCanvas.width = width;
    if (layerCanvas.height !== height) layerCanvas.height = height;
    let maskCanvas = svgClipRuleMasks[depth];
    if (!maskCanvas) svgClipRuleMasks[depth] = maskCanvas = document.createElement('canvas');
    if (maskCanvas.width !== width) maskCanvas.width = width;
    if (maskCanvas.height !== height) maskCanvas.height = height;
    const layer = layerCanvas.getContext('2d'), mask = maskCanvas.getContext('2d');
    if (!layer || !mask) return false;

    const baseTransform = ctx.getTransform();
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    layer.filter = 'none';
    layer.clearRect(0, 0, width, height);
    layer.setTransform(baseTransform);
    layer.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
    (layerCanvas as HTMLCanvasElement & { __svgPixelRatio?: number }).__svgPixelRatio = svgCanvasPixelRatio(ctx);
    renderShape(el, layer, gradients, parentOpacity, svgRoot, useStack, null,
      opacityIsolated, maskAlreadyApplied, filterAlreadyApplied, forceLocalText, true);

    mask.setTransform(1, 0, 0, 1, 0, 0);
    mask.globalAlpha = 1;
    mask.globalCompositeOperation = 'source-over';
    mask.filter = 'none';
    mask.clearRect(0, 0, width, height);
    mask.setTransform(baseTransform);
    // In a preserved 3D context, keep the mask in the target's local plane;
    // projectSvgMaskBitmap applies the complete element and ancestor matrix.
    if (!clipProjection) applySvgElementTransform(mask, el);
    let clipWidth: number, clipHeight: number;
    if (bounds) {
      mask.translate(bounds.x, bounds.y);
      clipWidth = bounds.width; clipHeight = bounds.height;
    } else {
      const viewBox = svgRoot.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
      clipWidth = viewBox?.length === 4 && viewBox[2] > 0 ? viewBox[2] : num(svgRoot.getAttribute('width'), 300);
      clipHeight = viewBox?.length === 4 && viewBox[3] > 0 ? viewBox[3] : num(svgRoot.getAttribute('height'), 150);
    }
    if (!renderSvgClipPathElement(clipPath, mask, clipWidth, clipHeight)) return false;
    if (clipProjection && !projectSvgMaskBitmap(mask, ctx, clipProjection, el)) return false;

    layer.save();
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'destination-in';
    layer.filter = 'none';
    layer.drawImage(maskCanvas, 0, 0);
    layer.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(layerCanvas, 0, 0);
    ctx.restore();
    return true;
  } finally {
    svgClipRuleLayerDepth = depth;
  }
}

export function renderShape(
  el: Element, ctx: CanvasRenderingContext2D, gradients: Map<string, SvgPaintServer>, parentOpacity: number,
  svgRoot: Element = el, useStack: Set<string> = new Set(), parentProjection: Matrix4 | null = null,
  opacityIsolated = false, maskAlreadyApplied = false, filterAlreadyApplied = false,
  backendOrForceLocalText?: TextBackend | boolean,
  forceLocalTextOrClipRuleLayerApplied = false,
  clipRuleLayerWasApplied = false,
) {
  const textBackend = typeof backendOrForceLocalText === 'object' ? backendOrForceLocalText ?? undefined : undefined;
  const forceLocalText = typeof backendOrForceLocalText === 'boolean'
    ? backendOrForceLocalText : forceLocalTextOrClipRuleLayerApplied;
  const clipRuleLayerApplied = typeof backendOrForceLocalText === 'boolean'
    ? forceLocalTextOrClipRuleLayerApplied : clipRuleLayerWasApplied;
  const inheritedCanvasAlpha = ctx.globalAlpha;
  if (isSvgGeometryHidden(el)) return;
  if (!clipRuleLayerApplied && renderSvgMixedClipRuleLayer(el, ctx, gradients, parentOpacity, svgRoot, useStack,
    parentProjection, opacityIsolated, maskAlreadyApplied, filterAlreadyApplied, forceLocalText)) return;
  const tag = el.tagName;
  const ownOpacity = svgElementOpacity(el);
  if (!maskAlreadyApplied && renderSvgMaskLayer(el, ctx, gradients, parentOpacity, svgRoot, useStack,
    parentProjection, filterAlreadyApplied, textBackend)) return;
  if (!filterAlreadyApplied && renderSvgFilterLayer(el, ctx, gradients, parentOpacity, svgRoot, useStack,
    parentProjection, maskAlreadyApplied, opacityIsolated, textBackend)) return;
  if (!opacityIsolated && ownOpacity < 1 &&
      renderSvgOpacityLayer(el, ctx, ownOpacity, gradients, parentOpacity, svgRoot, useStack, parentProjection,
        maskAlreadyApplied, filterAlreadyApplied, textBackend)) return;
  const nonScalingStroke = (getOwnSvgProperty(el, 'vector-effect') ?? 'none').trim().toLowerCase() === 'non-scaling-stroke';
  const finalOpacity = parentOpacity * (opacityIsolated ? 1 : ownOpacity);
  const groupingOpacity = parentOpacity * ownOpacity;
  const extends3DContext = tag === 'g' && parentProjection !== null && hasPreserved3DContext({ style: el._computedStyle, opacity: groupingOpacity });
  const childProjection = extends3DContext
    ? matrix4Multiply(parentProjection, svgElementTransformMatrix(el))
    : null;
  let projectedGeometry: SvgProjectedGeometry | null = null;
  let projectedPathMatrix: Matrix4 | null = null;
  let projectedElementMatrix: Matrix4 | null = null;
  let projectedPathStrokeContours: Array<Array<[number, number]>> | null = null;
  let vectorEffectStrokeContours: Array<Array<[number, number]>> | null = null;

  ctx.save();
  if (finalOpacity < 1) ctx.globalAlpha = Math.max(0, Math.min(1, finalOpacity));
  if (forceLocalText) {
    // Rasterize SVG text in its own user plane before the caller projects it.
  } else if (extends3DContext) {
    // Keep nested preserve-3d groups in the shared projection; their local
    // transform is composed into the matrix passed to descendant graphics.
  } else {
    const ownTransform = forceLocalText ? [...IDENTITY4] as Matrix4 : svgElementTransformMatrix(el);
    const projected = parentProjection ? matrix4Multiply(parentProjection, ownTransform) : ownTransform;
    const projectiveInPlane = Math.abs(projected[3]) > 1e-10 || Math.abs(projected[7]) > 1e-10 ||
      Math.abs(projected[15] - 1) > 1e-10;
    // Chromium flattens a 3D transform applied directly to an SVG graphics
    // element to its 2D CTM. Preserve that SVG behavior here; transforms in an
    // active preserve-3d context still use the full projective geometry path.
    if (!parentProjection && projectiveInPlane) {
      applySvgElementTransform(ctx, el);
    } else if (parentProjection || projectiveInPlane) {
      if (!applySvgMatrix2D(ctx, projected)) {
        projectedElementMatrix = projected;
        if (tag === 'path') projectedPathMatrix = projected;
        else {
          const strokeWidth = getInheritedStrokeWidth(el);
          const stroke = getInheritedStroke(el);
          const dashArray = svgDashPattern(getInheritedAttr(el, 'stroke-dasharray') ?? getInheritedStyleAttr(el, 'stroke-dasharray'), el);
          const linecap = getInheritedAttr(el, 'stroke-linecap') ?? getInheritedStyleAttr(el, 'stroke-linecap') ?? 'butt';
          const linejoin = getInheritedAttr(el, 'stroke-linejoin') ?? getInheritedStyleAttr(el, 'stroke-linejoin') ?? 'miter';
          const miterLimit = Number.parseFloat(getInheritedAttr(el, 'stroke-miterlimit') ?? '4') || 4;
          const dashOffset = svgDashOffset(getInheritedAttr(el, 'stroke-dashoffset') ?? getInheritedStyleAttr(el, 'stroke-dashoffset'), el);
          projectedGeometry = projectSvgPrimitive(el, projected, strokeWidth,
            stroke !== null && stroke !== 'none', dashArray, linecap, linejoin, miterLimit, dashOffset, nonScalingStroke);
        }
        if (!projectedGeometry && !projectedPathMatrix && tag !== 'text') applySvgElementTransform(ctx, el);
      }
    } else if (!forceLocalText) {
      applySvgElementTransform(ctx, el);
    }
  }

  if (projectedGeometry && projectedGeometry.points.length < (projectedGeometry.close ? 3 : 2)) {
    ctx.restore();
    return;
  }

  const fill = getInheritedFill(el) ?? '#000';
  const stroke = getInheritedStroke(el);
  const strokeWidth = getInheritedStrokeWidth(el);
  const dashArray = svgDashPattern(getInheritedAttr(el, 'stroke-dasharray') ?? getInheritedStyleAttr(el, 'stroke-dasharray'), el);
  const dashOffset = svgDashOffset(getInheritedAttr(el, 'stroke-dashoffset') ?? getInheritedStyleAttr(el, 'stroke-dashoffset'), el);
  if (nonScalingStroke && stroke && stroke !== 'none' && strokeWidth > 0) {
    const canvasProjection = svgCanvasTransformMatrix(ctx);
    const deviceProjection = projectedElementMatrix
      ? matrix4Multiply(canvasProjection, projectedElementMatrix)
      : canvasProjection;
    const deviceStrokeWidth = strokeWidth * svgCanvasPixelRatio(ctx);
    const linecap = getInheritedAttr(el, 'stroke-linecap') ?? getInheritedStyleAttr(el, 'stroke-linecap') ?? 'butt';
    const linejoin = getInheritedAttr(el, 'stroke-linejoin') ?? getInheritedStyleAttr(el, 'stroke-linejoin') ?? 'miter';
    const miterLimit = Number.parseFloat(getInheritedAttr(el, 'stroke-miterlimit') ?? '4') || 4;
    if (tag === 'path') {
      if (!vectorEffectPathContext) vectorEffectPathContext = document.createElement('canvas').getContext('2d');
      const pathGeometry = vectorEffectPathContext
        ? pathD(vectorEffectPathContext, el.getAttribute('d') ?? '', deviceProjection,
          { width: deviceStrokeWidth, linecap, linejoin, miterLimit, dashArray, dashOffset, nonScalingStroke: true })
        : null;
      vectorEffectStrokeContours = pathGeometry?.strokeContours ?? null;
    } else {
      const geometry = projectSvgPrimitive(el, deviceProjection, deviceStrokeWidth, true, dashArray,
        linecap, linejoin, miterLimit, dashOffset, true);
      vectorEffectStrokeContours = geometry?.strokeContours ?? null;
    }
  }
  ctx.setLineDash(dashArray ?? []);
  ctx.lineDashOffset = dashOffset;
  let bbox: { x: number; y: number; w: number; h: number } | null = null;
  if (!clipRuleLayerApplied) {
    if (projectedElementMatrix) applySvgClipPath(ctx, el, svgRoot, projectedElementMatrix);
    else if (extends3DContext && childProjection) applySvgClipPath(ctx, el, svgRoot, childProjection);
    else if (tag !== 'svg') applySvgClipPath(ctx, el, svgRoot);
  }

  switch (tag) {
    case 'defs': case 'linearGradient': case 'radialGradient': case 'pattern': case 'clipPath': case 'mask': case 'style': case 'title': case 'desc':
      ctx.restore();
      return;
    case 'svg': {
      // svg anidado
      const w = num(el.getAttribute('width'), 100), h = num(el.getAttribute('height'), 100);
      renderSvgElement(el, ctx, 0, 0, w, h, gradients, svgRoot, useStack, textBackend);
      ctx.restore();
      return;
    }
    case 'g': {
      renderChildren(el, ctx, gradients, finalOpacity, svgRoot, useStack, childProjection, groupingOpacity, textBackend);
      ctx.restore();
      return;
    }
    case 'rect': {
      const x = num(el.getAttribute('x')), y = num(el.getAttribute('y'));
      const w = num(el.getAttribute('width')), h = num(el.getAttribute('height'));
      const rx = num(el.getAttribute('rx'), num(el.getAttribute('ry'), 0));
      ctx.beginPath();
      if (projectedGeometry) {
        bbox = svgProjectedBounds(projectedGeometry.points);
        ctx.moveTo(projectedGeometry.points[0][0], projectedGeometry.points[0][1]);
        for (let i = 1; i < projectedGeometry.points.length; i++) ctx.lineTo(projectedGeometry.points[i][0], projectedGeometry.points[i][1]);
        ctx.closePath();
      } else {
        bbox = { x, y, w, h };
        roundRectPath(ctx, x, y, w, h, rx);
      }
      break;
    }
    case 'circle': {
      const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy')), r = num(el.getAttribute('r'));
      ctx.beginPath();
      if (projectedGeometry) {
        bbox = svgProjectedBounds(projectedGeometry.points);
        ctx.moveTo(projectedGeometry.points[0][0], projectedGeometry.points[0][1]);
        for (let i = 1; i < projectedGeometry.points.length; i++) ctx.lineTo(projectedGeometry.points[i][0], projectedGeometry.points[i][1]);
        ctx.closePath();
      } else {
        bbox = { x: cx - r, y: cy - r, w: r * 2, h: r * 2 };
        ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
      }
      break;
    }
    case 'ellipse': {
      const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy'));
      const rx = num(el.getAttribute('rx')), ry = num(el.getAttribute('ry'));
      ctx.beginPath();
      if (projectedGeometry) {
        bbox = svgProjectedBounds(projectedGeometry.points);
        ctx.moveTo(projectedGeometry.points[0][0], projectedGeometry.points[0][1]);
        for (let i = 1; i < projectedGeometry.points.length; i++) ctx.lineTo(projectedGeometry.points[i][0], projectedGeometry.points[i][1]);
        ctx.closePath();
      } else {
        bbox = { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
        ctx.ellipse(cx, cy, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2);
      }
      break;
    }
    case 'line': {
      const x1 = num(el.getAttribute('x1')), y1 = num(el.getAttribute('y1'));
      const x2 = num(el.getAttribute('x2')), y2 = num(el.getAttribute('y2'));
      ctx.beginPath();
      if (projectedGeometry) {
        bbox = svgProjectedBounds(projectedGeometry.points);
        ctx.moveTo(projectedGeometry.points[0][0], projectedGeometry.points[0][1]);
        ctx.lineTo(projectedGeometry.points[1][0], projectedGeometry.points[1][1]);
      } else {
        bbox = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      break;
    }
    case 'polyline': case 'polygon': {
      const points = (el.getAttribute('points') ?? '').split(/[\s,]+/).map(parseFloat).filter(n => !isNaN(n));
      ctx.beginPath();
      if (projectedGeometry) {
        bbox = svgProjectedBounds(projectedGeometry.points);
        for (const subpath of projectedGeometry.subpaths ?? [{ points: projectedGeometry.points, close: projectedGeometry.close }]) {
          subpath.points.forEach(([x, y], index) => index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
          if (subpath.close) ctx.closePath();
        }
      } else {
        if (points.length >= 2) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (let index = 0; index + 1 < points.length; index += 2) {
            minX = Math.min(minX, points[index]); maxX = Math.max(maxX, points[index]);
            minY = Math.min(minY, points[index + 1]); maxY = Math.max(maxY, points[index + 1]);
          }
          bbox = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
        }
        for (let i = 0; i + 1 < points.length; i += 2) {
          if (i === 0) ctx.moveTo(points[i], points[i + 1]);
          else ctx.lineTo(points[i], points[i + 1]);
          trackPoint(points[i], points[i + 1]);
        }
      }
      if (projectedGeometry ? projectedGeometry.close : tag === 'polygon') ctx.closePath();
      break;
    }
    case 'path': {
      const linecap = getInheritedAttr(el, 'stroke-linecap') ?? getInheritedStyleAttr(el, 'stroke-linecap') ?? 'butt';
      const linejoin = getInheritedAttr(el, 'stroke-linejoin') ?? getInheritedStyleAttr(el, 'stroke-linejoin') ?? 'miter';
      const miterLimit = Number.parseFloat(getInheritedAttr(el, 'stroke-miterlimit') ?? '4') || 4;
      const pathGeometry = pathD(ctx, el.getAttribute('d') ?? '', projectedPathMatrix ?? undefined,
        projectedPathMatrix && stroke && stroke !== 'none'
          ? { width: strokeWidth, linecap, linejoin, miterLimit, dashArray, dashOffset, nonScalingStroke }
          : undefined);
      bbox = pathGeometry;
      projectedPathStrokeContours = pathGeometry?.strokeContours ?? null;
      break;
    }
    case 'text': {
      if (projectedElementMatrix) {
        if (renderProjectedSvgText(el, ctx, gradients, parentOpacity, svgRoot, useStack,
          projectedElementMatrix, opacityIsolated, inheritedCanvasAlpha, textBackend)) {
          ctx.restore();
          return;
        }
        const inverseW = Math.abs(projectedElementMatrix[15]) > 1e-10 ? 1 / projectedElementMatrix[15] : 1;
        ctx.transform(projectedElementMatrix[0] * inverseW, projectedElementMatrix[1] * inverseW,
          projectedElementMatrix[4] * inverseW, projectedElementMatrix[5] * inverseW,
          projectedElementMatrix[12] * inverseW, projectedElementMatrix[13] * inverseW);
      }
      const glyphs = svgTextGlyphs(el);
      if (!glyphs.length) { ctx.restore(); return; }
      const chunks: Array<{ owner: Element; text: string; width: number }> = [];
      for (const glyph of glyphs) {
        const previous = chunks[chunks.length - 1];
        if (previous?.owner === glyph.owner) previous.text += glyph.value;
        else chunks.push({ owner: glyph.owner, text: glyph.value, width: 0 });
      }
      let totalWidth = 0;
      for (const chunk of chunks) {
        svgTextFont(chunk.owner, ctx);
        chunk.width = svgTextWidth(chunk.text, chunk.owner, ctx, textBackend);
        totalWidth += chunk.width;
      }
      const glyphBaseAdvances = new Map<SvgTextGlyph, number>();
      for (let index = 0; index < glyphs.length;) {
        const first = glyphs[index];
        const run: SvgTextGlyph[] = [];
        let text = '';
        while (index < glyphs.length && glyphs[index].owner === first.owner && glyphs[index].textPath === first.textPath) {
          run.push(glyphs[index++]);
          text += run[run.length - 1].value;
        }
        svgTextFont(first.owner, ctx);
        let prefix = '', previousWidth = 0;
        for (const item of run) {
          prefix += item.value;
          const width = svgTextWidth(prefix, first.owner, ctx, textBackend);
          glyphBaseAdvances.set(item, Math.max(0, width - previousWidth));
          previousWidth = width;
        }
      }
      const glyphAdjustments = new Map<SvgTextGlyph, { scale: number; spacing: number }>();
      const textScopes = [...new Set(glyphs.flatMap(glyph => glyph.positions.map(scope => scope.element)))];
      for (const scope of textScopes) {
        const rawLength = scope.getAttribute('textLength');
        if (rawLength === null) continue;
        const scopedGlyphs = glyphs.filter(glyph => glyph.positions.some(position => position.element === scope));
        if (!scopedGlyphs.length) continue;
        const targetLength = svgTextCoordinate(rawLength, scope, 'x');
        if (targetLength === null || targetLength < 0) continue;
        let naturalLength = 0;
        for (let index = 0; index < scopedGlyphs.length;) {
          const first = scopedGlyphs[index];
          let run = '';
          while (index < scopedGlyphs.length && scopedGlyphs[index].owner === first.owner && scopedGlyphs[index].textPath === first.textPath) {
            run += scopedGlyphs[index++].value;
          }
          svgTextFont(first.owner, ctx);
          naturalLength += svgTextWidth(run, first.owner, ctx, textBackend);
        }
        if (naturalLength <= 0) continue;
        const lengthAdjust = (scope.getAttribute('lengthAdjust') ?? 'spacing').trim().toLowerCase();
        const scale = lengthAdjust === 'spacingandglyphs' ? targetLength / naturalLength : 1;
        const extraSpacing = lengthAdjust === 'spacing' && scopedGlyphs.length > 1
          ? (targetLength - naturalLength) / (scopedGlyphs.length - 1) : 0;
        scopedGlyphs.forEach((glyph, index) => {
          const current = glyphAdjustments.get(glyph) ?? { scale: 1, spacing: 0 };
          current.scale *= scale;
          if (index > 0) current.spacing += extraSpacing;
          glyphAdjustments.set(glyph, current);
        });
      }
      const hasTextRotation = glyphs.some(glyph => glyph.positions.some(position => position.element.hasAttribute('rotate')));
      const hasCharacterLayout = hasTextRotation || glyphAdjustments.size > 0;
      if (glyphAdjustments.size) {
        totalWidth = glyphs.reduce((sum, glyph) => {
          const adjustment = glyphAdjustments.get(glyph) ?? { scale: 1, spacing: 0 };
          return sum + (glyphBaseAdvances.get(glyph) ?? 0) * adjustment.scale + adjustment.spacing;
        }, 0);
      }
      const anchor = (getInheritedAttr(el, 'text-anchor') ?? 'start').trim().toLowerCase();
      let cursorX = svgTextCoordinate(svgTextCoordinateList(el, 'x')[0] ?? el.getAttribute('x') ?? '0', el, 'x') ?? 0;
      let cursorY = svgTextCoordinate(svgTextCoordinateList(el, 'y')[0] ?? el.getAttribute('y') ?? '0', el, 'y') ?? 0;
      if (anchor === 'middle') cursorX -= totalWidth / 2;
      else if (anchor === 'end') cursorX -= totalWidth;
      const paintTextRun = (owner: Element, text: string, x: number, y: number) => {
        if (!text) return;
        const { size } = svgTextFont(owner, ctx);
        const metrics = ctx.measureText(text);
        const ascent = metrics.actualBoundingBoxAscent || size * 0.8;
        const descent = metrics.actualBoundingBoxDescent || size * 0.2;
        const runBounds = {
          x: x - (metrics.actualBoundingBoxLeft || 0), y: y - ascent,
          w: svgTextWidth(text, owner, ctx, textBackend), h: ascent + descent,
        };
        const runFill = getInheritedFill(owner) ?? '#000';
        const runStroke = getInheritedStroke(owner);
        const runStrokeWidth = getInheritedStrokeWidth(owner);
        const runNonScalingStroke = nonScalingStroke ||
          (getOwnSvgProperty(owner, 'vector-effect') ?? '').trim().toLowerCase() === 'non-scaling-stroke';
        const textAlpha = ctx.globalAlpha;
        ctx.textBaseline = 'alphabetic';
        for (const paint of svgPaintOrder(owner)) {
          if (paint === 'fill' && runFill !== 'none') {
            ctx.fillStyle = applyPaint(ctx, runFill, gradients, runBounds, '#000', svgRoot, useStack, owner) as string | CanvasGradient | CanvasPattern;
            ctx.globalAlpha = textAlpha * svgAlpha(getInheritedAttr(owner, 'fill-opacity') ?? getInheritedStyleAttr(owner, 'fill-opacity'));
            ctx.fillText(text, x, y);
            ctx.globalAlpha = textAlpha;
          } else if (paint === 'stroke' && runStroke && runStroke !== 'none') {
            ctx.strokeStyle = applyPaint(ctx, runStroke, gradients, runBounds, '#000', svgRoot, useStack, owner) as string | CanvasGradient | CanvasPattern;
            if (runNonScalingStroke) {
              // Canvas scales text outlines with the current transform. SVG's
              // non-scaling-stroke keeps their screen-space width and dash
              // lengths fixed, so compensate for the affine scale here.
              const transform = ctx.getTransform();
              const determinant = transform.a * transform.d - transform.b * transform.c;
              const scale = Math.sqrt(Math.abs(determinant));
              const strokeScale = scale > 1e-8 ? svgCanvasPixelRatio(ctx) / scale : 1;
              ctx.lineWidth = runStrokeWidth * strokeScale;
              ctx.setLineDash((dashArray ?? []).map(value => value * strokeScale));
              ctx.lineDashOffset = dashOffset * strokeScale;
              ctx.lineCap = (getInheritedAttr(owner, 'stroke-linecap') ?? 'butt') as CanvasLineCap;
              ctx.lineJoin = (getInheritedAttr(owner, 'stroke-linejoin') ?? 'miter') as CanvasLineJoin;
              ctx.miterLimit = Number.parseFloat(getInheritedAttr(owner, 'stroke-miterlimit') ?? '4') || 4;
            } else {
              ctx.lineWidth = runStrokeWidth;
            }
            ctx.globalAlpha = textAlpha * svgAlpha(getInheritedAttr(owner, 'stroke-opacity') ?? getInheritedStyleAttr(owner, 'stroke-opacity'));
            ctx.strokeText(text, x, y);
            ctx.globalAlpha = textAlpha;
          }
        }
      };
      const paintTextGlyph = (glyph: SvgTextGlyph, x: number, y: number, scale: number, rotation: number) => {
        ctx.save();
        ctx.translate(x, y);
        if (rotation) ctx.rotate(rotation);
        if (scale !== 1) ctx.scale(scale, 1);
        paintTextRun(glyph.owner, glyph.value, 0, 0);
        ctx.restore();
      };
      const glyphRotation = (glyph: SvgTextGlyph): number => {
        return svgTextGlyphRotation(glyph);
      };
      ctx.textBaseline = 'alphabetic';
      const textPathOffsets = new Map<Element, { metrics: SvgTextPathMetrics; distance: number; advances: Map<SvgTextGlyph, number> } | null>();
      const pathTextState = (textPath: Element) => {
        if (textPathOffsets.has(textPath)) return textPathOffsets.get(textPath) ?? null;
        const metrics = svgTextPathMetrics(textPath, el);
        if (!metrics) { textPathOffsets.set(textPath, null); return null; }
        const pathGlyphs = glyphs.filter(item => item.textPath === textPath);
        const pathChunks: Array<{ owner: Element; glyphs: SvgTextGlyph[]; text: string }> = [];
        for (const item of pathGlyphs) {
          const last = pathChunks[pathChunks.length - 1];
          if (last?.owner === item.owner) { last.text += item.value; last.glyphs.push(item); }
          else pathChunks.push({ owner: item.owner, glyphs: [item], text: item.value });
        }
        const advances = new Map<SvgTextGlyph, number>();
        const totalPathTextWidth = pathChunks.reduce((sum, chunk) => {
          for (const item of chunk.glyphs) {
            const adjustment = glyphAdjustments.get(item) ?? { scale: 1, spacing: 0 };
            // pathLength calibrates authored distances (such as startOffset), not
            // the actual advance of the text glyphs laid along the path.
            const advance = (glyphBaseAdvances.get(item) ?? 0) * adjustment.scale + adjustment.spacing;
            advances.set(item, advance);
            sum += advance;
          }
          return sum;
        }, 0);
        const rawOffset = (getOwnSvgProperty(textPath, 'startOffset') ?? '0').trim();
        const distance = rawOffset.endsWith('%')
          ? Number.parseFloat(rawOffset) * metrics.length / 100
          : (svgTextCoordinate(rawOffset, textPath, 'x') ?? 0) * metrics.distanceScale;
        const textAnchor = (getInheritedAttr(textPath, 'text-anchor') ?? 'start').trim().toLowerCase();
        const anchorShift = textAnchor === 'middle' ? totalPathTextWidth / 2 : textAnchor === 'end' ? totalPathTextWidth : 0;
        const state = { metrics, distance: distance - anchorShift, advances };
        textPathOffsets.set(textPath, state);
        return state;
      };
      let glyphIndex = 0;
      while (glyphIndex < glyphs.length) {
        const glyph = glyphs[glyphIndex];
        if (glyph.textPath) {
          const state = pathTextState(glyph.textPath);
          if (state) {
            let dx = 0, dy = 0;
            for (const scope of glyph.positions) {
              for (const axis of ['dx', 'dy'] as const) {
                const raw = svgTextCoordinateList(scope.element, axis)[scope.index];
                if (raw === undefined) continue;
                const offset = svgTextCoordinate(raw, scope.element, axis === 'dx' ? 'x' : 'y');
                if (offset !== null) { if (axis === 'dx') dx += offset; else dy += offset; }
              }
            }
            state.distance += dx;
            const { metrics } = state;
            if (state.distance >= 0 && state.distance <= metrics.length) {
              const point = metrics.pointAtLength(state.distance);
              const before = metrics.pointAtLength(Math.max(0, state.distance - 0.25));
              const after = metrics.pointAtLength(Math.min(metrics.length, state.distance + 0.25));
              const angle = Math.atan2(after.y - before.y, after.x - before.x);
              ctx.save();
              ctx.translate(point.x, point.y);
              ctx.rotate(angle + glyphRotation(glyph));
              const adjustment = glyphAdjustments.get(glyph) ?? { scale: 1, spacing: 0 };
              if (adjustment.scale !== 1) ctx.scale(adjustment.scale, 1);
              paintTextRun(glyph.owner, glyph.value, 0, dy);
              ctx.restore();
              state.distance += state.advances.get(glyph) ?? 0;
            }
          }
          glyphIndex++;
          continue;
        }
        let positioned = false;
        for (const scope of glyph.positions) {
          for (const axis of ['x', 'y', 'dx', 'dy'] as const) {
            const values = svgTextCoordinateList(scope.element, axis);
            const raw = values[scope.index];
            if (raw === undefined) continue;
            if (scope.element === el && scope.index === 0 && (axis === 'x' || axis === 'y')) continue;
            const coordinate = svgTextCoordinate(raw, scope.element, axis === 'x' || axis === 'dx' ? 'x' : 'y');
            if (coordinate === null) continue;
            if (axis === 'x') cursorX = coordinate;
            else if (axis === 'y') cursorY = coordinate;
            else if (axis === 'dx') cursorX += coordinate;
            else cursorY += coordinate;
            positioned = true;
          }
        }
        if (hasCharacterLayout) {
          const adjustment = glyphAdjustments.get(glyph) ?? { scale: 1, spacing: 0 };
          paintTextGlyph(glyph, cursorX, cursorY, adjustment.scale, glyphRotation(glyph));
          cursorX += (glyphBaseAdvances.get(glyph) ?? 0) * adjustment.scale + adjustment.spacing;
          glyphIndex++;
          continue;
        }
        if (positioned) {
          const owner = glyph.owner;
          const value = glyph.value;
          paintTextRun(owner, value, cursorX, cursorY);
          svgTextFont(owner, ctx);
          cursorX += svgTextWidth(value, owner, ctx, textBackend);
          glyphIndex++;
          continue;
        }
        let run = glyph.value;
        const owner = glyph.owner;
        glyphIndex++;
        while (glyphIndex < glyphs.length && glyphs[glyphIndex].owner === owner &&
          !glyphs[glyphIndex].positions.some(scope => ['x', 'y', 'dx', 'dy'].some(axis => {
            const values = svgTextCoordinateList(scope.element, axis);
            return values[scope.index] !== undefined;
          }))) {
          run += glyphs[glyphIndex++].value;
        }
        paintTextRun(owner, run, cursorX, cursorY);
        svgTextFont(owner, ctx);
        cursorX += svgTextWidth(run, owner, ctx, textBackend);
      }
      ctx.restore();
      return;
    }
    case 'use': {
      const href = el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '';
      const hash = href.lastIndexOf('#');
      let id = hash >= 0 ? href.slice(hash + 1) : '';
      try { id = decodeURIComponent(id); } catch { /* Keep partially escaped fragment IDs. */ }
      const documentReference = hash >= 0 ? href.slice(0, hash).trim() : '';
      const useKey = documentReference ? href : id;
      if (!id || useStack.has(useKey)) {
        ctx.restore();
        return;
      }
      let source = documentReference ? null : findSvgId(svgRoot, id);
      if (!source && documentReference) {
        for (const tag of ['g', 'symbol', 'svg', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'use', 'a']) {
          source = resolveSvgCssReference(el, href, tag, undefined, undefined, ['href']);
          if (source) break;
        }
      }
      if (!source || source.tagName === 'defs' || source.tagName === 'symbol' && source === svgRoot) {
        ctx.restore();
        return;
      }
      let sourceRoot: Element = source;
      while (sourceRoot.parentElement?.namespace === 'svg') sourceRoot = sourceRoot.parentElement;
      if (sourceRoot.tagName !== 'svg') sourceRoot = svgRoot;
      const sourceGradients = sourceRoot === svgRoot
        ? gradients : new Map([...gradients, ...collectGradients(sourceRoot)]);
      const clone = source.cloneNode(true) as Element;
      copyUseInheritance(source, el, clone);
      const nextStack = new Set(useStack);
      nextStack.add(useKey);
      if (documentReference) nextStack.add(id);
      const useX = num(el.getAttribute('x')), useY = num(el.getAttribute('y'));
      if (source.tagName === 'symbol' || source.tagName === 'svg') {
        const width = num(el.getAttribute('width'), num(source.getAttribute('width'), 100));
        const height = num(el.getAttribute('height'), num(source.getAttribute('height'), 100));
        if (source.tagName === 'symbol') {
          clone.setAttribute('width', String(width));
          clone.setAttribute('height', String(height));
        }
        renderSvgElement(clone, ctx, useX, useY, width, height, sourceGradients, sourceRoot, nextStack, textBackend);
      } else {
        ctx.translate(useX, useY);
        renderShape(clone, ctx, sourceGradients, 1, sourceRoot, nextStack, null, false, false, false, textBackend);
      }
      ctx.restore();
      return;
    }
    default: {
      // elemento desconocido: seguir recorriendo hijos
      renderChildren(el, ctx, gradients, finalOpacity, svgRoot, useStack, null, finalOpacity, textBackend);
      ctx.restore();
      return;
    }
  }

  let markersPainted = false;
  const retraceShapePath = () => {
    ctx.beginPath();
    if (projectedGeometry) {
      for (const subpath of projectedGeometry.subpaths ?? [{ points: projectedGeometry.points, close: projectedGeometry.close }]) {
        subpath.points.forEach(([x, y], index) => index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
        if (subpath.close) ctx.closePath();
      }
      return;
    }
    if (projectedPathMatrix && tag === 'path') {
      pathD(ctx, el.getAttribute('d') ?? '', projectedPathMatrix);
      return;
    }
    switch (tag) {
      case 'rect': {
        const x = num(el.getAttribute('x')), y = num(el.getAttribute('y'));
        const w = num(el.getAttribute('width')), h = num(el.getAttribute('height'));
        roundRectPath(ctx, x, y, w, h, num(el.getAttribute('rx'), num(el.getAttribute('ry'), 0)));
        break;
      }
      case 'circle': {
        const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy')), r = num(el.getAttribute('r'));
        ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
        break;
      }
      case 'ellipse': {
        const cx = num(el.getAttribute('cx')), cy = num(el.getAttribute('cy'));
        ctx.ellipse(cx, cy, Math.max(0, num(el.getAttribute('rx'))), Math.max(0, num(el.getAttribute('ry'))), 0, 0, Math.PI * 2);
        break;
      }
      case 'line':
        ctx.moveTo(num(el.getAttribute('x1')), num(el.getAttribute('y1')));
        ctx.lineTo(num(el.getAttribute('x2')), num(el.getAttribute('y2')));
        break;
      case 'polyline': case 'polygon': {
        const points = (el.getAttribute('points') ?? '').split(/[\s,]+/).map(parseFloat).filter(Number.isFinite);
        for (let index = 0; index + 1 < points.length; index += 2) {
          if (index === 0) ctx.moveTo(points[index], points[index + 1]);
          else ctx.lineTo(points[index], points[index + 1]);
        }
        if (tag === 'polygon') ctx.closePath();
        break;
      }
      case 'path': pathD(ctx, el.getAttribute('d') ?? ''); break;
    }
  };

  // SVG paint-order controls whether the outline covers the fill at their overlap.
  const paintFill = () => {
    if (fill === 'none') return;
    if (markersPainted) retraceShapePath();
    ctx.fillStyle = applyPaint(ctx, fill, gradients, bbox, '#000', svgRoot, useStack, el, projectedElementMatrix) as any;
    const fillRule = (getInheritedAttr(el, 'fill-rule') ?? getInheritedStyleAttr(el, 'fill-rule') ?? 'nonzero').toLowerCase();
    const paintAlpha = ctx.globalAlpha;
    ctx.globalAlpha = paintAlpha * svgAlpha(getInheritedAttr(el, 'fill-opacity') ?? getInheritedStyleAttr(el, 'fill-opacity'));
    try { ctx.fill(fillRule === 'evenodd' ? 'evenodd' : 'nonzero'); }
    catch { ctx.fill(); }
    ctx.globalAlpha = paintAlpha;
  };
  const paintStroke = () => {
    if (!stroke || stroke === 'none') return;
    if (markersPainted) retraceShapePath();
    const deviceStrokeContours = vectorEffectStrokeContours?.length ? vectorEffectStrokeContours : null;
    const strokeContours = deviceStrokeContours ?? projectedGeometry?.strokeContours ?? projectedPathStrokeContours;
    let strokeBounds = bbox;
    if (projectedElementMatrix && bbox && strokeContours?.length && !deviceStrokeContours) {
      const points = strokeContours.flat();
      if (points.length) {
        const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
        const left = Math.min(bbox.x, ...xs), top = Math.min(bbox.y, ...ys);
        const right = Math.max(bbox.x + bbox.w, ...xs), bottom = Math.max(bbox.y + bbox.h, ...ys);
        strokeBounds = { x: left - 1, y: top - 1, w: right - left + 2, h: bottom - top + 2 };
      }
    }
    const strokePaint = applyPaint(ctx, stroke, gradients, strokeBounds, '#000', svgRoot, useStack, el, projectedElementMatrix) as any;
    const paintAlpha = ctx.globalAlpha;
    ctx.globalAlpha = paintAlpha * svgAlpha(getInheritedAttr(el, 'stroke-opacity') ?? getInheritedStyleAttr(el, 'stroke-opacity'));
    if (strokeContours?.length) {
      const previousTransform = deviceStrokeContours ? ctx.getTransform() : null;
      if (previousTransform) ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = strokePaint;
      ctx.beginPath();
      for (const contour of strokeContours) {
        ctx.moveTo(contour[0][0], contour[0][1]);
        for (let i = 1; i < contour.length; i++) ctx.lineTo(contour[i][0], contour[i][1]);
        ctx.closePath();
      }
      const fillRule = projectedGeometry?.strokeFillRule ?? 'nonzero';
      try { ctx.fill(fillRule); } catch { ctx.fill(); }
      if (previousTransform) ctx.setTransform(previousTransform);
    } else {
      ctx.strokeStyle = strokePaint;
      ctx.lineWidth = strokeWidth;
      const linejoin = getInheritedAttr(el, 'stroke-linejoin') ?? 'miter';
      ctx.lineJoin = linejoin as CanvasLineJoin;
      ctx.miterLimit = Math.max(1, Number.parseFloat(getInheritedAttr(el, 'stroke-miterlimit') ?? '4') || 4);
      const linecap = getInheritedAttr(el, 'stroke-linecap') ?? 'butt';
      ctx.lineCap = linecap as CanvasLineCap;
      ctx.stroke();
    }
    ctx.globalAlpha = paintAlpha;
  };
  for (const paint of svgPaintOrder(el)) {
    if (paint === 'fill') paintFill();
    else if (paint === 'stroke') paintStroke();
    else if (paint === 'markers') {
      renderSvgMarkers(el, ctx, gradients, svgRoot, useStack, strokeWidth);
      markersPainted = true;
    }
  }
  ctx.restore();
}

let _trackMinX = 0, _trackMinY = 0, _trackMaxX = 0, _trackMaxY = 0;
function trackPoint(x: number, y: number) {
  _trackMinX = Math.min(_trackMinX, x);
  _trackMinY = Math.min(_trackMinY, y);
  _trackMaxX = Math.max(_trackMaxX, x);
  _trackMaxY = Math.max(_trackMaxY, y);
}

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  if (rr <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** Calcula el tamaño natural de un SVG externo (para <img>). */
export function svgNaturalSize(svgEl: Element): { width: number; height: number } {
  const w = parseFloat(svgEl.getAttribute('width') ?? '');
  const h = parseFloat(svgEl.getAttribute('height') ?? '');
  if (!isNaN(w) && !isNaN(h)) return { width: w, height: h };
  const vb = (svgEl.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(parseFloat);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { width: vb[2], height: vb[3] };
  return { width: 300, height: 150 };
}
