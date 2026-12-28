import { hasPreserved3DContext } from '../css/preserve-3d';
import { establishesFixedContainingBlock } from '../css/containing-block';
import {
  IDENTITY4, Matrix4, matrix4Multiply, matrix4Translation, parseLengthValue,
  resolveCssPosition, resolveCssTransformOrigin, resolveLength,
} from '../css/values';
import { fontMetrics } from '../text/metrics';

export interface ClientRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GeometryBudget { maxWork: number; maxResults: number; operation?: string; }

export interface GeometryBudgetContext { readonly budget: GeometryBudget; workUsed: number; }
export function createGeometryBudgetContext(budget: GeometryBudget): GeometryBudgetContext {
  if (!Number.isSafeInteger(budget.maxWork) || budget.maxWork < 0 ||
      !Number.isSafeInteger(budget.maxResults) || budget.maxResults < 0) {
    throw new RangeError('Geometry budget limits must be non-negative safe integers');
  }
  return { budget, workUsed: 0 };
}
function budgetConsumer(budget: GeometryBudget, context: GeometryBudgetContext = createGeometryBudgetContext(budget)): () => void {
  if (context.budget !== budget) throw new TypeError('Geometry budget context does not match its policy');
  return () => {
    const work = ++context.workUsed;
    if (work > budget.maxWork) throw new GeometryBudgetError(budget.operation ?? 'DOM geometry query', budget.maxWork, 'work');
  };
}
export const DEFAULT_GEOMETRY_BUDGET: Readonly<GeometryBudget> = Object.freeze({ maxWork: 65536, maxResults: 4096 });
export class GeometryBudgetError extends RangeError { readonly name = 'GeometryBudgetError'; constructor(readonly operation: string, readonly limit: number, readonly resource: 'work' | 'results') { super(operation + ' exceeded geometry ' + resource + ' budget (' + limit + ')'); } }

export class ClientRectGeometry {
  constructor(private readonly engine: any) {}

