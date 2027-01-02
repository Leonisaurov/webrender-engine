// Paint Engine — convierte el árbol de cajas en un orden de pintura correcto
// (stacking contexts, z-index, fases CSS) y lo dibuja con Canvas 2D:
// fondos (color/gradientes/imagen), bordes con radios, sombras, texto,
// imágenes (object-fit), SVG, transforms, opacidad, clipping por overflow
// y scrollbars.

import { Element } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { ImageSetCandidate, orderImageSetImages, parseImageSet } from '../css/image-set';
import { BorderImageComponent, CrossFadeInput, parseBorderImageCrossFade } from '../css/image-functions';
import { Box, GapRuleSegment, InlineFragment, OverflowClipGeometry, getOverflowClipGeometry, resizeControlGeometry } from '../layout/box';
import { gapRuleLookup } from '../css/gap-rules';
import { GradientImage, GradientStop, Matrix2D, Matrix4, IDENTITY4, matrix4Multiply, matrix4Translation, Color, colorToCss, isDarkColorScheme, mixColors, normalizedGradientStops, parseColor, parseGradient, parseLengthValue, resolveCssPosition, resolveCssTransformOrigin, resolveLength, splitTopLevel, splitWhitespaceTopLevel } from '../css/values';
import { renderSvgElement, renderSvgMaskElement, renderSvgClipPathElement, svgNaturalSize } from '../svg/svgrender';
import { roundRectPath } from '../svg/svgrender';
import { applyCanvasFontProperties, applyTextTransform, measureText, fontMetrics, layoutLines, segmentText, tabularDigitAdvance, FontStyle, TextBackend } from '../text/metrics';
import { singleLineTextControl, caretUsable, collapsedCaret, singleLineCaretGeometry, controlFontStyle, controlSelection } from '../text/control-caret';
import { applyBasicClipPath } from '../css/clip-path';
import { cssReferenceBaseUrl, resolveSvgCssReference } from '../css/svg-reference';
import { pageCanvasSurface } from '../graphics/canvas2d';
import { touchesDamage, type Rect } from '../graphics/damage';
import { hasPreserved3DContext } from '../css/preserve-3d';
import { establishesFixedContainingBlock } from '../css/containing-block';

const CSS_BLEND_OPERATIONS = new Set([
  'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter',
]);
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const CSS_URL_FUNCTION = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi;
const SVG_FILTER_STYLE_PROPERTIES = [
  'color', 'color-interpolation-filters', 'flood-color', 'flood-opacity', 'lighting-color',
] as const;
let decorationGraphemeSegmenter: any = null;

function textDecorationGraphemes(text: string): string[] {
  const Segmenter = (Intl as any).Segmenter;
  if (!Segmenter) return Array.from(text);
  if (!decorationGraphemeSegmenter) decorationGraphemeSegmenter = new Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(decorationGraphemeSegmenter.segment(text), (part: any) => part.segment as string);
}
let nextFilterMirrorNamespace = 1;

function unescapeCssReference(value: string): string {
  return value.replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[\t\n\f\r ])?|\\([\s\S])/g,
    (_match, hex: string | undefined, escaped: string | undefined) => {
      if (!hex) return escaped ?? '';
      const codePoint = parseInt(hex, 16);
      return codePoint === 0 || codePoint > 0x10ffff || codePoint >= 0xd800 && codePoint <= 0xdfff
        ? '\ufffd' : String.fromCodePoint(codePoint);
    });
}

function rewriteLocalSvgReferences(value: string, ids: Map<string, string>): string {
  const withUrls = value.replace(CSS_URL_FUNCTION, (whole, doubleQuoted: string | undefined,
    singleQuoted: string | undefined, unquoted: string | undefined) => {
    const payload = (doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim();
    if (!payload.startsWith('#')) return whole;
    const target = ids.get(unescapeCssReference(payload.slice(1)));
    return target ? `url(#${target})` : whole;
  });
  const trimmed = withUrls.trim();
  if (trimmed.startsWith('#')) {
    const target = ids.get(unescapeCssReference(trimmed.slice(1)));
    if (target) return `${withUrls.slice(0, withUrls.indexOf(trimmed))}#${target}`;
  }
  return withUrls;
}

function matrixHas3DComponent(matrix: Matrix4): boolean {
  return matrix[2] !== 0 || matrix[3] !== 0 || matrix[6] !== 0 || matrix[7] !== 0 ||
    matrix[8] !== 0 || matrix[9] !== 0 || matrix[10] !== 1 || matrix[11] !== 0 ||
    matrix[14] !== 0 || matrix[15] !== 1;
}

function matrixNeedsProjectiveRaster(matrix: Matrix4): boolean {
  return Math.abs(matrix[3]) > 1e-10 || Math.abs(matrix[7]) > 1e-10 || Math.abs(matrix[11]) > 1e-10;
}

function projectPoint(matrix: Matrix4, x: number, y: number, z = 0): { x: number; y: number; z: number; w: number } | null {
  const px = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
  const py = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
  const pz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  if (!Number.isFinite(px + py + pz + w) || Math.abs(w) < 1e-5) return null;
  return { x: px / w, y: py / w, z: pz / w, w };
}

function affineForTriangle(
  source: [[number, number], [number, number], [number, number]],
  target: [[number, number], [number, number], [number, number]],
): [number, number, number, number, number, number] | null {
  const [[x0, y0], [x1, y1], [x2, y2]] = source;
  const [[u0, v0], [u1, v1], [u2, v2]] = target;
  const det = x0 * (y1 - y2) + x1 * (y2 - y0) + x2 * (y0 - y1);
  if (Math.abs(det) < 1e-8) return null;
  const a = (u0 * (y1 - y2) + u1 * (y2 - y0) + u2 * (y0 - y1)) / det;
  const c = (u0 * (x2 - x1) + u1 * (x0 - x2) + u2 * (x1 - x0)) / det;
  const e = (u0 * (x1 * y2 - x2 * y1) + u1 * (x2 * y0 - x0 * y2) + u2 * (x0 * y1 - x1 * y0)) / det;
  const b = (v0 * (y1 - y2) + v1 * (y2 - y0) + v2 * (y0 - y1)) / det;
  const d = (v0 * (x2 - x1) + v1 * (x0 - x2) + v2 * (x1 - x0)) / det;
  const f = (v0 * (x1 * y2 - x2 * y1) + v1 * (x2 * y0 - x0 * y2) + v2 * (x0 * y1 - x1 * y0)) / det;
  return [a, b, c, d, e, f];
}

function cssImageUrl(value: string): string | null {
  const match = value.trim().match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)$/i);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : null;
}

function expandFourSides<T>(values: T[], fallback: T): [T, T, T, T] {
  const [a = fallback, b = a, c = a, d = b] = values;
  return [a, b, c, d];
}

function applyLuminanceToMask(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const pixels = ctx.getImageData(0, 0, width, height);
    const data = pixels.data;
    const linear = (v: number) => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    for (let i = 0; i < data.length; i += 4) {
      const luminance = 0.2126 * linear(data[i] / 255) + 0.7152 * linear(data[i + 1] / 255) + 0.0722 * linear(data[i + 2] / 255);
      data[i + 3] = Math.round(data[i + 3] * luminance);
    }
    ctx.putImageData(pixels, 0, 0);
    return true;
  } catch {
    // Cross-origin sources without CORS still work as alpha masks, but Canvas
    // cannot read their colors to apply luminance mode.
    return false;
  }
}

function applyTextFontProperties(ctx: CanvasRenderingContext2D, style: ComputedStyle): void {
  applyCanvasFontProperties(ctx, {
    fontStretch: style.get('font-stretch'),
    fontKerning: style.get('font-kerning'),
    fontVariantCaps: style.get('font-variant-caps'),
    textRendering: style.get('text-rendering'),
  });
}

export interface PaintOptions {
  /** scroll del documento (root scroller) */
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  damageRects?: readonly Rect[];
  /** resaltados de devtools */
  highlightElement?: Element | null;
  hoverElement?: Element | null;
  /** elementos fixed se pintan sin scroll */
  showScrollbars?: boolean;
  inspectMode?: boolean;
  /** versión de estilos para las cachés de capas (blur/sombras) */
  styleVersion?: number;
  /** Cambia cuando puede cambiar el contenido bajo un backdrop estático. */
  backdropRevision?: number;
  /** rango de texto seleccionado como offsets UTF-16 del documento */
  selectionRange?: { start: number; end: number } | null;
}

interface PaintedRun {
  element: Element;
  font: string;
  letterSpacing: number | null;
  color: string;
  decoration: string;
  text: string;
  x: number;
  y: number;   // baseline
}

interface TextPaintInfo {
  font: string;
  fill: string;
  letterSpacing: number | null;
  clipText: boolean;
  bgImages: any[];
  shadows: Array<{ color: string; blur: number; x: number; y: number }>;
  fontSize: number;
  decoration: string;
}

export class PaintEngine {
  private ctx: CanvasRenderingContext2D;
  private imageResolver: (url: string) => HTMLImageElement | null;
  private readonly textBackend?: TextBackend;
  private paintingTopLayerDialog = false;
  private selectionRange: { start: number; end: number } | null = null;
  private selectionTextOffsets = new Map<object, number>();
  private paintedRunsWithStyle: PaintedRun[] = [];
  stats = { boxes: 0, runs: 0, timeMs: 0, partial: false, damagePixels: 0, backdropFallbacks: 0, backdropFallbackReason: '' };
  /** Last-frame diagnostic: the cropped scratch never exceeds the legacy viewport allocation. */
  readonly isolatedBlurStats = { croppedGroups: 0, sourcePixels: 0, fullPixels: 0 };
  /** sondeo: qué cajas pintan sobre un punto dado (debug) */
  probePoint: { x: number; y: number } | null = null;
  /** caché de capas difuminadas (filter: blur) — key uid|w|h|blur|ver */
  private blurLayerCache = new Map<string, HTMLCanvasElement>();
  /** Scratch surface de captura reutilizada para `backdrop-filter: blur()`. */
  private backdropSource: HTMLCanvasElement | null = null;
  private backdropLayerCache = new WeakMap<Box, { key: string; canvas: HTMLCanvasElement }>();
  private dialogBackdropBoxes = new WeakMap<Element, Box>();
  /** caché de sombras exteriores (offscreen) — key uid|w|h|shadows|ver */
  private shadowCache = new Map<string, HTMLCanvasElement>();
  /** Scratch mask source used to blur spread box shadows without a hard rim. */
  private shadowScratch: HTMLCanvasElement | null = null;
  /** Reduced-resolution buffer for alpha-correct projective warps at high DPR. */
  private alphaWarpScratch: HTMLCanvasElement | null = null;
  /** Reused device-pixel raster for canvas-only partial repaint. */
  private damageScratch: HTMLCanvasElement | null = null;
  /**
   * Caché de rasterizado de SVG externos (<img src="x.svg">). Rasterizar un
   * SVG con el renderizador propio cuesta decenas de ms y el contenido no
   * cambia entre frames; solo depende del tamaño en px, el dpr y el árbol.
   * Con animaciones activas esto era el mayor coste de pintado.
   */
  private svgRasterCache = new Map<string, { canvas: HTMLCanvasElement; w: number; h: number }>();
  private paintVersion = 0;
  /** fondos estáticos (color + gradientes) rasterizados una vez */
  private backgroundCache = new Map<string, HTMLCanvasElement>();
  /** Imágenes CSS generadas rasterizadas por tamaño, estilo y DPR. */
  private generatedImageCache = new Map<string, {
    canvas: HTMLCanvasElement; width: number; height: number; scaleX: number; scaleY: number;
  }>();
  /** Capas enmascaradas: conservamos el árbol completo ya rasterizado para aplicar mask-image. */
  private maskCache = new Map<string, HTMLCanvasElement>();
  private filterMirrorSvg: SVGSVGElement | null = null;
  private filterMirrorDefs: SVGDefsElement | null = null;
  private readonly filterMirrorPrefix = `aurora-filter-${nextFilterMirrorNamespace++}`;
  private nextFilterMirrorId = 1;
  private filterMirrors = new Map<string, { signature: string; nativeId: string; node: globalThis.Element }>();
  private filterMirrorDocumentIds = new WeakMap<object, number>();
  private nextFilterMirrorDocumentId = 1;
  private resolveExternalSvgFilterDocument: ((url: string, baseUrl: string) => Element | null) | null;
  private requestExternalSvgFilterDocument: ((url: string, baseUrl: string) => void) | null;
  private isolationCanvasPool: HTMLCanvasElement[] = [];
  private clipPathCanvasPool: HTMLCanvasElement[] = [];
  private isolationDepth = 0;
  /** Overflow clip geometry is shared by bounds rebuilding and painting within one frame. */
  private overflowClipCache = new WeakMap<Box, OverflowClipGeometry | null>();
  private paintBoundsRoot: Box | null = null;
  private paintBoundsVersion = -1;
  probeHits: string[] = [];

  constructor(
    ctx: CanvasRenderingContext2D,
    imageResolver: (url: string) => HTMLImageElement | null,
    resolveExternalSvgFilterDocument?: (url: string, baseUrl: string) => Element | null,
    requestExternalSvgFilterDocument?: (url: string, baseUrl: string) => void,
    textBackend?: TextBackend,
  ) {
    this.ctx = ctx;
    this.imageResolver = imageResolver;
    this.resolveExternalSvgFilterDocument = resolveExternalSvgFilterDocument ?? null;
    this.requestExternalSvgFilterDocument = requestExternalSvgFilterDocument ?? null;
    this.textBackend = textBackend;
  }

  dispose() {
    if (this.damageScratch) {
      this.damageScratch.width = this.damageScratch.height = 0;
      this.damageScratch = null;
    }
    this.paintBoundsRoot = null;
    this.paintBoundsVersion = -1;
  }

