// Layout Engine — cálculo de geometría: flujo normal de bloques, formato
// inline con líneas de texto, box model, colapso de márgenes, anchos/altos,
// posicionamiento (relative/absolute/fixed/sticky), overflow y scroll.
// Flexbox y Grid viven en módulos propios; tablas en table.ts.

import { Element, Document, Text, ELEMENT_NODE } from '../dom/nodes';
import { ComputedStyle } from '../css/cascade';
import { parseLengthValue, resolveLength, parseColor, Color, LengthNode, ResolveContext } from '../css/values';
import { Box, BorderEdge, InlineFragment } from './box';
import {
  measureText, fontMetrics, segmentText, applyTextTransform, FontStyle,
  WhiteSpaceMode, layoutLines, LayoutItemInput,
} from '../text/metrics';

export interface ViewportInfo { width: number; height: number }

export interface ContainingBlock {
  width: number;              // ancho del content-box del CB
  height: number | null;      // alto definido o null
  x: number;                  // origen absoluto del content-box
  y: number;
  box: Box | null;            // caja del CB (para buscar contenedores de scroll)
  isInitial: boolean;         // viewport
}

export const INTRINSIC_SENTINEL = 100000;

/** Ranuras de la memorización del modelo de caja. */
const SLOT_PADDING = 0;
const SLOT_MARGIN = 1;
const SLOT_BORDER = 2;
const SLOT_SIDES = 3;

interface BoxMemo {
  keys: number[];
  vals: any[];
  radii: { w: Array<number | undefined>; h: Array<number | undefined>; v: any[] };
}

let layoutVersionCounter = 1;

export interface FlowBlockItem { kind: 'block'; element: Element; style: ComputedStyle }
export interface FlowInlineItem { node: any; style: ComputedStyle; itemType: 'text' | 'element' | 'atomic' | 'break' }
export interface FlowAbsItem { element: Element; style: ComputedStyle; staticX: number; staticY: number }

export interface FlowItems {
  seq: Array<FlowBlockItem | { kind: 'inlinerun'; run: FlowInlineItem[] }>;
  inlineRun: FlowInlineItem[];
  blocks: Array<{ element: Element; style: ComputedStyle }>;
  absolute: FlowAbsItem[];
  hasBlocks: boolean;
}

export class LayoutEngine {
  viewport: ViewportInfo;
  rootFontSize = 16;
  layoutVersion = layoutVersionCounter++;
  private intrinsicCache = new Map<number, { version: number; width: number }>();
  private _intrinsicVp = '';
  /** flujo inline por elemento, válido SOLO dentro de una pasada layoutDocument */
  private flowItemsCache = new Map<Element, FlowItems>();
  /** Autocuración: resuelve el estilo de un elemento sin computed (lo inyecta
   * el RenderEngine; necesita el estilo del padre para la herencia). */
  resolveMissingStyle: ((el: Element) => void) | null = null;
  private minContentCache = new Map<number, { version: number; width: number }>();
  onWarning: ((msg: string) => void) | null = null;
  document: Document | null = null;
  /** elementos fixed con CB = viewport (colección raíz para pintar) */
  rootAbsoluteBoxes: Box[] = [];

  constructor(viewport: ViewportInfo) {
    this.viewport = { ...viewport };
  }

  private warn(msg: string) {
    this.onWarning?.(msg);
  }

  private resCtx(cs: ComputedStyle, containerW: number | undefined, containerH: number | undefined): ResolveContext {
    return {
      fontSize: cs.fontSizePx,
      rootFontSize: this.rootFontSize,
      viewportW: this.viewport.width,
      viewportH: this.viewport.height,
      containerW,
      containerH,
    };
  }

  // -----------------------------------------------------------------------
  // Entrada principal
  // -----------------------------------------------------------------------
  layoutDocument(doc: Document): { root: Box; documentHeight: number; documentWidth: number } {
    this.document = doc;
    this.layoutVersion = layoutVersionCounter++;
    // intrinsicCache NO se vacía en cada pasada: cada entrada lleva la versión
    // de estilo del elemento y se invalida sola cuando la cascada lo recalcula.
    // Vacíala solo si cambia el viewport (vw/vh cambian las medidas en %).
    const vpKey = `${this.viewport.width}x${this.viewport.height}`;
    if (vpKey !== this._intrinsicVp) {
      this._intrinsicVp = vpKey;
      this.intrinsicCache.clear();
      this.minContentCache.clear();
    }
    this.flowItemsCache.clear();
    this.absOwners = [];
    this.rootAbsoluteBoxes = [];
    // con la recascada acotada, los elementos NO recalculados conservan
    // _absChildren de la pasada anterior: limpiar aquí evita duplicados
    const htmlEl = doc.documentElement!;
    const htmlStyle = htmlEl._computedStyle!;
    const cb: ContainingBlock = {
      width: this.viewport.width, height: this.viewport.height,
      x: 0, y: 0, box: null, isInitial: true,
    };
    const root = this.layoutElement(htmlEl, htmlStyle, cb, 0, 0);
    (htmlEl as any)._primaryBox = root;
    // Procesar absolutos registrados durante el flujo
    this.processPendingAbsolutes(root);
    const docHeight = Math.max(
      root.y + root.height + root.marginBottom,
      root.children.reduce((m, c) => Math.max(m, c.y + c.marginBoxH), 0),
      this.viewport.height,
    );
    const docWidth = Math.max(root.marginBoxW, this.viewport.width);
    return { root, documentHeight: docHeight, documentWidth: docWidth };
  }

  // -----------------------------------------------------------------------
  // Resolución de longitudes y box model
  // -----------------------------------------------------------------------
  resolveLen(cs: ComputedStyle, raw: string, containerW: number | undefined, containerH: number | undefined, axis: 'x' | 'y' = 'x'): number | null {
    if (raw === 'auto' || raw === 'none' || raw === '' || raw === 'normal') return null;
    const node = parseLengthValue(raw);
    if (!node) return null;
    if (node.type === 'keyword') return null;
    // ruta rápida: px no necesita contexto (la mayoría absoluta de llamadas)
    if (node.type === 'length' && node.unit === 'px') return node.num;
    const ctx = this.resCtx(cs, containerW, containerH);
    return resolveLength(node, ctx, axis);
  }

  /**
   * Memorización del modelo de caja por estilo computado. Margen, padding,
   * borde y radios solo dependen del ComputedStyle y del contenedor; el layout
   * los pide varias veces por elemento (bloque, flex, grid, pintado).
   *
   * Se usan RANURAS NUMÉRICAS en vez de claves de texto: construir
   * `'margin|' + width` y buscar en un Map para cada caja era una parte
   * medible de la pasada de layout.
   */
  private boxMemoCache = new WeakMap<ComputedStyle, BoxMemo>();

  private memo<T>(cs: ComputedStyle, slot: number, key: number, make: () => T): T {
    const m = this.memoOf(cs);
    if (m.keys[slot] === key) return m.vals[slot] as T;
    const value = make();
    m.keys[slot] = key;
    m.vals[slot] = value;
    return value;
  }

  private memoOf(cs: ComputedStyle): BoxMemo {
    let m = this.boxMemoCache.get(cs);
    if (!m) {
      m = { keys: [], vals: [], radii: { w: [], h: [], v: [] } };
      this.boxMemoCache.set(cs, m);
    }
    return m;
  }

  resolveSideLengths(cs: ComputedStyle, propPrefix: string, containerW: number | undefined): number[] {
    const slot = propPrefix === 'padding' ? SLOT_PADDING : SLOT_SIDES;
    return this.memo(cs, slot, containerW ?? -1, () => {
      const sides = ['top', 'right', 'bottom', 'left'];
      return sides.map(side => {
        const raw = cs.get(propPrefix + '-' + side);
        if (raw === 'auto') return 0;
        const v = this.resolveLen(cs, raw, containerW, undefined, 'x');
        return v ?? 0;
      });
    });
  }

  readMargins(cs: ComputedStyle, containerW: number | undefined) {
    return this.memo(cs, SLOT_MARGIN, containerW ?? -1, () => {
      const raws = ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'].map(p => cs.get(p));
      const values = raws.map(r => {
        if (r === 'auto') return 0;
        return this.resolveLen(cs, r, containerW, undefined, 'x') ?? 0;
      });
      return {
        top: values[0], right: values[1], bottom: values[2], left: values[3],
        topAuto: raws[0] === 'auto', rightAuto: raws[1] === 'auto',
        bottomAuto: raws[2] === 'auto', leftAuto: raws[3] === 'auto',
      };
    });
  }

