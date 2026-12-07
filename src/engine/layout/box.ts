// Estructura de cajas del layout — resultado del cálculo de geometría.

import { Element, Text } from '../dom/nodes';
import { Matrix2D, Matrix4, Color, IDENTITY4 } from '../css/values';
import { ComputedStyle } from '../css/cascade';

export interface BorderEdge { width: number; style: string; color: Color }

export interface InlineFragment {
  kind: 'text';
  text: string;
  x: number;              // absoluto (documento)
  y: number;              // baseline absoluta
  width: number;
  font: string;           // font string del host
  letterSpacing: number | null;
  color: Color;
  decoration: string;     // line-through / underline / none / combos
  decorationSources?: ComputedStyle[];
  element: Element;
  /** Text node source, used to repaint metrically stable inline text changes. */
  textNode?: Text;
  /** Physical text direction used by vertical writing modes. */
  verticalOrientation?: 'upright' | 'sideways';
  /** UTF-16 source offsets corresponding to each painted code unit. */
  sourceMap?: number[];
  /** End offsets for the source ranges represented by each painted code unit. */
  sourceMapEnd?: number[];
  /** Collapsed or preserved leading whitespace represented by this fragment. */
  leadingSpaceSourceRange?: { start: number; end: number };
  leadingSpaceWidth?: number;
  /** Estilo que originó el fragmento; necesario para pseudo-elementos inline. */
  style: ComputedStyle;
  lineIndex: number;
  /** Caja de fondo/borde del fragmento inline, asignada al primer glifo de cada línea. */
  inlineDecoration?: {
    x: number; y: number; width: number; height: number;
    radius: [[number, number], [number, number], [number, number], [number, number]];
    background: Color;
    borders: [BorderEdge, BorderEdge, BorderEdge, BorderEdge];
  };
}

export interface LineBoxInfo {
  y: number;              // top absoluto de la línea
  baseline: number;       // baseline absoluta
  height: number;
  width: number;
  x: number;
}

export interface ScrollInfo {
  x: number;
  y: number;
  contentW: number;
  contentH: number;
  enabledX: boolean;
  enabledY: boolean;
}

export interface StickyInfo {
  flowX: number;
  flowY: number;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  appliedY: number;
  appliedX: number;
  parentBox?: Box;
}

export interface ColumnRuleSegment { x: number; y: number; height: number }
export interface BoxColumnLayout { count: number; width: number; gap: number }

export class Box {
  element: Element;
  style: ComputedStyle;

  x = 0;
  y = 0;
  width = 0;              // border-box
  height = 0;             // border-box
  contentW = 0;
  contentH = 0;

  paddingTop = 0; paddingRight = 0; paddingBottom = 0; paddingLeft = 0;
  marginTop = 0; marginRight = 0; marginBottom = 0; marginLeft = 0;
  marginTopAuto = false; marginLeftAuto = false; marginBottomAuto = false; marginRightAuto = false;
  borders: [BorderEdge, BorderEdge, BorderEdge, BorderEdge] = [
    { width: 0, style: 'none', color: { r: 0, g: 0, b: 0, a: 1 } },
    { width: 0, style: 'none', color: { r: 0, g: 0, b: 0, a: 1 } },
    { width: 0, style: 'none', color: { r: 0, g: 0, b: 0, a: 1 } },
    { width: 0, style: 'none', color: { r: 0, g: 0, b: 0, a: 1 } },
  ];
  borderRadius: Array<[number, number]> = [[0, 0], [0, 0], [0, 0], [0, 0]];

  children: Box[] = [];
  /** contenido inline (líneas con fragmentos de texto y atomics colocados) */
  lines: Array<{
    items: Array<{ kind: 'text' | 'atomic'; x: number; y: number; width: number; height: number; ascent: number; descent: number; box?: Box; fragment?: InlineFragment }>;
    height: number;
    baseline: number;
    x: number;
  }> = [];

  fragments: InlineFragment[] = [];
  lineInfos: LineBoxInfo[] = [];

  scroll: ScrollInfo | null = null;
  positioned = 'static';
  zIndex: number | 'auto' = 'auto';
  stackingCtx = false;
  transform: Matrix2D | null = null;
  transform3D: Matrix4 | null = null;
  opacity = 1;
  display = 'block';
  isOutOfFlow = false;     // absolute/fixed
  isAtomicInline = false;
  baseline = 0;            // para atomic inline: distancia top→baseline
  inlineBaselineNeedsMeasuredStrut = false;
  sticky: StickyInfo | null = null;
  staticPos = { x: 0, y: 0 };
  listMarker: { type: string; text: string; x: number; y: number; width: number; height: number; imageUrl: string | null } | null = null;
  isAnonymous = false;
  pseudoTag: string | null = null;
  contentElement: Element | null = null; // elemento con contenido (para pseudo)
  cellColumn = 0;
  cellRow = 0;
  cellColSpan = 1;
  tableLayoutFixed = false;
  columns: BoxColumnLayout | null = null;
  columnRules: ColumnRuleSegment[] = [];