  private ensureFilterMirrorDefs(): SVGDefsElement | null {
    if (this.filterMirrorDefs?.isConnected) return this.filterMirrorDefs;
    const hostDocument = (this.ctx.canvas as HTMLCanvasElement).ownerDocument ??
      (typeof document !== 'undefined' ? document : null);
    if (!hostDocument) return null;
    const svg = hostDocument.createElementNS(SVG_NAMESPACE, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'fixed';
    svg.style.left = '-10000px';
    svg.style.top = '-10000px';
    svg.style.width = '1px';
    svg.style.height = '1px';
    svg.style.overflow = 'hidden';
    svg.style.visibility = 'hidden';
    svg.style.pointerEvents = 'none';
    const defs = hostDocument.createElementNS(SVG_NAMESPACE, 'defs');
    svg.appendChild(defs);
    const parent = hostDocument.body ?? hostDocument.documentElement;
    if (!parent) return null;
    parent.appendChild(svg);
    this.filterMirrorSvg = svg;
    this.filterMirrorDefs = defs;
    return defs;
  }

  private mirrorSvgFilter(source: Element): string | null {
    if (source.namespace !== 'svg' || source.tagName.toLowerCase() !== 'filter') return null;
    const sourceId = source.getAttribute('id');
    if (!sourceId) return null;
    const defs = this.ensureFilterMirrorDefs();
    if (!defs) return null;
    const sourceDocument = (source.ownerDocument ?? source) as object;
    let documentId = this.filterMirrorDocumentIds.get(sourceDocument);
    if (documentId === undefined) {
      documentId = this.nextFilterMirrorDocumentId++;
      this.filterMirrorDocumentIds.set(sourceDocument, documentId);
    }
    const cacheKey = `${documentId}:${sourceId}`;
    const serialize = (node: any): unknown => [
      node.nodeType === 1 ? node.tagName : node.nodeType,
      node.nodeType === 1
        ? node.getAttributeNames().sort().map((name: string) => [name, node.getAttribute(name)])
        : String(node.data ?? ''),
      node.nodeType === 1 && node._computedStyle
        ? SVG_FILTER_STYLE_PROPERTIES.map(property => [property, node._computedStyle.get(property)])
        : null,
      Array.from(node.childNodes ?? []).map((child: any) => serialize(child)),
    ];
    const signature = JSON.stringify(serialize(source));
    const cached = this.filterMirrors.get(cacheKey);
    if (cached?.signature === signature && cached.node.isConnected) return cached.nativeId;
    cached?.node.parentNode?.removeChild(cached.node);

    const nativeId = cached?.nativeId ?? `${this.filterMirrorPrefix}-${this.nextFilterMirrorId++}`;
    const ids = new Map<string, string>([[sourceId, nativeId]]);
    let childId = 0;
    const collectIds = (node: any) => {
      if (node.nodeType === 1) {
        const id = node.getAttribute('id');
        if (id && !ids.has(id)) ids.set(id, `${nativeId}-part-${++childId}`);
      }
      for (const child of node.childNodes ?? []) collectIds(child);
    };
    collectIds(source);
    const cloneNode = (node: any): globalThis.Node | null => {
      if (node.nodeType === 3 || node.nodeType === 4) return defs.ownerDocument!.createTextNode(String(node.data ?? ''));
      if (node.nodeType !== 1) return null;
      const clone = defs.ownerDocument!.createElementNS(SVG_NAMESPACE, String(node.tagName));
      for (const name of node.getAttributeNames()) {
        const value = String(node.getAttribute(name) ?? '');
        clone.setAttribute(name, name === 'id' ? (ids.get(value) ?? value) : rewriteLocalSvgReferences(value, ids));
      }
      const computedStyle = (node as any)._computedStyle as ComputedStyle | undefined;
      if (computedStyle && (clone as SVGElement).style) {
        const style = (clone as SVGElement).style;
        for (const property of SVG_FILTER_STYLE_PROPERTIES) {
          const value = computedStyle.get(property);
          if (value) style.setProperty(property, value, 'important');
        }
      }
      for (const child of node.childNodes ?? []) {
        const cloneChild = cloneNode(child);
        if (cloneChild) clone.appendChild(cloneChild);
      }
      return clone;
    };
    const mirror = cloneNode(source);
    if (!mirror) return null;
    defs.appendChild(mirror);
    this.filterMirrors.set(cacheKey, { signature, nativeId, node: mirror as globalThis.Element });
    return nativeId;
  }

  private filterReferenceBaseUrl(source: Element): string {
    return cssReferenceBaseUrl(source, ['filter', 'backdrop-filter', '-webkit-backdrop-filter']);
  }

  private findSvgElementById(root: Element, id: string): Element | null {
    if (root.id === id) return root;
    for (const child of root.children) {
      const match = this.findSvgElementById(child, id);
      if (match) return match;
    }
    return null;
  }

  private resolveFilterUrlReferences(raw: string, source: Element): string {
    const ownerDocument = source.ownerDocument as any;
    if (!ownerDocument?.getElementById || !/url\(/i.test(raw)) return raw;
    return raw.replace(CSS_URL_FUNCTION, (whole, doubleQuoted: string | undefined,
      singleQuoted: string | undefined, unquoted: string | undefined) => {
      const url = unescapeCssReference((doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim());
      const fragmentIndex = url.lastIndexOf('#');
      if (fragmentIndex < 0) return whole;
      const documentUrl = url.slice(0, fragmentIndex).trim();
      let id = url.slice(fragmentIndex + 1);
      try { id = decodeURIComponent(id); } catch { /* Keep a partially escaped fragment. */ }
      id = unescapeCssReference(id);
      let target: Element | null;
      if (!documentUrl) target = ownerDocument.getElementById(id) as Element | null;
      else {
        const baseUrl = this.filterReferenceBaseUrl(source);
        const externalRoot = this.resolveExternalSvgFilterDocument?.(documentUrl, baseUrl) ?? null;
        if (!externalRoot) {
          this.requestExternalSvgFilterDocument?.(documentUrl, baseUrl);
          return whole;
        }
        target = this.findSvgElementById(externalRoot, id);
      }
      if (!target) return whole;
      const nativeId = this.mirrorSvgFilter(target);
      return nativeId ? `url(#${nativeId})` : whole;
    });
  }

  /**
   * Pinta el documento completo. Las coordenadas son absolutas del documento;
   * el scroll se aplica como traslación (fixed lo ignora).
   */
  paint(root: Box, opts: PaintOptions) {
    const damage = opts.damageRects;
    this.stats.partial = !!damage?.length;
    this.stats.damagePixels = (damage?.length ? damage.reduce((sum, r) => sum + r.w * r.h, 0)
      : opts.viewportWidth * opts.viewportHeight) * opts.dpr * opts.dpr;
    if (!damage?.length) return this.paintFrame(root, opts);
    const output = this.ctx;
    const width = output.canvas.width, height = output.canvas.height;
    const started = performance.now();
    if (width * height > 8_388_608) {
      this.stats.partial = false;
      this.stats.damagePixels = width * height;
      return this.paintFrame(root, { ...opts, damageRects: undefined });
    }
    let scratch: HTMLCanvasElement;
    let raster: CanvasRenderingContext2D | null = null;
    try {
      scratch = this.damageScratch ??= document.createElement('canvas');
      if (scratch.width !== width || scratch.height !== height) { scratch.width = width; scratch.height = height; }
      raster = scratch.getContext('2d', output.getContextAttributes?.());
    } catch {
      this.stats.partial = false;
      this.stats.damagePixels = width * height;
      return this.paintFrame(root, { ...opts, damageRects: undefined });
    }
    if (!raster) {
      this.stats.partial = false;
      this.stats.damagePixels = width * height;
      return this.paintFrame(root, { ...opts, damageRects: undefined });
    }
    this.ctx = raster;
    try { this.paintFrame(root, opts); } finally { this.ctx = output; }
    output.save();
    try {
      output.setTransform(1, 0, 0, 1, 0, 0);
      output.globalAlpha = 1;
      output.globalCompositeOperation = 'source-over';
      output.filter = 'none';
      output.shadowColor = 'transparent';
      output.imageSmoothingEnabled = false;
      for (const rect of damage) {
        const x = Math.round(rect.x * opts.dpr), y = Math.round(rect.y * opts.dpr);
        const w = Math.round(rect.w * opts.dpr), h = Math.round(rect.h * opts.dpr);
        output.clearRect(x, y, w, h);
        output.drawImage(scratch, x, y, w, h, x, y, w, h);
      }
    } finally { output.restore(); }
    this.stats.timeMs = performance.now() - started;
  }

  private paintFrame(root: Box, opts: PaintOptions) {
    this.isolatedBlurStats.croppedGroups = this.isolatedBlurStats.sourcePixels = this.isolatedBlurStats.fullPixels = 0;
    const start = performance.now();
    const ctx = this.ctx;
    const dpr = opts.dpr;
    this.paintVersion = opts.styleVersion ?? 0;
    this.updateSelectionOffsets(root, opts.selectionRange ?? null);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, opts.viewportWidth, opts.viewportHeight);
    // Fondo del canvas: color del html/body si existe
    const htmlStyle = root.element._computedStyle as ComputedStyle;
    const bodyStyle = root.children[0]?.element._computedStyle as ComputedStyle | undefined;
    // Propagación de background: html → canvas; body → html
    let canvasBg: Color | null = null;
    let htmlBgPainted = false;
    const htmlBg = htmlStyle.backgroundColor;
    const bodyBg = bodyStyle?.backgroundColor;
    // Chrome: si html no tiene fondo, se usa el de body para el canvas
    if (htmlBg.a > 0 || (htmlStyle.backgroundImages?.length ?? 0) > 0) {
      canvasBg = htmlBg;
    } else if (bodyBg && bodyBg.a > 0) {
      canvasBg = bodyBg;
      htmlBgPainted = true; // el body no vuelve a pintar su fondo
    }
    if (canvasBg && canvasBg.a > 0) {
      ctx.save();
      ctx.fillStyle = colorToCss(canvasBg);
      ctx.fillRect(0, 0, opts.viewportWidth, opts.viewportHeight);
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = colorToCss(parseColor('Canvas', undefined, htmlStyle.usedColorScheme, 'background-color') ?? { r: 255, g: 255, b: 255, a: 1 });
      ctx.fillRect(0, 0, opts.viewportWidth, opts.viewportHeight);
      ctx.restore();
    }

    this.paintedRunsWithStyle = [];
    this.stats.boxes = 0;
    this.stats.runs = 0;
    this.stats.backdropFallbacks = 0;
    this.stats.backdropFallbackReason = '';

    const paintCtx: PaintCtx = {
      ctx,
      engine: this,
      opts,
      scrollX: -opts.scrollX,
      scrollY: -opts.scrollY,
      transformStack: [],
      filterFrames: [],
      filterIsolationRoot: null,
      skipHtmlBodyBg: htmlBgPainted,
      runCollector: this.paintedRunsWithStyle,
    };
    // límites de pintura (visual overflow) + marcas de fixed: una pasada O(n)
    // antes de pintar permite culling por viewport sin perder hijos escapados
    if (!opts.damageRects || this.paintBoundsRoot !== root || this.paintBoundsVersion !== this.paintVersion) {
      this.overflowClipCache = new WeakMap();
      this.rebuildPaintBounds(root);
      this.paintBoundsRoot = root;
      this.paintBoundsVersion = this.paintVersion;
    }

    // Contenido con scroll (los fixed se pintan aparte, sin scroll)
    ctx.save();
    ctx.translate(paintCtx.scrollX, paintCtx.scrollY);
    this.paintStackingContext(root, paintCtx, true);
    ctx.restore();

    // fixed anchored to the viewport and absolute boxes detached at the root
    for (const fb of (root as any)._rootAbsoluteBoxes ?? []) {
      if (this.isInsideContentVisibilityHidden(fb.element)) continue;
      const bounds = (fb as any)._paintBounds as Rect | undefined;
      if (opts.damageRects && bounds && !touchesDamage({
        x: bounds.x - (fb.positioned === 'fixed' ? 0 : opts.scrollX),
        y: bounds.y - (fb.positioned === 'fixed' ? 0 : opts.scrollY), w: bounds.w, h: bounds.h,
      }, opts.damageRects, 2)) continue;
      ctx.save();
      // Absolute boxes without a containing block are painted from a detached
      // root list, but remain in document coordinates and scroll with the page.
      if (fb.positioned !== 'fixed') ctx.translate(paintCtx.scrollX, paintCtx.scrollY);
      this.paintStackingContext(fb, paintCtx, false);
      ctx.restore();
    }
    this.paintModalTopLayer(root, paintCtx);

    // Highlight de devtools
    if (opts.highlightElement) {
      const box = (opts.highlightElement as any)._primaryBox as Box | undefined;
      if (box) {
        ctx.save();
        ctx.translate(paintCtx.scrollX, paintCtx.scrollY);
        ctx.strokeStyle = 'rgba(150, 80, 255, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(box.x - 0.5, box.y - 0.5, box.width + 1, box.height + 1);
        ctx.setLineDash([]);
        // etiqueta
        const label = `${box.element.tagName.toLowerCase()}${box.element.id ? '#' + box.element.id : ''} ${Math.round(box.width)}×${Math.round(box.height)}`;
        ctx.font = '11px monospace';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(150, 80, 255, 0.9)';
        ctx.fillRect(box.x, box.y - 14, tw + 8, 14);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, box.x + 4, box.y - 3);
        ctx.restore();
      }
    }

    // Scrollbars
    if (opts.showScrollbars) {
      this.paintDocumentScrollbar(root, paintCtx, opts);
    }

    this.stats.timeMs = performance.now() - start;
  }

  private paintDocumentScrollbar(root: Box, pctx: PaintCtx, opts: PaintOptions) {
    const ctx = pctx.ctx;
    // Determinar altura del documento
    let docH = opts.viewportHeight;
    const walk = (b: Box) => {
      docH = Math.max(docH, b.y + b.marginBoxH);
      for (const c of b.children) walk(c);
    };
    if (root.scroll?.contentH) docH = Math.max(docH, root.scroll.contentH);
    else walk(root);
    if (docH > opts.viewportHeight + 1) {
      const barW = 10;
      const x = opts.viewportWidth - barW;
      const trackH = opts.viewportHeight;
      const thumbH = Math.max(30, trackH * opts.viewportHeight / docH);
      const maxScroll = docH - opts.viewportHeight;
      const scrollY = Math.min(Math.max(0, -pctx.scrollY), maxScroll);
      const thumbY = (scrollY / maxScroll) * (trackH - thumbH);
      ctx.save();
      ctx.fillStyle = 'rgba(121, 121, 121, 0.4)';
      ctx.beginPath();
      roundRectPath(ctx, x + 2, thumbY + 2, barW - 4, thumbH - 4, 3);
      ctx.fill();
      ctx.restore();
    }
  }

  private svgMaskReference(element: Element, url: string): Element | null {
    return resolveSvgCssReference(
      element,
      url,
      'mask',
      this.resolveExternalSvgFilterDocument ?? undefined,
      this.requestExternalSvgFilterDocument ?? undefined,
      ['mask-image', '-webkit-mask-image', 'mask'],
    );
  }

  private isSvgFragmentReference(url: string): boolean {
    if (url.startsWith('#')) return true;
    const fragment = url.lastIndexOf('#');
    if (fragment < 1) return false;
    const documentUrl = url.slice(0, fragment);
    return /\.svg(?:\?[^#]*)?$/i.test(documentUrl) || /^data:image\/svg\+xml(?:,|;)/i.test(documentUrl);
  }

  private svgClipPathReference(element: Element, raw: string): Element | null {
    return resolveSvgCssReference(
      element,
      raw,
      'clipPath',
      this.resolveExternalSvgFilterDocument ?? undefined,
      this.requestExternalSvgFilterDocument ?? undefined,
      ['clip-path'],
    );
  }

  private paintSvgClipPathGroup(
    box: Box, pctx: PaintCtx, isRoot: boolean, maskAlreadyApplied: boolean,
    clipPath: Element, parentPerspective: Matrix4 | null, transform3DAlreadyApplied: boolean,
  ): boolean {
    const original = pctx.ctx;
    const width = original.canvas.width, height = original.canvas.height;
    if (width <= 0 || height <= 0 || width * height > 32_000_000) return false;
    const depth = this.isolationDepth;
    let layer = this.isolationCanvasPool[depth];
    if (!layer) this.isolationCanvasPool[depth] = layer = document.createElement('canvas');
    if (layer.width !== width) layer.width = width;
    if (layer.height !== height) layer.height = height;
    let mask = this.clipPathCanvasPool[depth];
    if (!mask) this.clipPathCanvasPool[depth] = mask = document.createElement('canvas');
    if (mask.width !== width) mask.width = width;
    if (mask.height !== height) mask.height = height;
    const layerCtx = layer.getContext('2d'), maskCtx = mask.getContext('2d');
    if (!layerCtx || !maskCtx) return false;

    const transform = original.getTransform();
    this.isolationDepth++;
    try {
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.globalAlpha = 1;
      layerCtx.globalCompositeOperation = 'source-over';
      layerCtx.filter = 'none';
      layerCtx.clearRect(0, 0, width, height);
      layerCtx.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
      try { layerCtx.filter = original.filter; } catch { /* CanvasFilter may be unavailable */ }
      pctx.ctx = layerCtx;
      this.paintStackingContext(box, pctx, isRoot, maskAlreadyApplied, true, true, parentPerspective, transform3DAlreadyApplied);
    } finally {
      pctx.ctx = original;
      this.isolationDepth--;
    }

    maskCtx.globalAlpha = 1;
    maskCtx.globalCompositeOperation = 'source-over';
    maskCtx.filter = 'none';
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.clearRect(0, 0, width, height);
    maskCtx.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
    const origin = this.transformOrigin(box);
    if (box.transform && !transform3DAlreadyApplied) {
      maskCtx.translate(box.x + origin.x, box.y + origin.y);
      maskCtx.transform(box.transform.a, box.transform.b, box.transform.c, box.transform.d, box.transform.e, box.transform.f);
      maskCtx.translate(-(box.x + origin.x), -(box.y + origin.y));
    }
    maskCtx.translate(box.x, box.y);
    if (!renderSvgClipPathElement(clipPath, maskCtx, box.width, box.height)) return false;

    layerCtx.save();
    layerCtx.setTransform(1, 0, 0, 1, 0, 0);
    layerCtx.globalAlpha = 1;
    layerCtx.globalCompositeOperation = 'destination-in';
    layerCtx.filter = 'none';
    layerCtx.drawImage(mask, 0, 0);
    layerCtx.restore();

    original.save();
    original.setTransform(1, 0, 0, 1, 0, 0);
    original.globalAlpha *= box.opacity;
    original.drawImage(layer, 0, 0);
    original.restore();
    return true;
  }

  /**
   * A transformed, background-only leaf with a single blur has a bounded
   * source raster. Preserve the old full-surface path whenever any content
   * dependency or effect can extend outside that border box. This is a
   * per-frame crop, NOT a cached or downsampled filtered bitmap: transform,
   * style, scroll, DPR and geometry are therefore reflected immediately.
   */
  private isolatedLeafBlurCrop(
    box: Box, pctx: PaintCtx, filterRaw: string, isRoot: boolean,
    maskAlreadyApplied: boolean, mixBlendMode: string,
    parentPerspective: Matrix4 | null, transform3DAlreadyApplied: boolean,
  ): { left: number; top: number; width: number; height: number } | null {
    const filter = /^blur\(\s*([+]?(?:\d+(?:\.\d*)?|\.\d+))px\s*\)$/i.exec(filterRaw.trim());
    const blur = filter ? Number(filter[1]) : 0;
    if (!(blur > 0 && blur <= 256) || isRoot || maskAlreadyApplied ||
      mixBlendMode !== 'normal' || parentPerspective || transform3DAlreadyApplied ||
      (box.transform3D && matrixHas3DComponent(box.transform3D))) return null;
    if (!['span','div'].includes(box.element.tagName) ||
      box.element.childNodes.length || box.children.length || box.fragments.length ||
      box.multiColumnFragments?.length || box.scroll ||
      !(box.width > 0 && box.height > 0)) return null;
    const style = box.style;
    const nonNone = (name: string) => {
      const value = (style.get(name) || 'none').trim();
      return value !== 'none';
    };
    if (style.boxShadowList.length || style.textShadowList.length ||
      outlinePaintOutset(style) > 0 || this.borderImageOutsets(box).some(n => n > 0) ||
      nonNone('border-image-source') || nonNone('mask-image') || nonNone('-webkit-mask-image') ||
      nonNone('clip-path') || nonNone('backdrop-filter') || nonNone('-webkit-backdrop-filter') ||
      style.get('background-clip') === 'text' ||
      !['','scroll','none'].includes(style.get('background-attachment') || '')) return null;
    const bg = (style.get('background-image') || 'none').trim();
    // Only solid color or a single built-in gradient, no image/resource
    // resolution, CSS crossfade, SVG or element() dependency.
    if (bg !== 'none' && (!/^(?:repeating-)?(?:linear|radial)-gradient\(/i.test(bg) ||
      splitTopLevel(bg, ',').length !== 1)) return null;
    const original = pctx.ctx, fullW = original.canvas.width, fullH = original.canvas.height;
    // An inherited filter or shadow can enlarge the source raster.
    if (original.filter !== 'none' || original.globalCompositeOperation !== 'source-over' ||
      original.shadowBlur !== 0 || original.shadowOffsetX !== 0 || original.shadowOffsetY !== 0) return null;
    const m = original.getTransform(), t = box.transform;
    const origin = t ? this.transformOrigin(box) : {x:0,y:0};
    const ox = box.x + origin.x, oy = box.y + origin.y;
    // Match paintStackingContext's transform order exactly; the outer
    // context includes scroll, ancestor transforms and device pixel ratio.
    const project = (x: number, y: number) => {
      if (t) {
        const dx = x - ox, dy = y - oy;
        x = ox + t.a * dx + t.c * dy + t.e;
        y = oy + t.b * dx + t.d * dy + t.f;
      }
      return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
    };
    const corners = [project(box.x,box.y),project(box.x+box.width,box.y),
      project(box.x,box.y+box.height),project(box.x+box.width,box.y+box.height)];
    if (corners.some(point => point.some(n => !Number.isFinite(n)))) return null;
    const xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
    // Transparent guard at least the same three-sigma blur support already
    // used for effect bounds, plus antialiasing space. Align to whole physical
    // pixels, bucket dimensions to avoid reallocating scratch on every tick.
    const pad = Math.ceil(blur * 3 * Math.max(1, pctx.opts.dpr || 1) + 2), bucket = 32;
    const left = Math.max(0,Math.floor((Math.min(...xs)-pad)/bucket)*bucket);
    const top = Math.max(0,Math.floor((Math.min(...ys)-pad)/bucket)*bucket);
    const right = Math.min(fullW,Math.ceil((Math.max(...xs)+pad)/bucket)*bucket);
    const bottom = Math.min(fullH,Math.ceil((Math.max(...ys)+pad)/bucket)*bucket);
    const width = right-left, height = bottom-top;
    if (!(width > 0 && height > 0) || width*height >= fullW*fullH*.9) return null;
    return {left,top,width,height};
  }

  private paintIsolatedGroup(
    box: Box, pctx: PaintCtx, isRoot: boolean, maskAlreadyApplied: boolean, mixBlendMode: string,
    parentPerspective: Matrix4 | null, transform3DAlreadyApplied: boolean, filterRaw = 'none',
  ): boolean {
    const original = pctx.ctx;
    const fullWidth = original.canvas.width, fullHeight = original.canvas.height;
    if (fullWidth <= 0 || fullHeight <= 0 || fullWidth * fullHeight > 32_000_000) return false;
    const crop = this.isolatedLeafBlurCrop(box,pctx,filterRaw,isRoot,maskAlreadyApplied,mixBlendMode,parentPerspective,transform3DAlreadyApplied);
    const left = crop?.left ?? 0, top = crop?.top ?? 0;
    const width = crop?.width ?? fullWidth, height = crop?.height ?? fullHeight;
    if (crop) { this.isolatedBlurStats.croppedGroups++; this.isolatedBlurStats.sourcePixels += width*height; this.isolatedBlurStats.fullPixels += fullWidth*fullHeight; }
    let layer = this.isolationCanvasPool[this.isolationDepth];
    if (!layer) {
      layer = document.createElement('canvas');
      this.isolationCanvasPool[this.isolationDepth] = layer;
    }
    if (layer.width !== width) layer.width = width;
    if (layer.height !== height) layer.height = height;
    const layerCtx = layer.getContext('2d');
    if (!layerCtx) return false;
    const transform = original.getTransform();
    const previousFilterIsolationRoot = pctx.filterIsolationRoot;
    this.isolationDepth++;
    try {
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.globalAlpha = 1;
      layerCtx.globalCompositeOperation = 'source-over';
      layerCtx.filter = 'none';
      layerCtx.clearRect(0, 0, width, height);
      layerCtx.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e-left, transform.f-top);
      try { layerCtx.filter = original.filter; } catch { /* CanvasFilter may be unavailable */ }
      if (filterRaw !== 'none') pctx.filterIsolationRoot = box;
      pctx.ctx = layerCtx;
      this.paintStackingContext(box, pctx, isRoot, maskAlreadyApplied, true, false, parentPerspective, transform3DAlreadyApplied);
    } finally {
      pctx.ctx = original;
      pctx.filterIsolationRoot = previousFilterIsolationRoot;
      this.isolationDepth--;
    }
    original.save();
    original.setTransform(1, 0, 0, 1, 0, 0);
    if (CSS_BLEND_OPERATIONS.has(mixBlendMode)) {
      original.globalCompositeOperation = (mixBlendMode === 'plus-lighter' ? 'lighter' : mixBlendMode) as GlobalCompositeOperation;
    }
    original.globalAlpha *= box.opacity;
    if (filterRaw !== 'none') {
      try { original.filter = this.resolveFilterUrlReferences(filterRaw, box.element); }
      catch { /* CanvasFilter no disponible */ }
    }
    original.drawImage(layer, left, top);
    original.restore();
    return true;
  }

  private transformOrigin3D(box: Box): { x: number; y: number; z: number } {
    const reference = box.transformReferenceBox();
    const origin = resolveCssTransformOrigin(box.style.get('transform-origin') || '50% 50%',
      reference.width, reference.height, {
        fontSize: box.style.fontSizePx,
        rootFontSize: box.style.rootFontSizeRef ?? 16,
        viewportW: box.style.viewportRef?.width ?? 1280,
        viewportH: box.style.viewportRef?.height ?? 800,
        queryContainerW: box.style.queryContainerSizes?.width,
        queryContainerH: box.style.queryContainerSizes?.height,
        queryContainerI: box.style.queryContainerSizes?.inline,
        queryContainerB: box.style.queryContainerSizes?.block,
        containerW: reference.width, containerH: reference.height,
      }) ?? { x: reference.width / 2, y: reference.height / 2, z: 0 };
    return {
      x: reference.x + origin.x,
      y: reference.y + origin.y,
      z: origin.z,
    };
  }

  private subtreeNeedsAlphaCorrectWarp(box: Box): boolean {
    const style = box.style;
    const tag = box.element.tagName;
    if (box.opacity < 1 || style.backgroundColor.a < 1 || box.borders.some(edge => edge.color.a < 1) ||
        box.borderRadius.some(([x, y]) => x > 0 || y > 0) || box.fragments.length > 0 ||
        style.boxShadowList.length > 0 || style.textShadowList.length > 0 || style.backgroundImages.length > 0 ||
        (style.get('filter') || 'none') !== 'none' ||
        (style.get('mask-image') || style.get('-webkit-mask-image') || 'none') !== 'none' ||
        tag === 'img' || tag === 'svg' || tag === 'video' || tag === 'canvas') return true;
    return box.children.some(child => this.subtreeNeedsAlphaCorrectWarp(child));
  }

  private transformAroundBox(box: Box): Matrix4 {
    const local = box.transform3D ?? [...IDENTITY4] as Matrix4;
    const origin = this.transformOrigin3D(box);
    return matrix4Multiply(
      matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
      matrix4Multiply(local, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
    );
  }

  private worldTransformForBox(box: Box, parentWorld: Matrix4 | null): Matrix4 {
    const around = this.transformAroundBox(box);
    return parentWorld ? matrix4Multiply(parentWorld, around) : around;
  }

  private childrenWorldForBox(box: Box, parentWorld: Matrix4 | null): Matrix4 | null {
    let world = parentWorld ?? [...IDENTITY4] as Matrix4;
    if (box.style.get('transform-style') === 'preserve-3d') {
      if (box.transform3D) world = matrix4Multiply(world, this.transformAroundBox(box));
      const perspective = this.perspectiveForBox(box);
      if (perspective) world = matrix4Multiply(world, perspective);
    } else {
      const perspective = this.perspectiveForBox(box);
      if (perspective) world = matrix4Multiply(world, perspective);
    }
    return world.some((value, index) => Math.abs(value - IDENTITY4[index]) > 1e-10) ? world : null;
  }

  private canPropagatePreserve3D(box: Box): boolean {
    return hasPreserved3DContext(box);
  }

  private perspectiveForBox(box: Box): Matrix4 | null {
    const raw = box.style.get('perspective').trim();
    if (!raw || raw === 'none') return null;
    const node = parseLengthValue(raw);
    if (!node || node.type === 'percent' || node.type === 'keyword') return null;
    const context = {
      fontSize: box.style.fontSizePx,
      rootFontSize: box.style.rootFontSizeRef ?? 16,
      viewportW: box.style.viewportRef?.width ?? 1280,
      viewportH: box.style.viewportRef?.height ?? 800,
      queryContainerW: box.style.queryContainerSizes?.width,
      queryContainerH: box.style.queryContainerSizes?.height,
      queryContainerI: box.style.queryContainerSizes?.inline,
      queryContainerB: box.style.queryContainerSizes?.block,
      containerW: box.width,
      containerH: box.height,
    };
    const distance = resolveLength(node, context, 'x');
    if (distance === null || distance <= 0) return null;
    const origin = resolveCssPosition(box.style.get('perspective-origin') || '50% 50%', box.width, box.height, context)
      ?? { x: box.width / 2, y: box.height / 2 };
    const perspective: Matrix4 = [...IDENTITY4];
    perspective[11] = -1 / distance;
    const ox = box.x + origin.x;
    const oy = box.y + origin.y;
    return matrix4Multiply(matrix4Translation(ox, oy, 0),
      matrix4Multiply(perspective, matrix4Translation(-ox, -oy, 0)));
  }

  private depthInPreserve3D(box: Box, parentWorld: Matrix4 | null): number {
    const world = this.worldTransformForBox(box, parentWorld);
    const center = projectPoint(world, box.x + box.width / 2, box.y + box.height / 2);
    return center ? center.z : 0;
  }

  private isBackfaceHidden(box: Box, parentPerspective: Matrix4 | null): boolean {
    if (box.style.get('backface-visibility') !== 'hidden' || !box.transform3D) return false;
    const origin = this.transformOrigin3D(box);
    const around = matrix4Multiply(
      matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
      matrix4Multiply(box.transform3D, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
    );
    const world = parentPerspective ? matrix4Multiply(parentPerspective, around) : around;
    const corners = [
      projectPoint(world, box.x, box.y), projectPoint(world, box.x + box.width, box.y),
      projectPoint(world, box.x + box.width, box.y + box.height), projectPoint(world, box.x, box.y + box.height),
    ];
    if (!corners.every(Boolean)) return false;
    const points = corners as Array<{ x: number; y: number; z: number; w: number }>;
    let area = 0;
    for (let index = 0; index < points.length; index++) {
      const current = points[index], next = points[(index + 1) % points.length];
      area += current.x * next.y - next.x * current.y;
    }
    return area < -1e-7;
  }

  private paint3DGroup(
    box: Box, pctx: PaintCtx, isRoot: boolean, parentPerspective: Matrix4 | null, ownOnly = false,
  ): boolean {
    const local = box.transform3D;
    if (!local && !parentPerspective) return false;
    const original = pctx.ctx;
    const width = original.canvas.width, height = original.canvas.height;
    if (width <= 0 || height <= 0 || width * height > 32_000_000) return false;

    const aroundOrigin = this.transformAroundBox(box);
    const world = parentPerspective ? matrix4Multiply(parentPerspective, aroundOrigin) : aroundOrigin;
    if (!matrixNeedsProjectiveRaster(world) && !matrixHas3DComponent(world) && !parentPerspective) return false;
    const corners = [
      projectPoint(world, box.x, box.y), projectPoint(world, box.x + box.width, box.y),
      projectPoint(world, box.x + box.width, box.y + box.height), projectPoint(world, box.x, box.y + box.height),
    ];
    if (corners.every(point => point && point.w < 0)) return true;
    if (box.style.get('backface-visibility') === 'hidden' && corners.every(Boolean)) {
      const points = corners as Array<{ x: number; y: number; z: number; w: number }>;
      let area = 0;
      for (let i = 0; i < points.length; i++) {
        const current = points[i], next = points[(i + 1) % points.length];
        area += current.x * next.y - next.x * current.y;
      }
      if (area < -1e-7) return true;
    }

    const bounds = (box as any)._paintBounds as { x: number; y: number; w: number; h: number } | undefined;
    const sourceBounds = (box as any)._paintSourceBounds as { x: number; y: number; w: number; h: number } | undefined
      ?? bounds ?? { x: box.x, y: box.y, w: box.width, h: box.height };
    const device = original.getTransform();
    const determinant = device.a * device.d - device.b * device.c;
    if (Math.abs(determinant) < 1e-9) return false;
    const toDevice = (x: number, y: number): [number, number] => [
      device.a * x + device.c * y + device.e, device.b * x + device.d * y + device.f,
    ];
    const sourceCorners = [
      [sourceBounds.x, sourceBounds.y], [sourceBounds.x + sourceBounds.w, sourceBounds.y],
      [sourceBounds.x + sourceBounds.w, sourceBounds.y + sourceBounds.h], [sourceBounds.x, sourceBounds.y + sourceBounds.h],
    ];
    const sourceDeviceCorners = sourceCorners.map(([x, y]) => toDevice(x, y));
    const sourceLeft = Math.floor(Math.min(...sourceDeviceCorners.map(point => point[0])) - 2);
    const sourceTop = Math.floor(Math.min(...sourceDeviceCorners.map(point => point[1])) - 2);
    const sourceRight = Math.ceil(Math.max(...sourceDeviceCorners.map(point => point[0])) + 2);
    const sourceBottom = Math.ceil(Math.max(...sourceDeviceCorners.map(point => point[1])) + 2);
    const sourceWidth = sourceRight - sourceLeft, sourceHeight = sourceBottom - sourceTop;
    if (sourceWidth <= 0 || sourceHeight <= 0 || sourceWidth > 16384 || sourceHeight > 16384 || sourceWidth * sourceHeight > 32_000_000) return false;

    // A projective plane whose source corners all remain in front of the
    // camera has extrema at those corners. Crop the target layer to that
    // projected rectangle; when it crosses the camera plane, keep a viewport
    // surface and let the mesh discard points behind the camera.
    const projectedSourceCorners = sourceCorners.map(([x, y]) => projectPoint(world, x, y));
    const sourcePlaneInFront = projectedSourceCorners.every(point => point && point.w > 1e-5);
    let targetLeft = 0, targetTop = 0, targetRight = width, targetBottom = height;
    if (sourcePlaneInFront) {
      const targetCorners = (projectedSourceCorners as Array<{ x: number; y: number }>).map(point => toDevice(point.x, point.y));
      targetLeft = Math.max(0, Math.floor(Math.min(...targetCorners.map(point => point[0])) - 2));
      targetTop = Math.max(0, Math.floor(Math.min(...targetCorners.map(point => point[1])) - 2));
      targetRight = Math.min(width, Math.ceil(Math.max(...targetCorners.map(point => point[0])) + 2));
      targetBottom = Math.min(height, Math.ceil(Math.max(...targetCorners.map(point => point[1])) + 2));
    }
    const targetWidth = targetRight - targetLeft, targetHeight = targetBottom - targetTop;
    if (targetWidth <= 0 || targetHeight <= 0) return true;

    const depth = this.isolationDepth;
    let layer = this.isolationCanvasPool[depth];
    if (!layer) this.isolationCanvasPool[depth] = layer = document.createElement('canvas');
    if (layer.width !== sourceWidth) layer.width = sourceWidth;
    if (layer.height !== sourceHeight) layer.height = sourceHeight;
    const layerCtx = layer.getContext('2d');
    if (!layerCtx) return false;
    this.isolationDepth++;
    try {
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.globalAlpha = 1;
      layerCtx.globalCompositeOperation = 'source-over';
      layerCtx.filter = 'none';
      layerCtx.clearRect(0, 0, sourceWidth, sourceHeight);
      layerCtx.setTransform(device.a, device.b, device.c, device.d, device.e - sourceLeft, device.f - sourceTop);
      try { layerCtx.filter = original.filter; } catch { /* CanvasFilter may be unavailable */ }
      pctx.ctx = layerCtx;
      this.paintStackingContext(box, pctx, isRoot, false, true, false, null, true, ownOnly);
    } finally {
      pctx.ctx = original;
      this.isolationDepth--;
    }

    let warped = this.isolationCanvasPool[depth + 1];
    if (!warped) this.isolationCanvasPool[depth + 1] = warped = document.createElement('canvas');
    if (warped.width !== targetWidth) warped.width = targetWidth;
    if (warped.height !== targetHeight) warped.height = targetHeight;
    const warpedCtx = warped.getContext('2d');
    if (!warpedCtx) return false;
    warpedCtx.setTransform(1, 0, 0, 1, 0, 0);
    warpedCtx.globalAlpha = 1;
    warpedCtx.globalCompositeOperation = 'source-over';
    warpedCtx.filter = 'none';
    warpedCtx.clearRect(0, 0, targetWidth, targetHeight);

    const inverseDevice = (px: number, py: number): [number, number] => [
      (device.d * (px - device.e) - device.c * (py - device.f)) / determinant,
      (-device.b * (px - device.e) + device.a * (py - device.f)) / determinant,
    ];
    let rasterized = false;
    const alphaWarp = this.subtreeNeedsAlphaCorrectWarp(box);
    if (targetWidth * targetHeight <= 250_000 && alphaWarp) try {
      // Inverse-map output pixel centers through the planar homography. This
      // avoids triangle seams and keeps translucent pixels from being blended
      // more than once. If the source is tainted by cross-origin content,
      // fall through to the Canvas mesh path below.
      const sourcePixels = layerCtx.getImageData(0, 0, sourceWidth, sourceHeight).data;
      const rasterScale = Math.max(0.5, Math.min(1, 1 / (pctx.opts.dpr || 1)));
      const rasterWidth = Math.max(1, Math.ceil(targetWidth * rasterScale));
      const rasterHeight = Math.max(1, Math.ceil(targetHeight * rasterScale));
      const output = warpedCtx.createImageData(rasterWidth, rasterHeight);
      const outputPixels = output.data;
      const h00 = world[0], h01 = world[4], h02 = world[12];
      const h10 = world[1], h11 = world[5], h12 = world[13];
      const h20 = world[3], h21 = world[7], h22 = world[15];
      const multiply3 = (a: number[], b: number[]) => [
        a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
        a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
        a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
      ];
      const canvasMap = [device.a, device.c, device.e, device.b, device.d, device.f, 0, 0, 1];
      const inverseCanvasMap = [
        device.d / determinant, -device.c / determinant, (device.c * device.f - device.d * device.e) / determinant,
        -device.b / determinant, device.a / determinant, (device.b * device.e - device.a * device.f) / determinant,
        0, 0, 1,
      ];
      const projectedMap = multiply3(multiply3(canvasMap, [h00, h01, h02, h10, h11, h12, h20, h21, h22]), inverseCanvasMap);
      const sourceToScreen = multiply3(projectedMap, [1, 0, sourceLeft, 0, 1, sourceTop, 0, 0, 1]);
      const homographyDet = sourceToScreen[0] * (sourceToScreen[4] * sourceToScreen[8] - sourceToScreen[5] * sourceToScreen[7]) -
        sourceToScreen[1] * (sourceToScreen[3] * sourceToScreen[8] - sourceToScreen[5] * sourceToScreen[6]) +
        sourceToScreen[2] * (sourceToScreen[3] * sourceToScreen[7] - sourceToScreen[4] * sourceToScreen[6]);
      if (Math.abs(homographyDet) > 1e-12) {
        const inverseMap = [
          (sourceToScreen[4] * sourceToScreen[8] - sourceToScreen[5] * sourceToScreen[7]) / homographyDet,
          (sourceToScreen[2] * sourceToScreen[7] - sourceToScreen[1] * sourceToScreen[8]) / homographyDet,
          (sourceToScreen[1] * sourceToScreen[5] - sourceToScreen[2] * sourceToScreen[4]) / homographyDet,
          (sourceToScreen[5] * sourceToScreen[6] - sourceToScreen[3] * sourceToScreen[8]) / homographyDet,
          (sourceToScreen[0] * sourceToScreen[8] - sourceToScreen[2] * sourceToScreen[6]) / homographyDet,
          (sourceToScreen[2] * sourceToScreen[3] - sourceToScreen[0] * sourceToScreen[5]) / homographyDet,
          (sourceToScreen[3] * sourceToScreen[7] - sourceToScreen[4] * sourceToScreen[6]) / homographyDet,
          (sourceToScreen[1] * sourceToScreen[6] - sourceToScreen[0] * sourceToScreen[7]) / homographyDet,
          (sourceToScreen[0] * sourceToScreen[4] - sourceToScreen[1] * sourceToScreen[3]) / homographyDet,
        ];
        for (let y = 0; y < rasterHeight; y++) for (let x = 0; x < rasterWidth; x++) {
          const outputX = targetLeft + (x + 0.5) / rasterScale;
          const outputY = targetTop + (y + 0.5) / rasterScale;
          const denominator = inverseMap[6] * outputX + inverseMap[7] * outputY + inverseMap[8];
          if (Math.abs(denominator) < 1e-12) continue;
          const sourceX = (inverseMap[0] * outputX + inverseMap[1] * outputY + inverseMap[2]) / denominator - 0.5;
          const sourceY = (inverseMap[3] * outputX + inverseMap[4] * outputY + inverseMap[5]) / denominator - 0.5;
          if (!sourcePlaneInFront) {
            const [sourceCssX, sourceCssY] = inverseDevice(sourceX + sourceLeft + 0.5, sourceY + sourceTop + 0.5);
            if (world[3] * sourceCssX + world[7] * sourceCssY + world[15] <= 1e-5) continue;
          }
          if (sourceX < -1 || sourceY < -1 || sourceX > sourceWidth || sourceY > sourceHeight) continue;
          const x0 = Math.floor(sourceX), y0 = Math.floor(sourceY);
          const fx = sourceX - x0, fy = sourceY - y0;
          const topLeft = x0 >= 0 && y0 >= 0 && x0 < sourceWidth && y0 < sourceHeight ? (y0 * sourceWidth + x0) * 4 : -1;
          const topRight = x0 + 1 >= 0 && y0 >= 0 && x0 + 1 < sourceWidth && y0 < sourceHeight ? (y0 * sourceWidth + x0 + 1) * 4 : -1;
          const bottomLeft = x0 >= 0 && y0 + 1 >= 0 && x0 < sourceWidth && y0 + 1 < sourceHeight ? ((y0 + 1) * sourceWidth + x0) * 4 : -1;
          const bottomRight = x0 + 1 >= 0 && y0 + 1 >= 0 && x0 + 1 < sourceWidth && y0 + 1 < sourceHeight ? ((y0 + 1) * sourceWidth + x0 + 1) * 4 : -1;
          const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy, w11 = fx * fy;
          const a00 = topLeft >= 0 ? sourcePixels[topLeft + 3] / 255 : 0;
          const a10 = topRight >= 0 ? sourcePixels[topRight + 3] / 255 : 0;
          const a01 = bottomLeft >= 0 ? sourcePixels[bottomLeft + 3] / 255 : 0;
          const a11 = bottomRight >= 0 ? sourcePixels[bottomRight + 3] / 255 : 0;
          const alpha = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
          const red = (topLeft >= 0 ? sourcePixels[topLeft] * a00 * w00 : 0) +
            (topRight >= 0 ? sourcePixels[topRight] * a10 * w10 : 0) +
            (bottomLeft >= 0 ? sourcePixels[bottomLeft] * a01 * w01 : 0) +
            (bottomRight >= 0 ? sourcePixels[bottomRight] * a11 * w11 : 0);
          const green = (topLeft >= 0 ? sourcePixels[topLeft + 1] * a00 * w00 : 0) +
            (topRight >= 0 ? sourcePixels[topRight + 1] * a10 * w10 : 0) +
            (bottomLeft >= 0 ? sourcePixels[bottomLeft + 1] * a01 * w01 : 0) +
            (bottomRight >= 0 ? sourcePixels[bottomRight + 1] * a11 * w11 : 0);
          const blue = (topLeft >= 0 ? sourcePixels[topLeft + 2] * a00 * w00 : 0) +
            (topRight >= 0 ? sourcePixels[topRight + 2] * a10 * w10 : 0) +
            (bottomLeft >= 0 ? sourcePixels[bottomLeft + 2] * a01 * w01 : 0) +
            (bottomRight >= 0 ? sourcePixels[bottomRight + 2] * a11 * w11 : 0);
          if (alpha <= 0) continue;
          const destination = (y * rasterWidth + x) * 4;
          outputPixels[destination] = Math.round(red / alpha);
          outputPixels[destination + 1] = Math.round(green / alpha);
          outputPixels[destination + 2] = Math.round(blue / alpha);
          outputPixels[destination + 3] = Math.round(alpha * 255);
        }
        if (rasterScale === 1) {
          warpedCtx.putImageData(output, 0, 0);
        } else {
          this.alphaWarpScratch ??= document.createElement('canvas');
          const scratch = this.alphaWarpScratch;
          if (scratch.width !== rasterWidth) scratch.width = rasterWidth;
          if (scratch.height !== rasterHeight) scratch.height = rasterHeight;
          scratch.getContext('2d')?.putImageData(output, 0, 0);
          warpedCtx.save();
          warpedCtx.imageSmoothingEnabled = true;
          try { warpedCtx.imageSmoothingQuality = 'high'; } catch { /* optional Canvas hint */ }
          warpedCtx.drawImage(scratch, 0, 0, rasterWidth, rasterHeight, 0, 0, targetWidth, targetHeight);
          warpedCtx.restore();
        }
        rasterized = true;
      }
    } catch {
      // Canvas readback is unavailable for tainted cross-origin subtrees.
    }

    if (!rasterized) {
      const sourceCenter = projectPoint(world, sourceBounds.x + sourceBounds.w / 2, sourceBounds.y + sourceBounds.h / 2);
      let curvature = 0;
      if (sourceCenter && projectedSourceCorners.every(Boolean)) {
        const quad = projectedSourceCorners as Array<{ x: number; y: number; z: number; w: number }>;
        const expectedX = quad.reduce((sum, point) => sum + point.x, 0) / 4;
        const expectedY = quad.reduce((sum, point) => sum + point.y, 0) / 4;
        const actual = toDevice(sourceCenter.x, sourceCenter.y);
        const expected = toDevice(expectedX, expectedY);
        curvature = Math.hypot(actual[0] - expected[0], actual[1] - expected[1]);
      } else {
        curvature = 64;
      }
      const meshCount = Math.max(4, Math.min(24, Math.ceil(Math.sqrt(curvature / 0.5))));
      const nearPlaneW = 2e-5;
      const grid: Array<Array<{ source: [number, number]; target: [number, number]; w: number } | null>> = [];
      for (let row = 0; row <= meshCount; row++) {
        const gridRow: Array<{ source: [number, number]; target: [number, number]; w: number } | null> = [];
        const py = sourceTop + sourceHeight * row / meshCount;
        for (let column = 0; column <= meshCount; column++) {
          const px = sourceLeft + sourceWidth * column / meshCount;
          const [cssX, cssY] = inverseDevice(px, py);
          const w = world[3] * cssX + world[7] * cssY + world[15];
          const projected = w > nearPlaneW ? projectPoint(world, cssX, cssY) : null;
          gridRow.push(Number.isFinite(w) ? {
            source: [px - sourceLeft, py - sourceTop],
            // Points on or behind the near plane are only used to find the
            // source-space edge intersection. They never become draw vertices.
            target: projected
              ? [toDevice(projected.x, projected.y)[0] - targetLeft, toDevice(projected.x, projected.y)[1] - targetTop]
              : [0, 0],
            w,
          } : null);
        }
        grid.push(gridRow);
      }
      const drawTriangle = (a: typeof grid[number][number], b: typeof grid[number][number], c: typeof grid[number][number]) => {
        if (!a || !b || !c) return;
        const transform = affineForTriangle([a.source, b.source, c.source], [a.target, b.target, c.target]);
        if (!transform) return;
        const centerX = (a.target[0] + b.target[0] + c.target[0]) / 3;
        const centerY = (a.target[1] + b.target[1] + c.target[1]) / 3;
        const expand = 1.5;
        const expanded = [a.target, b.target, c.target].map(([x, y]) => {
          const dx = x - centerX, dy = y - centerY, length = Math.hypot(dx, dy) || 1;
          return [x + dx / length * expand, y + dy / length * expand] as [number, number];
        });
        warpedCtx.save();
        warpedCtx.beginPath();
        warpedCtx.moveTo(expanded[0][0], expanded[0][1]);
        warpedCtx.lineTo(expanded[1][0], expanded[1][1]);
        warpedCtx.lineTo(expanded[2][0], expanded[2][1]);
        warpedCtx.closePath();
        warpedCtx.clip();
        warpedCtx.globalCompositeOperation = 'source-over';
        warpedCtx.setTransform(...transform);
        const left = Math.max(0, Math.floor(Math.min(a.source[0], b.source[0], c.source[0])));
        const top = Math.max(0, Math.floor(Math.min(a.source[1], b.source[1], c.source[1])));
        const right = Math.min(sourceWidth, Math.ceil(Math.max(a.source[0], b.source[0], c.source[0])) + 1);
        const bottom = Math.min(sourceHeight, Math.ceil(Math.max(a.source[1], b.source[1], c.source[1])) + 1);
        if (right > left && bottom > top) {
          warpedCtx.drawImage(layer, left, top, right - left, bottom - top, left, top, right - left, bottom - top);
        }
        warpedCtx.restore();
      };
      for (let row = 0; row < meshCount; row++) for (let column = 0; column < meshCount; column++) {
        const a = grid[row][column], b = grid[row][column + 1];
        const c = grid[row + 1][column + 1], d = grid[row + 1][column];
        if (!a || !b || !c || !d) continue;
        const polygon = [a, b, c, d];
        const clipped: typeof polygon = [];
        for (let index = 0; index < polygon.length; index++) {
          const start = polygon[index], end = polygon[(index + 1) % polygon.length];
          const startInFront = start.w > nearPlaneW, endInFront = end.w > nearPlaneW;
          if (startInFront) clipped.push(start);
          if (startInFront !== endInFront) {
            const t = (nearPlaneW - start.w) / (end.w - start.w);
            const source: [number, number] = [
              start.source[0] + (end.source[0] - start.source[0]) * t,
              start.source[1] + (end.source[1] - start.source[1]) * t,
            ];
            const [cssX, cssY] = inverseDevice(source[0] + sourceLeft, source[1] + sourceTop);
            const projected = projectPoint(world, cssX, cssY);
            if (projected) {
              const target = toDevice(projected.x, projected.y);
              clipped.push({
                source,
                target: [target[0] - targetLeft, target[1] - targetTop],
                w: projected.w,
              });
            }
          }
        }
        for (let index = 1; index + 1 < clipped.length; index++) {
          drawTriangle(clipped[0], clipped[index], clipped[index + 1]);
        }
      }
    }
    original.save();
    original.setTransform(1, 0, 0, 1, 0, 0);
    original.globalAlpha *= box.opacity;
    // The subtree was filtered while it was rasterized; avoid applying an
    // inherited Canvas filter a second time when the projected layer is drawn.
    try { original.filter = 'none'; } catch { /* CanvasFilter may be unavailable */ }
    original.drawImage(warped, targetLeft, targetTop);
    original.restore();
    return true;
  }

  /** Pinta un stacking context completo (fases CSS simplificadas). */
  paintStackingContext(
    box: Box, pctx: PaintCtx, isRoot: boolean, maskAlreadyApplied = false,
    groupAlreadyApplied = false, clipPathAlreadyApplied = false,
    parentPerspective: Matrix4 | null = null, transform3DAlreadyApplied = false, onlySelf = false,
  ) {
    if (!this.paintingTopLayerDialog && box.element.tagName === 'dialog' && box.element._state.modal) return;
    if (!transform3DAlreadyApplied && this.isBackfaceHidden(box, parentPerspective)) return;
    const preserves3D = box.style.get('transform-style') === 'preserve-3d';
    if (!transform3DAlreadyApplied && preserves3D && this.canPropagatePreserve3D(box) &&
        (box.transform3D !== null || parentPerspective !== null) &&
        this.paint3DGroup(box, pctx, isRoot, parentPerspective, true)) {
      this.paintPreserved3DChildren(box, pctx, this.childrenWorldForBox(box, parentPerspective));
      return;
    }
    if (!transform3DAlreadyApplied && this.paint3DGroup(box, pctx, isRoot, parentPerspective)) return;
    const mixBlendMode = box.style.get('mix-blend-mode') || 'normal';
    const boxFilter = box.style.get('filter') || 'none';
    if (!groupAlreadyApplied && boxFilter !== 'none' && pctx.filterIsolationRoot !== box &&
        this.paintIsolatedGroup(box, pctx, isRoot, maskAlreadyApplied, mixBlendMode,
          parentPerspective, transform3DAlreadyApplied, boxFilter)) return;
    // Opacity applies to the rendered stacking context as a whole. Applying
    // globalAlpha to every descendant separately produces the wrong color
    // wherever translucent 3D faces overlap.
    const needsIsolatedGroup = box.opacity < 1 || box.style.get('isolation') === 'isolate' || mixBlendMode !== 'normal';
    if (!groupAlreadyApplied && needsIsolatedGroup &&
        this.paintIsolatedGroup(box, pctx, isRoot, maskAlreadyApplied, mixBlendMode, parentPerspective, transform3DAlreadyApplied)) return;
    if (!clipPathAlreadyApplied) {
      const clipPathValue = box.style.get('clip-path') || 'none';
      const clipPath = clipPathValue.trim().toLowerCase().startsWith('url(')
        ? this.svgClipPathReference(box.element, clipPathValue) : null;
      if (clipPath && this.paintSvgClipPathGroup(box, pctx, isRoot, maskAlreadyApplied, clipPath, parentPerspective, transform3DAlreadyApplied)) return;
    }
    const maskRaw = box.style.get('mask-image') ?? box.style.get('-webkit-mask-image') ?? 'none';
    if (!maskAlreadyApplied && maskRaw && maskRaw !== 'none') {
      const maskImages = splitTopLevel(maskRaw, ',').map(raw => {
        const value = raw.trim();
        if (value === 'none') return null;
        const gradient = parseGradient(value, box.style.color, box.style.usedColorScheme, 'mask-image');
        if (gradient) return gradient;
        const imageSet = parseImageSet(value);
        if (imageSet) return { type: 'image-set' as const, candidates: imageSet };
        const crossFade = parseBorderImageCrossFade(value);
        if (crossFade) return { type: 'cross-fade' as const, source: value, inputs: crossFade };
        const url = cssImageUrl(value);
        return url ? { type: 'url' as const, url } : null;
      });
      const bounds = ((transform3DAlreadyApplied
        ? (box as any)._paintSourceBounds : (box as any)._paintBounds) as
          { x: number; y: number; w: number; h: number } | undefined);
      const dpr = pctx.opts.dpr;
      const x = bounds?.x ?? box.x, y = bounds?.y ?? box.y;
      const w = bounds?.w ?? box.width, h = bounds?.h ?? box.height;
      const pw = Math.ceil(w * dpr), ph = Math.ceil(h * dpr);
      const maskModes = splitTopLevel(box.style.get('mask-mode') || 'match-source', ',');
      const maskSizes = splitTopLevel(box.style.get('mask-size') || 'auto', ',');
      const maskRepeats = splitTopLevel(box.style.get('mask-repeat') || 'repeat', ',');
      const maskPositions = splitTopLevel(box.style.get('mask-position') || '0% 0%', ',');
      const maskComposites = splitTopLevel(box.style.get('mask-composite') || 'add', ',');
      const listValue = (values: string[], index: number) => values[index % values.length]?.trim() ?? '';
      const ready = maskImages.every(image => {
        if (!image) return true;
        if (image.type === 'url') {
          if (this.isSvgFragmentReference(image.url)) return !!this.svgMaskReference(box.element, image.url);
          const resource = this.imageResolver(image.url);
          return !!resource?.complete && resource.naturalWidth > 0;
        }
        if (image.type === 'image-set') return orderImageSetImages(image.candidates, dpr).some(candidate => {
          if (candidate.kind === 'gradient') return true;
          const resource = this.imageResolver(candidate.url);
          return !!resource?.complete && resource.naturalWidth > 0 && resource.naturalHeight > 0;
        });
        if (image.type === 'cross-fade') return image.inputs.every(input => {
          if (input.weight <= 0 || input.image.kind === 'gradient') return true;
          if (input.image.kind === 'url') {
            const resource = this.imageResolver(input.image.url);
            return !!resource?.complete && resource.naturalWidth > 0 && resource.naturalHeight > 0;
          }
          return orderImageSetImages(input.image.candidates, dpr).some(candidate => {
            if (candidate.kind === 'gradient') return true;
            const resource = this.imageResolver(candidate.url);
            return !!resource?.complete && resource.naturalWidth > 0 && resource.naturalHeight > 0;
          });
        });
        return true;
      });
      // Los grupos muy grandes pueden exceder el límite práctico de un canvas.
      // En ese caso se conserva la pintura normal en vez de fallar toda la página.
      if (maskImages.length > 0 && maskImages.some(Boolean) && ready &&
          pw > 0 && ph > 0 && pw <= 8192 && ph <= 8192 && pw * ph <= 32_000_000) {
        const original = pctx.ctx;
        const maskMode = box.style.get('mask-mode') || 'match-source';
        const maskSize = box.style.get('mask-size') || 'auto';
        const maskRepeat = box.style.get('mask-repeat') || 'repeat';
        const maskPosition = box.style.get('mask-position') || '0% 0%';
        const maskComposite = box.style.get('mask-composite') || 'add';
        const cacheKey = `${box.element?.uid ?? 0}|${pw}x${ph}|${maskRaw}|${maskMode}|${maskSize}|${maskRepeat}|${maskPosition}|${maskComposite}|${(box.element as any)?._styleVersion ?? 0}`;
        const hasSvgMaskReference = maskImages.some(image => image?.type === 'url' && this.isSvgFragmentReference(image.url));
        const cacheable = !hasSvgMaskReference && box.children.length === 0 && ((box as any).fragments?.length ?? 0) === 0 &&
          box.style.get('animation-name') === 'none' && box.element.tagName !== 'img' && box.element.tagName !== 'svg';
        let layer = cacheable ? this.maskCache.get(cacheKey) : undefined;
        if (!layer) {
          layer = document.createElement('canvas');
          layer.width = pw; layer.height = ph;
          const layerCtx = layer.getContext('2d');
          if (layerCtx) {
            layerCtx.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr);
            pctx.ctx = layerCtx;
            try {
              this.paintStackingContext(box, pctx, isRoot, true, groupAlreadyApplied, clipPathAlreadyApplied, parentPerspective, transform3DAlreadyApplied);
            } finally {
              pctx.ctx = original;
            }
            const maskCanvas = document.createElement('canvas');
            maskCanvas.width = pw; maskCanvas.height = ph;
            const maskCtx = maskCanvas.getContext('2d');
            if (maskCtx) {
              const area = { clipX: 0, clipY: 0, clipW: w, clipH: h, originX: 0, originY: 0, originW: w, originH: h };
              // CSS composites mask layers from bottom to top. Each operator
              // combines the current upper source with the accumulated mask below.
              for (let i = maskImages.length - 1; i >= 0; i--) {
                const image = maskImages[i];
                const source = document.createElement('canvas');
                source.width = pw; source.height = ph;
                const sourceCtx = source.getContext('2d');
                if (!sourceCtx) continue;
                if (image) {
                  sourceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                  const svgMask = image.type === 'url' && this.isSvgFragmentReference(image.url)
                    ? this.svgMaskReference(box.element, image.url) : null;
                  if (svgMask) {
                    renderSvgMaskElement(svgMask, sourceCtx, w, h);
                    const mode = listValue(maskModes, i);
                    const maskType = (svgMask._computedStyle?.get('mask-type') ??
                      svgMask.getAttribute('mask-type') ?? 'luminance').trim().toLowerCase();
                    if (mode === 'luminance' || mode === 'match-source' && maskType !== 'alpha') {
                      applyLuminanceToMask(sourceCtx, pw, ph);
                    }
                  } else {
                    this.paintBackgroundLayer(box, image, area,
                      listValue(maskSizes, i), listValue(maskRepeats, i), listValue(maskPositions, i), sourceCtx, dpr);
                    if (listValue(maskModes, i) === 'luminance') applyLuminanceToMask(sourceCtx, pw, ph);
                  }
                }
                if (i < maskImages.length - 1) {
                  const composite = listValue(maskComposites, i);
                  maskCtx.globalCompositeOperation = composite === 'subtract' ? 'source-out'
                    : composite === 'intersect' ? 'source-in' : composite === 'exclude' ? 'xor' : 'source-over';
                } else {
                  maskCtx.globalCompositeOperation = 'source-over';
                }
                maskCtx.drawImage(source, 0, 0);
              }
              const layerCtx = layer.getContext('2d')!;
              layerCtx.save();
              layerCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
              layerCtx.globalCompositeOperation = 'destination-in';
              layerCtx.drawImage(maskCanvas, 0, 0, w, h);
              layerCtx.restore();
            }
            if (cacheable) {
              this.maskCache.set(cacheKey, layer);
              if (this.maskCache.size > 40) {
                const first = this.maskCache.keys().next().value;
                if (first !== undefined) this.maskCache.delete(first);
              }
            }
          }
        }
        if (layer) {
          original.drawImage(layer, x, y, w, h);
          return;
        }
      }
    }
    const ctx = pctx.ctx;
    this.stats.boxes++;
    ctx.save();
    const ownFilter = pctx.filterIsolationRoot === box ? 'none' : (box.style.get('filter') || 'none');
    let filterFrame: { inherited: string; own: string; composed: string } | null = null;
    if (ownFilter !== 'none') {
      const inheritedFilter = pctx.filterFrames[pctx.filterFrames.length - 1]?.composed ?? 'none';
      const composedFilter = [inheritedFilter, ownFilter].filter(value => value && value !== 'none').join(' ');
      filterFrame = { inherited: inheritedFilter, own: ownFilter, composed: composedFilter };
      pctx.filterFrames.push(filterFrame);
      try { ctx.filter = this.resolveFilterUrlReferences(composedFilter, box.element); }
      catch { /* CanvasFilter no disponible */ }
    }

    // transform propio (afecta a descendientes)
    if (box.transform && !transform3DAlreadyApplied) {
      const origin = this.transformOrigin(box);
      ctx.translate(box.x + origin.x, box.y + origin.y);
      ctx.transform(box.transform.a, box.transform.b, box.transform.c, box.transform.d, box.transform.e, box.transform.f);
      ctx.translate(-(box.x + origin.x), -(box.y + origin.y));
    }

    const clipPath = box.style.get('clip-path');
    if (clipPath && clipPath !== 'none') applyBasicClipPath(ctx, box, clipPath);
    const hiddenContents = box.style.get('content-visibility') === 'hidden';

    if (!groupAlreadyApplied && box.opacity < 1) {
      ctx.globalAlpha *= box.opacity;
    }

    // 1. fondo y borde del propio box
    if (!pctx.skipHtmlBodyBg || !(box.element.tagName === 'body' || box.element.tagName === 'html')) {
      if (box.multiColumnFragments?.length) {
        const original = { x: box.x, y: box.y, width: box.width, height: box.height, contentH: box.contentH };
        for (let index = 0; index < box.multiColumnFragments.length; index++) {
          const fragment = box.multiColumnFragments[index];
          box.x = fragment.x; box.y = fragment.y; box.width = fragment.width;
          box.height = fragment.height; box.contentH = fragment.height;
          this.paintBackgroundAndBorders(box, pctx, {
            paintTopBorder: index === 0,
            paintBottomBorder: index === box.multiColumnFragments.length - 1,
          });
        }
        Object.assign(box, original);
      } else {
        this.paintBackgroundAndBorders(box, pctx);
      }
    }
    if (this.probePoint) {
      const { x: px, y: py } = this.probePoint;
      if (px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height) {
        this.probeHits.push((box.element?.tagName ?? 'anon') + (box.element?.getAttribute('class') ? '.' + box.element.getAttribute('class') : '') + ` [${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}] borderR=[${box.borderRadius.map(r => r[0]).join(',')}]`);
      }
    }

    // contenido reemplazado (img / svg)
    if (!hiddenContents && box.element.tagName === 'img') {
      this.paintImage(box, pctx);
    } else if (!hiddenContents && box.element.tagName === 'svg') {
      this.paintSvgInline(box, pctx);
    } else if (!hiddenContents && box.element.tagName === 'canvas') {
      const surface = pageCanvasSurface(box.element);
      if (surface && surface.width && surface.height) {
        ctx.save();
        if (box.borderRadius.some(([rx, ry]) => rx > 0 && ry > 0)) {
          ctx.beginPath(); roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius); ctx.clip();
        }
        ctx.beginPath(); ctx.rect(box.contentX, box.contentY, box.contentW, box.contentH); ctx.clip();
        ctx.imageSmoothingEnabled = !/^(?:pixelated|crisp-edges)$/.test(box.style.get('image-rendering'));
        const target = objectFitRect(box, surface.width, surface.height, pctx.opts);
        ctx.drawImage(surface, target.x, target.y, target.width, target.height); ctx.restore();
      }
    } else if (!hiddenContents && (box.element.tagName === 'video' || box.element.tagName === 'audio')) {
      this.paintVideo(box, pctx);
    }

    // Overflow clips the contents, not the element's own border and
    // background. Establish the clip in the unscrolled padding/clip box, then
    // move descendants and inline fragments through the scroll offset.
    const overflowClip = this.overflowClipGeometry(box);
    if (overflowClip) {
      ctx.save();
      ctx.beginPath();
      if (overflowClip.clipX && overflowClip.clipY) {
        roundedRectElliptical(ctx, overflowClip.x, overflowClip.y, overflowClip.width, overflowClip.height,
          overflowClip.radii);
      } else if (overflowClip.clipX) {
        ctx.rect(overflowClip.x, -1_000_000, overflowClip.width, 2_000_000);
      } else {
        ctx.rect(-1_000_000, overflowClip.y, 2_000_000, overflowClip.height);
      }
      ctx.clip();
    }
    // Child paint bounds are measured in layout coordinates. Track the
    // actual nested scroll translation separately from root scroll (which
    // is also used to anchor fixed content). The overflow clip above is
    // intentionally in unscrolled coordinates.
    const transformedCull = !!(pctx.transformedCull || box.transform || box.transform3D ||
      parentPerspective || transform3DAlreadyApplied || groupAlreadyApplied);
    if (box.scroll) {
      ctx.translate(-box.scroll.x, -box.scroll.y);
      if (box.scroll.x || box.scroll.y) {
        pctx = { ...pctx, nestedCullX: (pctx.nestedCullX ?? 0) - box.scroll.x,
          nestedCullY: (pctx.nestedCullY ?? 0) - box.scroll.y, transformedCull };
      }
    }
    if (transformedCull && !pctx.transformedCull) pctx = { ...pctx, transformedCull };
    if (!hiddenContents) {
      const columnsOnTop = box.columnRules.length && box.rowRules?.length && box.style.get('rule-overlap') === 'column-over-row';
      if (box.columnRules.length && !columnsOnTop) this.paintGapRules(box, pctx, 'column', box.columnRules);
      if (box.rowRules?.length) this.paintGapRules(box, pctx, 'row', box.rowRules);
      if (columnsOnTop) this.paintGapRules(box, pctx, 'column', box.columnRules);
    }

    // 2. clasificar hijos
    const negative: Box[] = [];
    const zAuto: Box[] = [];
    const positive: Array<{ box: Box; z: number }> = [];
    for (const child of hiddenContents || onlySelf ? [] : box.children) {
      if (child.display === 'none') continue;
      if (child.style.visibility === 'hidden' || child.style.visibility === 'collapse') continue;
      const z = typeof child.zIndex === 'number' ? child.zIndex : 0;
      if (child.zIndex !== 'auto' && z < 0) negative.push(child);
      else if (child.zIndex !== 'auto' && z > 0) positive.push({ box: child, z });
      else zAuto.push(child);
    }
    // CSS grouping properties force the used transform-style to flat, even
    // when the authored value remains preserve-3d.
    const preserve3D = box.style.get('transform-style') === 'preserve-3d' && this.canPropagatePreserve3D(box);
    if (preserve3D) {
      const depth = (child: Box) => this.depthInPreserve3D(child, this.childrenWorldForBox(box, null));
      negative.sort((a, b) => depth(a) - depth(b));
      zAuto.sort((a, b) => depth(a) - depth(b));
      positive.sort((a, b) => a.z - b.z || depth(a.box) - depth(b.box));
    }

    // 3. negativos primero
    for (const child of negative) {
      this.paintChild(child, pctx, box);
    }

    // 4. hijos en flujo (incluye inline content y atomics) en orden del árbol
    for (const child of zAuto) {
      this.paintChild(child, pctx, box);
    }

    // 5. contenido inline propio (fragmentos de texto y marcadores de lista)
    if (!hiddenContents) this.paintOwnInlineContent(box, pctx);

    // 6. positivos por z-index
    if (!preserve3D) positive.sort((a, b) => a.z - b.z);
    for (const { box: child } of positive) {
      this.paintChild(child, pctx, box);
    }

    // scrollbars propios
    if (box.scroll && !hiddenContents) {
      ctx.translate(box.scroll.x, box.scroll.y);
      if (pctx.opts.showScrollbars) this.paintScrollbarFor(box, pctx);
      ctx.translate(-box.scroll.x, -box.scroll.y);
    }
    if (!hiddenContents) this.paintResizeControl(box, pctx);

    // The element's outline sits outside its own overflow clip and paints over
    // its descendants. Ancestor clips remain active in the parent context.
    if (overflowClip) ctx.restore();
    this.paintOutline(box, pctx);

    ctx.restore();
    if (filterFrame) pctx.filterFrames.pop();
  }

  private paintResizeControl(box: Box, pctx: PaintCtx) {
    const handle = resizeControlGeometry(box);
    if (!handle) return;
    const ctx = pctx.ctx;
    const cornerX = handle.signX > 0 ? handle.x + handle.width : handle.x;
    const cornerY = handle.signY > 0 ? handle.y + handle.height : handle.y;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cornerX, cornerY);
    ctx.lineTo(cornerX - handle.signX * handle.width, cornerY);
    ctx.lineTo(cornerX, cornerY - handle.signY * handle.height);
    ctx.closePath();
    ctx.fillStyle = '#f2f2f2';
    ctx.fill();
    ctx.strokeStyle = '#a0a0a0';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = '#666';
    ctx.lineWidth = 1;
    for (const inset of [5, 9, 13]) {
      ctx.beginPath();
      ctx.moveTo(cornerX - handle.signX * inset, cornerY);
      ctx.lineTo(cornerX, cornerY - handle.signY * inset);
      ctx.stroke();
    }
    ctx.restore();
  }

  private paintPreserved3DChildren(box: Box, pctx: PaintCtx, world: Matrix4 | null) {
    const ctx = pctx.ctx;
    ctx.save();
    const negative: Box[] = [];
    const zAuto: Box[] = [];
    const positive: Array<{ box: Box; z: number }> = [];
    for (const child of box.children) {
      if (child.display === 'none' || child.style.visibility === 'hidden' || child.style.visibility === 'collapse') continue;
      if (this.isInsideContentVisibilityHidden(child.element) || (child as any)._collapseCellPaint) continue;
      const z = typeof child.zIndex === 'number' ? child.zIndex : 0;
      if (child.zIndex !== 'auto' && z < 0) negative.push(child);
      else if (child.zIndex !== 'auto' && z > 0) positive.push({ box: child, z });
      else zAuto.push(child);
    }
    const depth = (child: Box) => this.depthInPreserve3D(child, world);
    negative.sort((a, b) => depth(a) - depth(b));
    zAuto.sort((a, b) => depth(a) - depth(b));
    positive.sort((a, b) => a.z - b.z || depth(a.box) - depth(b.box));
    for (const child of negative) this.paintChild(child, pctx, box, world);
    for (const child of zAuto) this.paintChild(child, pctx, box, world);
    for (const { box: child } of positive) this.paintChild(child, pctx, box, world);
    ctx.restore();
  }

  private paintDialogBackdrop(dialogBox: Box, pctx: PaintCtx) {
    const dialog = dialogBox.element;
    if (dialog.tagName !== 'dialog' || !dialog._state.modal) return;
    const style = (dialog as any)._pseudoBackdropStyle as ComputedStyle | undefined;
    if (!style) return;
    let backdrop = this.dialogBackdropBoxes.get(dialog);
    if (!backdrop) {
      backdrop = new Box(dialog, style);
      this.dialogBackdropBoxes.set(dialog, backdrop);
    }
    backdrop.style = style;
    backdrop.positioned = 'fixed';
    backdrop.x = 0;
    backdrop.y = 0;
    backdrop.width = pctx.opts.viewportWidth;
    backdrop.height = pctx.opts.viewportHeight;
    backdrop.contentW = backdrop.width;
    backdrop.contentH = backdrop.height;
    backdrop.paddingTop = backdrop.paddingRight = backdrop.paddingBottom = backdrop.paddingLeft = 0;
    backdrop.borders = [0, 0, 0, 0].map(() => ({ width: 0, style: 'none', color: style.color })) as Box['borders'];
    backdrop.borderRadius = [[0, 0], [0, 0], [0, 0], [0, 0]];
    const ctx = pctx.ctx;
    ctx.save();
    ctx.globalAlpha *= style.opacity;
    this.paintBackgroundAndBorders(backdrop, pctx);
    ctx.restore();
  }

  private paintModalTopLayer(root: Box, pctx: PaintCtx) {
    const topmost: { box: Box | null } = { box: null };
    const visit = (box: Box) => {
      if (box.element.tagName === 'dialog' && box.element._state.modal &&
          (!topmost.box || (box.element._state.modalOrder ?? 0) > (topmost.box.element._state.modalOrder ?? 0))) {
        topmost.box = box;
      }
      for (const child of box.children) visit(child);
    };
    visit(root);
    for (const box of (root as any)._rootAbsoluteBoxes ?? []) visit(box);
    const dialogBox = topmost.box;
    if (!dialogBox) return;
    this.paintDialogBackdrop(dialogBox, pctx);
    const ctx = pctx.ctx;
    ctx.save();
    if (dialogBox.positioned !== 'fixed') {
      ctx.translate(-pctx.opts.scrollX, -pctx.opts.scrollY);
    }
    this.paintingTopLayerDialog = true;
    try {
      this.paintStackingContext(dialogBox, pctx, false);
    } finally {
      this.paintingTopLayerDialog = false;
      ctx.restore();
    }
  }

  private paintOutline(box: Box, pctx: PaintCtx) {
    const cs = box.style;
    const outlineStyle = cs.get('outline-style') || 'none';
    if (outlineStyle === 'none') return;
    const width = outlineWidthPixels(cs.get('outline-width'), cs);
    if (width <= 0) return;
    const offset = parseLengthSafe(cs.get('outline-offset') || '0px', cs);
    const rawColor = (cs.get('outline-color') || 'invert').toLowerCase();
    const ctx = pctx.ctx;
    ctx.save();
    const previousLineCap = ctx.lineCap;
    const baseColor = rawColor === 'invert' ? parseColor('#ffffff')! :
      rawColor === 'currentcolor' ? cs.color : parseColor(rawColor, cs.color) ?? cs.color;
    const shade = (light: boolean) => {
      const mix = 0.55;
      const channel = (value: number) => Math.round(light ? value + (255 - value) * mix : value * (1 - mix));
      return colorToCss({ r: channel(baseColor.r), g: channel(baseColor.g), b: channel(baseColor.b), a: baseColor.a });
    };
    if (rawColor === 'invert') {
      ctx.globalCompositeOperation = 'difference';
      ctx.strokeStyle = '#fff';
    } else {
      ctx.strokeStyle = colorToCss(rawColor === 'currentcolor' ? cs.color : parseColor(rawColor, cs.color) ?? cs.color);
    }
    if (outlineStyle === 'dashed') ctx.setLineDash([width * 3, width * 3]);
    else if (outlineStyle === 'dotted') { ctx.lineCap = 'round'; ctx.setLineDash([width, width]); }

    const strokeAt = (distance: number, strokeWidth: number) => {
      const x = box.x - distance;
      const y = box.y - distance;
      const w = box.width + distance * 2;
      const h = box.height + distance * 2;
      if (w <= 0 || h <= 0) return;
      ctx.lineWidth = strokeWidth;
      ctx.beginPath();
      roundedRectElliptical(ctx, x, y, w, h, offsetCornerRadii(box.borderRadius, distance));
      ctx.stroke();
    };
    const bevelStroke = (distance: number, strokeWidth: number, topLeftColor: string, bottomRightColor: string) => {
      const reach = distance + strokeWidth / 2;
      const outerX = box.x - reach, outerY = box.y - reach;
      const outerW = box.width + 2 * reach, outerH = box.height + 2 * reach;
      const midX = box.x + box.width / 2, midY = box.y + box.height / 2;
      const drawClipped = (topLeft: boolean, color: string) => {
        ctx.save();
        ctx.beginPath();
        if (topLeft) {
          ctx.rect(outerX, outerY, outerW, Math.max(0, midY - outerY));
          ctx.rect(outerX, outerY, Math.max(0, midX - outerX), outerH);
        } else {
          ctx.rect(outerX, midY, outerW, Math.max(0, outerY + outerH - midY));
          ctx.rect(midX, outerY, Math.max(0, outerX + outerW - midX), outerH);
        }
        ctx.clip();
        ctx.strokeStyle = color;
        strokeAt(distance, strokeWidth);
        ctx.restore();
      };
      drawClipped(true, topLeftColor);
      drawClipped(false, bottomRightColor);
    };
    const isBevel = /^(groove|ridge|inset|outset)$/.test(outlineStyle);
    if (isBevel) {
      const topLight = outlineStyle === 'ridge' || outlineStyle === 'outset';
      const light = shade(true), dark = shade(false);
      if ((outlineStyle === 'ridge' || outlineStyle === 'groove') && width >= 2) {
        const half = width / 2;
        const outerTop = outlineStyle === 'ridge' ? light : dark;
        bevelStroke(offset + width * 0.75, half, outerTop, outerTop === light ? dark : light);
        bevelStroke(offset + width * 0.25, half, outerTop === light ? dark : light, outerTop);
      } else {
        bevelStroke(offset + width / 2, width, topLight ? light : dark, topLight ? dark : light);
      }
    } else if (outlineStyle === 'double' && width >= 3) {
      const stripe = width / 3;
      strokeAt(offset + width * 5 / 6, stripe);
      strokeAt(offset + width / 6, stripe);
    } else {
      strokeAt(offset + width / 2, width);
    }
    ctx.setLineDash([]);
    ctx.lineCap = previousLineCap;
    ctx.restore();
  }

  /**
   * Pasa O(n) que calcula por caja sus límites de pintura (rect propio
   * transformado ∪ fragmentos ∪ hijos, con overflow:hidden recortando) y si
   * el subárbol contiene fixed. Permite culling por viewport sin perder
   * hijos que escapan del bbox del padre.
   */
  private rebuildPaintBounds(root: Box) {
    const union = (a: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number) => {
      const x2 = Math.max(a.x + a.w, x + w);
      const y2 = Math.max(a.y + a.h, y + h);
      a.x = Math.min(a.x, x);
      a.y = Math.min(a.y, y);
      a.w = Math.max(0, x2 - a.x);
      a.h = Math.max(0, y2 - a.y);
    };
    const applyBoxTransform = (box: Box, rect: { x: number; y: number; w: number; h: number }) => {
      const local = box.transform3D;
      if (!local) return rect;
      const origin = this.transformOrigin3D(box);
      const world = matrix4Multiply(
        matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
        matrix4Multiply(local, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
      );
      const points = [
        projectPoint(world, rect.x, rect.y), projectPoint(world, rect.x + rect.w, rect.y),
        projectPoint(world, rect.x + rect.w, rect.y + rect.h), projectPoint(world, rect.x, rect.y + rect.h),
      ];
      if (points.some(point => !point)) return rect;
      const projected = points as Array<{ x: number; y: number; z: number; w: number }>;
      const xs = projected.map(point => point.x), ys = projected.map(point => point.y);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    };
    const walk = (box: Box, parent: Box | null = null): void => {
      let hx = box.x, hy = box.y, hw = box.width, hh = box.height;
      const sourceBounds = { x: box.x, y: box.y, w: box.width, h: box.height };
      // propio transform: bbox de las 4 esquinas transformadas
      const t = box.transform;
      if (box.transform3D && matrixHas3DComponent(box.transform3D)) {
        const transformed = applyBoxTransform(box, { x: box.x, y: box.y, w: box.width, h: box.height });
        hx = transformed.x; hy = transformed.y; hw = transformed.w; hh = transformed.h;
      } else if (t) {
        const origin = this.transformOrigin(box);
        const corners = [[0, 0], [box.width, 0], [0, box.height], [box.width, box.height]];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [cx, cy] of corners) {
          const dx = cx - origin.x, dy = cy - origin.y;
          const nx = box.x + origin.x + t.a * dx + t.c * dy + t.e;
          const ny = box.y + origin.y + t.b * dx + t.d * dy + t.f;
          minX = Math.min(minX, nx); minY = Math.min(minY, ny);
          maxX = Math.max(maxX, nx); maxY = Math.max(maxY, ny);
        }
        hx = minX; hy = minY; hw = maxX - minX; hh = maxY - minY;
      }
      const outlineOutset = outlinePaintOutset(box.style);
      if (outlineOutset > 0) {
        const scale = t ? Math.max(Math.hypot(t.a, t.b), Math.hypot(t.c, t.d)) : 1;
        const outset = outlineOutset * scale;
        hx -= outset; hy -= outset; hw += outset * 2; hh += outset * 2;
        sourceBounds.x -= outset; sourceBounds.y -= outset;
        sourceBounds.w += outset * 2; sourceBounds.h += outset * 2;
      }
      const imageOutsets = this.borderImageOutsets(box);
      if (imageOutsets.some(value => value > 0)) {
        const scale = t ? Math.max(Math.hypot(t.a, t.b), Math.hypot(t.c, t.d)) : 1;
        const [top, right, bottom, left] = imageOutsets.map(value => value * scale);
        hx -= left; hy -= top; hw += left + right; hh += top + bottom;
        sourceBounds.x -= left; sourceBounds.y -= top;
        sourceBounds.w += left + right; sourceBounds.h += top + bottom;
      }
      const boxShadowOutset = Math.max(0, ...box.style.boxShadowList.filter(shadow => !shadow.inset).map(shadow =>
        shadow.blur * 2 + Math.max(Math.abs(shadow.x), Math.abs(shadow.y)) + Math.abs(shadow.spread) + 4));
      const textShadowOutset = Math.max(0, ...box.style.textShadowList.map(shadow =>
        Math.max(Math.abs(shadow.x), Math.abs(shadow.y)) + shadow.blur * 3 + 1));
      const filter = box.style.get('filter') || 'none';
      const blurOutset = Math.max(0, ...[...filter.matchAll(/blur\(\s*([-+\d.]+)px\s*\)/gi)]
        .map(match => Math.max(0, Number(match[1]) || 0) * 3));
      const dropShadowOutset = Math.max(0, ...[...filter.matchAll(/drop-shadow\(([^)]*)\)/gi)].map(match => {
        const lengths = [...match[1].matchAll(/([-+\d.]+)px/gi)].map(value => Number(value[1]) || 0);
        return Math.max(Math.abs(lengths[0] ?? 0), Math.abs(lengths[1] ?? 0)) + Math.max(0, lengths[2] ?? 0) * 3;
      }));
      const effectOutset = Math.max(boxShadowOutset, textShadowOutset, blurOutset, dropShadowOutset);
      if (effectOutset > 0) {
        sourceBounds.x -= effectOutset; sourceBounds.y -= effectOutset;
        sourceBounds.w += effectOutset * 2; sourceBounds.h += effectOutset * 2;
        const expanded = applyBoxTransform(box, {
          x: box.x - effectOutset, y: box.y - effectOutset,
          w: box.width + effectOutset * 2, h: box.height + effectOutset * 2,
        });
        const oldRight = hx + hw, oldBottom = hy + hh;
        hx = Math.min(hx, expanded.x); hy = Math.min(hy, expanded.y);
        hw = Math.max(oldRight, expanded.x + expanded.w) - hx;
        hh = Math.max(oldBottom, expanded.y + expanded.h) - hy;
      }
      const bounds = { x: hx, y: hy, w: hw, h: hh };
      const overflowClip = this.overflowClipGeometry(box);
      const fixedToViewport = box.positioned === 'fixed' && (!parent || !establishesFixedContainingBlock(parent));
      let hasFixed = fixedToViewport;
      for (const child of box.children) {
        if (box.style.get('content-visibility') === 'hidden') break;
        if (child.style.display === 'none' || child.style.visibility === 'hidden' || child.style.visibility === 'collapse') continue;
        walk(child, box);
        const cp = (child as any)._paintBounds as { x: number; y: number; w: number; h: number };
        if (child.positioned === 'fixed' && !establishesFixedContainingBlock(box)) {
          // el fixed se ancla al viewport: no contribuye a los límites doc
          hasFixed = true;
          continue;
        }
        let childBounds = { x: cp.x, y: cp.y, w: cp.w, h: cp.h };
        if (overflowClip) {
          const x1 = overflowClip.clipX ? Math.max(childBounds.x, overflowClip.x) : childBounds.x;
          const y1 = overflowClip.clipY ? Math.max(childBounds.y, overflowClip.y) : childBounds.y;
          const x2 = overflowClip.clipX ? Math.min(childBounds.x + childBounds.w, overflowClip.x + overflowClip.width) : childBounds.x + childBounds.w;
          const y2 = overflowClip.clipY ? Math.min(childBounds.y + childBounds.h, overflowClip.y + overflowClip.height) : childBounds.y + childBounds.h;
          childBounds = x2 > x1 && y2 > y1 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : { x: 0, y: 0, w: 0, h: 0 };
        }
        if (childBounds.w > 0 && childBounds.h > 0) {
          union(sourceBounds, childBounds.x, childBounds.y, childBounds.w, childBounds.h);
          const transformed = applyBoxTransform(box, childBounds);
          union(bounds, transformed.x, transformed.y, transformed.w, transformed.h);
        }
        hasFixed = hasFixed || !!(child as any)._subtreeHasFixed;
      }
      // fragmentos de texto propios (nowrap puede desbordar el ancho);
      // extensión vertical de la línea contenedora (f.y es baseline)
      for (const f of box.fragments) {
        const li = box.lineInfos?.[f.lineIndex];
        const top = li ? li.y : f.y - 20;
        const hh = li ? li.height : 30;
        union(sourceBounds, f.x, top, f.width, hh);
        const transformed = applyBoxTransform(box, { x: f.x, y: top, w: f.width, h: hh });
        union(bounds, transformed.x, transformed.y, transformed.w, transformed.h);
      }
      (box as any)._paintBounds = bounds;
      (box as any)._paintSourceBounds = sourceBounds;
      (box as any)._subtreeHasFixed = hasFixed;
    };
    walk(root);
    // Root fixed/absolute boxes with no containing block paint from a
    // separate list. Measure them too so projective raster crops include
    // their visual overflow (shadows, outlines, and out-of-flow children).
    for (const detached of (root as any)._rootAbsoluteBoxes ?? []) walk(detached);
  }

  private overflowClipGeometry(box: Box): OverflowClipGeometry | null {
    if (this.overflowClipCache.has(box)) return this.overflowClipCache.get(box) ?? null;
    const geometry = getOverflowClipGeometry(box);
    this.overflowClipCache.set(box, geometry);
    return geometry;
  }

  private paintChild(child: Box, pctx: PaintCtx, parent: Box, parentWorld?: Matrix4 | null) {
    if (child.style.display === 'none') return;
    if (child.style.visibility === 'hidden' || child.style.visibility === 'collapse') return;
    if (this.isInsideContentVisibilityHidden(child.element)) return;
    if ((child as any)._collapseCellPaint) return;
    // culling por viewport: usa _paintBounds (incluye overflow visual de
    // transforms/fragments). Los fixed se miden en coords de viewport; un
    // subárbol con fixed pegado no se recorta nunca (escapa del scroll).
    {
      const perspective3D = (parentWorld !== undefined && parentWorld !== null) ||
        (parent.style.get('perspective') !== 'none' && !!child.transform3D && matrixHas3DComponent(child.transform3D));
      const isFixed = child.positioned === 'fixed';
      const fixedToViewport = isFixed && !establishesFixedContainingBlock(parent);
      const pb = (child as any)._paintBounds as { x: number; y: number; w: number; h: number } | undefined;
      const nestedX = pctx.nestedCullX ?? 0;
      const nestedY = pctx.nestedCullY ?? 0;
      const nested = nestedX !== 0 || nestedY !== 0;
      // A translated scroll inside a transform or fixed subtree cannot
      // safely use simple document-space bounds. Retain actual canvas
      // clipping instead of dropping visible pixels.
      const safeCull = !nested || (!pctx.transformedCull && !perspective3D &&
        !fixedToViewport && !(child as any)._subtreeHasFixed);
      const vx = fixedToViewport ? child.x : (pb ? pb.x : child.x) + pctx.scrollX + nestedX;
      const vy = fixedToViewport ? child.y : (pb ? pb.y : child.y) + pctx.scrollY + nestedY;
      const vw = fixedToViewport ? child.width : (pb ? pb.w : child.width);
      const vh = fixedToViewport ? child.height : (pb ? pb.h : child.height);
      if (safeCull && pctx.opts.damageRects && pb && !touchesDamage({ x: vx, y: vy, w: vw, h: vh }, pctx.opts.damageRects, 2)) return;
      const M = 160;
      if (safeCull && !perspective3D && (vx > pctx.opts.viewportWidth + M || vy > pctx.opts.viewportHeight + M ||
          vx + vw < -M || vy + vh < -M)) {
        if (!(child as any)._subtreeHasFixed) return;
      }
    }
    const ctx = pctx.ctx;
    const fixedToViewport = child.positioned === 'fixed' && !establishesFixedContainingBlock(parent);
    ctx.save();
    if (fixedToViewport) {
      // cancelar el scroll (coordenadas de viewport)
      ctx.translate(-pctx.scrollX, -pctx.scrollY);
    }
    const childWorld = parentWorld === undefined ? this.perspectiveForBox(parent) : parentWorld;
    this.paintStackingContext(child, pctx, false, false, false, false, childWorld);
    ctx.restore();
  }

  private isInsideContentVisibilityHidden(element: Element | null | undefined): boolean {
    let ancestor = element?.parentElement ?? null;
    while (ancestor) {
      if (ancestor._computedStyle?.get('content-visibility') === 'hidden') return true;
      ancestor = ancestor.parentElement;
    }
    return false;
  }

  private isFixedBox(box: Box): boolean {
    return box.positioned === 'fixed';
  }

  private transformOrigin(box: Box): { x: number; y: number } {
    const origin = this.transformOrigin3D(box);
    return { x: origin.x, y: origin.y };
  }

  /** Aplica la lista de backdrop-filter al contenido ya pintado bajo la caja. */
  private paintBackdropFilter(box: Box, pctx: PaintCtx) {
    const raw = (box.style.get('backdrop-filter') || box.style.get('-webkit-backdrop-filter') || 'none').trim();
    if (!raw || raw === 'none') return;
    const blur = Math.max(0, ...[...raw.matchAll(/blur\(\s*([-\d.]+)px\s*\)/gi)].map(match => parseFloat(match[1]) || 0));
    const dropShadowOutset = Math.max(0, ...[...raw.matchAll(/drop-shadow\(([^)]*)\)/gi)].map(match => {
      const lengths = splitWhitespaceTopLevel(match[1]).filter(token => /^[-+]?(?:\d*\.)?\d+px$/i.test(token)).map(parseFloat);
      const x = Math.abs(lengths[0] ?? 0), y = Math.abs(lengths[1] ?? 0), shadowBlur = Math.max(0, lengths[2] ?? 0);
      return Math.max(x, y) + shadowBlur * 3;
    }));

    const ctx = pctx.ctx;
    const canvas = ctx.canvas;
    const matrix = ctx.getTransform();
    const corners = [
      [box.x, box.y], [box.x + box.width, box.y],
      [box.x, box.y + box.height], [box.x + box.width, box.y + box.height],
    ];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of corners) {
      const px = matrix.a * x + matrix.c * y + matrix.e;
      const py = matrix.b * x + matrix.d * y + matrix.f;
      minX = Math.min(minX, px); minY = Math.min(minY, py);
      maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
    }
    const dpr = pctx.opts.dpr || 1;
    const pad = Math.ceil(Math.max(blur * 3, dropShadowOutset) * dpr);
    const left = Math.max(0, Math.floor(minX) - pad);
    const top = Math.max(0, Math.floor(minY) - pad);
    const right = Math.min(canvas.width, Math.ceil(maxX) + pad);
    const bottom = Math.min(canvas.height, Math.ceil(maxY) + pad);
    const width = right - left, height = bottom - top;
    if (width <= 0 || height <= 0 || width > 8192 || height > 8192 || width * height > 16_000_000) return;