  readBorders(cs: ComputedStyle, containerW: number | undefined): [BorderEdge, BorderEdge, BorderEdge, BorderEdge] {
    return this.memo(cs, SLOT_BORDER, containerW ?? -1, () => {
      const sides = ['top', 'right', 'bottom', 'left'];
      return sides.map(side => {
        const styleV = cs.get('border-' + side + '-style');
        let width = this.resolveLen(cs, cs.get('border-' + side + '-width'), containerW, undefined, 'x') ?? 0;
        if (styleV === 'none' || styleV === 'hidden') width = 0;
        const colorV = cs.get('border-' + side + '-color');
        const color = parseColor(colorV) ?? { r: 0, g: 0, b: 0, a: 1 };
        if ((color as any).kind === 'currentColor') {
          const c = cs.color;
          color.r = c.r; color.g = c.g; color.b = c.b; color.a = c.a;
        }
        return { width, style: styleV, color };
      }) as [BorderEdge, BorderEdge, BorderEdge, BorderEdge];
    });
  }

  /**
   * Radios: dependen de dos dimensiones, así que se guardan en un anillo con
   * comparación exacta (sin hashes que puedan colisionar y dar radios falsos).
   * El layout alterna entre (undefined, undefined) y el tamaño real del box.
   */
  readRadii(cs: ComputedStyle, boxW: number | undefined, boxH: number | undefined) {
    const m = this.memoOf(cs);
    const r = m.radii;
    for (let i = 0; i < r.w.length; i++) {
      if (r.w[i] === boxW && r.h[i] === boxH) return r.v[i] as Array<[number, number]>;
    }
    const w = Math.round(boxW ?? -1);
    const h = Math.round(boxH ?? -1);
    const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
    const value = corners.map(corner => {
      const raw = cs.get('border-' + corner + '-radius');
      if (raw === '0px' || raw === '0' || raw === '') return [0, 0] as [number, number];
      const rx = this.resolveLen(cs, raw, boxW, undefined, 'x') ?? 0;
      const ry = this.resolveLen(cs, raw, boxH, undefined, 'y') ?? rx;
      return [rx, ry] as [number, number];
    });
    if (r.w.length >= 4) { r.w.shift(); r.h.shift(); r.v.shift(); }
    r.w.push(boxW); r.h.push(boxH); r.v.push(value);
    void w; void h;
    return value;
  }

  applyRadiiTo(box: Box) {
    if (!box.style) return;
    box.borderRadius = this.readRadii(box.style, box.width, box.height);
  }

  /** Los hijos inline de un contenedor flex/grid se blockifican
   * (CSS Flexbox §4 / CSS Grid §6). */
  private blockifyCache = new WeakMap<ComputedStyle, ComputedStyle>();

  blockifyStyle(st: ComputedStyle, el: Element): ComputedStyle {
    if (st.display !== 'inline') return st;
    // Se invoca en cada pasada de flex/grid para cada hijo inline. El estilo
    // derivado solo cambia cuando cambia el original, así que se cachea por
    // instancia de ComputedStyle (que la cascada recrea al recalcular).
    const hit = this.blockifyCache.get(st);
    if (hit) return hit;
    const longhands = new Map(st.longhands);
    longhands.set('display', 'block');
    const cs = new ComputedStyle(el, longhands, st.customProps);
    cs.parentFontSize = st.parentFontSize;
    cs.viewportRef = st.viewportRef;
    cs.rootFontSizeRef = st.rootFontSizeRef;
    cs._blockified = true;
    this.blockifyCache.set(st, cs);
    return cs;
  }

  // -----------------------------------------------------------------------
  // Layout de un elemento
  // -----------------------------------------------------------------------
  layoutElement(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const display = cs.display;
    if (display === 'none') {
      const b = new Box(el, cs);
      b.width = 0; b.height = 0;
      return b;
    }
    if (el.tagName === 'svg' || el.namespace === 'svg') {
      return this._svgImpl(el, cs, cb, absX, absY);
    }
    switch (display) {
      case 'inline':
        return this.layoutInlineElement(el, cs, cb, absX, absY);
      case 'inline-block':
      case 'inline-flex':
      case 'inline-grid':
        return this.layoutAtomic(el, cs, cb, absX, absY, display);
      case 'flex':
      case 'inline-flex':
        return this.layoutFlex(el, cs, cb, absX, absY, display);
      case 'grid':
        return this.layoutGridBox(el, cs, cb, absX, absY);
      case 'table':
        return this.layoutTable(el, cs, cb, absX, absY);
      case 'list-item':
        return this.layoutListItem(el, cs, cb, absX, absY);
      default:
        return this.layoutBlock(el, cs, cb, absX, absY);
    }
  }

  // -----------------------------------------------------------------------
  // Bloque
  // -----------------------------------------------------------------------
  layoutBlock(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, opts?: { knownWidth?: number }): Box {
    const box = new Box(el, cs);
    box.x = absX;
    box.y = absY;
    box.display = cs.display;
    box.positioned = cs.position;
    const containerW = cb.width;

    const margins = this.readMargins(cs, containerW);
    box.marginTop = margins.top; box.marginRight = margins.right;
    box.marginBottom = margins.bottom; box.marginLeft = margins.left;
    box.marginTopAuto = margins.topAuto; box.marginLeftAuto = margins.leftAuto;
    box.marginBottomAuto = margins.bottomAuto; box.marginRightAuto = margins.rightAuto;
    const paddings = this.resolveSideLengths(cs, 'padding', containerW);
    box.paddingTop = paddings[0]; box.paddingRight = paddings[1];
    box.paddingBottom = paddings[2]; box.paddingLeft = paddings[3];
    box.borders = this.readBorders(cs, containerW);
    box.borderRadius = this.readRadii(cs, undefined, undefined);

    const borderW = box.borders[3].width + box.borders[1].width;
    const borderH = box.borders[0].width + box.borders[2].width;
    const padW = box.paddingLeft + box.paddingRight;
    const padH = box.paddingTop + box.paddingBottom;

    // Ancho
    let width: number;
    if (opts?.knownWidth !== undefined) {
      width = opts.knownWidth;
    } else {
      const widthRaw = cs.get('width');
      const explicitWidth = this.resolveLen(cs, widthRaw, containerW, undefined, 'x');
      const minWidth = this.resolveLen(cs, cs.get('min-width'), containerW, undefined, 'x');
      const maxWidth = this.resolveLen(cs, cs.get('max-width'), containerW, undefined, 'x');
      if (explicitWidth !== null) {
        width = cs.boxSizing === 'border-box' ? Math.max(0, explicitWidth - borderW - padW) : explicitWidth;
      } else {
        if (this.isShrinkToFit(el, cs)) {
          const avail = Math.max(0, containerW - padW - borderW);
          const intrinsic = this.measureIntrinsicWidth(el);
          width = Math.min(intrinsic, avail);
        } else {
          width = Math.max(0, containerW - padW - borderW);
        }
      }
      const applyMM = (v: number): number => {
        if (minWidth !== null) {
          const mv = cs.boxSizing === 'border-box' ? Math.max(0, minWidth - borderW - padW) : minWidth;
          if (v < mv) v = mv;
        }
        if (maxWidth !== null) {
          const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxWidth - borderW - padW) : maxWidth;
          if (v > mv) v = mv;
        }
        return v;
      };
      width = applyMM(width);
    }

    box.contentW = width;
    box.width = width + padW + borderW;
    this.applyRadiiTo(box);

    // Centro con márgenes auto
    if (!opts?.knownWidth) {
      const outer = box.width + margins.left + margins.right;
      if (margins.leftAuto && margins.rightAuto && outer < containerW) {
        const extra = containerW - outer;
        box.marginLeft = extra / 2;
        box.marginRight = extra / 2;
        box.marginLeftAuto = false;
        box.marginRightAuto = false;
      }
    }

    // Contenido
    const contentX = absX + box.marginLeft + box.paddingLeft + box.borders[3].width;
    const contentY = absY + box.marginTop + box.paddingTop + box.borders[0].width;
    const innerW = width;

    const heightRaw = cs.get('height');
    const explicitH = this.resolveLen(cs, heightRaw, undefined, cb.height ?? undefined, 'y');
    const minHeight = this.resolveLen(cs, cs.get('min-height'), undefined, cb.height ?? undefined, 'y');
    const maxHeight = this.resolveLen(cs, cs.get('max-height'), undefined, cb.height ?? undefined, 'y');
    const height0 = explicitH !== null
      ? (cs.boxSizing === 'border-box' ? Math.max(0, explicitH - padH - borderH) : explicitH)
      : null;

    const flow = this.flowItemsOf(el);
    // Registrar hijos absolutos para la segunda fase
    if (flow.absolute.length > 0) {
      // Sella la versión de layout: la limpieza de la pasada siguiente solo
      // toca los elementos que realmente registraron absolutos (antes se
      // recorría el documento completo para limpiarlos).
      (el as any)._absChildren = flow.absolute;
      (el as any)._absLayoutVersion = this.layoutVersion;
      this.absOwners.push(el);
    }