  constructor(element: Element, style: ComputedStyle) {
    this.element = element;
    this.style = style;
    this.display = style.display;
    this.positioned = style.position;
    this.zIndex = style.zIndex;
    this.opacity = style.opacity;
    this.stackingCtx = style.createsStackingContext;
    this.transform = style.transformMatrix.a !== 1 || style.transformMatrix.b !== 0 || style.transformMatrix.c !== 0 || style.transformMatrix.d !== 1 || style.transformMatrix.e !== 0 || style.transformMatrix.f !== 0 ? style.transformMatrix : null;
  }

  /** Resolve percentage translations after the border-box size is known. */
  resolveTransform() {
    const reference = this.transformReferenceBox();
    const matrix3D = this.style.transformMatrix4ForSize(this.width, this.height, reference.width, reference.height);
    this.transform3D = matrix3D.some((value, index) => value !== IDENTITY4[index])
      ? matrix3D : null;
    const matrix = this.style.transformMatrixForSize(this.width, this.height, reference.width, reference.height);
    const w = matrix3D[15];
    const affine3D = matrix3D[3] === 0 && matrix3D[7] === 0 && matrix3D[11] === 0 && w !== 0
      ? { a: matrix3D[0] / w, b: matrix3D[1] / w, c: matrix3D[4] / w, d: matrix3D[5] / w,
          e: matrix3D[12] / w, f: matrix3D[13] / w }
      : matrix;
    this.transform = affine3D.a !== 1 || affine3D.b !== 0 || affine3D.c !== 0 || affine3D.d !== 1 || affine3D.e !== 0 || affine3D.f !== 0
      ? affine3D
      : null;
  }

  /** Reference box used by CSS transforms. SVG geometry boxes fall back to the CSS border box. */
  transformReferenceBox(): { x: number; y: number; width: number; height: number } {
    if (this.style.get('transform-box') !== 'content-box') {
      return { x: 0, y: 0, width: this.width, height: this.height };
    }
    const x = this.borders[3].width + this.paddingLeft;
    const y = this.borders[0].width + this.paddingTop;
    return {
      x, y,
      width: Math.max(0, this.width - x - this.paddingRight - this.borders[1].width),
      height: Math.max(0, this.height - y - this.paddingBottom - this.borders[2].width),
    };
  }

  /** content-box origin */
  get contentX(): number { return this.x + this.paddingLeft + this.borders[3].width; }
  get contentY(): number { return this.y + this.paddingTop + this.borders[0].width; }
  get borderBoxW(): number { return this.width; }
  get borderBoxH(): number { return this.height; }
  get paddingBoxX(): number { return this.x + this.borders[3].width; }
  get paddingBoxY(): number { return this.y + this.borders[0].width; }
  get paddingBoxW(): number { return this.width - this.borders[3].width - this.borders[1].width; }
  get paddingBoxH(): number { return this.height - this.borders[0].width - this.borders[2].width; }
  get marginBoxW(): number { return this.width + this.marginLeft + this.marginRight; }
  get marginBoxH(): number { return this.height + this.marginTop + this.marginBottom; }

  hitChildren(): Box[] { return this.children; }
}

/** Busca la caja principal generada por un elemento. */
export function findBox(root: Box, element: Element): Box | null {
  if (root.element === element && !root.isAnonymous) return root;
  for (const child of root.children) {
    const found = findBox(child, element);
    if (found) return found;
  }
  return null;
}

export function* walkBoxes(root: Box): Generator<Box> {
  yield root;
  for (const child of root.children) {
    yield* walkBoxes(child);
  }
}

export interface ResizeControlGeometry {
  x: number; y: number; width: number; height: number;
  axisX: boolean; axisY: boolean;
  signX: -1 | 1; signY: -1 | 1;
  cursor: string;
}

/** CSS UI resize handle at the logical block/inline end corner. */
export function resizeControlGeometry(box: Box): ResizeControlGeometry | null {
  const resize = box.style.get('resize') || 'none';
  if (resize === 'none' || (box.style.overflowX === 'visible' || box.style.overflowX === 'clip') &&
      (box.style.overflowY === 'visible' || box.style.overflowY === 'clip')) return null;
  if (box.width < 4 || box.height < 4) return null;

  const writingMode = box.style.get('writing-mode') || 'horizontal-tb';
  const vertical = /^(?:vertical|sideways)-/.test(writingMode);
  const direction = box.style.get('direction') || 'ltr';
  const signX: -1 | 1 = vertical
    ? writingMode === 'vertical-rl' || writingMode === 'sideways-rl' ? -1 : 1
    : direction === 'rtl' ? -1 : 1;
  const signY: -1 | 1 = vertical && direction === 'rtl' ? -1 : 1;
  const axisX = resize === 'both' || resize === 'horizontal' ||
    resize === 'block' && vertical || resize === 'inline' && !vertical;
  const axisY = resize === 'both' || resize === 'vertical' ||
    resize === 'inline' && vertical || resize === 'block' && !vertical;
  if (!axisX && !axisY) return null;

  const width = Math.min(16, box.width), height = Math.min(16, box.height);
  const cornerX = signX > 0 ? box.x + box.width : box.x;
  const cornerY = signY > 0 ? box.y + box.height : box.y;
  return {
    x: signX > 0 ? cornerX - width : cornerX,
    y: signY > 0 ? cornerY - height : cornerY,
    width, height, axisX, axisY, signX, signY,
    cursor: axisX && axisY ? signX === signY ? 'nwse-resize' : 'nesw-resize'
      : axisX ? 'ew-resize' : 'ns-resize',
  };
}