    let stateUnrestored = false;
    try {
      // Los radios amplios ya eliminan el detalle fino; muestrear a un octavo
      // reduce el trabajo de la capa sin cambiar el radio CSS al recomponer.
      // Para radios cortos se conserva media resolución y más detalle.
      const layerScale = blur >= 6 ? 0.125 : blur > 0 ? 0.5 : 1;
      const layerWidth = Math.max(1, Math.ceil(width * layerScale));
      const layerHeight = Math.max(1, Math.ceil(height * layerScale));
      const radiiKey = box.borderRadius.map(radius => radius.join('/')).join(',');
      const revision = pctx.opts.backdropRevision ?? pctx.opts.styleVersion ?? 0;
      const cacheKey = [revision, pctx.opts.styleVersion ?? 0, pctx.opts.scrollX, pctx.opts.scrollY,
        raw, dpr, left, top, width, height, layerWidth, layerHeight, radiiKey,
        matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].join('|');
      const cached = this.backdropLayerCache.get(box);
      let blurred = cached?.key === cacheKey ? cached.canvas : null;
      if (!blurred) {
        this.backdropSource ??= document.createElement('canvas');
        const source = this.backdropSource;
        if (source.width !== layerWidth || source.height !== layerHeight) {
          source.width = layerWidth; source.height = layerHeight;
        }
        const sourceCtx = source.getContext('2d');
        if (!sourceCtx) return;
        blurred = document.createElement('canvas');
        blurred.width = layerWidth; blurred.height = layerHeight;
        const blurCtx = blurred.getContext('2d');
        if (!blurCtx) return;
        // Copiar canvas → canvas evita getImageData/putImageData: la lectura
        // síncrona del buffer forzaba un readback de GPU por cada repintado.
        sourceCtx.setTransform(1, 0, 0, 1, 0, 0);
        sourceCtx.clearRect(0, 0, layerWidth, layerHeight);
        sourceCtx.drawImage(canvas, left, top, width, height, 0, 0, layerWidth, layerHeight);
        blurCtx.clearRect(0, 0, layerWidth, layerHeight);
        const filterScale = dpr * layerScale;
        const scaledFilter = raw.replace(/(blur|drop-shadow)\(([^)]*)\)/gi, (_source, name: string, args: string) =>
          `${name}(${args.replace(/([-+]?(?:\d*\.)?\d+)px/gi, (_length, number: string) => `${parseFloat(number) * filterScale}px`)})`);
        try { blurCtx.filter = this.resolveFilterUrlReferences(scaledFilter, box.element); }
        catch { blurCtx.filter = 'none'; }
        blurCtx.drawImage(source, 0, 0);
        blurCtx.filter = 'none';
        this.backdropLayerCache.set(box, { key: cacheKey, canvas: blurred });
      }