    let contentH: number;
    // altura definida PROPIA (para porcentajes de los hijos): solo si height explícita
    const ownDefiniteHeight = explicitH !== null ? height0 : null;
    void height0;
    if (flow.seq.some(s => s.kind === 'block')) {
      contentH = this.layoutBlockChildrenFull(box, el, flow, {
        x: contentX, y: contentY, width: innerW, cbHeight: ownDefiniteHeight, cb,
      });
    } else if (flow.inlineRun.length > 0 || flow.seq.some(s => s.kind === 'inlinerun' && s.run.length > 0)) {
      contentH = this.layoutInlineRun(box, el, cs, flow.inlineRun, {
        x: contentX, y: contentY, width: innerW, cbHeight: ownDefiniteHeight, cb,
      });
    } else {
      contentH = 0;
    }
    // controles de formulario sin altura explícita: una línea de texto
    if (explicitH === null && (el.tagName === 'input' || el.tagName === 'select')) {
      const fm = fontMetrics(this.fontStyleOf(cs));
      contentH = Math.max(contentH, fm.lineHeight);
    }

    let height: number;
    if (explicitH !== null) {
      height = cs.boxSizing === 'border-box' ? Math.max(0, explicitH - padH - borderH) : explicitH;
    } else if (el.tagName === 'img' && width > 0) {
      const natural = (el as any)._loadedImage as HTMLImageElement | null;
      const naturalW = natural?.naturalWidth ?? 0;
      const naturalH = natural?.naturalHeight ?? 0;
      const svgDoc = (el as any)._svgDocument as any;
      let ratio: number | null = null;
      if (naturalW > 0 && naturalH > 0) ratio = naturalH / naturalW;
      else if (svgDoc) {
        const vb = (svgDoc.getAttribute?.('viewBox') ?? '').split(/[\s,]+/).map(parseFloat);
        if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) ratio = vb[3] / vb[2];
      }
      height = ratio !== null ? width * ratio : 0;
    } else {
      height = contentH;
    }
    if (minHeight !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, minHeight - padH - borderH) : minHeight;
      if (height < mv) height = mv;
    }
    if (maxHeight !== null) {
      const mv = cs.boxSizing === 'border-box' ? Math.max(0, maxHeight - padH - borderH) : maxHeight;
      if (height > mv) height = mv;
    }
    box.contentH = height;
    box.height = height + padH + borderH;
    // radios en % ya pueden resolverse contra el tamaño final
    this.applyRadiiTo(box);

    // Overflow / scroll
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const extentW = this.measureOverflowExtent(box, 'x');
      const extentH = this.measureOverflowExtent(box, 'y');
      const hasVScroll = extentH > height + 1 && (cs.overflowY === 'auto' || cs.overflowY === 'scroll');
      const hasHScroll = extentW > width + 1 && (cs.overflowX === 'auto' || cs.overflowX === 'scroll');
      box.scroll = {
        x: (el as any)._scrollX ?? 0,
        y: (el as any)._scrollY ?? 0,
        contentW: extentW,
        contentH: extentH,
        enabledX: cs.overflowX === 'scroll' || hasHScroll,
        enabledY: cs.overflowY === 'scroll' || hasVScroll,
      };
    }

    this.applyRelativeOffset(box, cs);
    if (cs.position === 'sticky') {
      const top = this.resolveLen(cs, cs.get('top'), undefined, this.viewport.height, 'y');
      const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, this.viewport.height, 'y');
      box.sticky = {
        flowX: box.x, flowY: box.y,
        top: top ?? undefined, bottom: bottom ?? undefined,
        appliedY: 0, appliedX: 0,
        parentBox: cb.box ?? undefined,
      };
    }

    return box;
  }

  isShrinkToFit(el: Element, cs: ComputedStyle): boolean {
    const tag = el.tagName;
    if (tag === 'button' || tag === 'select' || tag === 'svg') return true;
    if (tag === 'input') {
      const t = el.type;
      return t === 'button' || t === 'submit' || t === 'reset';
    }
    if (tag === 'img' || tag === 'canvas' || tag === 'video' || tag === 'textarea') return true;
    return false;
  }

  private applyRelativeOffset(box: Box, cs: ComputedStyle) {
    if (cs.position !== 'relative') return;
    const top = this.resolveLen(cs, cs.get('top'), undefined, this.viewport.height, 'y');
    const left = this.resolveLen(cs, cs.get('left'), undefined, this.viewport.width, 'x');
    const right = this.resolveLen(cs, cs.get('right'), undefined, this.viewport.width, 'x');
    const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, this.viewport.height, 'y');
    let dx = 0, dy = 0;
    if (left !== null) dx = left;
    else if (right !== null) dx = -right;
    if (top !== null) dy = top;
    else if (bottom !== null) dy = -bottom;
    if (dx !== 0 || dy !== 0) this.shiftBox(box, dx, dy);
  }

  shiftBox(box: Box, dx: number, dy: number) {
    box.x += dx;
    box.y += dy;
    for (const f of box.fragments) { f.x += dx; f.y += dy; }
    for (const li of box.lineInfos) { li.x += dx; li.y += dy; li.baseline += dy; }
    for (const line of box.lines) {
      for (const item of line.items) {
        item.x += dx; item.y += dy;
        if (item.fragment) { item.fragment.x += dx; item.fragment.y += dy; }
        if (item.box) { item.box.x += dx; item.box.y += dy; }
      }
    }
    if (box.listMarker) { box.listMarker.x += dx; box.listMarker.y += dy; }
    if (box.sticky) { box.sticky.flowX += dx; box.sticky.flowY += dy; }
    for (const child of box.children) this.shiftBox(child, dx, dy);
  }

  // -----------------------------------------------------------------------
  // Clasificación de hijos de flujo
  // -----------------------------------------------------------------------
  isInlineLevel(display: string): boolean {
    return display === 'inline' || this.isAtomic(display);
  }
  isAtomic(display: string): boolean {
    return display === 'inline-block' || display === 'inline-flex' || display === 'inline-grid';
  }
  isReplaced(el: Element): boolean {
    return ['img', 'canvas', 'video', 'svg', 'button', 'select', 'textarea', 'input'].includes(el.tagName);
  }

  flowItemsOf(el: Element): FlowItems {
    // caché por pasada de layout: el DOM no cambia durante un layoutDocument;
    // los elementos inline anidados se re-preguntan varias veces (probes de
    // intrínsecos + buildItems) y este walk es la parte dominante del walk.
    const cached = this.flowItemsCache.get(el);
    if (cached) return cached;
    const items: FlowItems = {
      seq: [], inlineRun: [], blocks: [], absolute: [], hasBlocks: false,
    };
    const pseudoBefore = (el as any)._pseudoBefore as Element | undefined;
    const pseudoAfter = (el as any)._pseudoAfter as Element | undefined;

    type StreamEntry = { el?: Element; textNode?: Text; pseudo?: string };
    const stream: StreamEntry[] = [];
    if (pseudoBefore) stream.push({ el: pseudoBefore, pseudo: 'before' });
    for (const child of el.childNodes) {
      if (child.nodeType === ELEMENT_NODE) {
        const childEl = child as Element;
        // AUTOCURACIÓN: si la recascada acotada no alcanzó a este elemento
        // (carrera invalidación/frame), resolver su estilo aquí en vez de
        // saltarlo (que colapsaría el layout del documento)
        if (!childEl._computedStyle && this.resolveMissingStyle) {
          this.resolveMissingStyle(childEl);
        }
        stream.push({ el: childEl });
      }
      else if (child.nodeType === 3) stream.push({ textNode: child as Text });
    }
    if (pseudoAfter) stream.push({ el: pseudoAfter, pseudo: 'after' });

    let inlineBuffer: FlowInlineItem[] = [];
    let cursorX = 0;
    let cursorY = 0;

    const flushInline = () => {
      if (inlineBuffer.length > 0) {
        items.seq.push({ kind: 'inlinerun', run: inlineBuffer });
        items.inlineRun = items.inlineRun.concat(inlineBuffer);
        inlineBuffer = [];
        cursorY += 20; // estimación de una línea para static pos
      }
    };

    for (const entry of stream) {
      const childEl = entry.el;
      if (childEl) {
        const style = childEl._computedStyle as ComputedStyle | undefined;
        if (!style) continue;
        if (style.display === 'none') continue;
        if (style.position === 'absolute' || style.position === 'fixed') {
          flushInline();
          items.absolute.push({ element: childEl, style, staticX: cursorX, staticY: cursorY });
          continue;
        }
        if (this.isInlineLevel(style.display)) {
          const itemType: FlowInlineItem['itemType'] =
            childEl.tagName === 'br' ? 'break' :
            (this.isAtomic(style.display) || this.isReplaced(childEl)) ? 'atomic' : 'element';
          inlineBuffer.push({ node: childEl, style, itemType });
          cursorX += this.estimateInlineAdvance(childEl, style);
          continue;
        }
        flushInline();
        items.hasBlocks = true;
        items.blocks.push({ element: childEl, style });
        items.seq.push({ kind: 'block', element: childEl, style });
        continue;
      }
      // Texto
      const textNode = entry.textNode!;
      const text = textNode.data;
      const parentStyle = el._computedStyle as ComputedStyle;
      if (text.trim() === '') {
        if (inlineBuffer.length > 0) {
          inlineBuffer.push({ node: textNode, style: parentStyle, itemType: 'text' });
        }
        continue;
      }
      inlineBuffer.push({ node: textNode, style: parentStyle, itemType: 'text' });
      cursorX += measureText(applyTextTransform(text, parentStyle.textTransform), this.fontStyleOf(parentStyle));
    }
    flushInline();
    this.flowItemsCache.set(el, items);
    return items;
  }

  private estimateInlineAdvance(el: Element, style: ComputedStyle): number {
    if (this.isAtomic(style.display) || this.isReplaced(el)) {
      return this.measureIntrinsicWidth(el);
    }
    return 0;
  }

  // -----------------------------------------------------------------------
  // Flujo de bloques con colapso de márgenes y contenido mixto
  // -----------------------------------------------------------------------
  private layoutBlockChildrenFull(box: Box, el: Element, flow: FlowItems, geom: {
    x: number; y: number; width: number; cbHeight: number | null; cb: ContainingBlock;
  }): number {
    const parentCs = el._computedStyle as ComputedStyle;
    const pt = this.resolveLen(parentCs, parentCs.get('padding-top'), geom.width, undefined, 'x') ?? 0;
    const bt = box.borders[0].width;
    const ov = parentCs.overflowY;
    const establishesBarrier = pt > 0 || bt > 0 || ov !== 'visible' ||
      box.display.includes('flex') || box.display.includes('grid') || box.display === 'table-cell' ||
      box.display === 'inline-block' || box.isAtomicInline;

    let cursorY = geom.y;
    // ¿El margen del primer hijo colapsa fuera del padre?
    let firstChildMarginEscapes = !establishesBarrier;

    // margen-top del padre ya aplicado fuera; si escapa, el cursor no lo incluye
    void firstChildMarginEscapes;

    for (const seqItem of flow.seq) {
      if (seqItem.kind === 'block') {
        const child = seqItem;
        const cs = child.style;
        const mtRaw = cs.get('margin-top');
        const marginTop = mtRaw === 'auto' ? 0 : (this.resolveLen(cs, mtRaw, geom.width, undefined, 'x') ?? 0);
        const mbRaw = cs.get('margin-bottom');
        const marginBottom = mbRaw === 'auto' ? 0 : (this.resolveLen(cs, mbRaw, geom.width, undefined, 'x') ?? 0);
        const childIsAtomicLike = cs.display === 'inline-block' || cs.display.includes('flex') ||
          cs.display.includes('grid') || cs.display === 'table' || this.hasBorderOrPaddingTop(cs);

        let childY: number;
        if (cursorY === geom.y) {
          // primer hijo
          if (establishesBarrier || childIsAtomicLike) {
            childY = cursorY + marginTop;
          } else {
            // el margen escapa: el cursor ya está donde empieza el contenido
            // (el margen del padre se aplicó fuera); el margen del hijo también
            // escapa → no se aplica localmente. NOTA: el margen escapado del
            // primer hijo debería desplazar al padre entero; aprox: no aplicar.
            childY = cursorY;
          }
        } else {
          // margen previo pendiente (colapso entre hermanos)
          const prev = (box as any)._pendingMarginBottom ?? 0;
          childY = cursorY + collapseMargins(prev, marginTop);
        }

        const childBox = this.layoutElement(child.element, cs, {
          width: geom.width, height: geom.cbHeight,
          x: geom.x, y: childY, box: box, isInitial: false,
        }, geom.x, childY);
        // <center>: -webkit-center también centra las CAJAS bloque hijas
        if (parentCs.get('text-align') === '-aurora-center' && childBox.marginBoxW < geom.width - 1) {
          const dx = (geom.width - childBox.marginBoxW) / 2;
          if (dx > 0) this.shiftBox(childBox, dx, 0);
        }
        (child.element as any)._primaryBox = childBox;
        box.children.push(childBox);
        // childY ya incluye el margen superior (colapsado con el anterior),
        // así que el cursor avanza solo el border-box; el margen inferior queda
        // pendiente para colapsar con el próximo hermano.
        cursorY = childY + childBox.height;
        (box as any)._pendingMarginBottom = marginBottom;
      } else {
        // run inline como bloque anónimo
        const run = seqItem.run;
        if (run.length === 0) continue;
        const anonBox = new Box(el, el._computedStyle as ComputedStyle);
        anonBox.isAnonymous = true;
        anonBox.x = geom.x;
        anonBox.y = cursorY;
        anonBox.display = 'block';
        const runH = this.layoutInlineRun(anonBox, el, el._computedStyle as ComputedStyle, run, {
          x: geom.x, y: cursorY, width: geom.width, cbHeight: geom.cbHeight, cb: geom.cb,
        });
        anonBox.contentW = geom.width;
        anonBox.contentH = runH;
        anonBox.width = geom.width;
        anonBox.height = runH;
        cursorY += runH;
        (box as any)._pendingMarginBottom = 0;
        box.children.push(anonBox);
      }
    }

    // margen inferior escapado
    const pendingBottom = (box as any)._pendingMarginBottom ?? 0;
    const barrierBottom = (this.resolveLen(parentCs, parentCs.get('padding-bottom'), geom.width, undefined, 'x') ?? 0) > 0 ||
      box.borders[2].width > 0 || establishesBarrier;
    let contentEnd = cursorY;
    if (!barrierBottom && pendingBottom > 0 && box.height === 0) {
      // solo si el padre tiene auto height; se aproxima: incluir
      contentEnd += 0; // el escape del margen inferior se maneja en el padre (aprox)
    }
    void contentEnd;
    return cursorY - geom.y;
  }

  private hasBorderOrPaddingTop(cs: ComputedStyle): boolean {
    const pt = this.resolveLen(cs, cs.get('padding-top'), undefined, undefined, 'x') ?? 0;
    const bt = this.resolveLen(cs, cs.get('border-top-width'), undefined, undefined, 'x') ?? 0;
    return pt > 0 || bt > 0;
  }

  // -----------------------------------------------------------------------
  // Contenido inline
  // -----------------------------------------------------------------------
  layoutInlineRun(box: Box, containerEl: Element, cs: ComputedStyle, run: FlowInlineItem[], geom: {
    x: number; y: number; width: number; cbHeight: number | null; cb: ContainingBlock;
  }): number {
    const lineItems: LayoutItemInput[] = [];

    // shift acumulado de baseline (sup/sub anidados): el texto de un inline
    // con vertical-align super/sub se dibuja desplazado sobre la línea
    const buildItems = (nodes: FlowInlineItem[], inheritedDecoration: string, inheritedEl: Element, shift = 0) => {
      for (const item of nodes) {
        if (item.itemType === 'break') {
          lineItems.push({ kind: 'break' });
          continue;
        }
        if (item.itemType === 'text') {
          const node = item.node as Text;
          const fontStyle = this.fontStyleOf(item.style);
          const ws = this.whiteSpaceMode(item.style);
          let text = node.data;
          if (ws === 'normal' || ws === 'nowrap') text = text.replace(/[ \t\n\r\f]+/g, ' ');
          const transformed = applyTextTransform(text, item.style.textTransform);
          const words = segmentText(transformed, fontStyle, ws);
          for (const w of words) {
            lineItems.push({
              kind: 'text', word: w, style: fontStyle,
              baselineShift: shift,
              decoration: newDeco(inheritedDecoration, item.style.textDecorationLine),
              element: inheritedEl,
            } as any);
          }
          continue;
        }
        if (item.itemType === 'atomic') {
          const childEl = item.node as Element;
          const childStyle = item.style;
          const childBox = this.layoutAtomic(childEl, childStyle, {
            width: geom.width, height: geom.cbHeight, x: geom.x, y: geom.y, box: null, isInitial: false,
          }, geom.x, geom.y, childStyle.display);
          (childEl as any)._primaryBox = childBox;
          const va = childStyle.get('vertical-align');
          let baselineOffset = childBox.marginBoxH;
          if (childEl.tagName === 'img' || childEl.tagName === 'svg' || childEl.tagName === 'canvas' || childEl.tagName === 'input') {
            baselineOffset = childBox.marginBoxH;
          } else {
            // inline-block: baseline de la última línea propia si existe
            const lastLine = childBox.lineInfos[childBox.lineInfos.length - 1];
            if (lastLine) {
              baselineOffset = lastLine.baseline - childBox.y;
            }
          }
          lineItems.push({
            kind: 'atomic',
            element: childEl,
            width: childBox.marginBoxW,
            height: childBox.marginBoxH,
            baseline: baselineOffset,
            verticalAlign: va === 'baseline' ? undefined : va,
            _box: childBox,
          } as any);
          continue;
        }
        // elemento inline
        const childEl = item.node as Element;
        const childStyle = item.style;
        const deco = newDeco(inheritedDecoration, childStyle.textDecorationLine);
        // ::before del inline
        const pb = (childEl as any)._pseudoBefore as Element | undefined;
        if (pb && pb._computedStyle) {
          this.pushPseudoText(pb, pb._computedStyle as ComputedStyle, childEl, lineItems);
        }
        const inner = this.flowItemsOf(childEl);
        const innerRun: FlowInlineItem[] = [];
        for (const s of inner.seq) {
          if (s.kind === 'block') {
            // bloque dentro de inline: tratar como atomic (aprox)
            innerRun.push({ node: s.element, style: s.style, itemType: 'atomic' });
          } else {
            innerRun.push(...s.run);
          }
        }
        // vertical-align super/sub del inline desplaza TODO su texto
        const va = childStyle.get('vertical-align');
        const childShift = va === 'super' ? childStyle.fontSizePx * 0.38
          : va === 'sub' ? -childStyle.fontSizePx * 0.22
          : 0;
        buildItems(innerRun, deco, childEl, shift + childShift);
        const pa = (childEl as any)._pseudoAfter as Element | undefined;
        if (pa && pa._computedStyle) {
          this.pushPseudoText(pa, pa._computedStyle as ComputedStyle, childEl, lineItems);
        }
        void childStyle;
      }
    };

    const newDeco = (inherited: string, own: string): string => {
      const parts = new Set<string>();
      for (const p of (inherited + ' ' + own).split(/\s+/)) {
        if (p && p !== 'none') parts.add(p);
      }
      return [...parts].join(' ') || 'none';
    };

    buildItems(run, '', containerEl);

    // -aurora-center (elemento <center>, Chrome: -webkit-center): centra texto
    // Y TAMBIÉN cajas bloque hijas (el bloque lo implementa layoutBlockChildrenFull)
    const align = cs.textAlign === '-aurora-center' ? 'center' : cs.textAlign;
    const indent = this.resolveLen(cs, cs.get('text-indent'), geom.width, undefined, 'x') ?? 0;

    const lineHeightPx = (item: LayoutItemInput): number => {
      if (item.kind === 'text') {
        const fontStyle = (item as any).style as FontStyle;
        const fm = fontMetrics(fontStyle);
        const lh = cs.lineHeight;
        return lh ?? fm.lineHeight;
      }
      return 0;
    };

    const lines = layoutLines(lineItems as any, {
      maxWidth: geom.width,
      textAlign: align === 'justify' ? 'left' : align,
      lineHeightPx,
    });

    let y = geom.y;
    let firstLine = true;
    box.lines = [];
    box.fragments = [];
    box.lineInfos = [];
    box.children = [];

    for (const line of lines) {
      const lineXOffset = firstLine ? indent : 0;
      const lineBox: Box['lines'][0] = {
        items: [],
        height: line.height,
        baseline: line.baseline,
        x: geom.x + lineXOffset,
      };
      for (const item of line.items) {
        if (item.kind === 'text') {
          const deco = (item as any).decoration ?? 'none';
          const itemEl = (item as any).element ?? box.element;
          const frag: InlineFragment = {
            kind: 'text',
            text: item.word!.text,
            x: geom.x + lineXOffset + item.x,
            y: y + item.ascent,
            width: item.word!.width,
            font: (item.style as FontStyle).family,
            letterSpacing: (item.style as FontStyle).letterSpacing,
            color: { r: 0, g: 0, b: 0, a: 1 },
            decoration: deco,
            element: itemEl,
            lineIndex: box.lines.length,
          };
          lineBox.items.push({
            kind: 'text', x: geom.x + lineXOffset + item.x, y: y,
            width: item.word!.width, height: item.ascent + item.descent,
            ascent: item.ascent, descent: item.descent, fragment: frag,
          });
          box.fragments.push(frag);
        } else if (item.kind === 'atomic') {
          const childBox = (item as any)._box as Box | undefined;
          if (childBox) {
            const targetX = geom.x + lineXOffset + item.x;
            let targetY: number;
            const va = (item as any).verticalAlign ?? 'baseline';
            const atomicH = (item as any).height as number;
            const atomicBaseline = (item as any).baseline as number;
            switch (va) {
              case 'middle': {
                // centrar respecto al centro de la línea
                targetY = y + (line.height - atomicH) / 2;
                break;
              }
              case 'top': {
                targetY = y;
                break;
              }
              case 'bottom': {
                targetY = y + line.height - atomicH;
                break;
              }
              case 'sub': {
                targetY = y + item.ascent - atomicBaseline + 4;
                break;
              }
              case 'super': {
                targetY = y + item.ascent - atomicBaseline - 4;
                break;
              }
              default: {
                if (/^-?[\d.]+px$/.test(va)) {
                  targetY = y + item.ascent - atomicBaseline + parseFloat(va);
                } else {
                  targetY = y + item.ascent - atomicBaseline;
                }
              }
            }
            this.shiftBox(childBox, targetX - childBox.x, targetY - childBox.y);
            lineBox.items.push({
              kind: 'atomic', x: childBox.x, y: childBox.y,
              width: childBox.width, height: childBox.height,
              ascent: item.ascent, descent: item.descent, box: childBox,
            });
            box.children.push(childBox);
          }
        }
      }
      box.lineInfos.push({
        x: geom.x, y, baseline: y + line.baseline, height: line.height, width: line.width,
      });
      y += line.height;
      firstLine = false;
    }
    return y - geom.y;
  }

  private pushPseudoText(pseudoEl: Element, pStyle: ComputedStyle, owner: Element, lineItems: LayoutItemInput[]) {
    const content = pStyle.get('content');
    if (!content || content === 'none' || content === 'normal' || content === '""' || content === "''") return;
    const text = extractContent(content, owner);
    if (!text) return;
    const fontStyle = this.fontStyleOf(pStyle);
    const words = segmentText(applyTextTransform(text, pStyle.textTransform), fontStyle, 'normal');
    for (const w of words) {
      lineItems.push({ kind: 'text', word: w, style: fontStyle, decoration: 'none', element: owner } as any);
    }
  }

  private layoutInlineElement(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this.layoutAtomic(el, cs, cb, absX, absY, 'inline-block');
  }

  private layoutAtomic(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, display: string): Box {
    // los SVG dentro de runs inline usan su layout propio (tamaño natural)
    if (el.tagName === 'svg' || el.namespace === 'svg') {
      return this._svgImpl(el, cs, cb, absX, absY);
    }
    // inline-flex / inline-grid: ejecutar el algoritmo real con shrink-to-fit
    if (display === 'inline-flex' || cs.display === 'inline-flex' || display === 'inline-grid' || cs.display === 'inline-grid') {
      const margins = this.readMargins(cs, cb.width);
      const outer = this.measureIntrinsicWidth(el);
      const avail = Math.max(0, cb.width - margins.left - margins.right);
      const known = Math.min(outer, avail);
      const innerCb: ContainingBlock = { ...cb, width: known };
      (innerCb as any).knownMain = known;
      const box = display.includes('grid')
        ? this.layoutGridBox(el, cs, innerCb, absX, absY)
        : this.layoutFlex(el, cs, innerCb, absX, absY, display);
      box.display = 'inline-block';
      box.isAtomicInline = true;
      const lastLine = box.lineInfos[box.lineInfos.length - 1];
      box.baseline = lastLine && display === 'inline-block' ? lastLine.baseline - box.y : box.marginBoxH;
      return box;
    }
    const box = this.layoutBlock(el, cs, {
      width: cb.width, height: cb.height, x: absX, y: absY, box: null, isInitial: false,
    }, absX, absY);
    box.display = display;
    box.isAtomicInline = true;
    const lastLine = box.lineInfos[box.lineInfos.length - 1];
    if (lastLine && display === 'inline-block' && box.lineInfos.length > 0) {
      box.baseline = lastLine.baseline - box.y;
    } else {
      box.baseline = box.marginBoxH;
    }
    return box;
  }

  // -----------------------------------------------------------------------
  // list-item
  // -----------------------------------------------------------------------
  private layoutListItem(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    const box = this.layoutBlock(el, cs, cb, absX, absY);
    const listType = cs.get('list-style-type');
    if (listType === 'none') return box;
    const parent = el.parentElement;
    let markerText = '•';
    if (listType === 'decimal' || (parent && parent.tagName === 'ol')) {
      // número: posición en la lista
      const siblings = parent ? parent.children.filter(c => c.tagName === 'li') : [];
      const idx = siblings.indexOf(el) + 1;
      markerText = `${idx}.`;
    } else if (listType === 'circle') markerText = '○';
    else if (listType === 'square') markerText = '▪';
    const font = this.fontStyleOf(cs);
    const markerWidth = measureText(markerText, font);
    const firstLine = box.lineInfos[0];
    const markerX = box.contentX - markerWidth - Math.max(8, (box.paddingLeft > 0 ? 0 : 8));
    const markerY = firstLine ? firstLine.baseline : box.contentY + cs.fontSizePx * 0.8;
    box.listMarker = { type: listType, text: markerText, x: markerX, y: markerY, width: markerWidth };
    return box;
  }

  // -----------------------------------------------------------------------
  // Estilo → texto
  // -----------------------------------------------------------------------
  private fontStyleCache = new WeakMap<ComputedStyle, { key: string; value: FontStyle }>();

  fontStyleOf(cs: ComputedStyle): FontStyle {
    // Se llama para cada fragmento de texto de cada pasada de layout; el objeto
    // se reutiliza mientras el estilo no cambie (evita basura de GC).
    const key = `${cs.fontSizePx}|${cs.fontWeight}|${cs.fontStyle}|${cs.letterSpacingPx}|${cs.fontFamilyList.join(', ')}`;
    const hit = this.fontStyleCache.get(cs);
    if (hit && hit.key === key) return hit.value;
    const value: FontStyle = {
      family: cs.fontFamilyList.join(', '),
      size: cs.fontSizePx,
      weight: cs.fontWeight,
      style: cs.fontStyle,
      letterSpacing: cs.letterSpacingPx,
    };
    this.fontStyleCache.set(cs, { key, value });
    return value;
  }

  whiteSpaceMode(cs: ComputedStyle): WhiteSpaceMode {
    const ws = cs.get('white-space');
    if (ws === 'pre') return 'pre';
    if (ws === 'pre-wrap') return 'pre-wrap';
    if (ws === 'pre-line') return 'pre-line';
    if (ws === 'nowrap') return 'nowrap';
    return 'normal';
  }

  // -----------------------------------------------------------------------
  // Medición intrínseca
  // -----------------------------------------------------------------------
  private measuring = new Set<number>();

  measureIntrinsicWidth(el: Element): number {
    const style = el._computedStyle as ComputedStyle | undefined;
    if (!style || style.display === 'none') return 0;
    const version = (el as any)._styleVersion ?? this.layoutVersion;
    const cached = this.intrinsicCache.get(el.uid);
    if (cached && cached.version === version) return cached.width;
    // Guardia de re-entrada: medir un elemento que ya se está midiendo
    // (shrink-to-fit dentro de la medición) sin recursión infinita.
    if (this.measuring.has(el.uid)) {
      if (el.tagName === 'img') return this.replacedIntrinsicWidth(el, style);
      if (el.tagName === 'input' || el.tagName === 'textarea' || el.tagName === 'button' || el.tagName === 'select') return this.inputIntrinsicWidth(el, style);
      if (el.tagName === 'svg') return this.svgIntrinsicWidth(el, style);
      if (this.isFlexContainerStyle(style)) return this.flexMaxContent(el, style);
      // texto puro sin layout (suma de palabras + reemplazados)
      return this.maxContentOfChildren(el, style);
    }
    this.measuring.add(el.uid);
    try {
      return this.measureIntrinsicWidthInner(el, style, version);
    } finally {
      this.measuring.delete(el.uid);
    }
  }

  private measureIntrinsicWidthInner(el: Element, style: ComputedStyle, version: number): number {
    let width = 0;
    if (el.tagName === 'img') {
      width = this.replacedIntrinsicWidth(el, style);
    } else if (el.tagName === 'svg') {
      width = this.svgIntrinsicWidth(el, style);
    } else if (el.tagName === 'canvas' || el.tagName === 'video') {
      const w = parseFloat(el.getAttribute('width') ?? '300');
      width = isNaN(w) ? 300 : w;
    } else if (el.tagName === 'input' || el.tagName === 'button' || el.tagName === 'select' || el.tagName === 'textarea') {
      width = this.inputIntrinsicWidth(el, style);
    } else if (el.tagName === 'br') {
      width = 0;
    } else if (this.isFlexContainerStyle(style)) {
      // Σ contribuciones border-box + gaps reales (no espacios colapsados)
      width = this.flexMaxContent(el, style);
    } else {
      const box = this.layoutElement(el, style, {
        width: INTRINSIC_SENTINEL, height: null, x: 0, y: 0, box: null, isInitial: false,
      }, 0, 0);
      width = box.width + box.marginLeft + box.marginRight;
      if (width >= INTRINSIC_SENTINEL - 1) {
        width = this.maxContentOfChildren(el, style);
      }
    }
    this.intrinsicCache.set(el.uid, { version, width });
    return width;
  }

  private maxContentOfChildren(el: Element, style: ComputedStyle): number {
    const pw = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const bw = borders[1].width + borders[3].width;
    let maxW = 0;
    const flow = this.flowItemsOf(el);
    for (const s of flow.seq) {
      if (s.kind === 'block') {
        maxW = Math.max(maxW, this.measureIntrinsicWidth(s.element));
      }
    }
    let textW = 0;
    const font = this.fontStyleOf(style);
    let pending = 0;
    for (const item of flow.inlineRun) {
      if (item.itemType === 'text') {
        const words = segmentText(applyTextTransform((item.node as Text).data, style.textTransform), font, this.whiteSpaceMode(style));
        for (const w of words) {
          textW += Math.max(w.spaceBefore, pending) + w.width;
          pending = w.spaceAfter ?? 0;
        }
      } else if (item.itemType === 'atomic' || item.itemType === 'element') {
        textW += pending + this.measureIntrinsicWidth(item.node as Element);
        pending = 0;
      }
    }
    maxW = Math.max(maxW, textW);
    return maxW + pw[1] + pw[3] + bw;
  }

  measureMinContentWidth(el: Element): number {
    const style = el._computedStyle as ComputedStyle | undefined;
    if (!style) return 0;
    const version = (el as any)._styleVersion ?? this.layoutVersion;
    const cached = this.minContentCache.get(el.uid);
    if (cached && cached.version === version) return cached.width;
    let width = 0;
    if (['img', 'svg', 'canvas', 'input', 'textarea', 'button', 'select'].includes(el.tagName)) {
      width = this.measureIntrinsicWidth(el);
    } else if (this.isFlexContainerStyle(style)) {
      // nowrap: Σ min-content de los items + gaps reales
      width = this.flexMinContent(el, style);
    } else {
      // Las palabras sin espacio colapsable entre ellas se concatenan aunque
      // cambien de nodo/elemento inline: min-content de "Nebula<em>Labs</em>"
      // es "NebulaLabs". Los elementos inline se expanden en el recorrido.
      let maxWord = 0;
      const state = { run: '', runW: 0, pending: 0 };
      const flushRun = () => {
        if (state.run) { maxWord = Math.max(maxWord, state.runW); state.run = ''; state.runW = 0; }
      };
      const walk = (owner: Element, ownerStyle: ComputedStyle) => {
        const font = this.fontStyleOf(ownerStyle);
        const flow = this.flowItemsOf(owner);
        for (const s of flow.seq) {
          if (s.kind === 'block') {
            flushRun();
            state.pending = 0;
            maxWord = Math.max(maxWord, this.measureMinContentWidth(s.element));
            continue;
          }
          for (const item of s.run) {
            if (item.itemType === 'text') {
              const words = segmentText(applyTextTransform((item.node as Text).data, ownerStyle.textTransform), font, this.whiteSpaceMode(ownerStyle));
              for (const w of words) {
                if (w.spaceBefore > 0 || state.pending > 0) flushRun();
                state.run += w.text;
                state.runW += w.width;
                state.pending = w.spaceAfter ?? 0;
              }
            } else if (item.itemType === 'atomic') {
              const childStyle = item.style;
              const inner = this.measureIntrinsicWidth(item.node as Element);
              if (state.pending > 0) { flushRun(); maxWord = Math.max(maxWord, inner); state.pending = 0; }
              else { state.run += '\uFFFC'; state.runW += inner; }
              void childStyle;
            } else if (item.itemType === 'element') {
              const childEl = item.node as Element;
              const childStyle = (childEl._computedStyle ?? ownerStyle) as ComputedStyle;
              const hadGap = state.pending > 0;
              if (hadGap) { flushRun(); state.pending = 0; }
              // expandir el elemento inline continuando el run actual
              walk(childEl, childStyle);
            }
          }
        }
      };
      walk(el, style);
      flushRun();
      width = maxWord;
    }
    this.minContentCache.set(el.uid, { version, width });
    return width;
  }

  replacedIntrinsicWidth(img: Element, style: ComputedStyle): number {
    const w = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    if (w !== null) return w;
    const attrW = parseFloat(img.getAttribute('width') ?? '');
    if (!isNaN(attrW)) return attrW;
    const natural = (img as any)._loadedImage?.naturalWidth;
    if (natural) return natural;
    return 0;
  }

  svgIntrinsicWidth(svg: Element, style: ComputedStyle): number {
    const w = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    if (w !== null) return w;
    const attrW = parseFloat(svg.getAttribute('width') ?? '');
    if (!isNaN(attrW)) return attrW;
    return 300;
  }

  inputIntrinsicWidth(input: Element, style: ComputedStyle): number {
    const t = input.type;
    if (t === 'checkbox' || t === 'radio') return 13;
    if (t === 'button' || t === 'submit' || t === 'reset') {
      const font = this.fontStyleOf(style);
      const pw = this.resolveSideLengths(style, 'padding', undefined);
      const bw = this.readBorders(style, undefined).reduce((a, e) => a + e.width, 0);
      // max-content vía items de flujo: texto colapsado + hijos atómicos (iconos)
      // + el gap propio del contenedor (CSS: max-content contribution)
      const flow = this.flowItemsOf(input);
      let inner = 0;
      let itemCount = 0;
      for (const item of flow.inlineRun) {
        if (item.itemType === 'text') {
          const words = segmentText(applyTextTransform((item.node as Text).data, style.textTransform), font, this.whiteSpaceMode(style));
          let frag = 0;
          let pending = 0;
          for (const w of words) {
            frag += Math.max(w.spaceBefore, pending) + w.width;
            pending = w.spaceAfter ?? 0;
          }
          if (frag > 0) { inner += frag; itemCount++; }
        } else if (item.itemType === 'atomic' || item.itemType === 'element') {
          inner += this.measureIntrinsicWidth(item.node as Element);
          itemCount++;
        }
      }
      if (itemCount === 0) {
        // sin items de flujo: usar textContent colapsado (value/label)
        const raw = input.tagName === 'input' ? (input.getAttribute('value') ?? '') : (input.textContent ?? '');
        const label = raw.replace(/[ \t\n\r\f]+/g, ' ').trim();
        inner = measureText(label, font);
      } else if (itemCount > 1) {
        const gap = this.resolveLen(style, style.get('column-gap'), undefined, undefined, 'x') ?? 0;
        inner += gap * (itemCount - 1);
      }
      return inner + pw[1] + pw[3] + bw;
    }
    const w = this.resolveLen(style, style.get('width'), undefined, undefined, 'x');
    if (w !== null) return style.boxSizing === 'border-box' ? w : w;
    return 175;
  }

  // -----------------------------------------------------------------------
  // Extensión de overflow
  // -----------------------------------------------------------------------
  private measureOverflowExtent(box: Box, axis: 'x' | 'y'): number {
    let extent = axis === 'x' ? box.contentW : box.contentH;
    const contentX = box.contentX;
    const contentY = box.contentY;
    const walk = (b: Box) => {
      for (const child of b.children) {
        if (child.isOutOfFlow) continue;
        const endX = child.x + child.marginBoxW;
        const endY = child.y + child.marginBoxH;
        if (axis === 'x') extent = Math.max(extent, endX - contentX);
        else extent = Math.max(extent, endY - contentY);
        if (!child.scroll) walk(child);
      }
      for (const f of b.fragments) {
        if (axis === 'x') extent = Math.max(extent, f.x + f.width - contentX);
        else extent = Math.max(extent, f.y + 16 - contentY);
      }
    };
    walk(box);
    return Math.max(extent, axis === 'x' ? box.contentW : box.contentH);
  }

  // -----------------------------------------------------------------------
  // Posicionamiento absoluto (segunda fase)
  // -----------------------------------------------------------------------
  private pendingAbsolutes: Array<{ el: Element; cs: ComputedStyle; staticX: number; staticY: number }> = [];
  /** Elementos con absolutos registrados en la pasada en curso. */
  private absOwners: Element[] = [];

  /** Flex/grid registran absolutos directamente; deben anotarse igual. */
  registerAbsOwner(el: Element) {
    if (this.absOwners[this.absOwners.length - 1] !== el && !this.absOwners.includes(el)) {
      this.absOwners.push(el);
    }
  }

  processPendingAbsolutes(rootBox: Box) {
    // Solo los elementos que registraron absolutos en ESTA pasada (antes se
    // recorría el documento entero buscando _absChildren).
    const owners = this.absOwners;
    for (const el of owners) {
      const abs = (el as any)._absChildren as FlowAbsItem[] | undefined;
      if (!abs || abs.length === 0) continue;
      for (const item of abs) {
        this.layoutAbsolute(item.element, item.style, item.staticX, item.staticY);
      }
    }
    // Ninguna entrada sobrevive a la pasada: si un elemento deja de tener
    // absolutos, su registro se descarta.
    for (const el of owners) (el as any)._absChildren = undefined;
    void rootBox;
  }

  layoutAbsolute(el: Element, cs: ComputedStyle, staticX: number, staticY: number): Box {
    const cbInfo = this.findContainingBlock(el, cs);
    const cb = cbInfo.cb;
    const isFixed = cs.position === 'fixed';

    const containerW = cb.width;
    const containerH = cb.height ?? this.viewport.height;

    const top = this.resolveLen(cs, cs.get('top'), undefined, containerH, 'y');
    const bottom = this.resolveLen(cs, cs.get('bottom'), undefined, containerH, 'y');
    const left = this.resolveLen(cs, cs.get('left'), undefined, containerW, 'x');
    const right = this.resolveLen(cs, cs.get('right'), undefined, containerW, 'x');

    const margins = this.readMargins(cs, containerW);
    const pw = this.resolveSideLengths(cs, 'padding', containerW);
    const borders = this.readBorders(cs, containerW);
    const padW = pw[1] + pw[3];
    const borderW = borders[1].width + borders[3].width;

    const availW = containerW;
    const widthRaw = cs.get('width');
    const explicitW = this.resolveLen(cs, widthRaw, containerW, undefined, 'x');
    let width: number;
    if (explicitW !== null) {
      width = cs.boxSizing === 'border-box' ? Math.max(0, explicitW - padW - borderW) : explicitW;
    } else if (left !== null && right !== null) {
      width = Math.max(0, availW - left - right - margins.left - margins.right - padW - borderW);
    } else {
      const intrinsic = this.measureIntrinsicWidth(el);
      const spaceFor = availW - (left ?? 0) - (right ?? 0) - margins.left - margins.right - padW - borderW;
      width = Math.min(intrinsic, Math.max(0, spaceFor));
    }
    const minW = this.resolveLen(cs, cs.get('min-width'), containerW, undefined, 'x');
    const maxW = this.resolveLen(cs, cs.get('max-width'), containerW, undefined, 'x');
    if (maxW !== null && width > maxW) width = maxW;
    if (minW !== null && width < minW) width = minW;

    const cbX = isFixed ? 0 : cb.x;
    const cbY = isFixed ? 0 : cb.y;
    let x: number;
    if (left !== null) {
      x = cbX + left + margins.left;
    } else if (right !== null) {
      x = cbX + availW - right - margins.right - (width + padW + borderW);
    } else if (margins.leftAuto && margins.rightAuto) {
      x = cbX + (availW - (width + padW + borderW)) / 2;
    } else {
      x = cbX + staticX + margins.left;
    }

    const explicitH = this.resolveLen(cs, cs.get('height'), undefined, containerH, 'y');
    let yGuess: number;
    if (top !== null) yGuess = cbY + top;
    else if (bottom !== null) yGuess = cbY; // se recolocará tras conocer la altura
    else yGuess = staticY;

    const childBox = this.layoutElement(el, cs, {
      width, height: containerH, x, y: yGuess, box: cbInfo.box, isInitial: false,
    }, x, yGuess);
    (el as any)._primaryBox = childBox;
    childBox.isOutOfFlow = true;
    childBox.positioned = cs.position;

    // Posición Y
    let y: number;
    if (top !== null) {
      y = cbY + top + margins.top;
    } else if (bottom !== null) {
      y = cbY + containerH - bottom - margins.bottom - childBox.marginBoxH;
    } else {
      y = staticY;
    }
    const dy = y - childBox.y;
    if (dy !== 0) this.shiftBox(childBox, 0, dy);
    childBox.y = y;
    childBox.x = x;

    // Adjuntar al containing block
    if (cbInfo.box) {
      cbInfo.box.children.push(childBox);
    } else {
      this.rootAbsoluteBoxes.push(childBox);
    }
    return childBox;
  }

  findContainingBlock(el: Element, cs: ComputedStyle): { cb: ContainingBlock; box: Box | null } {
    void cs;
    let p = el.parentElement;
    while (p) {
      const pBox = (p as any)._primaryBox as Box | undefined;
      const pStyle = p._computedStyle as ComputedStyle | undefined;
      if (pStyle && (pStyle.position !== 'static' || pStyle.transformMatrix.a !== 1)) {
        if (pBox) {
          return {
            cb: {
              width: pBox.contentW, height: pBox.contentH || null,
              x: pBox.contentX, y: pBox.contentY,
              box: pBox, isInitial: false,
            },
            box: pBox,
          };
        }
        break;
      }
      p = p.parentElement;
    }
    return {
      cb: { width: this.viewport.width, height: this.viewport.height, x: 0, y: 0, box: null, isInitial: true },
      box: null,
    };
  }

  /** Crea un elemento virtual para texto anónimo en flex/grid. */
  /** Propiedades CSS que SÍ se heredan (las anónimas solo heredan estas). */
  static INHERITED_PROPS = new Set([
    'color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
    'font-variant', 'line-height', 'letter-spacing', 'word-spacing', 'text-align',
    'text-transform', 'text-decoration-line', 'text-decoration-color', 'text-shadow',
    'text-indent', 'white-space', 'word-break', 'overflow-wrap', 'word-wrap',
    'direction', 'visibility', 'cursor', 'quotes', 'list-style-type',
    'list-style-position', 'orphans', 'widows',
  ]);

  isFlexContainerStyle(style: ComputedStyle): boolean {
    const d = style.display;
    return d === 'flex' || d === 'inline-flex';
  }

  /** Contenido max-content de un contenedor flex: Σ contribuciones
   * border-box de los items + gaps reales del contenedor (NO los espacios
   * colapsados, que entre items flex son el gap). */
  flexMaxContent(el: Element, style: ComputedStyle): number {
    const pw = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const bw = borders[1].width + borders[3].width;
    const gap = this.resolveLen(style, style.get('column-gap'), undefined, undefined, 'x') ?? 0;
    const parts = this.flexItemBounds(el);
    const total = parts.reduce((a, b) => a + b, 0);
    const gaps = Math.max(0, parts.length - 1) * gap;
    return total + gaps + pw[1] + pw[3] + bw;
  }

  /** Contenido min-content de un contenedor flex/grid (nowrap):
   * Σ min-content de los items + gaps. */
  flexMinContent(el: Element, style: ComputedStyle): number {
    const pw = this.resolveSideLengths(style, 'padding', undefined);
    const borders = this.readBorders(style, undefined);
    const bw = borders[1].width + borders[3].width;
    const gap = this.resolveLen(style, style.get('column-gap'), undefined, undefined, 'x') ?? 0;
    const parts = this.flexItemMinParts(el);
    const total = parts.reduce((a, b) => a + b, 0);
    const gaps = Math.max(0, parts.length - 1) * gap;
    return total + gaps + pw[1] + pw[3] + bw;
  }

  /** Partes max-content de los items flex: nodos de texto contiguos → un
   * item anónimo; elementos → su intrinsic. */
  private flexItemBounds(el: Element): number[] {
    const parts: number[] = [];
    let textBuf: Text[] = [];
    const flush = () => {
      if (textBuf.length > 0) {
        let sum = 0;
        let pending = 0;
        const style = el._computedStyle as ComputedStyle;
        const font = this.fontStyleOf(style);
        for (const t of textBuf) {
          const words = segmentText(applyTextTransform(t.data, style.textTransform), font, this.whiteSpaceMode(style));
          for (const w of words) {
            sum += Math.max(w.spaceBefore, pending) + w.width;
            pending = w.spaceAfter ?? 0;
          }
        }
        if (sum > 0) parts.push(sum);
        textBuf = [];
      }
    };
    const consider = (child: Element) => {
      const st = child._computedStyle as ComputedStyle | undefined;
      if (!st || st.display === 'none') return;
      if (st.position === 'absolute' || st.position === 'fixed') return;
      flush();
      parts.push(this.measureIntrinsicWidth(child));
    };
    const pb = (el as any)._pseudoBefore as Element | undefined;
    const pa = (el as any)._pseudoAfter as Element | undefined;
    if (pb?._computedStyle) consider(pb);
    for (const child of el.childNodes) {
      if (child.nodeType === 1) consider(child as Element);
      else if (child.nodeType === 3) {
        if ((child as Text).data.trim() !== '') textBuf.push(child as Text);
      }
    }
    flush();
    if (pa?._computedStyle) consider(pa);
    return parts;
  }

  private flexItemMinParts(el: Element): number[] {
    const parts: number[] = [];
    let textRun = 0;
    const flush = () => {
      if (textRun > 0) parts.push(textRun);
      textRun = 0;
    };
    const consider = (child: Element) => {
      const st = child._computedStyle as ComputedStyle | undefined;
      if (!st || st.display === 'none') return;
      if (st.position === 'absolute' || st.position === 'fixed') return;
      flush();
      parts.push(this.measureMinContentWidth(child));
    };
    for (const child of el.childNodes) {
      if (child.nodeType === 1) consider(child as Element);
      else if (child.nodeType === 3) {
        if ((child as Text).data.trim() !== '') {
          const style = el._computedStyle as ComputedStyle;
          const font = this.fontStyleOf(style);
          const words = segmentText(applyTextTransform((child as Text).data, style.textTransform), font, this.whiteSpaceMode(style));
          textRun = Math.max(textRun, ...words.map(w => w.width), 0);
        }
      }
    }
    flush();
    return parts;
  }

  makeAnonymousTextElement(text: string, parentStyle: ComputedStyle): Element {
    const el = new Element('#text');
    el.appendChild(new Text(text));
    // Un item anónimo de texto NO hereda propiedades no heredables del
    // contenedor (padding, border, background…): solo las heredadas.
    const longhands = new Map<string, string>();
    for (const [prop, value] of parentStyle.longhands) {
      if (LayoutEngine.INHERITED_PROPS.has(prop)) longhands.set(prop, value);
    }
    longhands.set('display', 'inline-block');
    const cs = new ComputedStyle(el, longhands, parentStyle.customProps);
    cs.parentFontSize = parentStyle.fontSizePx;
    cs.viewportRef = parentStyle.viewportRef;
    cs.rootFontSizeRef = parentStyle.rootFontSizeRef;
    el._computedStyle = cs;
    (el as any)._isAnonymousText = true;
    return el;
  }

  // -----------------------------------------------------------------------
  // Flexbox / Grid / Tablas / SVG (módulos externos)
  // -----------------------------------------------------------------------
  layoutFlex(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number, display: string): Box {
    return this._flexImpl(el, cs, cb, absX, absY, display);
  }
  _flexImpl: any = null;

  layoutGridBox(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this._gridImpl(el, cs, cb, absX, absY);
  }
  _gridImpl: any = null;

  layoutTable(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this._tableImpl(el, cs, cb, absX, absY);
  }
  _tableImpl: any = null;

  layoutSvg(el: Element, cs: ComputedStyle, cb: ContainingBlock, absX: number, absY: number): Box {
    return this._svgImpl(el, cs, cb, absX, absY);
  }
  _svgImpl: any = null;
}