  boundingClientRectFor(node: any, budget: GeometryBudget = DEFAULT_GEOMETRY_BUDGET, context: GeometryBudgetContext = createGeometryBudgetContext(budget)): ClientRect | null {
    const rects = this.clientRectsFor(node, budget, context);
    if (rects.length === 0) return null;
    let left = rects[0].left, top = rects[0].top;
    let right = left + rects[0].width, bottom = top + rects[0].height;
    const consume = budgetConsumer(budget, context);
    consume();
    for (let index = 1; index < rects.length; index++) {
      consume();
      const rect = rects[index];
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.left + rect.width);
      bottom = Math.max(bottom, rect.top + rect.height);
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  /** Rectángulos reales de caja; el contenido inline conserva uno por línea. */
  clientRectsFor(node: any, budget: GeometryBudget = DEFAULT_GEOMETRY_BUDGET, context: GeometryBudgetContext = createGeometryBudgetContext(budget)): Array<{ left: number; top: number; width: number; height: number }> {
    const operation = budget.operation ?? 'DOM geometry query';
    const consume = budgetConsumer(budget, context);
    const checkResults = (count: number) => { if (count > budget.maxResults) throw new GeometryBudgetError(operation, budget.maxResults, 'results'); };
    this.engine.flushLayout?.();
    // Removed nodes can retain their last physical box until the layout tree
    // finishes pruning it. CSSOM geometry for a disconnected node is empty
    // immediately, so do not surface that stale box or detached inline fragments.
    if (node && typeof node.isConnected === 'boolean' && !node.isConnected) {
      consume();
      return [];
    }
    let box = (node as any)._primaryBox;
    if (!box || box.display === 'inline') {
      let ancestor = node;
      const matches: Array<{ owner: any; line: any; fragment: any; ascent: number; descent: number }> = [];
      while (ancestor) {
        consume();
        const candidate = (ancestor as any)._primaryBox;
        if (candidate) {
          const visit = (current: any) => {
            consume();
            for (const fragment of current.fragments ?? []) {
              consume();
              if (fragment.element === node) {
                const style = fragment.style;
                const metrics = style ? fontMetrics(this.engine.layoutEngine.fontStyleOf(style)) : null;
                matches.push({
                  owner: current,
                  line: current.lineInfos?.[fragment.lineIndex],
                  fragment,
                  ascent: metrics?.ascent ?? 0,
                  descent: metrics?.descent ?? 0,
                });
              }
            }
            for (const child of current.children ?? []) visit(child);
          };
          visit(candidate);
          if (matches.length) break;
        }
        ancestor = ancestor.parentElement;
      }
      if (matches.length) {
        const byLine = new Map<any, Map<number, { left: number; top: number; right: number; bottom: number }>>();
        for (const { owner, line, fragment, ascent, descent } of matches) {
          consume();
          if (!line) continue;
          let lines = byLine.get(owner);
          if (!lines) { lines = new Map(); byLine.set(owner, lines); }
          const current = lines.get(fragment.lineIndex);
          // Inline element client rects bound the text run's font box. The
          // containing line's leading belongs to the line box, not to the
          // inline fragment returned by Range/getBoundingClientRect.
          const decorated = fragment.inlineDecoration;
          const top = decorated?.y ?? fragment.y - ascent;
          const bottom = decorated ? decorated.y + decorated.height : fragment.y + descent;
          const left = decorated?.x ?? fragment.x;
          const right = decorated ? decorated.x + decorated.width : fragment.x + fragment.width;
          const rect = { left, top, right, bottom };
          if (!current) lines.set(fragment.lineIndex, rect);
          else {
            current.left = Math.min(current.left, rect.left); current.top = Math.min(current.top, rect.top);
            current.right = Math.max(current.right, rect.right); current.bottom = Math.max(current.bottom, rect.bottom);
          }
        }
        const rects: Array<{ left: number; top: number; width: number; height: number }> = [];
        for (const lines of byLine.values()) for (const rect of lines.values()) {
          consume();
          checkResults(rects.length + 1);
          rects.push({ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top });
        }
        rects.sort((a, b) => a.top - b.top || a.left - b.left);
        if (rects.length) return this.transformClientRects(node, rects, consume, checkResults);
      }
    }
    if (!box || box.display === 'none') return [];
    if (box.multiColumnFragments?.length) {
      checkResults(box.multiColumnFragments.length);
      const rects: Array<{ left: number; top: number; width: number; height: number }> = [];
      for (const fragment of box.multiColumnFragments) {
        consume();
        rects.push({ left: fragment.x, top: fragment.y, width: fragment.width, height: fragment.height });
      }
      return this.transformClientRects(node, rects, consume, checkResults);
    }
    checkResults(1);
    consume();
    return this.transformClientRects(node, [{ left: box.x, top: box.y, width: box.width, height: box.height }], consume, checkResults);
  }

  /** Aplica transforms de la caja y de sus ancestros, además del scroll interno. */
  transformClientRects(node: any, rects: Array<{ left: number; top: number; width: number; height: number }>, consume: () => void = () => {}, checkResults: (count: number) => void = () => {}): Array<{ left: number; top: number; width: number; height: number }> {
    const chain: any[] = [];
    let current = node;
    while (current) {
      consume();
      const box = current._primaryBox;
      if (box) chain.push({ box, isTarget: current === node });
      current = current.parentElement;
    }
    if (!chain.some(item => item.box.transform3D || item.box.transform ||
        (item.box.style?.get('perspective') ?? 'none') !== 'none' || (!item.isTarget && item.box.scroll))) return rects;

    const transformPoint = (startX: number, startY: number) => {
      let point = { x: startX, y: startY, z: 0, w: 1 };
      const apply = (matrix: Matrix4) => {
        const { x, y, z, w } = point;
        point = {
          x: matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12] * w,
          y: matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13] * w,
          z: matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14] * w,
          w: matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15] * w,
        };
      };
      // Child coordinates are transformed first, then each ancestor's
      // perspective and transform are applied in paint order.
      for (let index = 0; index < chain.length; index++) {
        consume();
        const { box, isTarget } = chain[index];
        if (!isTarget && box.scroll) { point.x -= box.scroll.x * point.w; point.y -= box.scroll.y * point.w; }
        if (index > 0) {
          const perspective = this.perspectiveMatrixForBox(box);
          if (perspective) apply(perspective);
          // Descendant transforms are flattened into this element's plane
          // before the element's own transform unless preserve-3d survives
          // the CSS grouping-property rules.
          if (!hasPreserved3DContext(box)) point.z = 0;
        }
        const local = (box.transform3D as Matrix4 | null) ?? (box.transform ? [
          box.transform.a, box.transform.b, 0, 0,
          box.transform.c, box.transform.d, 0, 0,
          0, 0, 1, 0,
          box.transform.e, box.transform.f, 0, 1,
        ] as Matrix4 : null);
        if (!local) continue;
        const origin = this.transformOrigin3D(box);
        const around = matrix4Multiply(
          matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
          matrix4Multiply(local, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
        );
        apply(around);
      }
      if (!Number.isFinite(point.x + point.y + point.w) || Math.abs(point.w) < 1e-8) return null;
      return { x: point.x / point.w, y: point.y / point.w };
    };

    checkResults(rects.length);
    return rects.map(rect => {
      consume();
      const corners = [
        transformPoint(rect.left, rect.top),
        transformPoint(rect.left + rect.width, rect.top),
        transformPoint(rect.left, rect.top + rect.height),
        transformPoint(rect.left + rect.width, rect.top + rect.height),
      ].filter((point): point is { x: number; y: number } => point !== null);
      if (!corners.length) return { left: rect.left, top: rect.top, width: 0, height: 0 };
      const left = Math.min(...corners.map(point => point.x));
      const top = Math.min(...corners.map(point => point.y));
      const right = Math.max(...corners.map(point => point.x));
      const bottom = Math.max(...corners.map(point => point.y));
      return { left, top, width: right - left, height: bottom - top };
    });
  }

  transformOrigin3D(box: any): { x: number; y: number; z: number } {
    const reference = box.transformReferenceBox?.() ?? { x: 0, y: 0, width: box.width, height: box.height };
    const origin = resolveCssTransformOrigin(box.style?.get('transform-origin') ?? '50% 50%',
      reference.width, reference.height, {
        fontSize: box.style?.fontSizePx ?? 16,
        rootFontSize: box.style?.rootFontSizeRef ?? 16,
        viewportW: box.style?.viewportRef?.width ?? 1280,
        viewportH: box.style?.viewportRef?.height ?? 800,
        queryContainerW: box.style?.queryContainerSizes?.width,
        queryContainerH: box.style?.queryContainerSizes?.height,
        queryContainerI: box.style?.queryContainerSizes?.inline,
        queryContainerB: box.style?.queryContainerSizes?.block,
        containerW: reference.width, containerH: reference.height,
      }) ?? { x: reference.width / 2, y: reference.height / 2, z: 0 };
    return {
      x: reference.x + origin.x,
      y: reference.y + origin.y,
      z: origin.z,
    };
  }

  perspectiveMatrixForBox(box: any): Matrix4 | null {
    const raw = box.style?.get('perspective')?.trim();
    if (!raw || raw === 'none') return null;
    const value = parseLengthValue(raw);
    if (!value || value.type === 'percent' || value.type === 'keyword') return null;
    const context = {
      fontSize: box.style?.fontSizePx ?? 16,
      rootFontSize: box.style?.rootFontSizeRef ?? 16,
      viewportW: box.style?.viewportRef?.width ?? 1280,
      viewportH: box.style?.viewportRef?.height ?? 800,
      queryContainerW: box.style?.queryContainerSizes?.width,
      queryContainerH: box.style?.queryContainerSizes?.height,
      queryContainerI: box.style?.queryContainerSizes?.inline,
      queryContainerB: box.style?.queryContainerSizes?.block,
      containerW: box.width, containerH: box.height,
    };
    const distance = resolveLength(value, context, 'x');
    if (distance === null || distance <= 0) return null;
    const origin = resolveCssPosition(box.style?.get('perspective-origin') ?? '50% 50%', box.width, box.height, context)
      ?? { x: box.width / 2, y: box.height / 2 };
    const projection: Matrix4 = [...IDENTITY4];
    projection[11] = -1 / distance;
    const ox = box.x + origin.x;
    const oy = box.y + origin.y;
    return matrix4Multiply(matrix4Translation(ox, oy, 0),
      matrix4Multiply(projection, matrix4Translation(-ox, -oy, 0)));
  }

  viewportRectFor(node: any, source: ClientRect, budget: GeometryBudget = DEFAULT_GEOMETRY_BUDGET, context: GeometryBudgetContext = createGeometryBudgetContext(budget)): ClientRect {
    const consume = budgetConsumer(budget, context);
    const fixed = this.isViewportFixedSubtree(node, consume);
    consume();
    const scroll = this.engine.rootScroll;
    const scrollX = fixed ? 0 : scroll?.x ?? 0;
    const scrollY = fixed ? 0 : scroll?.y ?? 0;
    return { left: source.left - scrollX, top: source.top - scrollY, width: source.width, height: source.height };
  }

  fallbackRectFor(node: any, budget: GeometryBudget = DEFAULT_GEOMETRY_BUDGET, context: GeometryBudgetContext = createGeometryBudgetContext(budget)): ClientRect {
    const box = node?._primaryBox;
    if (!box || node?.isConnected === false) {
      budgetConsumer(budget, context)();
      // CSSOM returns a zero rect when getClientRects() is empty. A detached or
      // display:none node must not turn the origin into negative root scroll.
      return { left: 0, top: 0, width: 0, height: 0 };
    }
    const source = { left: box.x, top: box.y, width: box.width, height: box.height };
    return this.viewportRectFor(node, source, budget, context);
  }

  isViewportFixedSubtree(node: any, consume: () => void = () => {}): boolean {
    let fixed = node;
    while (fixed && fixed !== this.engine.document?.documentElement && fixed !== this.engine.document?.body) {
      consume();
      if (fixed._primaryBox?.positioned === 'fixed') break;
      fixed = fixed.parentElement;
    }
    if (!fixed || fixed === this.engine.document?.documentElement || fixed === this.engine.document?.body) return false;
    let ancestor = fixed.parentElement;
    while (ancestor) {
      consume();
      if (establishesFixedContainingBlock(ancestor._primaryBox)) {
        return this.isViewportFixedSubtree(ancestor, consume);
      }
      if (ancestor === this.engine.document?.documentElement || ancestor === this.engine.document?.body) break;
      ancestor = ancestor.parentElement;
    }
    return true;
  }

}