      ctx.save();
      stateUnrestored = true;
      try {
        ctx.beginPath();
        roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius);
        ctx.clip();
        // La captura está en píxeles físicos; dibujar con identidad conserva sus
        // coordenadas aunque el contexto principal tenga scroll, DPR o transforms.
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(blurred, 0, 0, layerWidth, layerHeight, left, top, width, height);
      } finally {
        ctx.restore();
        stateUnrestored = false;
      }
    } catch (error) {
      // El fallback no puede ocultar un restore fallido: dejar que el error
      // de estado se propague, en vez de presentar un frame desequilibrado.
      if (stateUnrestored) throw error;
      // Canvas no legible: dejar que el color translúcido de la caja pinte.
      this.stats.backdropFallbacks++;
      if (!this.stats.backdropFallbackReason) {
        const reason = error instanceof Error ? error.message : 'Backdrop filter could not be rendered';
        this.stats.backdropFallbackReason = reason.slice(0, 160);
      }
    }
  }

  // -----------------------------------------------------------------------
  // Fondo, borde, sombra
  // -----------------------------------------------------------------------
  private paintBackgroundAndBorders(
    box: Box,
    pctx: PaintCtx,
    fragmentEdges?: { paintTopBorder: boolean; paintBottomBorder: boolean },
  ) {
    const ctx = pctx.ctx;
    const cs = box.style;
    const x = box.x, y = box.y, w = box.width, h = box.height;
    if (w <= 0 || h <= 0) return;
    if ((box as any)._hideEmptyCellPaint) return;
    this.paintBackdropFilter(box, pctx);
    if (this.paintSolidBox(box, pctx, fragmentEdges)) return;

    // sombra exterior: se renderiza en un canvas fuera de pantalla para no
    // contaminar el contenido (blur + destination-out solo en el offscreen)
    const boxShadowList = (window as any).__noShadows ? [] : cs.boxShadowList;
    const shadows = boxShadowList.filter(s => !s.inset);
    if (shadows.length > 0) {
      const margin = Math.max(4, ...shadows.map(sh => Math.ceil(
        sh.blur * 2 + Math.max(Math.abs(sh.x), Math.abs(sh.y)) + Math.abs(sh.spread) + 4,
      )));
      const ox = Math.floor(x - margin);
      const oy = Math.floor(y - margin);
      const ow = Math.ceil(w + margin * 2);
      const oh = Math.ceil(h + margin * 2);
      const dpr = pctx.opts.dpr || 1;
      const owPx = Math.ceil(ow * dpr);
      const ohPx = Math.ceil(oh * dpr);
      if (ow > 0 && oh > 0 && owPx < 8192 && ohPx < 8192 && owPx * ohPx <= 32_000_000) {
        // caché de sombras: la silueta no cambia frame a frame para elementos
        // estáticos (las animaciones de transform son paint-only)
        const shKey = shadows.map(sh => `${sh.x},${sh.y},${sh.blur},${sh.spread},${colorToCss(sh.color)}`).join(';');
        // Clave por CONTENIDO (silueta + sombras), no por versión de estilo:
        // `_styleVersion` sube en cada recascada aunque el elemento no cambie,
        // y eso reconstruía estas capas (~570 ms) cada segundo. Los radios
        // entran en la clave por si se animan.
        const radiiKey = box.borderRadius.map(r => r.join('/')).join(',');
        const cacheKey = `${box.element?.uid ?? 0}|${w.toFixed(3)}x${h.toFixed(3)}@${dpr}|${radiiKey}|${shKey}`;
        let off = this.shadowCache.get(cacheKey);
        if (!off) {
        off = document.createElement('canvas');
        off.width = owPx;
        off.height = ohPx;
        const octx = off.getContext('2d')!;
        octx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const padX = x - ox;
        const padY = y - oy;
        for (const sh of shadows) {
          this.shadowScratch ??= document.createElement('canvas');
          const scratch = this.shadowScratch;
          if (scratch.width !== owPx) scratch.width = owPx;
          if (scratch.height !== ohPx) scratch.height = ohPx;
          const scratchCtx = scratch.getContext('2d');
          if (!scratchCtx) continue;
          scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
          scratchCtx.globalAlpha = 1;
          scratchCtx.globalCompositeOperation = 'source-over';
          scratchCtx.filter = 'none';
          scratchCtx.clearRect(0, 0, owPx, ohPx);
          scratchCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          scratchCtx.fillStyle = colorToCss(sh.color);
          scratchCtx.beginPath();
          const outerRadii = offsetCornerRadii(box.borderRadius, sh.spread);
          roundedRectElliptical(scratchCtx, padX + sh.x - sh.spread, padY + sh.y - sh.spread,
            Math.max(0, w + sh.spread * 2), Math.max(0, h + sh.spread * 2),
            outerRadii);
          scratchCtx.fill();
          octx.save();
          // Canvas blur() takes a Gaussian standard deviation, while the CSS
          // box-shadow blur length is its spread radius. Using the full value
          // here creates a visibly wider, lighter shadow than the CSS paint.
          octx.filter = sh.blur > 0 ? `blur(${sh.blur * 0.5}px)` : 'none';
          octx.drawImage(scratch, 0, 0, ow, oh);
          octx.restore();
        }
        // box-shadow sits below the border box, so remove any blurred pixels
        // that landed inside the original shape after composing all shadows.
        if (shadows.length) {
          octx.save();
          octx.globalCompositeOperation = 'destination-out';
          octx.fillStyle = '#000';
          octx.beginPath();
          roundedRectElliptical(octx, padX, padY, w, h, box.borderRadius);
          octx.fill();
          octx.restore();
        }
        this.shadowCache.set(cacheKey, off);
        if (this.shadowCache.size > 64) {
          const first = this.shadowCache.keys().next().value;
          if (first !== undefined) this.shadowCache.delete(first);
        }
        }
        ctx.drawImage(off, ox, oy, ow, oh);
      }
    }

    // fondo
    const bgArea = {
      x: x, y: y, w: w, h: h,
      clipX: x, clipY: y, clipW: w, clipH: h,
      originX: x, originY: y, originW: w, originH: h,
    };
    const clipValues = (cs.get('background-clip') || 'border-box').split(',').map(value => value.trim());
    const imagesForAreas = cs.backgroundImages ?? [];
    const clipFor = (index: number) => clipValues[index % Math.max(1, clipValues.length)] || 'border-box';
    const rectFor = (raw: string) => raw === 'padding-box'
      ? { x: x + box.borders[3].width, y: y + box.borders[0].width,
          w: w - box.borders[3].width - box.borders[1].width, h: h - box.borders[0].width - box.borders[2].width }
      : raw === 'content-box'
        ? { x: box.contentX, y: box.contentY, w: box.contentW, h: box.contentH }
        : { x, y, w, h };
    const colorClipIndex = imagesForAreas.length ? imagesForAreas.length - 1 : 0;
    const colorClipRaw = clipFor(colorClipIndex);
    const colorClipRect = rectFor(colorClipRaw);
    bgArea.clipX = colorClipRect.x; bgArea.clipY = colorClipRect.y;
    bgArea.clipW = colorClipRect.w; bgArea.clipH = colorClipRect.h;
    const originRaw = (cs.get('background-origin') || 'padding-box').split(',').map(value => value.trim());
    const origins = originRaw.length ? originRaw : ['padding-box'];
    const attachments = cs.backgroundAttachmentList.length ? cs.backgroundAttachmentList : ['scroll'];
    const blendModes = (cs.get('background-blend-mode') || 'normal').split(',').map(mode => mode.trim());
    const blendFor = (index: number) => blendModes[index % Math.max(1, blendModes.length)] || 'normal';
    const canvasBlendFor = (index: number) => blendFor(index) === 'normal' ? 'source-over' : blendFor(index);
    const originBox = (raw: string) => {
      if (raw === 'border-box') return { x, y, w, h };
      if (raw === 'content-box') return { x: box.contentX, y: box.contentY, w: box.contentW, h: box.contentH };
      return {
        x: x + box.borders[3].width, y: y + box.borders[0].width,
        w: w - box.borders[3].width - box.borders[1].width,
        h: h - box.borders[0].width - box.borders[2].width,
      };
    };
    const layerArea = (index: number) => {
      const attachment = attachments[index % attachments.length] || 'scroll';
      const origin = originBox(origins[index % origins.length]);
      if (attachment === 'fixed') {
        origin.x = box.positioned === 'fixed' ? 0 : pctx.opts.scrollX;
        origin.y = box.positioned === 'fixed' ? 0 : pctx.opts.scrollY;
        origin.w = pctx.opts.viewportWidth;
        origin.h = pctx.opts.viewportHeight;
      } else if (attachment === 'local' && box.scroll) {
        origin.x -= box.scroll.x;
        origin.y -= box.scroll.y;
      }
      const clip = rectFor(clipFor(index));
      return { ...bgArea, clipX: clip.x, clipY: clip.y, clipW: clip.w, clipH: clip.h,
        originX: origin.x, originY: origin.y, originW: origin.w, originH: origin.h };
    };
    const layerClipsDiffer = imagesForAreas.some((_, index) => {
      const layer = rectFor(clipFor(index));
      return layer.x !== colorClipRect.x || layer.y !== colorClipRect.y || layer.w !== colorClipRect.w || layer.h !== colorClipRect.h;
    });

    const hasBg = !(window as any).__noBg && (cs.backgroundColor.a > 0 || (cs.backgroundImages?.length ?? 0) > 0);
    // filter: blur(Npx) — como un navegador: el elemento se pinta en una capa
    // (fondo ya recortado por border-radius), la capa COMPLETA se difumina y
    // se compone; así el recorte duro se convierte en glow sin anillo interior.
    const filterRaw = cs.get('filter');
    const blurMatch = hasBg ? filterRaw?.match(/blur\(([-\d.]+)px\)/) : null;
    const blurPx = blurMatch ? Math.max(0, parseFloat(blurMatch[1])) : 0;
    const attachmentsStatic = attachments.every(attachment => attachment === 'scroll');
    if (hasBg && blurPx > 0 && !layerClipsDiffer && attachmentsStatic) {
      const pad = Math.ceil(blurPx * 2 + 8);
      const ow = Math.ceil(bgArea.clipW + pad * 2);
      const oh = Math.ceil(bgArea.clipH + pad * 2);
      if (ow > 0 && oh > 0 && ow < 4000 && oh < 4000) {
        // caché de la capa difuminada: el fondo del elemento no cambia frame
        // a frame (las animaciones de transform son paint-only). Clave con
        // versión de estilo del elemento + huella del fondo pintado (color,
        // nº capas, radios) para que cambios de tema/fondo la invaliden.
        const elVer = (box.element as any)?._styleVersion ?? 0;
        void elVer;
        const imgs = cs.backgroundImages ?? [];
        const originGeometry = origins.map(raw => {
          const origin = originBox(raw);
          return `${origin.x},${origin.y},${origin.w},${origin.h}`;
        }).join(';');
        const attachmentGeometry = attachments.map((attachment, index) => {
          const layer = layerArea(index);
          return `${attachment}:${layer.originX},${layer.originY},${layer.originW},${layer.originH}`;
        }).join(';');
        const bgFp = `${colorToCss(cs.backgroundColor)}|${blendModes.join(',')}|image-rendering:${cs.get('image-rendering')}|${imgs.map(i => (i as any).type ?? (i as any).url ?? '').join('.')}|` +
          `${cs.get('background-origin')}|${originGeometry}|${attachmentGeometry}|${cs.get('background-attachment')}|` +
          `${cs.get('background-clip')}|${cs.get('background-size')}|${cs.get('background-repeat')}|${cs.get('background-position')}`;
        // Igual que las sombras: la clave describe el CONTENIDO pintado (tamaño,
        // radio, blur y huella del fondo), no la versión de estilo global.
        const radiiFp = box.borderRadius.map(r => r.join('/')).join(',');
        const cacheKey = `${box.element?.uid ?? 0}|${ow}x${oh}|${blurPx}|${radiiFp}|${bgFp}`;
        let off = this.blurLayerCache.get(cacheKey);
        if (!off) {
          off = document.createElement('canvas');
          off.width = ow;
          off.height = oh;
          const octx = off.getContext('2d')!;
          octx.save();
          octx.translate(pad - bgArea.clipX, pad - bgArea.clipY);
          octx.beginPath();
          const bgRadii = insetCornerRadii(box.borderRadius,
            bgArea.clipX - x, bgArea.clipY - y, x + w - bgArea.clipX - bgArea.clipW, y + h - bgArea.clipY - bgArea.clipH);
          roundedRectElliptical(octx, bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH, bgRadii);
          octx.clip();
          if (cs.backgroundColor.a > 0) {
            octx.fillStyle = colorToCss(cs.backgroundColor);
            octx.fillRect(bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH);
          }
          const imagesB = cs.backgroundImages ?? [];
          const sizesB = cs.backgroundSizeList;
          const repeatsB = cs.backgroundRepeatList;
        const positionsB = cs.backgroundPositionList;
          for (let i = imagesB.length - 1; i >= 0; i--) {
            const layerSize = sizesB.length > 0 ? sizesB[i % sizesB.length] : 'auto';
            const layerRepeat = repeatsB.length > 0 ? repeatsB[i % repeatsB.length] : 'repeat';
          const layerPosition = positionsB.length > 0 ? positionsB[i % positionsB.length] : '0% 0%';
          octx.save(); octx.globalCompositeOperation = canvasBlendFor(i) as GlobalCompositeOperation;
          this.paintBackgroundLayer(box, imagesB[i], layerArea(i), layerSize, layerRepeat, layerPosition, octx, pctx.opts.dpr);
          octx.restore();
          }
          octx.restore();
          // pre-difuminar DENTRO de la caché (el blur por frame es carísimo):
          // off (nítido) → blurred (filter) → la caché guarda `blurred`
          const blurred = document.createElement('canvas');
          blurred.width = ow;
          blurred.height = oh;
          const bctx = blurred.getContext('2d')!;
          try { bctx.filter = `blur(${blurMatch![1]}px)`; } catch { /* no soportado */ }
          bctx.drawImage(off, 0, 0);
          try { bctx.filter = 'none'; } catch { /* noop */ }
          off = blurred;
          this.blurLayerCache.set(cacheKey, off);
          if (this.blurLayerCache.size > 48) {
            const first = this.blurLayerCache.keys().next().value;
            if (first !== undefined) this.blurLayerCache.delete(first);
          }
        }
        const filterFrame = pctx.filterFrames[pctx.filterFrames.length - 1];
        if (filterFrame) {
          const ownWithoutBlur = filterFrame.own.replace(/(?:^|\s)blur\([^)]*\)/gi, ' ').trim();
          const source = [filterFrame.inherited, ownWithoutBlur].filter(value => value && value !== 'none').join(' ') || 'none';
          try { ctx.filter = this.resolveFilterUrlReferences(source, box.element); }
          catch { /* CanvasFilter no disponible */ }
        }
        ctx.drawImage(off, bgArea.clipX - pad, bgArea.clipY - pad, ow, oh);
        if (filterFrame) {
          try { ctx.filter = filterFrame.composed; } catch { /* CanvasFilter no disponible */ }
        }
      }
    } else if (hasBg) {
      const images = cs.backgroundImages ?? [];
      const sizes = cs.backgroundSizeList;
      const repeats = cs.backgroundRepeatList;
      const positions = cs.backgroundPositionList;
      const layerAttachments = attachments;
      // Un degradado se reconstruye en canvas en cada frame (y es de lo más
      // caro del pintado: botones, heros). Si el fondo es estático, se
      // rasteriza una vez en un canvas propio y se compone con drawImage.
      const canCache = attachmentsStatic && !layerClipsDiffer && !box.style.get('transform')?.match(/matrix\((?!1, 0, 0, 1)/) && bgArea.clipW > 0 && bgArea.clipH > 0;
      const bgRadii = insetCornerRadii(box.borderRadius,
        bgArea.clipX - x, bgArea.clipY - y, x + w - bgArea.clipX - bgArea.clipW, y + h - bgArea.clipY - bgArea.clipH);
      const bgKey = canCache ? this.backgroundCacheKey(box, cs, bgArea, bgRadii, images, sizes, repeats, positions, origins, layerAttachments, pctx.opts) : '';
      if (bgKey) {
        let off = this.backgroundCache.get(bgKey);
        if (!off) {
          off = document.createElement('canvas');
          const dpr = pctx.opts.dpr;
          off.width = Math.max(1, Math.round(bgArea.clipW * dpr));
          off.height = Math.max(1, Math.round(bgArea.clipH * dpr));
          const octx = off.getContext('2d')!;
          octx.setTransform(dpr, 0, 0, dpr, 0, 0);
          octx.translate(-bgArea.clipX, -bgArea.clipY);
          octx.beginPath();
          roundedRectElliptical(octx, bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH, bgRadii);
          octx.clip();
          if (cs.backgroundColor.a > 0) {
            octx.fillStyle = colorToCss(cs.backgroundColor);
            octx.fillRect(bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH);
          }
          for (let i = images.length - 1; i >= 0; i--) {
            const layerSize = sizes.length > 0 ? sizes[i % sizes.length] : 'auto';
            const layerRepeat = repeats.length > 0 ? repeats[i % repeats.length] : 'repeat';
            const layerPosition = positions.length > 0 ? positions[i % positions.length] : '0% 0%';
            octx.save(); octx.globalCompositeOperation = canvasBlendFor(i) as GlobalCompositeOperation;
            this.paintBackgroundLayer(box, images[i], layerArea(i), layerSize, layerRepeat, layerPosition, octx, pctx.opts.dpr);
            octx.restore();
          }
          this.backgroundCache.set(bgKey, off);
          if (this.backgroundCache.size > 64) {
            const first = this.backgroundCache.keys().next().value;
            if (first !== undefined) this.backgroundCache.delete(first);
          }
        }
        ctx.drawImage(off, bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH);
      } else {
        if (cs.backgroundColor.a > 0) {
          ctx.save();
          ctx.beginPath();
          roundedRectElliptical(ctx, bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH, bgRadii);
          ctx.clip();
          ctx.fillStyle = colorToCss(cs.backgroundColor);
          ctx.fillRect(bgArea.clipX, bgArea.clipY, bgArea.clipW, bgArea.clipH);
          ctx.restore();
        }
        // imágenes de fondo por capa (gradientes/urls) con size/repeat/position propios
        for (let i = images.length - 1; i >= 0; i--) {
          const layerSize = sizes.length > 0 ? sizes[i % sizes.length] : 'auto';
          const layerRepeat = repeats.length > 0 ? repeats[i % repeats.length] : 'repeat';
          const layerPosition = positions.length > 0 ? positions[i % positions.length] : '0% 0%';
          const currentArea = layerArea(i);
          const currentRadii = insetCornerRadii(box.borderRadius,
            currentArea.clipX - x, currentArea.clipY - y,
            x + w - currentArea.clipX - currentArea.clipW, y + h - currentArea.clipY - currentArea.clipH);
          ctx.save();
          ctx.beginPath();
          roundedRectElliptical(ctx, currentArea.clipX, currentArea.clipY, currentArea.clipW, currentArea.clipH, currentRadii);
          ctx.clip();
          ctx.globalCompositeOperation = canvasBlendFor(i) as GlobalCompositeOperation;
          this.paintBackgroundLayer(box, images[i], currentArea, layerSize, layerRepeat, layerPosition, ctx, pctx.opts.dpr);
          ctx.restore();
        }
      }
    }

    this.paintInsetShadows(box, pctx, boxShadowList);

    // `border-image` reemplaza al borde normal una vez que la imagen está lista.
    if (!this.paintBorderImage(box, pctx)) this.paintBorders(box, pctx, fragmentEdges);
  }

  private paintSolidBox(
    box: Box,
    pctx: PaintCtx,
    fragmentEdges?: { paintTopBorder: boolean; paintBottomBorder: boolean },
  ): boolean {
    const { style, borders, borderRadius } = box;
    if (box.transform || box.transform3D || borderRadius.some(([x, y]) => x && y) ||
        style.backgroundImages.length || style.boxShadowList.length ||
        style.get('background-clip') !== 'border-box' || style.get('border-image-source') !== 'none' ||
        style.get('filter') !== 'none') return false;

    const fragmentBorders: typeof borders = [
      fragmentEdges?.paintTopBorder === false ? { ...borders[0], width: 0 } : borders[0],
      borders[1],
      fragmentEdges?.paintBottomBorder === false ? { ...borders[2], width: 0 } : borders[2],
      borders[3],
    ];
    const background = (window as any).__noBg ? null : style.backgroundColor;
    const border = (window as any).__noBorders ? undefined : fragmentBorders.find(edge => edge.width > 0);
    if (!border && !background?.a) return true;
    if (border && fragmentBorders.some(({ width, style, color }) => width > 0 && (style !== 'solid' ||
        color.r !== border.color.r || color.g !== border.color.g || color.b !== border.color.b ||
        color.a !== border.color.a))) return false;

    const { ctx, opts } = pctx;
    const matrix = ctx.getTransform();
    if (matrix.a !== opts.dpr || matrix.d !== opts.dpr || matrix.b || matrix.c) return false;

    // Snap CSS pixel edges before applying the device scale. Keep fractional
    // layout and hit-test coordinates on Box and use the same bounds for both
    // fills so adjacent pieces of the border cannot leave anti-aliased seams.
    const left = Math.round(box.x);
    const top = Math.round(box.y);
    const right = Math.round(box.x + box.width);
    const bottom = Math.round(box.y + box.height);
    ctx.save();
    if (background?.a) {
      ctx.fillStyle = colorToCss(background);
      ctx.fillRect(left, top, right - left, bottom - top);
    }
    if (border) {
      const innerLeft = Math.round(box.x + fragmentBorders[3].width);
      const innerTop = Math.round(box.y + fragmentBorders[0].width);
      const innerRight = Math.round(box.x + box.width - fragmentBorders[1].width);
      const innerBottom = Math.round(box.y + box.height - fragmentBorders[2].width);
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      if (innerRight > innerLeft && innerBottom > innerTop) {
        ctx.rect(innerLeft, innerTop, innerRight - innerLeft, innerBottom - innerTop);
      }
      ctx.fillStyle = colorToCss(border.color);
      ctx.fill('evenodd');
    }
    ctx.restore();
    return true;
  }

  private paintGapRules(box: Box, pctx: PaintCtx, axis: 'column' | 'row', segments: GapRuleSegment[]) {
    const cs = box.style;
    const styleAt = gapRuleLookup(cs.get(`${axis}-rule-style`) || 'none', 'none', value => value);
    const widthAt = gapRuleLookup(cs.get(`${axis}-rule-width`) || 'medium', 'medium', value => {
      if (value === 'thin' || value === 'medium' || value === 'thick') return value === 'thin' ? 1 : value === 'medium' ? 3 : 5;
      const node = parseLengthValue(value);
      const width = node ? resolveLength(node, {
        fontSize: cs.fontSizePx, rootFontSize: cs.rootFontSizeRef ?? 16,
        viewportW: cs.viewportRef?.width ?? 1280, viewportH: cs.viewportRef?.height ?? 800,
        containerW: box.contentW, containerH: box.contentH,
        queryContainerW: cs.queryContainerSizes?.width,
        queryContainerH: cs.queryContainerSizes?.height,
        queryContainerI: cs.queryContainerSizes?.inline,
        queryContainerB: cs.queryContainerSizes?.block,
      }, 'x') ?? 0 : 0;
      return width > 0 ? Math.max(1, Math.floor(width + 1e-7)) : 0;
    });
    const colorAt = gapRuleLookup(cs.get(`${axis}-rule-color`) || 'currentColor', 'currentColor',
      value => colorToCss(parseColor(value, cs.color) ?? cs.color));
    const ctx = pctx.ctx;
    ctx.save();
    let previousStyle = '', previousWidth = 0;
    for (const rule of segments) {
      const style = styleAt(rule.index, rule.gapCount);
      const width = widthAt(rule.index, rule.gapCount);
      if (style === 'none' || style === 'hidden' || !width) continue;
      const color = colorAt(rule.index, rule.gapCount);
      if (style === 'solid') {
        ctx.fillStyle = color;
        const center = rule.vertical ? box.x + rule.x : box.y + rule.y;
        const start = rule.vertical ? box.y + rule.y : box.x + rule.x;
        const lowerEdge = Math.round(center - width / 2);
        const upperEdge = Math.round(center + width / 2);
        const startEdge = Math.round(start);
        const endEdge = Math.round(start + rule.length);
        if (rule.vertical) ctx.fillRect(lowerEdge, startEdge, upperEdge - lowerEdge, endEdge - startEdge);
        else ctx.fillRect(startEdge, lowerEdge, endEdge - startEdge, upperEdge - lowerEdge);
        continue;
      }
      ctx.strokeStyle = color;
      if (style !== previousStyle || width !== previousWidth) {
        ctx.lineWidth = style === 'double' && width >= 3 ? Math.max(1, width / 3) : width;
        if (style === 'dashed') ctx.setLineDash([width * 3, width * 2]);
        else if (style === 'dotted') ctx.setLineDash([Math.max(1, width), Math.max(1, width * 1.5)]);
        else ctx.setLineDash([]);
        previousStyle = style;
        previousWidth = width;
      }
      const x1 = box.x + rule.x, y1 = box.y + rule.y;
      const x2 = x1 + (rule.vertical ? 0 : rule.length);
      const y2 = y1 + (rule.vertical ? rule.length : 0);
      ctx.beginPath();
      if (style === 'double' && width >= 3) {
        const dx = rule.vertical ? width / 4 : 0;
        const dy = rule.vertical ? 0 : width / 4;
        ctx.moveTo(x1 - dx, y1 - dy); ctx.lineTo(x2 - dx, y2 - dy);
        ctx.moveTo(x1 + dx, y1 + dy); ctx.lineTo(x2 + dx, y2 + dy);
      } else {
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Inner shadows are the blurred shadow of the area outside the box, clipped
   * to the padding edge. Keep the temporary surfaces local to inset shadows. */
  private paintInsetShadows(box: Box, pctx: PaintCtx, shadows: ComputedStyle['boxShadowList']) {
    if ((window as any).__noShadows) return;
    if (!shadows.length || box.width <= 0 || box.height <= 0) return;
    const ctx = pctx.ctx;
    const dpr = pctx.opts.dpr || 1;
    const x = box.x, y = box.y, w = box.width, h = box.height;
    const [top, right, bottom, left] = box.borders;

    // CSS paints the first listed shadow above later ones.
    for (let i = shadows.length - 1; i >= 0; i--) {
      const shadow = shadows[i];
      if (!shadow.inset) continue;
      const pad = Math.max(2, Math.ceil(shadow.blur * 3 + Math.abs(shadow.x) +
        Math.abs(shadow.y) + Math.abs(shadow.spread) + 2));
      const ow = Math.ceil(w + pad * 2), oh = Math.ceil(h + pad * 2);
      const owPx = Math.ceil(ow * dpr), ohPx = Math.ceil(oh * dpr);
      if (ow <= 0 || oh <= 0 || owPx >= 8192 || ohPx >= 8192 || owPx * ohPx > 32_000_000) continue;

      const radiiKey = box.borderRadius.map(radius => radius.join(',')).join(';');
      const borderKey = box.borders.map(edge => edge.width).join(',');
      const cacheKey = `inset|${box.element?.uid ?? 0}|${w.toFixed(3)}x${h.toFixed(3)}@${dpr}|${radiiKey}|${borderKey}|` +
        `${shadow.x},${shadow.y},${shadow.blur},${shadow.spread},${colorToCss(shadow.color)}`;
      let layer = this.shadowCache.get(cacheKey);
      if (!layer) {
        const mask = document.createElement('canvas');
        mask.width = owPx; mask.height = ohPx;
        const mctx = mask.getContext('2d');
        if (!mctx) continue;
        mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        mctx.fillStyle = '#fff';
        mctx.fillRect(0, 0, ow, oh);
        mctx.globalCompositeOperation = 'destination-out';
        const spread = shadow.spread;
        const innerW = Math.max(0, w - spread * 2), innerH = Math.max(0, h - spread * 2);
        const insetRadii = offsetCornerRadii(box.borderRadius, -spread);
        mctx.beginPath();
        roundedRectElliptical(mctx, pad + spread, pad + spread, innerW, innerH, insetRadii);
        mctx.fill();

        layer = document.createElement('canvas');
        layer.width = owPx; layer.height = ohPx;
        const lctx = layer.getContext('2d');
        if (!lctx) continue;
        lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (shadow.blur > 0) lctx.filter = `blur(${shadow.blur}px)`;
        lctx.drawImage(mask, 0, 0, mask.width, mask.height, shadow.x, shadow.y, ow, oh);
        lctx.filter = 'none';
        lctx.globalCompositeOperation = 'source-in';
        lctx.fillStyle = colorToCss(shadow.color);
        lctx.fillRect(0, 0, ow, oh);
        this.shadowCache.set(cacheKey, layer);
        if (this.shadowCache.size > 64) {
          const first = this.shadowCache.keys().next().value;
          if (first !== undefined) this.shadowCache.delete(first);
        }
      }

      const clipX = x + left.width, clipY = y + top.width;
      const clipW = Math.max(0, w - left.width - right.width);
      const clipH = Math.max(0, h - top.width - bottom.width);
      const clipRadii = insetCornerRadii(box.borderRadius, left.width, top.width, right.width, bottom.width);
      ctx.save();
      ctx.beginPath();
      roundedRectElliptical(ctx, clipX, clipY, clipW, clipH, clipRadii);
      ctx.clip();
      ctx.drawImage(layer, x - pad, y - pad, ow, oh);
      ctx.restore();
    }
  }

  /**
   * Clave de caché del fondo: describe el CONTENIDO pintado (color, capas,
   * tamaños, repeticiones, geometría y radios). Devuelve '' si hay algo que
   * puede cambiar cada frame (imágenes url no cargadas, gradientes animados).
   */
  private backgroundCacheKey(box: Box, cs: ComputedStyle, area: { clipX: number; clipY: number; clipW: number; clipH: number },
    radii: Array<[number, number]>,
    images: any[], sizes: string[], repeats: string[], positions: string[], origins: string[], attachments: string[], opts: PaintOptions): string {
    let fp = `${colorToCss(cs.backgroundColor)}|blend:${cs.get('background-blend-mode')}|image-rendering:${cs.get('image-rendering')}|cq:${cs.queryContainerSizes?.width ?? ''},${cs.queryContainerSizes?.height ?? ''},${cs.queryContainerSizes?.inline ?? ''},${cs.queryContainerSizes?.block ?? ''}`;
    for (const img of images) {
      if (img?.type === 'cross-fade') {
        const inputState = img.inputs.map(input => {
          if (input.weight <= 0) return `${input.weight}:unused`;
          if (input.image.kind === 'gradient') return `${input.weight}:gradient:${JSON.stringify(input.image.gradient)}`;
          const candidates = input.image.kind === 'url'
            ? [{ kind: 'url' as const, source: input.image.url, url: input.image.url, resolution: 1 }]
            : orderImageSetImages(input.image.candidates, opts.dpr || 1);
          const selected = candidates.find(candidate => {
            if (candidate.kind === 'gradient') return true;
            const resource = this.imageResolver(candidate.url);
            return !!resource?.complete && resource.naturalWidth > 0 && resource.naturalHeight > 0;
          });
          return selected?.kind === 'gradient'
            ? `${input.weight}:gradient:${selected.source}@${selected.resolution}`
            : `${input.weight}:${selected?.url ?? 'pending'}@${selected?.resolution ?? 0}`;
        }).join(',');
        fp += `|cross-fade:${img.source}|inputs:${inputState}|dpr:${opts.dpr || 1}|color:${colorToCss(cs.color)}|font:${cs.fontSizePx}|root:${cs.rootFontSizeRef ?? 16}|viewport:${cs.viewportRef?.width ?? 1280},${cs.viewportRef?.height ?? 800}`;
        continue;
      }
      if (img?.type === 'image-set') {
        const selected = orderImageSetImages(img.candidates, opts.dpr || 1)
          .find(candidate => candidate.kind === 'gradient' || (() => {
            const resource = this.imageResolver(candidate.url);
            return !!resource?.complete && resource.naturalWidth > 0 && resource.naturalHeight > 0;
          })());
        fp += `|image-set:${img.candidates.map(candidate => `${candidate.source}@${candidate.resolution}:${candidate.type ?? ''}`).join(',')}` +
          `|selected:${selected?.source ?? 'pending'}@${selected?.resolution ?? 0}|dpr:${opts.dpr || 1}`;
        if (selected?.kind === 'gradient') {
          fp += `|gradient-style:${colorToCss(cs.color)}:${cs.fontSizePx}:${cs.rootFontSizeRef ?? 16}:` +
            `${cs.viewportRef?.width ?? 1280},${cs.viewportRef?.height ?? 800}`;
        }
        continue;
      }
      if (!img || img.type === 'url') {
        // URL background layers can be painted before their image finishes loading.
        // Do not reuse a transparent pending raster after ResourceLoader settles.
        const resource = img?.url ? this.imageResolver(img.url) : null;
        const ready = !!resource?.complete && resource.naturalWidth > 0 && resource.naturalHeight > 0;
        fp += '|url:' + ((img && img.url) || '') +
          (ready ? `|ready:${resource!.naturalWidth}x${resource!.naturalHeight}` : '|pending');
        continue;
      }
      const stops = (img.stops ?? []).map((s: any) => `${colorToCss(s.color)}@${s.pos ?? ''}:${s.length ?? ''}${s.lengthUnit ?? ''}`).join(',');
      const repeating = img.repeating ? 'repeat:' : '';
      if (img.type === 'linear') fp += `|lin:${repeating}${img.angle}:${stops}`;
      else if (img.type === 'radial') fp += `|rad:${repeating}${img.shape}:${img.size}:${img.posX}:${img.posY}:${stops}`;
      else if (img.type === 'conic') fp += `|con:${repeating}${img.from}:${img.posX}:${img.posY}:${stops}`;
      else fp += '|?';
    }
    const radiusFp = radii.map(radius => radius.join('/')).join(',');
    const originFp = origins.map(raw => {
      if (raw === 'border-box') return `${box.x},${box.y},${box.width},${box.height}`;
      if (raw === 'content-box') return `${box.contentX},${box.contentY},${box.contentW},${box.contentH}`;
      return `${box.x + box.borders[3].width},${box.y + box.borders[0].width},${box.width - box.borders[3].width - box.borders[1].width},${box.height - box.borders[0].width - box.borders[2].width}`;
    }).join(';');
    const attachmentFp = attachments.map(attachment => attachment === 'fixed'
      ? `fixed:${box.positioned === 'fixed' ? 0 : opts.scrollX},${box.positioned === 'fixed' ? 0 : opts.scrollY},${opts.viewportWidth},${opts.viewportHeight}`
      : attachment === 'local' ? `local:${box.scroll?.x ?? 0},${box.scroll?.y ?? 0}` : 'scroll').join(';');
    return `${box.element?.uid ?? 0}|${Math.round(area.clipX)},${Math.round(area.clipY)},${Math.round(area.clipW)},${Math.round(area.clipH)}|${radiusFp}|` +
      `${sizes.join(',')}|${repeats.join(',')}|${positions.join(',')}|${origins.join(',')}|${attachments.join(',')}|${originFp}|${attachmentFp}|${fp}`;
  }

  /**
   * Pinta una capa con tamaño, repetición y posición propios. La caja de
   * posicionamiento (background-origin) es independiente del recorte.
   */
  private paintBackgroundLayer(box: Box,
    image: GradientImage | { type: 'url'; url: string } | { type: 'image-set'; candidates: ImageSetCandidate[] } |
      { type: 'cross-fade'; source: string; inputs: CrossFadeInput[] },
    area: { clipX: number; clipY: number; clipW: number; clipH: number; originX: number; originY: number; originW: number; originH: number },
    sizeRaw: string, repeatRaw: string, positionRaw: string, ctx: CanvasRenderingContext2D,
    dpr = window.devicePixelRatio || 1) {
    const originW = Math.max(0, area.originW), originH = Math.max(0, area.originH);
    if (originW <= 0 || originH <= 0 || area.clipW <= 0 || area.clipH <= 0) return;
    let imageElement: CanvasImageSource | null = null;
    let intrinsicW = originW, intrinsicH = originH;
    let imageSetGradient: GradientImage | null = null;
    if (image.type === 'url') {
      const loaded = this.imageResolver(image.url);
      if (loaded?.complete && loaded.naturalWidth > 0 && loaded.naturalHeight > 0) {
        imageElement = loaded;
        intrinsicW = loaded.naturalWidth;
        intrinsicH = loaded.naturalHeight;
      }
    }
    if (image.type === 'image-set') {
      for (const candidate of orderImageSetImages(image.candidates, dpr)) {
        if (candidate.kind === 'gradient') {
          imageSetGradient = candidate.gradient;
          break;
        }
        const selected = this.imageResolver(candidate.url);
        if (!selected?.complete || selected.naturalWidth <= 0 || selected.naturalHeight <= 0) continue;
        imageElement = selected;
        intrinsicW = selected.naturalWidth / candidate.resolution;
        intrinsicH = selected.naturalHeight / candidate.resolution;
        break;
      }
    }
    if (image.type === 'cross-fade') {
      const sources: Array<{ input: CrossFadeInput; image: HTMLImageElement | null; gradient: GradientImage | null; resolution: number }> = [];
      for (const input of image.inputs) {
        if (input.weight <= 0) continue;
        let loaded: HTMLImageElement | null = null;
        let sourceGradient: GradientImage | null = input.image.kind === 'gradient' ? input.image.gradient : null;
        let resolution = 1;
        if (input.image.kind === 'url') {
          loaded = this.imageResolver(input.image.url);
        } else if (input.image.kind === 'image-set') {
          for (const candidate of orderImageSetImages(input.image.candidates, dpr)) {
            if (candidate.kind === 'gradient') {
              sourceGradient = candidate.gradient;
              break;
            }
            const selected = this.imageResolver(candidate.url);
            if (selected?.complete && selected.naturalWidth > 0 && selected.naturalHeight > 0) {
              loaded = selected;
              resolution = candidate.resolution;
              break;
            }
          }
        }
        if (!sourceGradient &&
            (!loaded?.complete || loaded.naturalWidth <= 0 || loaded.naturalHeight <= 0)) return;
        sources.push({ input, image: loaded, gradient: sourceGradient, resolution });
      }
      const intrinsicSources = sources.flatMap(({ input, image: loaded, resolution }) => loaded
        ? [{ weight: input.weight, width: loaded.naturalWidth / resolution, height: loaded.naturalHeight / resolution }]
        : []);
      const intrinsicWeight = intrinsicSources.reduce((sum, source) => sum + source.weight, 0);
      if (intrinsicWeight > 0) {
        intrinsicW = intrinsicSources.reduce((sum, source) => sum + source.width * source.weight, 0) / intrinsicWeight;
        intrinsicH = intrinsicSources.reduce((sum, source) => sum + source.height * source.weight, 0) / intrinsicWeight;
      }
      const rasterDpr = Math.max(0.1, dpr || 1);
      const pixelWidth = Math.max(1, Math.ceil(intrinsicW * rasterDpr));
      const pixelHeight = Math.max(1, Math.ceil(intrinsicH * rasterDpr));
      if (!(intrinsicW > 0 && intrinsicH > 0 && pixelWidth <= 8192 && pixelHeight <= 8192 &&
          pixelWidth * pixelHeight <= 32_000_000)) return;
      const style = box.style;
      const cacheKey = `cross-fade|${image.source}|${intrinsicW}x${intrinsicH}|${pixelWidth}x${pixelHeight}|${this.paintVersion}|` +
        `${colorToCss(style.color)}|${style.fontSizePx}|${style.rootFontSizeRef ?? 16}|${style.viewportRef?.width ?? 1280},${style.viewportRef?.height ?? 800}|` +
        `${style.queryContainerSizes?.width ?? ''},${style.queryContainerSizes?.height ?? ''},${style.queryContainerSizes?.inline ?? ''},${style.queryContainerSizes?.block ?? ''}`;
      let raster = this.generatedImageCache.get(cacheKey);
      if (!raster) {
        const canvas = document.createElement('canvas');
        canvas.width = pixelWidth; canvas.height = pixelHeight;
        const sourceCtx = canvas.getContext('2d');
        if (!sourceCtx) return;
        const scaleX = pixelWidth / intrinsicW, scaleY = pixelHeight / intrinsicH;
        sourceCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        const sourceArea = { clipX: 0, clipY: 0, clipW: intrinsicW, clipH: intrinsicH,
          originX: 0, originY: 0, originW: intrinsicW, originH: intrinsicH };
        for (const { input, image: inputImage, gradient: inputGradient } of sources) {
          sourceCtx.save();
          sourceCtx.globalCompositeOperation = 'lighter';
          sourceCtx.globalAlpha = input.weight;
          if (inputGradient) {
            this.paintBackgroundLayer(box, inputGradient, sourceArea, 'auto', 'no-repeat', '0% 0%', sourceCtx, dpr);
          } else if (inputImage) {
            sourceCtx.drawImage(inputImage, 0, 0, intrinsicW, intrinsicH);
          }
          sourceCtx.restore();
        }
        raster = { canvas, width: intrinsicW, height: intrinsicH, scaleX, scaleY };
        this.generatedImageCache.set(cacheKey, raster);
        if (this.generatedImageCache.size > 48) {
          const first = this.generatedImageCache.keys().next().value;
          if (first !== undefined) this.generatedImageCache.delete(first);
        }
      }
      imageElement = raster.canvas;
      intrinsicW = raster.width;
      intrinsicH = raster.height;
    }
    const ratio = intrinsicW / Math.max(0.001, intrinsicH);
    const size = splitWhitespaceTopLevel((sizeRaw || 'auto').trim().toLowerCase());
    const sizeMode = size[0] === 'cover' || size[0] === 'contain' ? size[0] : '';
    let tileW = intrinsicW, tileH = intrinsicH;
    const isRasterImage = image.type === 'url' || image.type === 'cross-fade' ||
      image.type === 'image-set' && imageSetGradient === null;
    if (!isRasterImage) { tileW = originW; tileH = originH; }
    if (sizeMode) {
      if (isRasterImage) {
        const scale = sizeMode === 'cover' ? Math.max(originW / intrinsicW, originH / intrinsicH) : Math.min(originW / intrinsicW, originH / intrinsicH);
        tileW = intrinsicW * scale; tileH = intrinsicH * scale;
      } else { tileW = originW; tileH = originH; }
    } else {
      const resolveSize = (raw: string | undefined, axis: 'x' | 'y', basis: number, fallback: number) => {
        if (!raw || raw === 'auto') return fallback;
        const node = parseLengthValue(raw);
        if (!node) return fallback;
        if (node.type === 'percent') return basis * node.num / 100;
        const px = resolveLength(node, {
          fontSize: box.style.fontSizePx, rootFontSize: box.style.rootFontSizeRef ?? 16,
          viewportW: box.style.viewportRef?.width ?? 1440, viewportH: box.style.viewportRef?.height ?? 900,
          containerW: originW, containerH: originH,
          queryContainerW: box.style.queryContainerSizes?.width,
          queryContainerH: box.style.queryContainerSizes?.height,
          queryContainerI: box.style.queryContainerSizes?.inline,
          queryContainerB: box.style.queryContainerSizes?.block,
        }, axis);
        return px === null ? fallback : Math.max(0, px);
      };
      const autoW = size[0] === 'auto' || !size[0];
      const autoH = size[1] === 'auto' || !size[1];
      if (size.length > 0 && size[0] !== 'auto') tileW = resolveSize(size[0], 'x', originW, intrinsicW);
      if (size.length > 1 && size[1] !== 'auto') tileH = resolveSize(size[1], 'y', originH, intrinsicH);
      if (autoW && !autoH) tileW = isRasterImage ? tileH * ratio : originW;
      if (autoH && !autoW) tileH = isRasterImage ? tileW / ratio : originH;
      if (!size.length || (autoW && autoH)) { tileW = intrinsicW; tileH = intrinsicH; }
    }
    if (!(tileW > 0 && tileH > 0 && Number.isFinite(tileW) && Number.isFinite(tileH))) return;

    const repeatTokens = splitWhitespaceTopLevel((repeatRaw || 'repeat').toLowerCase());
    let repeatX = repeatTokens[0] || 'repeat';
    let repeatY = repeatTokens[1] || repeatX;
    if (repeatX === 'repeat-x') { repeatX = 'repeat'; repeatY = 'no-repeat'; }
    if (repeatX === 'repeat-y') { repeatX = 'no-repeat'; repeatY = 'repeat'; }
    if (repeatY === 'repeat-x') { repeatY = 'no-repeat'; }
    if (repeatY === 'repeat-y') { repeatX = 'no-repeat'; repeatY = 'repeat'; }

    // Position percentages and edge offsets are relative to the free space
    // between the positioning area and the image tile. Reuse the shared
    // <position> parser so three-value forms keep their edge paired with the
    // correct axis (for example `center right 12px`).
    const freeX = originW - tileW, freeY = originH - tileH;
    const position = resolveCssPosition(positionRaw || '0% 0%', freeX, freeY, {
      fontSize: box.style.fontSizePx, rootFontSize: box.style.rootFontSizeRef ?? 16,
      viewportW: box.style.viewportRef?.width ?? 1440,
      viewportH: box.style.viewportRef?.height ?? 900,
      containerW: freeX, containerH: freeY,
      queryContainerW: box.style.queryContainerSizes?.width,
      queryContainerH: box.style.queryContainerSizes?.height,
      queryContainerI: box.style.queryContainerSizes?.inline,
      queryContainerB: box.style.queryContainerSizes?.block,
    }) ?? { x: 0, y: 0 };
    let tileX = area.originX + position.x;
    let tileY = area.originY + position.y;

    // `round` ajusta el tile para que quepa un número entero de veces.
    if (repeatX === 'round') { const count = Math.max(1, Math.round(originW / tileW)); tileW = originW / count; tileX = area.originX; repeatX = 'repeat'; }
    if (repeatY === 'round') { const count = Math.max(1, Math.round(originH / tileH)); tileH = originH / count; tileY = area.originY; repeatY = 'repeat'; }
    const countX = repeatX === 'space' ? Math.floor(originW / tileW) : 0;
    const countY = repeatY === 'space' ? Math.floor(originH / tileH) : 0;
    const spaceX = repeatX === 'space' && countX >= 2 ? (originW - countX * tileW) / (countX - 1) : 0;
    const spaceY = repeatY === 'space' && countY >= 2 ? (originH - countY * tileH) / (countY - 1) : 0;
    if (repeatX === 'space') { if (countX >= 2) { tileX = area.originX; repeatX = 'space-tiles'; } else repeatX = 'no-repeat'; }
    if (repeatY === 'space') { if (countY >= 2) { tileY = area.originY; repeatY = 'space-tiles'; } else repeatY = 'no-repeat'; }

    const paintTile = (ox: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number) => {
      const gradientImage = image.type === 'image-set' ? imageSetGradient
        : image.type === 'url' || image.type === 'cross-fade' ? null : image;
      if (gradientImage?.type === 'linear') {
        const g = this.createLinearGradient(ox, gradientImage as any, x0, y0, w, h, box.style) as CanvasGradient | null;
        if (g) { ox.fillStyle = g; ox.fillRect(x0, y0, w, h); }
      } else if (gradientImage?.type === 'radial') {
        this.paintRadialGradient(ox, gradientImage as any, x0, y0, w, h, box.style);
      } else if (gradientImage?.type === 'conic') {
        const g = this.createConicGradient(ox, gradientImage, x0, y0, w, h);
        if (g) { ox.fillStyle = g; ox.fillRect(x0, y0, w, h); }
      } else {
        if (imageElement) {
          const previousSmoothing = ox.imageSmoothingEnabled;
          ox.imageSmoothingEnabled = !/^(?:pixelated|crisp-edges)$/.test(box.style.get('image-rendering'));
          ox.drawImage(imageElement, x0, y0, w, h);
          ox.imageSmoothingEnabled = previousSmoothing;
        }
      }
    };

    const repeatMode = repeatX === 'space-tiles' || repeatY === 'space-tiles' ? '' :
      repeatX === 'repeat' && repeatY === 'repeat' ? 'repeat' :
      repeatX === 'repeat' && repeatY === 'no-repeat' ? 'repeat-x' :
      repeatX === 'no-repeat' && repeatY === 'repeat' ? 'repeat-y' : 'no-repeat';
    if (repeatMode === 'no-repeat') { paintTile(ctx, tileX, tileY, tileW, tileH); return; }

    if (repeatX === 'space-tiles' || repeatY === 'space-tiles') {
      const startX = repeatX === 'space-tiles' ? area.originX : tileX;
      const startY = repeatY === 'space-tiles' ? area.originY : tileY;
      const gapX = repeatX === 'space-tiles' ? spaceX : 0;
      const gapY = repeatY === 'space-tiles' ? spaceY : 0;
      const xs = repeatX === 'space-tiles' ? Array.from({ length: countX }, (_, i) => startX + i * (tileW + gapX)) : [startX];
      const ys = repeatY === 'space-tiles' ? Array.from({ length: countY }, (_, i) => startY + i * (tileH + gapY)) : [startY];
      for (const py of ys) for (const px of xs) paintTile(ctx, px, py, tileW, tileH);
      return;
    }

    // Una imagen de patrón mantiene la fase exacta respecto al origen y evita
    // volver a rasterizar gradientes para cada repetición.
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.ceil(tileW));
    off.height = Math.max(1, Math.ceil(tileH));
    const octx = off.getContext('2d')!;
    paintTile(octx, 0, 0, tileW, tileH);
    const pattern = ctx.createPattern(off, repeatMode);
    if (pattern) {
      if (typeof pattern.setTransform === 'function' && typeof DOMMatrix !== 'undefined') {
        const transform = new DOMMatrix();
        transform.a = tileW / off.width; transform.d = tileH / off.height;
        transform.e = tileX; transform.f = tileY;
        pattern.setTransform(transform);
      } else {
        // Fallback para canvas sin CanvasPattern.setTransform.
        const stepX = repeatX === 'repeat' ? tileW : Number.POSITIVE_INFINITY;
        const stepY = repeatY === 'repeat' ? tileH : Number.POSITIVE_INFINITY;
        let firstX = tileX, firstY = tileY;
        if (Number.isFinite(stepX)) firstX -= Math.ceil((firstX - area.clipX) / stepX) * stepX;
        if (Number.isFinite(stepY)) firstY -= Math.ceil((firstY - area.clipY) / stepY) * stepY;
        const maxX = Number.isFinite(stepX) ? area.clipX + area.clipW : firstX + tileW;
        const maxY = Number.isFinite(stepY) ? area.clipY + area.clipH : firstY + tileH;
        for (let py = firstY; py < maxY; py += stepY) for (let px = firstX; px < maxX; px += stepX) paintTile(ctx, px, py, tileW, tileH);
        return;
      }
      ctx.fillStyle = pattern;
      ctx.fillRect(area.clipX, area.clipY, area.clipW, area.clipH);
    }
  }

  private createLinearGradient(ctx: CanvasRenderingContext2D, grad: { angle: number; stops: GradientStop[] }, x: number, y: number, w: number, h: number, style?: ComputedStyle): CanvasGradient | null {
    const angle = grad.angle * Math.PI / 180;
    // línea de gradiente que cubre el área
    const cx = x + w / 2;
    const cy = y + h / 2;
    const len = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
    const dx = Math.sin(angle) * len / 2;
    const dy = -Math.cos(angle) * len / 2;
    const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    for (const stop of normalizedGradientStops(grad.stops, len, style, !!(grad as any).repeating)) {
      g.addColorStop(stop.pos, colorToCss(stop.color));
    }
    if (grad.stops.length === 1) {
      g.addColorStop(1, colorToCss(grad.stops[0].color));
    }
    return g;
  }

  private radialGradientRadii(grad: { shape: string; size: string; posX: number; posY: number }, x: number, y: number, w: number, h: number, style?: ComputedStyle): [number, number, number, number, number] {
    const cx = x + w * grad.posX / 100;
    const cy = y + h * grad.posY / 100;
    const left = Math.max(0, cx - x), right = Math.max(0, x + w - cx);
    const top = Math.max(0, cy - y), bottom = Math.max(0, y + h - cy);
    let rx: number, ry: number;
    const explicitRadii = grad.size.match(/^(.+?)(?:\s+(.+))?$/);
    const explicitLength = explicitRadii && !/^(closest-side|closest-corner|farthest-side|farthest-corner)$/.test(grad.size)
      ? explicitRadii : null;
    if (explicitLength && style) {
      const resolveRadius = (raw: string, axis: 'x' | 'y') => {
        const node = parseLengthValue(raw);
        if (!node) return 0;
        return resolveLength(node, {
          fontSize: style.fontSizePx,
          rootFontSize: style.rootFontSizeRef ?? 16,
          viewportW: style.viewportRef?.width ?? 1440,
          viewportH: style.viewportRef?.height ?? 900,
          containerW: axis === 'x' ? w : h,
          containerH: axis === 'y' ? h : w,
          queryContainerW: style.queryContainerSizes?.width,
          queryContainerH: style.queryContainerSizes?.height,
          queryContainerI: style.queryContainerSizes?.inline,
          queryContainerB: style.queryContainerSizes?.block,
        }, axis) ?? 0;
      };
      rx = resolveRadius(explicitLength[1], 'x');
      ry = explicitLength[2] ? resolveRadius(explicitLength[2], 'y') : rx;
    } else {
      switch (grad.size) {
        case 'closest-side':
          rx = Math.min(left, right); ry = Math.min(top, bottom); break;
        case 'farthest-side':
          rx = Math.max(left, right); ry = Math.max(top, bottom); break;
        case 'closest-corner':
          rx = Math.min(left, right); ry = Math.min(top, bottom); break;
        case 'farthest-corner': default:
          rx = Math.max(left, right); ry = Math.max(top, bottom); break;
      }
      if (grad.shape === 'circle') {
        let radius: number;
        switch (grad.size) {
          case 'closest-side': radius = Math.min(left, right, top, bottom); break;
          case 'farthest-side': radius = Math.max(left, right, top, bottom); break;
          case 'closest-corner':
            radius = Math.min(...[left, right].flatMap(dx => [top, bottom].map(dy => Math.hypot(dx, dy)))); break;
          case 'farthest-corner': default:
            radius = Math.max(...[left, right].flatMap(dx => [top, bottom].map(dy => Math.hypot(dx, dy)))); break;
        }
        rx = ry = radius;
      }
    }
    return [cx, cy, Math.max(0.01, rx), Math.max(0.01, ry), Math.max(rx, ry)];
  }

  private paintRadialGradient(ctx: CanvasRenderingContext2D, grad: { shape: string; size: string; posX: number; posY: number; stops: GradientStop[] }, x: number, y: number, w: number, h: number, style?: ComputedStyle): void {
    const [cx, cy, rx, ry, stopLength] = this.radialGradientRadii(grad, x, y, w, h, style);
    // El gradiente y el rectángulo se dibujan bajo la misma matriz elíptica:
    // crear el CanvasGradient bajo scale() y pintarlo después de restore() lo
    // deja en coordenadas incorrectas en Canvas 2D.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const stop of normalizedGradientStops(grad.stops, stopLength, style, !!(grad as any).repeating)) {
      g.addColorStop(stop.pos, colorToCss(stop.color));
    }
    ctx.fillStyle = g;
    ctx.fillRect((x - cx) / rx, (y - cy) / ry, w / rx, h / ry);
    ctx.restore();
  }

  private createRadialGradient(ctx: CanvasRenderingContext2D, grad: { shape: string; size: string; posX: number; posY: number; stops: GradientStop[] }, x: number, y: number, w: number, h: number, style?: ComputedStyle): CanvasPattern | null {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w));
    canvas.height = Math.max(1, Math.ceil(h));
    const offscreen = canvas.getContext('2d');
    if (!offscreen) return null;
    this.paintRadialGradient(offscreen, grad, 0, 0, w, h, style);
    const pattern = ctx.createPattern(canvas, 'no-repeat');
    if (!pattern || typeof pattern.setTransform !== 'function') return null;
    const transform = new DOMMatrix();
    transform.e = x;
    transform.f = y;
    pattern.setTransform(transform);
    return pattern;
  }

  private createConicGradient(ctx: CanvasRenderingContext2D, grad: { from: number; posX: number; posY: number; stops: GradientStop[] }, x: number, y: number, w: number, h: number): CanvasGradient | null {
    if (typeof ctx.createConicGradient !== 'function') return null;
    const cx = x + w * grad.posX / 100;
    const cy = y + h * grad.posY / 100;
    // Canvas 0 rad starts at +X; CSS 0deg starts at 12 o'clock.
    const g = ctx.createConicGradient((grad.from - 90) * Math.PI / 180, cx, cy);
    for (const stop of normalizedGradientStops(grad.stops, 1, undefined, !!(grad as any).repeating)) {
      g.addColorStop(stop.pos, colorToCss(stop.color));
    }
    return g;
  }

  private borderImageLength(
    raw: string, axis: 'x' | 'y', basis: number, borderWidth: number, box: Box,
  ): number {
    const value = raw.trim().toLowerCase();
    const number = value.match(/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i);
    if (number) return Math.max(0, Number(value) * borderWidth);
    const node = parseLengthValue(value);
    if (!node) return 0;
    if (node.type === 'percent') return Math.max(0, basis * node.num / 100);
    const style = box.style;
    const length = resolveLength(node, {
      fontSize: style.fontSizePx, rootFontSize: style.rootFontSizeRef ?? 16,
      viewportW: style.viewportRef?.width ?? 1280, viewportH: style.viewportRef?.height ?? 800,
      containerW: axis === 'x' ? basis : box.width,
      containerH: axis === 'y' ? basis : box.height,
      queryContainerW: style.queryContainerSizes?.width,
      queryContainerH: style.queryContainerSizes?.height,
      queryContainerI: style.queryContainerSizes?.inline,
      queryContainerB: style.queryContainerSizes?.block,
    }, axis);
    return Math.max(0, length ?? 0);
  }

  private borderImageOutsets(box: Box): [number, number, number, number] {
    const source = box.style.get('border-image-source') || 'none';
    if ((window as any).__noBorders || !cssImageUrl(source) && !parseGradient(source) &&
        !parseImageSet(source) && !parseBorderImageCrossFade(source)) return [0, 0, 0, 0];
    const values = splitWhitespaceTopLevel(box.style.get('border-image-outset') || '0');
    const sides = expandFourSides(values, '0');
    return sides.map((value, index) => this.borderImageLength(
      value, index % 2 === 1 ? 'x' : 'y', index % 2 === 1 ? box.width : box.height,
      box.borders[index].width, box,
    )) as [number, number, number, number];
  }

  private paintBorderImage(box: Box, pctx: PaintCtx): boolean {
    if ((window as any).__noBorders) return false;
    const source = box.style.get('border-image-source') || 'none';
    const url = cssImageUrl(source);
    const imageSet = url ? null : parseImageSet(source);
    const crossFade = url || imageSet ? null : parseBorderImageCrossFade(source);
    const gradient = url || imageSet || crossFade ? null : parseGradient(source, box.style.color, box.style.usedColorScheme, 'border-image-source');
    if (!url && !imageSet && !gradient && !crossFade) return false;
    let image: CanvasImageSource | null = null;
    let imageWidth = 0, imageHeight = 0, sourceScaleX = 1, sourceScaleY = 1;
    let selectedImageSetGradient: GradientImage | null = null;
    let generatedSourceKey = '';
    if (url) {
      const loaded = this.imageResolver(url);
      if (!loaded?.complete || loaded.naturalWidth <= 0 || loaded.naturalHeight <= 0) return false;
      image = loaded;
      imageWidth = loaded.naturalWidth;
      imageHeight = loaded.naturalHeight;
    } else if (imageSet) {
      let selected: { image: HTMLImageElement; resolution: number } | null = null;
      for (const candidate of orderImageSetImages(imageSet, pctx.opts.dpr || 1)) {
        if (candidate.kind === 'gradient') {
          selectedImageSetGradient = candidate.gradient;
          generatedSourceKey = `|selected:${candidate.source}@${candidate.resolution}`;
          break;
        }
        const loaded = this.imageResolver(candidate.url);
        if (loaded?.complete && loaded.naturalWidth > 0 && loaded.naturalHeight > 0) {
          selected = { image: loaded, resolution: candidate.resolution };
          generatedSourceKey = `|selected:${candidate.source}@${candidate.resolution}`;
          break;
        }
      }
      if (selected) {
        image = selected.image;
        imageWidth = selected.image.naturalWidth / selected.resolution;
        imageHeight = selected.image.naturalHeight / selected.resolution;
        sourceScaleX = selected.resolution;
        sourceScaleY = selected.resolution;
      } else if (!selectedImageSetGradient) return false;
    }
    const generatedGradient = selectedImageSetGradient ?? gradient;
    const needsGeneratedRaster = !url && (!imageSet || selectedImageSetGradient !== null);
    if (needsGeneratedRaster) {
      if (!generatedGradient && !crossFade) return false;
      const [top, right, bottom, left] = this.borderImageOutsets(box);
      imageWidth = box.width + left + right;
      imageHeight = box.height + top + bottom;
      const crossFadeSources: Array<{ input: NonNullable<typeof crossFade>[number]; image: HTMLImageElement | null; gradient: GradientImage | null; resolution: number }> = [];
      if (crossFade) {
        for (const input of crossFade) {
          if (input.weight <= 0) continue;
          let loaded: HTMLImageElement | null = null;
          let inputGradient: GradientImage | null = input.image.kind === 'gradient' ? input.image.gradient : null;
          let resolution = 1;
          if (input.image.kind === 'url') {
            loaded = this.imageResolver(input.image.url);
          } else if (input.image.kind === 'image-set') {
            for (const candidate of orderImageSetImages(input.image.candidates, pctx.opts.dpr || 1)) {
              if (candidate.kind === 'gradient') {
                inputGradient = candidate.gradient;
                generatedSourceKey += `|input:${candidate.source}@${candidate.resolution}`;
                break;
              }
              const candidateImage = this.imageResolver(candidate.url);
              if (candidateImage?.complete && candidateImage.naturalWidth > 0 && candidateImage.naturalHeight > 0) {
                loaded = candidateImage;
                resolution = candidate.resolution;
                generatedSourceKey += `|input:${candidate.source}@${candidate.resolution}`;
                break;
              }
            }
          }
          if (!inputGradient &&
              (!loaded?.complete || loaded.naturalWidth <= 0 || loaded.naturalHeight <= 0)) return false;
          crossFadeSources.push({ input, image: loaded, gradient: inputGradient, resolution });
        }
        const intrinsicSources = crossFadeSources.flatMap(({ input, image: loaded, resolution }) => {
          if (!loaded) return [];
          return [{ weight: input.weight, width: loaded.naturalWidth / resolution, height: loaded.naturalHeight / resolution }];
        });
        const intrinsicWeight = intrinsicSources.reduce((sum, item) => sum + item.weight, 0);
        if (intrinsicWeight > 0) {
          imageWidth = intrinsicSources.reduce((sum, item) => sum + item.width * item.weight, 0) / intrinsicWeight;
          imageHeight = intrinsicSources.reduce((sum, item) => sum + item.height * item.weight, 0) / intrinsicWeight;
        }
      }
      const dpr = Math.max(0.1, pctx.opts.dpr || 1);
      const pixelWidth = Math.max(1, Math.ceil(imageWidth * dpr));
      const pixelHeight = Math.max(1, Math.ceil(imageHeight * dpr));
      if (!(imageWidth > 0 && imageHeight > 0 && pixelWidth <= 8192 && pixelHeight <= 8192 &&
          pixelWidth * pixelHeight <= 32_000_000)) return false;
      const style = box.style;
      const cacheKey = `${source}|${generatedSourceKey}|${imageWidth}x${imageHeight}|${pixelWidth}x${pixelHeight}|${this.paintVersion}|` +
        `${colorToCss(style.color)}|${style.fontSizePx}|${style.rootFontSizeRef ?? 16}|${style.viewportRef?.width ?? 1280},${style.viewportRef?.height ?? 800}|` +
        `${style.queryContainerSizes?.width ?? ''},${style.queryContainerSizes?.height ?? ''},${style.queryContainerSizes?.inline ?? ''},${style.queryContainerSizes?.block ?? ''}`;
      let raster = this.generatedImageCache.get(cacheKey);
      if (!raster) {
        const canvas = document.createElement('canvas');
        canvas.width = pixelWidth; canvas.height = pixelHeight;
        const sourceCtx = canvas.getContext('2d');
        if (!sourceCtx) return false;
        sourceScaleX = pixelWidth / imageWidth;
        sourceScaleY = pixelHeight / imageHeight;
        sourceCtx.setTransform(sourceScaleX, 0, 0, sourceScaleY, 0, 0);
        const area = {
          clipX: 0, clipY: 0, clipW: imageWidth, clipH: imageHeight,
          originX: 0, originY: 0, originW: imageWidth, originH: imageHeight,
        };
        if (crossFade) {
          for (const { input, image: inputImage, gradient: inputGradient } of crossFadeSources) {
            sourceCtx.save();
            sourceCtx.globalCompositeOperation = 'lighter';
            sourceCtx.globalAlpha = input.weight;
            if (inputGradient) {
              this.paintBackgroundLayer(box, inputGradient, area, 'auto', 'no-repeat', '0% 0%', sourceCtx, pctx.opts.dpr);
            } else if (inputImage) {
              sourceCtx.drawImage(inputImage, 0, 0, imageWidth, imageHeight);
            }
            sourceCtx.restore();
          }
        } else {
          this.paintBackgroundLayer(box, generatedGradient!, area, 'auto', 'no-repeat', '0% 0%', sourceCtx, pctx.opts.dpr);
        }
        raster = { canvas, width: imageWidth, height: imageHeight, scaleX: sourceScaleX, scaleY: sourceScaleY };
        this.generatedImageCache.set(cacheKey, raster);
        if (this.generatedImageCache.size > 48) {
          const first = this.generatedImageCache.keys().next().value;
          if (first !== undefined) this.generatedImageCache.delete(first);
        }
      }
      image = raster.canvas;
      imageWidth = raster.width; imageHeight = raster.height;
      sourceScaleX = raster.scaleX; sourceScaleY = raster.scaleY;
    }
    if (!image) return false;

    const ctx = pctx.ctx;
    const sliceTokens = splitWhitespaceTopLevel(box.style.get('border-image-slice') || '100%');
    const fill = sliceTokens.some(token => token.toLowerCase() === 'fill');
    const rawSlices = expandFourSides(sliceTokens.filter(token => token !== 'fill'), '100%');
    const slices = rawSlices.map((value, index) => {
      const percent = value.match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)%$/i);
      const dimension = index % 2 === 1 ? imageWidth : imageHeight;
      return percent ? dimension * Number(percent[1]) / 100 : Math.max(0, Number(value) || 0);
    }) as [number, number, number, number];
    const clampPair = (a: number, b: number, max: number): [number, number] => {
      const sum = a + b;
      return sum > max && sum > 0 ? [a * max / sum, b * max / sum] : [a, b];
    };
    const [sliceTop, sliceBottom] = clampPair(slices[0], slices[2], imageHeight);
    const [sliceRight, sliceLeft] = clampPair(slices[1], slices[3], imageWidth);
    const usedSlices = [sliceTop, sliceRight, sliceBottom, sliceLeft];
    const [outsetTop, outsetRight, outsetBottom, outsetLeft] = this.borderImageOutsets(box);
    const borderImageAreaWidth = box.width + outsetLeft + outsetRight;
    const borderImageAreaHeight = box.height + outsetTop + outsetBottom;

    const widthTokens = splitWhitespaceTopLevel(box.style.get('border-image-width') || '1');
    const rawWidths = expandFourSides(widthTokens, '1');
    const resolvedWidths = rawWidths.map((value, index) => value.toLowerCase() === 'auto'
      ? usedSlices[index]
      : this.borderImageLength(value, index % 2 === 1 ? 'x' : 'y',
        index % 2 === 1 ? borderImageAreaWidth : borderImageAreaHeight, box.borders[index].width, box)) as [number, number, number, number];
    const [widthTop, widthBottom] = clampPair(resolvedWidths[0], resolvedWidths[2], borderImageAreaHeight);
    const [widthRight, widthLeft] = clampPair(resolvedWidths[1], resolvedWidths[3], borderImageAreaWidth);
    const outerX = box.x - outsetLeft, outerY = box.y - outsetTop;
    const outerW = borderImageAreaWidth, outerH = borderImageAreaHeight;
    const innerX1 = outerX + widthLeft, innerX2 = outerX + outerW - widthRight;
    const innerY1 = outerY + widthTop, innerY2 = outerY + outerH - widthBottom;
    if (!(outerW > 0 && outerH > 0 && innerX2 >= innerX1 && innerY2 >= innerY1)) return false;

    const sx = [0, sliceLeft, imageWidth - sliceRight, imageWidth];
    const sy = [0, sliceTop, imageHeight - sliceBottom, imageHeight];
    const dx = [outerX, innerX1, innerX2, outerX + outerW];
    const dy = [outerY, innerY1, innerY2, outerY + outerH];
    const repeatTokens = splitWhitespaceTopLevel(box.style.get('border-image-repeat') || 'stretch').map(token => token.toLowerCase());
    const repeatX = repeatTokens[0] || 'stretch', repeatY = repeatTokens[1] || repeatX;
    const imageRendering = box.style.get('image-rendering');

    ctx.save();
    if (imageRendering === 'pixelated' || imageRendering === 'crisp-edges') ctx.imageSmoothingEnabled = false;
    const draw = (sx0: number, sy0: number, sw: number, sh: number, dx0: number, dy0: number, dw: number, dh: number) => {
      if (sw > 0 && sh > 0 && dw > 0 && dh > 0) ctx.drawImage(image,
        sx0 * sourceScaleX, sy0 * sourceScaleY, sw * sourceScaleX, sh * sourceScaleY,
        dx0, dy0, dw, dh);
    };
    const drawTiledEdge = (
      sx0: number, sy0: number, sw: number, sh: number,
      x: number, y: number, w: number, h: number, mode: string, horizontal: boolean,
    ) => {
      if (!(sw > 0 && sh > 0 && w > 0 && h > 0)) return;
      if (mode === 'stretch') { draw(sx0, sy0, sw, sh, x, y, w, h); return; }
      const crossScale = horizontal ? h / sh : w / sw;
      let tileW = horizontal ? sw * crossScale : w;
      let tileH = horizontal ? h : sh * crossScale;
      const extent = horizontal ? w : h;
      let tileExtent = horizontal ? tileW : tileH;
      if (!(tileExtent > 0 && Number.isFinite(tileExtent))) return;
      let count = mode === 'space'
        ? Math.max(1, Math.floor(extent / tileExtent))
        : Math.max(1, Math.ceil(extent / tileExtent));
      if (mode === 'round') {
        count = Math.max(1, Math.round(extent / tileExtent));
        tileExtent = extent / count;
        if (horizontal) tileW = tileExtent; else tileH = tileExtent;
      }
      const gap = mode === 'space' && count > 1 ? Math.max(0, (extent - count * tileExtent) / (count + 1)) : 0;
      const first = mode === 'space'
        ? count === 1 ? (extent - tileExtent) / 2 : gap
        : mode === 'repeat' ? (extent - count * tileExtent) / 2 : 0;
      // Only visit tiles that can reach the canvas. This keeps large repeat
      // runs exact without issuing thousands of offscreen draw calls.
      let firstVisible = 0, lastVisible = count - 1;
      const transform = ctx.getTransform?.();
      const determinant = transform ? transform.a * transform.d - transform.b * transform.c : 0;
      if (transform && Math.abs(determinant) > 1e-12) {
        const inversePoint = (px: number, py: number): [number, number] => {
          const tx = px - transform.e, ty = py - transform.f;
          return [(transform.d * tx - transform.c * ty) / determinant,
            (-transform.b * tx + transform.a * ty) / determinant];
        };
        const corners = [inversePoint(0, 0), inversePoint(ctx.canvas.width, 0),
          inversePoint(0, ctx.canvas.height), inversePoint(ctx.canvas.width, ctx.canvas.height)];
        const visibleStart = Math.min(...corners.map(point => point[horizontal ? 0 : 1]));
        const visibleEnd = Math.max(...corners.map(point => point[horizontal ? 0 : 1]));
        const origin = horizontal ? x : y;
        const stride = tileExtent + gap;
        firstVisible = Math.max(0, Math.floor((visibleStart - origin - first) / stride) - 1);
        lastVisible = Math.min(count - 1, Math.ceil((visibleEnd - origin - first) / stride) + 1);
      } else {
        lastVisible = Math.min(lastVisible, 4095);
      }
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      for (let index = firstVisible; index <= lastVisible; index++) {
        const offset = first + index * (tileExtent + gap);
        draw(sx0, sy0, sw, sh, horizontal ? x + offset : x, horizontal ? y : y + offset, tileW, tileH);
      }
      ctx.restore();
    };

    if (fill) draw(sx[1], sy[1], sx[2] - sx[1], sy[2] - sy[1], innerX1, innerY1, innerX2 - innerX1, innerY2 - innerY1);
    // Corners are stretched independently; top/right/bottom/left edge strips
    // use the repeat mode for their axis and retain source aspect ratio.
    draw(sx[0], sy[0], sx[1] - sx[0], sy[1] - sy[0], dx[0], dy[0], dx[1] - dx[0], dy[1] - dy[0]);
    draw(sx[2], sy[0], sx[3] - sx[2], sy[1] - sy[0], dx[2], dy[0], dx[3] - dx[2], dy[1] - dy[0]);
    draw(sx[2], sy[2], sx[3] - sx[2], sy[3] - sy[2], dx[2], dy[2], dx[3] - dx[2], dy[3] - dy[2]);
    draw(sx[0], sy[2], sx[1] - sx[0], sy[3] - sy[2], dx[0], dy[2], dx[1] - dx[0], dy[3] - dy[2]);
    drawTiledEdge(sx[1], sy[0], sx[2] - sx[1], sy[1] - sy[0], dx[1], dy[0], dx[2] - dx[1], dy[1] - dy[0], repeatX, true);
    drawTiledEdge(sx[2], sy[1], sx[3] - sx[2], sy[2] - sy[1], dx[2], dy[1], dx[3] - dx[2], dy[2] - dy[1], repeatY, false);
    drawTiledEdge(sx[1], sy[2], sx[2] - sx[1], sy[3] - sy[2], dx[1], dy[2], dx[2] - dx[1], dy[3] - dy[2], repeatX, true);
    drawTiledEdge(sx[0], sy[1], sx[1] - sx[0], sy[2] - sy[1], dx[0], dy[1], dx[1] - dx[0], dy[2] - dy[1], repeatY, false);
    ctx.restore();
    return true;
  }

  private paintBorders(
    box: Box,
    pctx: PaintCtx,
    fragmentEdges?: { paintTopBorder: boolean; paintBottomBorder: boolean },
  ) {
    const ctx = pctx.ctx;
    const { x, y, width: w, height: h } = box;
    const [originalTop, right, originalBottom, left] = box.borders;
    const top = fragmentEdges?.paintTopBorder === false ? { ...originalTop, width: 0 } : originalTop;
    const bottom = fragmentEdges?.paintBottomBorder === false ? { ...originalBottom, width: 0 } : originalBottom;
    if ((window as any).__noBorders || top.width <= 0 && right.width <= 0 && bottom.width <= 0 && left.width <= 0) return;
    const radii = normalizedCornerRadii(box.borderRadius, w, h);
    const [tl, tr, br, bl] = radii;
    const hasRadius = radii.some(([rx, ry]) => rx > 0 && ry > 0);

    if (!hasRadius) {
      // 4 trapecios
      const edges: Array<{ o: typeof top; path: Array<[number, number]> }> = [
        { o: top, path: [[x, y], [x + w, y], [x + w - right.width, y + top.width], [x + left.width, y + top.width]] },
        { o: right, path: [[x + w, y], [x + w, y + h], [x + w - right.width, y + h - bottom.width], [x + w - right.width, y + top.width]] },
        { o: bottom, path: [[x, y + h], [x + w, y + h], [x + w - right.width, y + h - bottom.width], [x + left.width, y + h - bottom.width]] },
        { o: left, path: [[x, y], [x, y + h], [x + left.width, y + h - bottom.width], [x + left.width, y + top.width]] },
      ];
      for (const e of edges) {
        if (e.o.width <= 0 || e.o.style === 'none') continue;
        ctx.save();
        ctx.fillStyle = colorToCss(e.o.color);
        ctx.beginPath();
        ctx.moveTo(e.path[0][0], e.path[0][1]);
        for (let i = 1; i < e.path.length; i++) ctx.lineTo(e.path[i][0], e.path[i][1]);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      return;
    }

    const sides2: Array<{ e: typeof top; x1: number; y1: number; x2: number; y2: number }> = [
      { e: top, x1: x + tl[0], y1: y, x2: x + w - tr[0], y2: y },
      { e: right, x1: x + w, y1: y + tr[1], x2: x + w, y2: y + h - br[1] },
      { e: bottom, x1: x + w - br[0], y1: y + h, x2: x + bl[0], y2: y + h },
      { e: left, x1: x, y1: y + h - bl[1], x2: x, y2: y + tl[1] },
    ];
    ctx.save();
    for (const s of sides2) {
      if (s.e.width <= 0 || s.e.style === 'none') continue;
      ctx.strokeStyle = colorToCss(s.e.color);
      ctx.lineWidth = s.e.width;
      if (s.e.style === 'dashed') ctx.setLineDash([s.e.width * 3, s.e.width * 3]);
      else if (s.e.style === 'dotted') ctx.setLineDash([s.e.width, s.e.width]);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // esquinas con radio
    const corners: Array<{ cx: number; cy: number; rx: number; ry: number; e: typeof top; a0: number; a1: number }> = [
      { cx: x + tl[0], cy: y + tl[1], rx: tl[0], ry: tl[1], e: top, a0: Math.PI, a1: Math.PI * 1.5 },
      { cx: x + w - tr[0], cy: y + tr[1], rx: tr[0], ry: tr[1], e: right, a0: Math.PI * 1.5, a1: 0 },
      { cx: x + w - br[0], cy: y + h - br[1], rx: br[0], ry: br[1], e: bottom, a0: 0, a1: Math.PI * 0.5 },
      { cx: x + bl[0], cy: y + h - bl[1], rx: bl[0], ry: bl[1], e: left, a0: Math.PI * 0.5, a1: Math.PI },
    ];
    for (const c of corners) {
      if (c.rx <= 0 || c.ry <= 0 || c.e.width <= 0 || c.e.style === 'none') continue;
      ctx.strokeStyle = colorToCss(c.e.color);
      ctx.lineWidth = c.e.width;
      ctx.beginPath();
      ctx.ellipse(c.cx, c.cy, c.rx, c.ry, 0, c.a0, c.a1);
      ctx.stroke();
    }
    ctx.restore();
  }

  // -----------------------------------------------------------------------
  // Contenido inline propio: texto y marcadores
  // -----------------------------------------------------------------------
  private updateSelectionOffsets(root: Box, range: { start: number; end: number } | null) {
    this.selectionTextOffsets = new Map();
    const document = (root.element.ownerDocument as any) ?? root.element;
    this.selectionRange = range && Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start
      ? { start: range.start, end: range.end }
      : null;
    if (!this.selectionRange) return;
    let offset = 0;
    const walk = (node: any) => {
      if (node?.nodeType === 3) {
        this.selectionTextOffsets.set(node, offset);
        offset += String(node.data ?? '').length;
        return;
      }
      for (const child of node?.childNodes ?? []) walk(child);
    };
    walk(document);
  }

  private selectionForFragment(
    box: Box, frag: InlineFragment,
  ): { start: number; end: number; x: number; width: number; y: number; height: number } | undefined {
    if (!this.selectionRange || !frag.textNode) return undefined;
    const textOffset = this.selectionTextOffsets.get(frag.textNode as object);
    if (textOffset === undefined) return undefined;
    let first = -1, last = -1;
    for (let index = 0; index < (frag.sourceMap?.length ?? 0); index++) {
      const sourceStart = textOffset + frag.sourceMap![index];
      const sourceEnd = textOffset + (frag.sourceMapEnd?.[index] ?? frag.sourceMap![index] + 1);
      if (sourceStart >= this.selectionRange.end || sourceEnd <= this.selectionRange.start) continue;
      if (first < 0) first = index;
      last = index;
    }
    const leading = frag.leadingSpaceSourceRange;
    const leadingSelected = !!leading &&
      textOffset + leading.start < this.selectionRange.end && textOffset + leading.end > this.selectionRange.start;
    if ((first < 0 || last < first) && !leadingSelected) return undefined;
    const cs = frag.style;
    const fontStyle: FontStyle = {
      family: frag.font, size: cs.fontSizePx, weight: cs.fontWeight, style: cs.fontStyle,
      fontStretch: cs.get('font-stretch'), fontKerning: cs.get('font-kerning'),
      fontVariantCaps: cs.get('font-variant-caps'), textRendering: cs.get('text-rendering'),
      letterSpacing: frag.letterSpacing, wordSpacing: cs.wordSpacingPx,
      fontVariantNumeric: cs.get('font-variant-numeric'),
    };
    const start = first < 0 ? 0 : first;
    const end = last < first ? start : last + 1;
    const textX = frag.x + measureText(frag.text.slice(0, start), fontStyle, false, this.textBackend);
    const textWidth = end > start ? measureText(frag.text.slice(start, end), fontStyle, false, this.textBackend) : 0;
    const leadingWidth = leadingSelected ? Math.max(0, frag.leadingSpaceWidth ?? 0) : 0;
    const x = leadingWidth > 0 ? frag.x - leadingWidth : textX;
    const width = leadingWidth + textWidth;
    const line = box.lineInfos[frag.lineIndex];
    const height = line?.height ?? cs.lineHeight ?? cs.fontSizePx;
    const y = line?.y ?? frag.y - height * 0.8;
    return width > 0 ? { start, end, x, width, y, height } : undefined;
  }

  private paintOwnInlineContent(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    // Culling de texto: el documento objetivo mide ~7600 px y solo ~900 son
    // visibles; pintar los fragmentos de fuera costaba varios ms por frame.
    const sx = pctx.opts.scrollX, sy = pctx.opts.scrollY;
    const vw = pctx.opts.viewportWidth, vh = pctx.opts.viewportHeight;
    const fixed = box.style.position === 'fixed';
    // `frag.y` y `box.y` están en coordenadas del documento; la cámara del
    // canvas se desplaza hacia arriba al hacer scroll, así que la coordenada
    // visible es y - scrollY (los fixed permanecen en el viewport).
    // The inline-fragment fast path must use the same nested scroll
    // translation as the enclosing box cull. Otherwise a box can reach
    // the painter with its background visible while every glyph is skipped.
    const nestedX = pctx.nestedCullX ?? 0;
    const nestedY = pctx.nestedCullY ?? 0;
    const nested = nestedX !== 0 || nestedY !== 0;
    const canCull = !nested || (!fixed && !pctx.transformedCull);
    const offsetY = fixed ? 0 : -sy + nestedY;
    const h = box.height || 0;
    // Retain real ancestor clipping when a transformed nested coordinate
    // space cannot be represented by a simple translation.
    const boxVisible = !canCull || (box.y + h + offsetY >= -4 && box.y + offsetY <= vh + 4);
    void sx; void vw;
    const overflowPlans = this.textOverflowPlans(box);
    for (const frag of box.fragments) {
      if (frag.style.get('content-visibility') === 'hidden') continue;
      if (!boxVisible) {
        const fy = frag.y + offsetY;
        const fh = (frag.element?._computedStyle?.fontSizePx as number|undefined) || box.style.fontSizePx;
        if (fy + fh < -4 || fy - fh * 2 > vh + 4) continue;
      }
      const plan = overflowPlans.get(frag.lineIndex);
      const selection = this.selectionForFragment(box, frag);
      if (plan) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(plan.clipStart, -1_000_000, Math.max(0, plan.clipEnd - plan.clipStart), 2_000_000);
        ctx.clip();
        this.paintFragment(frag, pctx, selection);
        ctx.restore();
      } else {
        this.paintFragment(frag, pctx, selection);
      }
    }
    for (const plan of overflowPlans.values()) {
      for (const marker of plan.markers) {
        if (!boxVisible && (marker.source.y + offsetY < -4 || marker.source.y + offsetY > vh + 4)) continue;
        this.paintFragment({
          ...marker.source,
          text: marker.text,
          x: marker.x,
          width: marker.width,
          inlineDecoration: undefined,
        }, pctx);
      }
    }
    // marcador de lista
    if (box.listMarker) {
      const cs = ((box.element as any)._pseudoMarkerStyle as ComputedStyle | undefined) ?? box.style;
      const image = box.listMarker.imageUrl ? this.imageResolver(box.listMarker.imageUrl) : null;
      if (image?.complete && image.naturalWidth > 0) {
        ctx.drawImage(image, box.listMarker.x, box.listMarker.y - box.listMarker.height * 0.8,
          box.listMarker.width, box.listMarker.height);
      } else if (box.listMarker.text) {
        const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSizePx}px ${cs.fontFamilyList.join(', ')}`;
        ctx.save();
        ctx.font = font;
        applyTextFontProperties(ctx, cs);
        if ('letterSpacing' in ctx) (ctx as any).letterSpacing = cs.letterSpacingPx == null ? '0px' : `${cs.letterSpacingPx}px`;
        ctx.fillStyle = colorToCss(cs.color);
        ctx.fillText(box.listMarker.text, box.listMarker.x, box.listMarker.y);
        ctx.restore();
      }
      this.stats.runs++;
    }
    // valores de inputs / placeholders
    const inputType = box.element.tagName === 'input' ? box.element.type : '';
    if (box.element.tagName === 'textarea' ||
        (box.element.tagName === 'input' && inputType !== 'checkbox' && inputType !== 'radio')) {
      this.paintFormControl(box, pctx);
    }
    // checkbox / radio
    if (box.element.tagName === 'input' && (box.element.type === 'checkbox' || box.element.type === 'radio')) {
      this.paintCheckboxRadio(box, pctx);
    }
    // texto alt de imágenes rotas
    if (box.element.tagName === 'img' && box.element._imageFailed) {
      const cs = box.style;
      ctx.save();
      ctx.font = `${cs.fontSizePx}px ${cs.fontFamilyList.join(', ')}`;
      applyTextFontProperties(ctx, cs);
      ctx.fillStyle = '#888';
      ctx.fillText(box.element.getAttribute('alt') ?? '', box.contentX, box.contentY + cs.fontSizePx);
      ctx.strokeStyle = '#ccc';
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.restore();
    }
  }

  /**
   * Decide which inline line edges overflow and replace their clipped text
   * with the CSS text-overflow marker. `overflow` already establishes the
   * actual clip; this only reserves marker space and paints the marker.
   */
  private textOverflowPlans(box: Box): Map<number, {
    clipStart: number;
    clipEnd: number;
    markers: Array<{ source: InlineFragment; text: string; x: number; width: number }>;
  }> {
    const result = new Map<number, {
      clipStart: number;
      clipEnd: number;
      markers: Array<{ source: InlineFragment; text: string; x: number; width: number }>;
    }>();
    if (box.style.overflowX === 'visible' || box.fragments.length === 0 || box.contentW <= 0) return result;
    const raw = box.style.get('text-overflow') || 'clip';
    const tokens = splitWhitespaceTopLevel(raw);
    if (!tokens.length) return result;
    const decodeMarker = (token: string): string | null => {
      if (/^clip$/i.test(token)) return null;
      if (/^ellipsis$/i.test(token)) return '…';
      if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
        return token.slice(1, -1).replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_match, hex: string | undefined, escaped: string | undefined) => {
          if (hex) {
            const codePoint = Number.parseInt(hex, 16);
            return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : '\uFFFD';
          }
          return escaped ?? '';
        });
      }
      return null;
    };
    const startToken = tokens.length === 2 ? tokens[0] : 'clip';
    const endToken = tokens[tokens.length - 1];
    const startText = decodeMarker(startToken);
    const endText = decodeMarker(endToken);
    if (startText === null && endText === null) return result;

    const rtl = box.style.get('direction') === 'rtl';
    const leftText = rtl ? endText : startText;
    const rightText = rtl ? startText : endText;
    const left = box.contentX;
    const right = left + box.contentW;
    const scrollX = box.scroll?.x ?? 0;
    const measure = (text: string, source: InlineFragment) => measureText(text, {
      family: source.font,
      size: source.style.fontSizePx,
      weight: source.style.fontWeight,
      style: source.style.fontStyle,
      letterSpacing: source.letterSpacing,
      fontVariantNumeric: source.style.get('font-variant-numeric'),
    }, false, this.textBackend);
    const fragmentsByLine = new Map<number, InlineFragment[]>();
    for (const fragment of box.fragments) {
      const fragments = fragmentsByLine.get(fragment.lineIndex);
      if (fragments) fragments.push(fragment);
      else fragmentsByLine.set(fragment.lineIndex, [fragment]);
    }

    for (let lineIndex = 0; lineIndex < box.lines.length; lineIndex++) {
      const line = box.lines[lineIndex];
      const lineFragments = fragmentsByLine.get(lineIndex);
      if (!lineFragments?.length) continue;
      const overflowsLeft = line.items.some(item => item.x - scrollX < left - 0.5);
      const overflowsRight = line.items.some(item => item.x + item.width - scrollX > right + 0.5);
      if ((!overflowsLeft || leftText === null) && (!overflowsRight || rightText === null)) continue;

      let leftSource = lineFragments[0];
      let rightSource = lineFragments[0];
      for (let i = 1; i < lineFragments.length; i++) {
        const fragment = lineFragments[i];
        if (fragment.x < leftSource.x) leftSource = fragment;
        if (fragment.x + fragment.width > rightSource.x + rightSource.width) rightSource = fragment;
      }
      let clipStart = left + scrollX;
      let clipEnd = right + scrollX;
      const markers: Array<{ source: InlineFragment; text: string; x: number; width: number }> = [];
      if (overflowsLeft && leftText !== null) {
        const width = Math.min(box.contentW, measure(leftText, leftSource));
        clipStart += width;
        if (leftText) markers.push({ source: leftSource, text: leftText, x: left + scrollX, width });
      }
      if (overflowsRight && rightText !== null) {
        const width = Math.min(box.contentW, measure(rightText, rightSource));
        clipEnd -= width;
        if (rightText) markers.push({ source: rightSource, text: rightText, x: right - width + scrollX, width });
      }
      if (clipStart > clipEnd) clipStart = clipEnd = (left + right) / 2;
      result.set(lineIndex, { clipStart, clipEnd, markers });
    }
    return result;
  }

  private paintFormControl(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    const cs = box.style;
    const isTextarea = el.tagName === 'textarea';
    const value = el.value ?? '';
    const hasFocus = el._state.focus;
    const singleLine=singleLineTextControl(el);
    const placeholder = el.getAttribute('placeholder');
    const placeholderStyle = (el as any)._pseudoPlaceholderStyle as ComputedStyle | undefined;
    const textStyle = !value && placeholder && placeholderStyle ? placeholderStyle : cs;
    ctx.save();
    // contenido de texto del control
    const font = `${textStyle.fontStyle} ${textStyle.fontWeight} ${textStyle.fontSizePx}px ${textStyle.fontFamilyList.join(', ')}`;
    ctx.font = font;
    applyTextFontProperties(ctx, textStyle);
    if ('letterSpacing' in ctx) (ctx as any).letterSpacing = textStyle.letterSpacingPx == null ? '0px' : `${textStyle.letterSpacingPx}px`;
    const textY = box.contentY + textStyle.fontSizePx * 1.05 + (isTextarea ? 0 : (box.contentH - textStyle.fontSizePx * 1.2) / 2 - 1);
    const displayed = value || placeholder;
    if(singleLine){
      // Both text and insertion point are clipped to the same content box.
      // Explicit alignment removes inherited Canvas text state from previous
      // drawing, and platform advances match the native text backend.
      ctx.beginPath();ctx.rect(box.contentX,box.contentY,Math.max(0,box.contentW),Math.max(0,box.contentH));ctx.clip();
      ctx.textAlign='left';ctx.textBaseline='alphabetic';
      if('direction' in ctx)ctx.direction=cs.get('direction')==='rtl'?'rtl':'ltr';
      const geometry=singleLineCaretGeometry(box,value,this.textBackend);
      (el as any)._caretScrollX=geometry.scroll;
      const selection=hasFocus&&value?controlSelection(el,value):null;
      const showCaret=hasFocus&&caretUsable(el)&&collapsedCaret(el)&&(el as any)._caretVisible===true;
      let top=0,bottom=0;
      if(selection||showCaret){
        const metrics=fontMetrics(controlFontStyle(cs),this.textBackend);
        const caretBaseline=box.contentY+cs.fontSizePx*1.05+(box.contentH-cs.fontSizePx*1.2)/2-1;
        top=Math.max(box.contentY,caretBaseline-metrics.ascent);
        bottom=Math.min(box.contentY+box.contentH,caretBaseline+metrics.descent);
      }
      let selectionRect:{left:number;right:number}|null=null;
      if(selection&&bottom>top){
        const a=geometry.xAt(selection.start),b=geometry.xAt(selection.end);
        const left=Math.max(geometry.left,Math.min(a,b)),right=Math.min(geometry.right,Math.max(a,b));
        if(right>left){selectionRect={left,right};ctx.fillStyle=colorToCss(parseColor('Highlight',undefined,cs.usedColorScheme,'color')??cs.color);ctx.fillRect(left,top,right-left,bottom-top);}
      }
      if(displayed){
        const text=value?geometry.display:applyTextTransform(displayed,textStyle.textTransform);
        const textGeometry=value?geometry:singleLineCaretGeometry(box,text,this.textBackend,textStyle,true);
        ctx.save();
        const defaultTextColor=(name:string)=>colorToCss(parseColor(name,undefined,cs.usedColorScheme,'color')??cs.color);
        ctx.fillStyle=value?(el.disabled?defaultTextColor('GrayText'):colorToCss(cs.color)):
          (placeholderStyle?colorToCss(placeholderStyle.color):defaultTextColor('GrayText'));
        if(!value){
          const opacity=Number.parseFloat(placeholderStyle?.get('opacity')??'1');
          if(Number.isFinite(opacity))ctx.globalAlpha*=Math.max(0,Math.min(1,opacity));
        }
        ctx.fillText(text,textGeometry.textX,textY);
        ctx.restore();
        if(selectionRect){ctx.save();ctx.beginPath();ctx.rect(selectionRect.left,top,selectionRect.right-selectionRect.left,bottom-top);ctx.clip();ctx.fillStyle=colorToCss(parseColor('HighlightText',undefined,cs.usedColorScheme,'color')??cs.color);ctx.fillText(text,textGeometry.textX,textY);ctx.restore();}
      }
      if(showCaret){
        const raw=cs.get('caret-color');
        const color=!raw||raw==='auto'||raw==='currentcolor'?cs.color:parseColor(raw,cs.color,cs.usedColorScheme,'color')??cs.color;
        ctx.fillStyle=colorToCss(color);
        if(bottom>top)ctx.fillRect(geometry.caretX,top,1,bottom-top);
      }
      ctx.restore();this.stats.runs++;return;
    }
    if (displayed) {
      const defaultTextColor = (name: string) =>
        colorToCss(parseColor(name, undefined, cs.usedColorScheme, 'color') ?? cs.color);
      if (value) {
        ctx.fillStyle = el.disabled ? defaultTextColor('GrayText') : colorToCss(cs.color);
      } else {
        ctx.fillStyle = placeholderStyle ? colorToCss(placeholderStyle.color) : defaultTextColor('GrayText');
        const opacity = Number.parseFloat(placeholderStyle?.get('opacity') ?? '1');
        if (Number.isFinite(opacity)) ctx.globalAlpha *= Math.max(0, Math.min(1, opacity));
      }
      const text = isTextarea || !value ? applyTextTransform(displayed, textStyle.textTransform) : displayed;
      if (isTextarea) {
        this.paintTextareaText(ctx, box, textStyle, text);
      } else {
        ctx.fillText(text, box.contentX + 2, textY);

      }
    }
    ctx.restore();
    this.stats.runs++;
  }

  private paintTextareaText(ctx: CanvasRenderingContext2D, box: Box, cs: ComputedStyle, text: string) {
    const font: FontStyle = {
      family: cs.fontFamilyList.join(', '),
      size: cs.fontSizePx,
      weight: cs.fontWeight,
      style: cs.fontStyle,
      fontStretch: cs.get('font-stretch'),
      fontKerning: cs.get('font-kerning'),
      fontVariantCaps: cs.get('font-variant-caps'),
      textRendering: cs.get('text-rendering'),
      letterSpacing: cs.letterSpacingPx,
      wordSpacing: cs.wordSpacingPx,
      wordBreak: cs.get('word-break'),
      overflowWrap: cs.get('overflow-wrap') === 'normal' ? 'break-word' : cs.get('overflow-wrap'),
      lineBreak: cs.get('line-break'),
    };
    const wrap = box.element.getAttribute('wrap')?.toLowerCase() !== 'off' && cs.get('text-wrap-mode') !== 'nowrap';
    const lineHeight = cs.lineHeight ?? fontMetrics(font, this.textBackend).lineHeight;
    const words = segmentText(text, font, wrap ? 'pre-wrap' : 'pre', this.textBackend);
    const lines = layoutLines(words.map(word => word.text === '\n' ? { kind: 'break' } : {
      kind: 'text', word, style: font, lineHeight,
    }), {
      wrap, maxWidth: box.contentW, textAlign: cs.textAlign, textAlignLast: cs.get('text-align-last'),
      direction: cs.get('direction'), lineHeightPx: () => lineHeight, textBackend: this.textBackend,
    });
    // The stacking context has already translated the canvas by the scroll offset.
    const clipX = box.contentX + (box.scroll?.x ?? 0);
    const clipY = box.contentY + (box.scroll?.y ?? 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, clipY, box.contentW, box.contentH);
    ctx.clip();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const el=box.element,selectionStart=Number((el as any)._selectionStart),selectionEnd=Number((el as any)._selectionEnd);
    const fullSelected=el._state.focus&&String(el.value??'').length>0&&selectionStart===0&&selectionEnd===String(el.value??'').length;
    const selectionBackground=colorToCss(parseColor('Highlight',undefined,cs.usedColorScheme,'background-color')??{r:0,g:95,b:204,a:1});
    const selectionText=colorToCss(parseColor('HighlightText',undefined,cs.usedColorScheme,'color')??{r:255,g:255,b:255,a:1});
    let y = box.contentY;
    for (const line of lines) {
      if (y >= clipY + box.contentH) break;
      if (y + line.height > clipY) {
        for (const item of line.items) {
          if (item.word?.text) {
            if(fullSelected){ctx.save();ctx.fillStyle=selectionBackground;ctx.fillRect(box.contentX+item.x,y,measureText(item.word.text,font,false,this.textBackend),line.height);ctx.fillStyle=selectionText;}
            ctx.fillText(item.word.text, box.contentX + item.x, y + line.baseline);
            if(fullSelected)ctx.restore();
          }
        }
      }
      y += line.height;
    }
    ctx.restore();
  }

  private paintCheckboxRadio(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    if (box.style.get('appearance') === 'none') return;
    const isRadio = el.type === 'radio';
    const size = Math.min(box.width, box.height);
    if (!(size > 3)) return; // control sin tamaño aún
    const cx = box.x + size / 2;
    const cy = box.y + size / 2;
    const colorScheme = box.style.usedColorScheme;
    const accentValue = box.style.get('accent-color');
    const prefersDark = isDarkColorScheme(colorScheme);
    const autoAccent = prefersDark ? 'color-mix(in srgb, AccentColor 40%, CanvasText)' : 'AccentColor';
    const accent = colorToCss(parseColor(accentValue === 'auto' ? autoAccent : accentValue,
      box.style.color, colorScheme, 'accent-color') ??
      parseColor('AccentColor', undefined, colorScheme, 'accent-color') ?? { r: 0, g: 95, b: 204, a: 1 });
    const field = colorToCss(parseColor('Field', undefined, colorScheme, 'background-color') ?? { r: 255, g: 255, b: 255, a: 1 });
    const buttonBorder = colorToCss(parseColor('ButtonBorder', undefined, colorScheme, 'border-color') ?? { r: 118, g: 118, b: 118, a: 1 });
    ctx.save();
    ctx.strokeStyle = el.checked ? accent : buttonBorder;
    ctx.fillStyle = !isRadio && el.checked ? accent : field;
    ctx.lineWidth = 1;
    if (isRadio) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.5, size / 2 - 1), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (el.checked) {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, size / 2 - 4), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      roundRectPath(ctx, box.x + 1, box.y + 1, size - 2, size - 2, 2);
      ctx.fill();
      ctx.stroke();
      if (el.checked) {
        ctx.strokeStyle = colorToCss(parseColor('AccentColorText', undefined, colorScheme, 'color') ?? { r: 255, g: 255, b: 255, a: 1 });
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.22, cy);
        ctx.lineTo(cx - size * 0.05, cy + size * 0.18);
        ctx.lineTo(cx + size * 0.24, cy - size * 0.15);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Estado de pintado de texto por ComputedStyle. Construir la cadena de
   * fuente, parsear colores y leer `background-clip`/`text-shadow` por cada
   * fragmento de cada frame costaba ~2 ms de JS por pintado; con 128
   * fragmentos por frame eso se repetía sin cambios.
   */
  private textPaintCache = new WeakMap<ComputedStyle, TextPaintInfo>();

  private textPaintInfo(cs: ComputedStyle, frag: InlineFragment): TextPaintInfo {
    const cached = this.textPaintCache.get(cs);
    const ls = frag.letterSpacing;
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSizePx}px ${frag.font}`;
    if (cached && cached.letterSpacing === ls && cached.font === font && cached.decoration === frag.decoration) return cached;
    const shadows = cs.textShadowList;
    const info: TextPaintInfo = {
      font,
      fill: colorToCss(cs.color),
      letterSpacing: ls,
      clipText: cs.get('background-clip') === 'text' || cs.get('-webkit-background-clip') === 'text',
      bgImages: cs.backgroundImages ?? [],
      shadows: shadows.map(shadow => ({
        color: colorToCss(shadow.color), blur: shadow.blur, x: shadow.x, y: shadow.y,
      })),
      fontSize: cs.fontSizePx,
      decoration: frag.decoration,
    };
    this.textPaintCache.set(cs, info);
    return info;
  }

  private paintFragment(frag: InlineFragment, pctx: PaintCtx, selected?: { start: number; end: number; x: number; width: number; y: number; height: number }) {
    if ((window as any).__noText) return;
    const ctx = pctx.ctx;
    const el = frag.element;
    const cs = frag.style ?? el._computedStyle as ComputedStyle;
    const inlineBox = frag.inlineDecoration;
    if (inlineBox) {
      const { x, y, width, height, radius, background, borders } = inlineBox;
      if (width > 0 && height > 0) {
        const hasBorder = borders.some(edge => edge.width > 0 && edge.style !== 'none');
        ctx.save();
        if (radius.some(([rx, ry]) => rx > 0 && ry > 0)) {
          ctx.beginPath();
          roundedRectElliptical(ctx, x, y, width, height, radius);
          ctx.clip();
        }
        if (!(window as any).__noBg && background.a > 0) {
          ctx.fillStyle = colorToCss(background);
          ctx.fillRect(x, y, width, height);
        }
        if (!(window as any).__noBorders && hasBorder) {
          const [top, right, bottom, left] = borders;
          for (const [edge, ex, ey, ew, eh] of [
            [top, x, y, width, top.width],
            [right, x + width - right.width, y, right.width, height],
            [bottom, x, y + height - bottom.width, width, bottom.width],
            [left, x, y, left.width, height],
          ] as Array<[typeof top, number, number, number, number]>) {
            if (edge.width <= 0 || edge.style === 'none') continue;
            ctx.fillStyle = colorToCss(edge.color);
            ctx.fillRect(ex, ey, ew, eh);
          }
        }
        ctx.restore();
      }
    }
    const info = this.textPaintInfo(cs, frag);
    const tabularDigits = cs.get('font-variant-numeric')?.includes('tabular-nums') && /\d/.test(frag.text);
    const fillOrientedText = (text: string, x: number, y: number) => {
      if (frag.verticalOrientation === 'sideways') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.PI / 2);
        ctx.fillText(text, 0, 0);
        ctx.restore();
      } else {
        ctx.fillText(text, x, y);
      }
    };
    const drawText = () => {
      if (tabularDigits && !frag.verticalOrientation) this.fillTextWithTabularDigits(ctx, frag.text, frag.x, frag.y, {
        family: frag.font, size: info.fontSize, weight: cs.fontWeight, style: cs.fontStyle,
        letterSpacing: info.letterSpacing, fontVariantNumeric: cs.get('font-variant-numeric'),
      });
      else fillOrientedText(frag.text, frag.x, frag.y);
    };
    // Sin save/restore por fragmento: solo se tocan font, fillStyle,
    // letterSpacing y shadow*, y todos se fijan o se restauran explícitamente.
    ctx.font = info.font;
    applyTextFontProperties(ctx, cs);
    const gradientText = info.clipText && info.bgImages.length > 0 && (cs.color as any).a === 0;
    if (gradientText) {
      const first = info.bgImages[0];
      let fill: string | CanvasGradient | null = null;
      if (first.type === 'linear') {
        fill = this.createLinearGradient(ctx, first as any, frag.x, frag.y - info.fontSize, frag.width, info.fontSize * 1.2, cs) as any;
      } else if (first.type === 'radial') {
        fill = this.createRadialGradient(ctx, first as any, frag.x, frag.y - info.fontSize, frag.width, info.fontSize * 1.2, cs) as any;
      } else if (first.type === 'conic') {
        fill = this.createConicGradient(ctx, first, frag.x, frag.y - info.fontSize, frag.width, info.fontSize * 1.2) as any;
      } else {
        const img = this.imageResolver((first as any).url);
        if (img && img.complete) fill = info.fill;
      }
      ctx.fillStyle = (fill as any) ?? info.fill;
    } else {
      ctx.fillStyle = info.fill;
    }
    if (!tabularDigits && info.letterSpacing !== null && 'letterSpacing' in ctx) {
      (ctx as any).letterSpacing = `${info.letterSpacing}px`;
    }
    if (tabularDigits && 'letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';
    const selectionStyle = (el as any)._pseudoSelectionStyle as ComputedStyle | undefined;
    if (selected) {
      ctx.save();
      ctx.fillStyle = selectionStyle && selectionStyle.backgroundColor.a > 0
        ? colorToCss(selectionStyle.backgroundColor) : 'rgba(0, 120, 215, 0.55)';
      ctx.fillRect(selected.x, selected.y, selected.width, selected.height);
      ctx.restore();
    }
    // CSS paints shadows behind the glyphs. The first listed shadow is on top
    // of later shadows, so paint the list back-to-front, then the text itself.
    for (let i = info.shadows.length - 1; i >= 0; i--) {
      const shadow = info.shadows[i];
      ctx.shadowColor = shadow.color;
      ctx.shadowBlur = shadow.blur;
      ctx.shadowOffsetX = shadow.x;
      ctx.shadowOffsetY = shadow.y;
      drawText();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    drawText();
    if (selected) {
      const fontStyle: FontStyle = {
        family: frag.font, size: cs.fontSizePx, weight: cs.fontWeight, style: cs.fontStyle,
        fontStretch: cs.get('font-stretch'), fontKerning: cs.get('font-kerning'),
        fontVariantCaps: cs.get('font-variant-caps'), textRendering: cs.get('text-rendering'),
        letterSpacing: info.letterSpacing, wordSpacing: cs.wordSpacingPx,
        fontVariantNumeric: cs.get('font-variant-numeric'),
      };
      const highlighted = frag.text.slice(selected.start, selected.end);
      ctx.save();
      ctx.font = info.font;
      applyTextFontProperties(ctx, cs);
      if (info.letterSpacing !== null && 'letterSpacing' in ctx) (ctx as any).letterSpacing = `${info.letterSpacing}px`;
      ctx.fillStyle = selectionStyle ? colorToCss(selectionStyle.color) : '#ffffff';
      fillOrientedText(highlighted, frag.x + measureText(frag.text.slice(0, selected.start), fontStyle, false, this.textBackend), frag.y);
      ctx.restore();
    }
    if (info.letterSpacing !== null && 'letterSpacing' in ctx) {
      (ctx as any).letterSpacing = '0px';
    }
    // Cada decoración conserva el estilo del elemento que la originó; un
    // descendiente puede cambiar el color del texto sin recolorear la línea
    // propagada desde su ancestro.
    const decorationSources = frag.decorationSources ?? (info.decoration !== 'none' ? [cs] : []);
    for (const source of decorationSources) {
      const lines = source.textDecorationLine.split(/\s+/).filter(line => line && line !== 'none');
      if (!lines.length) continue;
      const size = source.fontSizePx;
      const metrics = fontMetrics({
        family: source.fontFamilyList.join(', ') || frag.font,
        size,
        weight: source.fontWeight,
        style: source.fontStyle,
        letterSpacing: source.letterSpacingPx,
      }, this.textBackend);
      const colorValue = source.get('text-decoration-color');
      const color = colorValue === 'currentColor' ? source.color : parseColor(colorValue) ?? source.color;
      const thicknessValue = source.get('text-decoration-thickness');
      const decorationThickness = this.decorationLength(thicknessValue, source, size, true) ?? Math.max(1, size / 16);
      const offsetValue = source.get('text-underline-offset');
      const underlineOffset = offsetValue === 'auto' ? 0 : this.decorationLength(offsetValue, source, size, false) ?? 0;
      const skipInkMode = source.get('text-decoration-skip-ink');
      const stroke = (y: number, style: string, segments: Array<[number, number]>) => {
        if (style === 'double' && decorationThickness >= 3) {
          const width = Math.max(1, decorationThickness / 3);
          ctx.save(); ctx.strokeStyle = colorToCss(color); ctx.lineWidth = width; ctx.lineCap = 'butt';
          ctx.setLineDash([]);
          for (const [start, end] of segments) {
            ctx.beginPath(); ctx.moveTo(start, y - decorationThickness / 3); ctx.lineTo(end, y - decorationThickness / 3); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(start, y + decorationThickness / 3); ctx.lineTo(end, y + decorationThickness / 3); ctx.stroke();
          }
          ctx.restore();
          return;
        }
        ctx.save(); ctx.strokeStyle = colorToCss(color); ctx.lineWidth = decorationThickness; ctx.lineCap = 'butt';
        if (style === 'dotted') { ctx.lineCap = 'round'; ctx.setLineDash([0, Math.max(2, decorationThickness * 2)]); }
        else if (style === 'dashed') ctx.setLineDash([decorationThickness * 3, decorationThickness * 2]);
        else ctx.setLineDash([]);
        for (const [start, end] of segments) {
          ctx.lineDashOffset = -(start - frag.x);
          ctx.beginPath();
          if (style === 'wavy') {
            const amplitude = Math.max(1, decorationThickness);
            const wavelength = Math.max(4, decorationThickness * 4);
            ctx.moveTo(start, y + Math.sin((start - frag.x) * Math.PI * 2 / wavelength) * amplitude);
            for (let x = start + 1; x < end; x += 2) {
              ctx.lineTo(x, y + Math.sin((x - frag.x) * Math.PI * 2 / wavelength) * amplitude);
            }
            ctx.lineTo(end, y + Math.sin((end - frag.x) * Math.PI * 2 / wavelength) * amplitude);
          } else {
            ctx.moveTo(start, y); ctx.lineTo(end, y);
          }
          ctx.stroke();
        }
        ctx.restore();
      };
      const style = source.get('text-decoration-style');
      for (const line of lines) {
        const y = line === 'underline' ? frag.y + Math.max(1, metrics.descent - 1) + underlineOffset
          : line === 'overline' ? frag.y - metrics.ascent + decorationThickness / 2
            : frag.y - size * 0.28;
        const shouldSkipInk = skipInkMode === 'all' || skipInkMode === 'auto' && line === 'underline';
        const segments = shouldSkipInk
          ? this.decorationInkSegments(ctx, frag, y, decorationThickness)
          : [[frag.x, frag.x + frag.width] as [number, number]];
        stroke(y, style, segments);
      }
    }
    this.stats.runs++;
  }

  private decorationLength(value: string, style: ComputedStyle, fontSize: number, nonNegative: boolean): number | null {
    const node = parseLengthValue(value);
    if (!node || !['length', 'percent', 'calc', 'number'].includes(node.type)) return null;
    const resolved = resolveLength(node, {
      fontSize,
      rootFontSize: style.rootFontSizeRef ?? 16,
      viewportW: style.viewportRef?.width ?? 1280,
      viewportH: style.viewportRef?.height ?? 800,
      containerW: fontSize,
      containerH: fontSize,
      queryContainerW: style.queryContainerSizes?.width,
      queryContainerH: style.queryContainerSizes?.height,
      queryContainerI: style.queryContainerSizes?.inline,
      queryContainerB: style.queryContainerSizes?.block,
    });
    return resolved === null || nonNegative && resolved < 0 ? null : resolved;
  }

  private decorationInkSegments(ctx: CanvasRenderingContext2D, frag: InlineFragment, lineY: number, thickness: number): Array<[number, number]> {
    const units = textDecorationGraphemes(frag.text);
    const previousSpacing = 'letterSpacing' in ctx ? (ctx as any).letterSpacing : null;
    if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';
    const tracking = frag.letterSpacing ?? 0;
    const intervals: Array<[number, number]> = [];
    let prefix = '';
    const halfThickness = Math.max(0.5, thickness / 2);
    for (let index = 0; index < units.length; index++) {
      const unit = units[index];
      const prefixWidth = ctx.measureText(prefix).width;
      const glyphX = frag.x + prefixWidth + index * tracking;
      const ink = ctx.measureText(unit);
      const ascent = ink.actualBoundingBoxAscent ?? 0;
      const descent = ink.actualBoundingBoxDescent ?? 0;
      const lineTop = lineY - halfThickness;
      const lineBottom = lineY + halfThickness;
      const inkTop = frag.y - ascent;
      const inkBottom = frag.y + descent;
      if (lineBottom >= inkTop && lineTop <= inkBottom) {
        const left = ink.actualBoundingBoxLeft ?? 0;
        const right = ink.actualBoundingBoxRight ?? ink.width;
        const start = Math.max(frag.x, glyphX - left - 1);
        const end = Math.min(frag.x + frag.width, glyphX + right + 1);
        if (end > start) intervals.push([start, end]);
      }
      prefix += unit;
    }
    if ('letterSpacing' in ctx) (ctx as any).letterSpacing = previousSpacing ?? '0px';
    if (!intervals.length) return [[frag.x, frag.x + frag.width]];
    intervals.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const interval of intervals) {
      const previous = merged[merged.length - 1];
      if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1]);
      else merged.push([...interval]);
    }
    const segments: Array<[number, number]> = [];
    let cursor = frag.x;
    for (const [start, end] of merged) {
      if (start > cursor) segments.push([cursor, start]);
      cursor = Math.max(cursor, end);
    }
    if (cursor < frag.x + frag.width) segments.push([cursor, frag.x + frag.width]);
    return segments;
  }

  /** Canvas no expone font-variant-numeric; emula tnum igualando los avances de dígitos. */
  private fillTextWithTabularDigits(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, style: FontStyle) {
    if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';
    const digitWidth = tabularDigitAdvance(style, this.textBackend);
    const letterSpacing = style.letterSpacing ?? 0;
    let cursor = x;
    const chars = Array.from(text);
    for (let index = 0; index < chars.length; index++) {
      const char = chars[index];
      const naturalWidth = ctx.measureText(char).width;
      const isDigit = /^[0-9]$/.test(char);
      const advance = isDigit ? digitWidth : naturalWidth;
      ctx.fillText(char, cursor + (isDigit ? (advance - naturalWidth) / 2 : 0), y);
      cursor += advance + letterSpacing;
    }
    if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';
  }

  // -----------------------------------------------------------------------
  // SVG de <svg> inline
  // -----------------------------------------------------------------------
  paintSvgInline(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element;
    if (!el._svgTree && el.children.length === 0) return;
    ctx.save();
    // clip con radios
    if (box.borderRadius.some(([rx, ry]) => rx > 0 && ry > 0)) {
      ctx.beginPath();
      roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius);
      ctx.clip();
    }
    renderSvgElement(el, ctx, box.contentX, box.contentY, box.contentW, box.contentH);
    ctx.restore();
  }

  // -----------------------------------------------------------------------
  // Imágenes (replaced)
  // -----------------------------------------------------------------------
  /**
   * Rasteriza un SVG externo a un canvas propio (escala del dpr incluida) y lo
   * reutiliza mientras no cambien tamaño, dpr ni documento. Se sella con
   * `_svgVersion` para invalidar al recargar el documento.
   */
  private svgRaster(
    el: any,
    svgDoc: Element,
    w: number,
    h: number,
    dpr: number,
    nativeImage?: HTMLImageElement,
  ): HTMLCanvasElement | null {
    if (w <= 0 || h <= 0 || w > 6000 || h > 6000) return null;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    const ver = el._svgVersion ?? 0;
    const key = `${el.uid ?? 0}|${pw}x${ph}|${ver}|${nativeImage ? 'native' : 'engine'}`;
    const hit = this.svgRasterCache.get(key);
    if (hit && hit.w === pw && hit.h === ph) return hit.canvas;
    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const c = canvas.getContext('2d');
    if (!c) return null;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (nativeImage) c.drawImage(nativeImage, 0, 0, w, h);
    else {
      // viewBox del SVG → caja destino (mismo criterio que renderSvgElement)
      renderSvgElement(svgDoc, c, 0, 0, w, h);
    }
    this.svgRasterCache.set(key, { canvas, w: pw, h: ph });
    if (this.svgRasterCache.size > 24) {
      const first = this.svgRasterCache.keys().next().value;
      if (first !== undefined) this.svgRasterCache.delete(first);
    }
    return canvas;
  }

  paintImage(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    ctx.imageSmoothingEnabled = !/^(?:pixelated|crisp-edges)$/.test(box.style.get('image-rendering'));
    const el = box.element;
    // SVG externo
    const svgDoc = (el as any)._svgDocument as Element | null;
    if (svgDoc) {
      const nativeImage = el._loadedImage as HTMLImageElement | null;
      const nativeSize = svgNaturalSize(svgDoc);
      const nativeTarget = objectFitRect(box, nativeSize.width, nativeSize.height, pctx.opts);
      const fit = box.style.get('object-fit') || 'fill';
      const preserveAspectRatio = (svgDoc.getAttribute('preserveAspectRatio') || 'xMidYMid meet').toLowerCase();
      const targetRatio = nativeTarget.width > 0 && nativeTarget.height > 0
        ? nativeTarget.width / nativeTarget.height
        : nativeSize.width / nativeSize.height;
      const nativeDrawPreservesSvgRatio = fit !== 'fill' || preserveAspectRatio.includes('none') ||
        Math.abs(targetRatio - nativeSize.width / nativeSize.height) < 0.001;
      if (nativeImage?.complete && nativeImage.naturalWidth > 0 && nativeDrawPreservesSvgRatio) {
        // El navegador ya rasterizó este recurso SVG como imagen. Reutilizarlo
        // conserva el pintado SVG nativo (texto, gradientes, dash y clipping)
        // cuando la caja destino no contradice preserveAspectRatio.
        ctx.save();
        if (box.borderRadius.some(([rx, ry]) => rx > 0 && ry > 0)) {
          ctx.beginPath();
          roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius);
          ctx.clip();
        }
        ctx.beginPath();
        ctx.rect(box.contentX, box.contentY, box.contentW, box.contentH);
        ctx.clip();
        const raster = this.svgRaster(
          el, svgDoc, nativeTarget.width, nativeTarget.height, pctx.opts.dpr, nativeImage,
        );
        if (raster) ctx.drawImage(raster, nativeTarget.x, nativeTarget.y, nativeTarget.width, nativeTarget.height);
        else ctx.drawImage(nativeImage, nativeTarget.x, nativeTarget.y, nativeTarget.width, nativeTarget.height);
        ctx.restore();
        return;
      }
      ctx.save();
      if (box.borderRadius.some(([rx, ry]) => rx > 0 && ry > 0)) {
        ctx.beginPath();
        roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius);
        ctx.clip();
      }
      // El contenido reemplazado se limita a la caja de contenido. Esto es
      // necesario cuando `cover` dibuja la imagen más grande que su elemento.
      ctx.beginPath();
      ctx.rect(box.contentX, box.contentY, box.contentW, box.contentH);
      ctx.clip();
      const natural = svgNaturalSize(svgDoc);
      const target = objectFitRect(box, natural.width, natural.height, pctx.opts);
      // Rasterizar una vez y componer; las dimensiones incluyen el ajuste
      // cover/contain para conservar la proporción intrínseca del SVG.
      const raster = this.svgRaster(el, svgDoc, target.width, target.height, pctx.opts.dpr);
      if (raster) {
        ctx.drawImage(raster, target.x, target.y, target.width, target.height);
      } else {
        renderSvgElement(svgDoc, ctx, target.x, target.y, target.width, target.height);
      }
      ctx.restore();
      return;
    }
    const img = el._loadedImage as HTMLImageElement | null;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const target = objectFitRect(box, iw, ih, pctx.opts);
    ctx.save();
    if (box.borderRadius.some(([rx, ry]) => rx > 0 && ry > 0)) {
      ctx.beginPath();
      roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius);
      ctx.clip();
    }
    ctx.beginPath();
    ctx.rect(box.contentX, box.contentY, box.contentW, box.contentH);
    ctx.clip();
    ctx.drawImage(img, target.x, target.y, target.width, target.height);
    ctx.restore();
  }

  /** Pinta el póster y los controles visibles de un <video controls>. */
  private paintVideo(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const el = box.element as any;
    const x = box.contentX, y = box.contentY;
    const w = box.contentW, h = box.contentH;
    if (w <= 0 || h <= 0) return;
    ctx.save();
    if (box.borderRadius.some(([rx, ry]) => rx > 0 && ry > 0)) {
      ctx.beginPath();
      roundedRectElliptical(ctx, box.x, box.y, box.width, box.height, box.borderRadius);
      ctx.clip();
    }
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const poster = el._posterImage as HTMLImageElement | null;
    const session = el._mediaSession;
    const frame = session?.frame;
    if (frame) {
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, w, h);
      const target = objectFitRect(box, frame.width, frame.height, pctx.opts);
      frame.paint(ctx, target.x, target.y, target.width, target.height);
    } else if (poster?.complete && poster.naturalWidth > 0) {
      const target = objectFitRect(box, poster.naturalWidth, poster.naturalHeight, pctx.opts);
      ctx.drawImage(poster, target.x, target.y, target.width, target.height);
    } else if (el.hasAttribute('poster') && el._posterFailed) {
      // Chromium's unloaded poster state uses a pale player surface and a
      // rotating buffer indicator. Keep the captured frame legible when the
      // poster request itself fails or the media remains in preload="none".
      const bg = ctx.createLinearGradient(0, y, 0, y + h);
      bg.addColorStop(0, '#fff');
      bg.addColorStop(0.72, '#f0f0f0');
      bg.addColorStop(1, '#d5d5d5');
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(25,25,25,0.9)';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x + w * 0.52, y + h * 0.48, Math.min(w, h) * 0.22, -1.5, 3.55);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, w, h);
    }
    if (session && el.tagName === 'video') {
      const captions: string[] = session.engine.media.tracks.captions(el);
      if (captions.length) {
        const size = Math.max(12, Math.min(24, h * 0.085));
        ctx.font = size + 'px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const lines = captions.join('\n').split('\n').slice(-4);
        let bottom = y + h - (el.hasAttribute('controls') ? Math.min(40, h) : 0) - 6;
        for (const line of lines.reverse()) {
          const width = Math.min(w, ctx.measureText(line).width + 12), height = size * 1.4;
          ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(x + (w - width) / 2, bottom - height, width, height);
          ctx.fillStyle = '#fff'; ctx.fillText(line, x + w / 2, bottom - height / 2, Math.max(1, w - 12));
          bottom -= height;
        }
        ctx.textAlign = 'start';
      }
    }
    if (el.hasAttribute('controls') && session) {
      const media = session.media;
      const row = Math.min(40, h);
      ctx.fillStyle = 'rgba(0,0,0,.82)';
      ctx.fillRect(x, y + h - row, w, row);
      ctx.fillStyle = '#fff';
      ctx.font = '14px Arial';
      ctx.textBaseline = 'middle';
      ctx.fillText(media.paused ? '▶' : 'Ⅱ', x + 8, y + h - row / 2);
      ctx.fillText(media.muted ? 'Mute' : 'Vol', x + w - 38, y + h - row / 2);
      const trackX = x + 35, trackWidth = Math.max(0, w - 136);
      const volumeX = x + w - 96, volumeWidth = 50;
      if (w >= 150) {
        ctx.fillStyle = '#777'; ctx.fillRect(volumeX, y + h - 14, volumeWidth, 4);
        ctx.fillStyle = '#eee'; ctx.fillRect(volumeX, y + h - 14, volumeWidth * (media.muted ? 0 : media.volume), 4);
      }
      ctx.fillStyle = '#777'; ctx.fillRect(trackX, y + h - 14, trackWidth, 4);
      ctx.fillStyle = '#eee'; ctx.fillRect(trackX, y + h - 14, trackWidth * (Number.isFinite(media.duration) && media.duration > 0 ? media.currentTime / media.duration : 0), 4);
      ctx.fillText(media.currentTime.toFixed(1) + 's', trackX, y + h - row + 10);
    } else if (el.hasAttribute('controls')) {
      const scale = Math.min(1, Math.max(0.7, w / 260));
      const gradient = ctx.createLinearGradient(0, y + h * 0.58, 0, y + h);
      gradient.addColorStop(0, 'rgba(0,0,0,0)');
      gradient.addColorStop(0.38, 'rgba(0,0,0,0.28)');
      gradient.addColorStop(1, 'rgba(0,0,0,0.82)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y + h * 0.58, w, h * 0.42);

      // Chromium's unstarted player exposes play, timestamp, volume,
      // fullscreen, overflow and the scrubber even with preload="none".
      const rowY = y + h - 41 * scale;
      const playX = x + 20 * scale;
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.beginPath();
      ctx.moveTo(playX - 4 * scale, rowY - 8 * scale);
      ctx.lineTo(playX + 8 * scale, rowY);
      ctx.lineTo(playX - 4 * scale, rowY + 8 * scale);
      ctx.closePath();
      ctx.fill();

      ctx.font = `${12 * scale}px Arial, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fillText('0:00', x + 47 * scale, rowY);

      const speakerX = x + w * 0.52;
      ctx.beginPath();
      ctx.moveTo(speakerX - 8 * scale, rowY - 4 * scale);
      ctx.lineTo(speakerX - 3 * scale, rowY - 4 * scale);
      ctx.lineTo(speakerX + 3 * scale, rowY - 9 * scale);
      ctx.lineTo(speakerX + 3 * scale, rowY + 9 * scale);
      ctx.lineTo(speakerX - 3 * scale, rowY + 4 * scale);
      ctx.lineTo(speakerX - 8 * scale, rowY + 4 * scale);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.5 * scale;
      ctx.beginPath();
      ctx.arc(speakerX + 3 * scale, rowY, 7 * scale, -0.85, 0.85);
      ctx.stroke();

      const fullX = x + w - 49 * scale;
      ctx.lineWidth = 2 * scale;
      ctx.beginPath();
      ctx.moveTo(fullX - 6 * scale, rowY - 7 * scale); ctx.lineTo(fullX - 1 * scale, rowY - 7 * scale);
      ctx.moveTo(fullX - 6 * scale, rowY - 7 * scale); ctx.lineTo(fullX - 6 * scale, rowY - 2 * scale);
      ctx.moveTo(fullX + 6 * scale, rowY - 7 * scale); ctx.lineTo(fullX + 1 * scale, rowY - 7 * scale);
      ctx.moveTo(fullX + 6 * scale, rowY - 7 * scale); ctx.lineTo(fullX + 6 * scale, rowY - 2 * scale);
      ctx.moveTo(fullX - 6 * scale, rowY + 7 * scale); ctx.lineTo(fullX - 1 * scale, rowY + 7 * scale);
      ctx.moveTo(fullX - 6 * scale, rowY + 7 * scale); ctx.lineTo(fullX - 6 * scale, rowY + 2 * scale);
      ctx.moveTo(fullX + 6 * scale, rowY + 7 * scale); ctx.lineTo(fullX + 1 * scale, rowY + 7 * scale);
      ctx.moveTo(fullX + 6 * scale, rowY + 7 * scale); ctx.lineTo(fullX + 6 * scale, rowY + 2 * scale);
      ctx.stroke();

      const menuX = x + w - 20 * scale;
      for (const dy of [-5, 0, 5]) {
        ctx.beginPath();
        ctx.arc(menuX, rowY + dy * scale, 1.2 * scale, 0, Math.PI * 2);
        ctx.fill();
      }

      const trackX = x + 16 * scale;
      const trackY = y + h - 17 * scale;
      ctx.fillStyle = 'rgba(255,255,255,0.56)';
      ctx.fillRect(trackX, trackY, Math.max(0, w - 32 * scale), 3 * scale);
    }
    ctx.restore();
  }

  private paintScrollbarFor(box: Box, pctx: PaintCtx) {
    const ctx = pctx.ctx;
    const scroll = box.scroll!;
    const widthMode = box.style.get('scrollbar-width') || 'auto';
    if (widthMode === 'none') return;
    const customColors = splitWhitespaceTopLevel(box.style.get('scrollbar-color') || 'auto');
    const hasCustomColors = customColors.length === 2;
    const resolveScrollbarColor = (raw: string): Color | null =>
      raw.toLowerCase() === 'currentcolor' ? box.style.color : parseColor(raw, box.style.color);
    const thumbColor = hasCustomColors ? resolveScrollbarColor(customColors[0]) : null;
    const trackColor = hasCustomColors ? resolveScrollbarColor(customColors[1]) : null;
    // The normal track remains overlay and transparent. `thin` narrows the
    // painted thumb; a custom color also paints the track per CSS Scrollbars.
    const inset = widthMode === 'thin' ? 7 : 10;
    const thumbSize = widthMode === 'thin' ? 4 : 7;
    // vertical
    if (scroll.enabledY && scroll.contentH > box.contentH + 1) {
      const maxScroll = scroll.contentH - box.contentH;
      const scrollY = Math.min(Math.max(0, scroll.y), maxScroll);
      const trackTop = box.paddingBoxY + 2;
      const trackH = box.paddingBoxH - 4;
      const thumbH = Math.max(30, trackH * box.contentH / scroll.contentH);
      const thumbY = trackTop + (scrollY / maxScroll) * (trackH - thumbH);
      ctx.save();
      const trackX = box.x + box.width - inset - 1;
      if (trackColor) {
        ctx.fillStyle = colorToCss(trackColor);
        ctx.beginPath();
        roundRectPath(ctx, trackX, trackTop, thumbSize, trackH, thumbSize / 2);
        ctx.fill();
      }
      ctx.fillStyle = thumbColor ? colorToCss(thumbColor) : 'rgba(121, 121, 121, 0.4)';
      ctx.beginPath();
      roundRectPath(ctx, trackX, thumbY, thumbSize, thumbH, thumbSize / 2);
      ctx.fill();
      ctx.restore();
    }
    // horizontal
    if (scroll.enabledX && scroll.contentW > box.contentW + 1) {
      const maxScroll = scroll.contentW - box.contentW;
      const scrollX = Math.min(Math.max(0, scroll.x), maxScroll);
      const trackLeft = box.paddingBoxX + 2;
      const trackW = box.paddingBoxW - 4;
      const thumbW = Math.max(30, trackW * box.contentW / scroll.contentW);
      const thumbX = trackLeft + (scrollX / maxScroll) * (trackW - thumbW);
      ctx.save();
      const trackY = box.y + box.height - inset - 1;
      if (trackColor) {
        ctx.fillStyle = colorToCss(trackColor);
        ctx.beginPath();
        roundRectPath(ctx, trackLeft, trackY, trackW, thumbSize, thumbSize / 2);
        ctx.fill();
      }
      ctx.fillStyle = thumbColor ? colorToCss(thumbColor) : 'rgba(121, 121, 121, 0.4)';
      ctx.beginPath();
      roundRectPath(ctx, thumbX, trackY, thumbW, thumbSize, thumbSize / 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

interface PaintCtx {
  ctx: CanvasRenderingContext2D;
  engine: PaintEngine;
  opts: PaintOptions;
  scrollX: number;
  scrollY: number;
  nestedCullX?: number;
  nestedCullY?: number;
  transformedCull?: boolean;
  transformStack: Matrix2D[];
  filterFrames: Array<{ inherited: string; own: string; composed: string }>;
  filterIsolationRoot: Box | null;
  skipHtmlBodyBg: boolean;
  runCollector: PaintedRun[];
}

function objectFitRect(
  box: Box,
  naturalWidth: number,
  naturalHeight: number,
  opts: PaintOptions,
): { x: number; y: number; width: number; height: number } {
  const cw = Math.max(0, box.contentW), ch = Math.max(0, box.contentH);
  const fit = box.style.get('object-fit') || 'fill';
  let width = cw, height = ch;
  if (naturalWidth > 0 && naturalHeight > 0) {
    if (fit === 'none') {
      width = naturalWidth; height = naturalHeight;
    } else if (fit === 'cover' || fit === 'contain' || fit === 'scale-down') {
      const cover = Math.max(cw / naturalWidth, ch / naturalHeight);
      const contain = Math.min(cw / naturalWidth, ch / naturalHeight);
      const scale = fit === 'cover' ? cover : fit === 'scale-down' ? Math.min(1, contain) : contain;
      width = naturalWidth * scale;
      height = naturalHeight * scale;
    }
  }
  const freeX = cw - width, freeY = ch - height;
  const position = resolveCssPosition(box.style.get('object-position') || '50% 50%', freeX, freeY, {
    fontSize: box.style.fontSizePx,
    rootFontSize: box.style.rootFontSizeRef ?? 16,
    viewportW: opts.viewportWidth,
    viewportH: opts.viewportHeight,
    containerW: freeX,
    containerH: freeY,
    queryContainerW: box.style.queryContainerSizes?.width,
    queryContainerH: box.style.queryContainerSizes?.height,
    queryContainerI: box.style.queryContainerSizes?.inline,
    queryContainerB: box.style.queryContainerSizes?.block,
  }, true) ?? { x: freeX / 2, y: freeY / 2 };
  return {
    x: box.contentX + position.x,
    y: box.contentY + position.y,
    width, height,
  };
}

function parseLengthSafe(v: string, cs: ComputedStyle): number {
  try {
    const node = parseLengthValue(v);
    if (!node) return 0;
    const px = resolveLength(node, {
      fontSize: cs.fontSizePx, rootFontSize: cs.rootFontSizeRef ?? 16,
      viewportW: cs.viewportRef?.width ?? 1440, viewportH: cs.viewportRef?.height ?? 900, containerW: 0, containerH: 0,
      queryContainerW: cs.queryContainerSizes?.width,
      queryContainerH: cs.queryContainerSizes?.height,
      queryContainerI: cs.queryContainerSizes?.inline,
      queryContainerB: cs.queryContainerSizes?.block,
    }, 'x');
    return px ?? 0;
  } catch {
    return 0;
  }
}

function outlineWidthPixels(raw: string, cs: ComputedStyle): number {
  const value = raw.trim().toLowerCase();
  const width = value === 'thin' ? 1 : value === 'medium' ? 3 : value === 'thick' ? 5 : parseLengthSafe(value, cs);
  return Number.isFinite(width) ? Math.max(0, width) : 0;
}

function outlinePaintOutset(cs: ComputedStyle): number {
  const style = cs.get('outline-style') || 'none';
  if (style === 'none') return 0;
  const width = outlineWidthPixels(cs.get('outline-width') || 'medium', cs);
  const offset = parseLengthSafe(cs.get('outline-offset') || '0px', cs);
  return Math.max(0, offset + width / 2);
}

function normalizedCornerRadii(sourceRadii: Array<[number, number]>, w: number, h: number):
  [[number, number], [number, number], [number, number], [number, number]] {
  const radii = [0, 1, 2, 3].map(index => {
    const [rx = 0, ry = 0] = sourceRadii[index] ?? [0, 0];
    return Math.max(0, rx) && Math.max(0, ry)
      ? [Math.max(0, rx), Math.max(0, ry)] as [number, number]
      : [0, 0] as [number, number];
  }) as [[number, number], [number, number], [number, number], [number, number]];
  const factor = Math.min(1,
    w / Math.max(0.001, radii[0][0] + radii[1][0]),
    w / Math.max(0.001, radii[3][0] + radii[2][0]),
    h / Math.max(0.001, radii[0][1] + radii[3][1]),
    h / Math.max(0.001, radii[1][1] + radii[2][1]));
  if (factor < 1) {
    for (const radius of radii) { radius[0] *= factor; radius[1] *= factor; }
  }
  return radii;
}

function insetCornerRadii(sourceRadii: Array<[number, number]>, left: number, top: number, right: number, bottom: number):
  [[number, number], [number, number], [number, number], [number, number]] {
  return sourceRadii.slice(0, 4).map(([rx, ry], corner) => {
    const insetX = corner === 0 || corner === 3 ? left : right;
    const insetY = corner === 0 || corner === 1 ? top : bottom;
    return [Math.max(0, rx - insetX), Math.max(0, ry - insetY)] as [number, number];
  }) as [[number, number], [number, number], [number, number], [number, number]];
}

function offsetCornerRadii(sourceRadii: Array<[number, number]>, amount: number):
  [[number, number], [number, number], [number, number], [number, number]] {
  return sourceRadii.slice(0, 4).map(([rx, ry]) => [Math.max(0, rx + amount), Math.max(0, ry + amount)] as [number, number]) as
    [[number, number], [number, number], [number, number], [number, number]];
}

function roundedRectElliptical(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  sourceRadii: Array<[number, number]>) {
  const radii = normalizedCornerRadii(sourceRadii, w, h);
  const [tl, tr, br, bl] = radii;
  const k = 0.5522847498307936;
  ctx.moveTo(x + tl[0], y);
  ctx.lineTo(x + w - tr[0], y);
  if (tr[0] && tr[1]) ctx.bezierCurveTo(x + w - tr[0] + tr[0] * k, y, x + w, y + tr[1] - tr[1] * k, x + w, y + tr[1]);
  else ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - br[1]);
  if (br[0] && br[1]) ctx.bezierCurveTo(x + w, y + h - br[1] + br[1] * k, x + w - br[0] + br[0] * k, y + h, x + w - br[0], y + h);
  else ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + bl[0], y + h);
  if (bl[0] && bl[1]) ctx.bezierCurveTo(x + bl[0] - bl[0] * k, y + h, x, y + h - bl[1] + bl[1] * k, x, y + h - bl[1]);
  else ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + tl[1]);
  if (tl[0] && tl[1]) ctx.bezierCurveTo(x, y + tl[1] - tl[1] * k, x + tl[0] - tl[0] * k, y, x + tl[0], y);
  else ctx.lineTo(x, y);
  ctx.closePath();
}

void mixColors;
void measureText;