/** Centra horizontalmente con margin: auto (compartido por block/flex/grid/table). */
export function applyAutoMargins(box: Box, containerW: number) {
  if (box.marginLeftAuto && box.marginRightAuto) {
    const outer = box.width + box.marginLeft + box.marginRight;
    if (outer < containerW) {
      const extra = containerW - outer;
      box.marginLeft = extra / 2;
      box.marginRight = extra / 2;
      box.x += box.marginLeft;
      // desplazar el subárbol para mantener coordenadas absolutas coherentes
      shiftBoxBy(box.children, extra / 2, 0);
    }
  }
}

function shiftBoxBy(children: Box[], dx: number, dy: number) {
  for (const child of children) {
    child.x += dx;
    child.y += dy;
    for (const f of child.fragments) { f.x += dx; f.y += dy; }
    for (const li of child.lineInfos) { li.x += dx; li.y += dy; li.baseline += dy; }
    if (child.listMarker) child.listMarker.x += dx;
    shiftBoxBy(child.children, dx, dy);
  }
}

export function collapseMargins(a: number, b: number): number {
  if (a >= 0 && b >= 0) return Math.max(a, b);
  if (a < 0 && b < 0) return Math.min(a, b);
  return a + b;
}

/** Extrae el contenido de un ::before/::after. */
export function extractContent(content: string, el: Element): string {
  const s = content.trim();
  const strMatch = s.match(/^"((?:[^"\\]|\\.)*)"\s*$/);
  if (strMatch) return strMatch[1].replace(/\\n/g, '\n');
  const attrMatch = s.match(/^attr\(([^)]+)\)$/);
  if (attrMatch) return el.getAttribute(attrMatch[1].trim()) ?? '';
  return s.replace(/^['"]|['"]$/g, '');
}

export function resolveUsedLength(node: LengthNode | null, ctx: ResolveContext, axis: 'x' | 'y'): number | null {
  if (!node) return null;
  return resolveLength(node, ctx, axis);
}
