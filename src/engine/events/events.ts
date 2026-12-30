// Sistema de eventos — clase Event con captura/bubbling, preventDefault,
// stopPropagation; dispatch por ruta de nodos; hit-testing sobre el árbol de
// cajas (respeta transforms, scroll y clips aproximados).

import { DomNode, Element, Document, ELEMENT_NODE } from '../dom/nodes';
import { pointInsideBasicClip, pointInsideSvgClipPath } from '../css/clip-path';
import { hitTestSvgSubtreeAll } from '../svg/svgrender';
import { getOverflowClipGeometry, pointInsideOverflowClip } from '../layout/box';
import { IDENTITY4, Matrix4, matrix4Multiply, matrix4Translation, parseLengthValue, resolveCssPosition, resolveCssTransformOrigin, resolveLength } from '../css/values';
import { hasPreserved3DContext } from '../css/preserve-3d';
import { establishesFixedContainingBlock } from '../css/containing-block';

export class EngineEvent {
  type: string;
  target: any = null;
  currentTarget: any = null;
  eventPhase: number = 0; // 1 capture, 2 target, 3 bubble
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  propagationStopped = false;
  immediateStopped = false;
  /** Immutable-in-flight path snapshot, including Window for connected nodes. */
  _dispatchPath: any[] | null = null;
  // propiedades de ratón/puntero
  clientX = 0;
  clientY = 0;
  pageX = 0;
  pageY = 0;
  button = 0;
  buttons = 0;
  altKey = false;
  ctrlKey = false;
  shiftKey = false;
  metaKey = false;
  relatedTarget: any = null;
  // teclado
  key = '';
  code = '';
  repeat = false;
  // wheel
  deltaX = 0;
  deltaY = 0;
  deltaMode = 0;
  // input
  data: string | null = null;
  inputType = '';
  // Pointer Events
  pointerId = 0;
  pointerType = '';
  isPrimary = false;
  width = 1;
  height = 1;
  pressure = 0;
  tangentialPressure = 0;
  tiltX = 0;
  tiltY = 0;
  twist = 0;
  // form
  detail: any = null;
  submitter: any = null;
  touches: any[] = [];
  targetTouches: any[] = [];
  changedTouches: any[] = [];

  static bubbling = new Set([
    'click', 'dblclick', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout',
    'wheel', 'keydown', 'keyup',
    'input', 'change', 'submit', 'reset', 'focusin', 'focusout',
    'invalid', 'error', 'pointerdown', 'pointerup', 'pointermove',
    'contextmenu',
  ]);

  constructor(type: string, init: any = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? EngineEvent.bubbling.has(type);
    this.cancelable = init.cancelable ?? ((!['scroll', 'input', 'mousemove', 'pointermove', 'wheel'].includes(type)) || type === 'wheel' || type === 'submit' || type === 'keydown');
    if (type === 'wheel') this.cancelable = true;
    if (type === 'input') this.cancelable = false;
    Object.assign(this, {
      clientX: init.clientX ?? 0, clientY: init.clientY ?? 0,
      pageX: init.pageX ?? init.clientX ?? 0, pageY: init.pageY ?? init.clientY ?? 0,
      button: init.button ?? 0, buttons: init.buttons ?? 0,
      altKey: init.altKey ?? false, ctrlKey: init.ctrlKey ?? false,
      shiftKey: init.shiftKey ?? false, metaKey: init.metaKey ?? false,
      key: init.key ?? '', code: init.code ?? '', repeat: init.repeat ?? false,
      deltaX: init.deltaX ?? 0, deltaY: init.deltaY ?? 0, deltaMode: init.deltaMode ?? 0,
      data: init.data ?? null, inputType: init.inputType ?? '', detail: init.detail ?? null,
      relatedTarget: init.relatedTarget ?? null, submitter: init.submitter ?? null,
      pointerId: init.pointerId ?? 0, pointerType: init.pointerType ?? '',
      isPrimary: init.isPrimary ?? false, width: init.width ?? 1, height: init.height ?? 1,
      pressure: init.pressure ?? 0, tangentialPressure: init.tangentialPressure ?? 0,
      tiltX: init.tiltX ?? 0, tiltY: init.tiltY ?? 0, twist: init.twist ?? 0,
      touches: Array.isArray(init.touches) ? init.touches.slice(0, 10) : [],
      targetTouches: Array.isArray(init.targetTouches) ? init.targetTouches.slice(0, 10) : [],
      changedTouches: Array.isArray(init.changedTouches) ? init.changedTouches.slice(0, 10) : [],
    });
  }

  preventDefault(): void {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.propagationStopped = true;
  }
  stopImmediatePropagation(): void {
    this.propagationStopped = true;
    this.immediateStopped = true;
  }
  composedPath(maxNodes?: number): any[] {
    if (this._dispatchPath) {
      if (maxNodes !== undefined && this._dispatchPath.length > maxNodes) {
        throw new Error(`Event composedPath exceeds the ${maxNodes}-node limit`);
      }
      return [...this._dispatchPath];
    }
    const path: any[] = [];
    let node: any = this.target;
    while (node) {
      if (maxNodes !== undefined && path.length >= maxNodes) {
        throw new Error(`Event composedPath exceeds the ${maxNodes}-node limit`);
      }
      path.push(node);
      node = node.parentNode ?? null;
    }
    return path;
  }
  get srcElement(): any { return this.target; }
}

export class EnginePopStateEvent extends EngineEvent {
  readonly state: string | number | boolean | null;

  constructor(type = 'popstate', init: { bubbles?: boolean; cancelable?: boolean; state?: string | number | boolean | null } = {}) {
    super(type, {
      bubbles: init.bubbles ?? false,
      cancelable: init.cancelable ?? false,
    });
    const state = init.state ?? null;
    if (state !== null && typeof state !== 'string' && typeof state !== 'boolean'
      && (typeof state !== 'number' || !Number.isFinite(state))) {
      throw new TypeError('PopStateEvent state supports only null, strings, booleans and finite numbers');
    }
    this.state = state;
  }
}

/** Same-document fragment traversal event; URLs are kept as complete strings. */

export class EngineHashChangeEvent extends EngineEvent {
  readonly oldURL: string;
  readonly newURL: string;

  constructor(type = 'hashchange', init: { bubbles?: boolean; cancelable?: boolean; oldURL?: string; newURL?: string } = {}) {
    super(type, {
      bubbles: init.bubbles ?? false,
      cancelable: init.cancelable ?? false,
    });
    this.oldURL = init.oldURL ?? '';
    this.newURL = init.newURL ?? '';
  }
}


/** Construye la ruta de captura/bubbling desde target hasta la raíz. */
function eventPath(target: DomNode): any[] {
  const path: any[] = [];
  let node: DomNode | null = target;
  while (node) {
    path.push(node);
    node = node.parentNode;
  }
  const root = path[path.length - 1];
  if (root instanceof Document) {
    const engine = root._engine as any;
    if (engine?.document === root && engine.windowEventTarget) path.push(engine.windowEventTarget);
  }
  return path; // [target, ..., document, window?]
}

/**
 * Dispatch completo: fase captura (raíz→target), fase target, fase bubbling
 * (target→raíz). Devuelve false si preventDefault fue llamado.
 */
export function dispatchEvent(target: DomNode, event: EngineEvent): boolean {
  if (!target) return true;
  const ownerDocument = target.nodeType === 9 ? target as unknown as Document : target.ownerDocument;
  const runtime = (ownerDocument as any)?._engine?.scriptRuntime;
  if (typeof runtime?.runHostTask === 'function') {
    return runtime.runHostTask(() => dispatchEventInTask(target, event));
  }
  return dispatchEventInTask(target, event);
}

function dispatchEventInTask(target: DomNode, event: EngineEvent): boolean {
  const path = eventPath(target);
  event._dispatchPath = path;
  const windowTarget = path[path.length - 1]?.__auroraWindowTarget ? path[path.length - 1] : null;
  const document = windowTarget ? path[path.length - 2] as Document : null;
  const engine = document?._engine as any;
  event.target = target;
  // A completed Event may be dispatched again. Propagation flags belong to
  // one dispatch; canceled/defaultPrevented state is intentionally retained.
  event.propagationStopped = false;
  event.immediateStopped = false;

  try {
    // Captura: una detención aquí evita llegar al objetivo, pero no interrumpe
    // los listeners restantes del mismo nodo (invokeListeners los termina).
    event.eventPhase = 1;
    let stoppedBeforeTarget = false;
    for (let i = path.length - 1; i > 0; i--) {
      const node = path[i];
      event.currentTarget = node;
      if (node?.__auroraWindowTarget) {
        engine?.scriptRuntime?.fireWindowEvent(event, false, 1);
        if (!event.immediateStopped) engine?.luaRuntime?.dispatchWindowEvent(event, false, 1, true);
      } else invokeListeners(node, event, true);
      if (event.propagationStopped) { stoppedBeforeTarget = true; break; }
    }
    if (stoppedBeforeTarget) return !event.defaultPrevented;

    // En target corren ambos grupos de listeners. stopPropagation solo evita
    // avanzar a sus ancestros; stopImmediatePropagation también cancela el
    // segundo grupo y el resto de listeners del objetivo.
    event.eventPhase = 2;
    event.currentTarget = target;
    invokeListeners(target, event, true);
    if (!event.immediateStopped) invokeListeners(target, event, false);

    // Bubbling
    if (event.bubbles && !event.propagationStopped) {
      event.eventPhase = 3;
      for (let i = 1; i < path.length; i++) {
        const node = path[i];
        event.currentTarget = node;
        if (node?.__auroraWindowTarget) {
          engine?.scriptRuntime?.fireWindowEvent(event, false, 3);
          if (!event.immediateStopped) engine?.luaRuntime?.dispatchWindowEvent(event, false, 3, true);
        } else invokeListeners(node, event, false);
        if (event.propagationStopped) break;
      }
    }
    return !event.defaultPrevented;
  } finally {
    event.currentTarget = null;
    event.eventPhase = 0;
    event._dispatchPath = null;
  }
}

function invokeListeners(node: DomNode, event: EngineEvent, capture: boolean) {
  if (!node._listeners) return;
  const list = node._listeners.get(event.type);
  if (!list) return;
  for (const record of [...list]) {
    if (record.capture !== capture) continue;
    if (record.removed) continue;
    try {
      record.fn(event);
    } catch (err: any) {
      // Los errores de listeners no deben romper el motor; se reportan
      if ((node as any)._engine) {
        (node as any)._engine.reportError?.(err, 'listener:' + event.type);
      } else {
        console.error('Error en listener', event.type, err);
      }
    }
    if (record.once) {
      record.removed = true;
      const idx = list.indexOf(record);
      if (idx >= 0) list.splice(idx, 1);
    }
    if (event.immediateStopped) break;
  }
}

// ---------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------
export interface HitResult {
  element: Element;
  /** coordenadas documento */
  docX: number;
  docY: number;
  /** coordenadas viewport (resta el scroll del root) */
  clientX: number;
  clientY: number;
  box: any;
  /** Point after inverse CSS transforms and scrolling, in box layout coordinates. */
  localX?: number;
  localY?: number;
}

interface HitCtx {
  rootScrollX: number;
  rootScrollY: number;
}

function transformOrigin(box: any): { x: number; y: number; z: number } {
  const reference = box.transformReferenceBox?.() ?? { x: 0, y: 0, width: box.width, height: box.height };
  const origin = resolveCssTransformOrigin(box.style?.get('transform-origin') || '50% 50%',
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

function perspectiveForBox(box: any): Matrix4 | null {
  const raw = box.style?.get('perspective')?.trim();
  if (!raw || raw === 'none') return null;
  const length = parseLengthValue(raw);
  if (!length || length.type === 'keyword' || length.type === 'percent') return null;
  const context = {
    fontSize: box.style.fontSizePx,
    rootFontSize: box.style.rootFontSizeRef ?? 16,
    viewportW: box.style.viewportRef?.width ?? 1280,
    viewportH: box.style.viewportRef?.height ?? 800,
    queryContainerW: box.style.queryContainerSizes?.width,
    queryContainerH: box.style.queryContainerSizes?.height,
    queryContainerI: box.style.queryContainerSizes?.inline,
    queryContainerB: box.style.queryContainerSizes?.block,
    containerW: box.width, containerH: box.height,
  };
  const distance = resolveLength(length, context);
  if (distance === null || distance <= 0) return null;
  const origin = resolveCssPosition(box.style.get('perspective-origin') || '50% 50%', box.width, box.height, context)
    ?? { x: box.width / 2, y: box.height / 2 };
  const matrix: Matrix4 = [...IDENTITY4];
  matrix[11] = -1 / distance;
  const ox = box.x + origin.x, oy = box.y + origin.y;
  return matrix4Multiply(matrix4Translation(ox, oy, 0), matrix4Multiply(matrix, matrix4Translation(-ox, -oy, 0)));
}

const FLATTEN_3D: Matrix4 = (() => {
  const matrix = [...IDENTITY4] as Matrix4;
  matrix[10] = 0;
  return matrix;
})();

function boxTransformMatrix(
  box: any, parentPerspective: Matrix4 | null, flattenAtParent = false,
  parentScroll: { x: number; y: number } | null = null,
): Matrix4 | null {
  const local = box.transform3D as Matrix4 | null;
  if (!local && !parentPerspective && !flattenAtParent && !parentScroll) return null;
  let around = [...IDENTITY4] as Matrix4;
  if (local) {
    const origin = transformOrigin(box);
    around = matrix4Multiply(
      matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
      matrix4Multiply(local, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
    );
  }
  let result = around;
  if (parentScroll) result = matrix4Multiply(matrix4Translation(-parentScroll.x, -parentScroll.y, 0), result);
  if (parentPerspective) result = matrix4Multiply(parentPerspective, result);
  if (flattenAtParent) result = matrix4Multiply(FLATTEN_3D, result);
  return result;
}

function transformHomogeneousPoint(matrix: Matrix4, point: { x: number; y: number; z: number; w: number }) {
  return {
    x: matrix[0] * point.x + matrix[4] * point.y + matrix[8] * point.z + matrix[12] * point.w,
    y: matrix[1] * point.x + matrix[5] * point.y + matrix[9] * point.z + matrix[13] * point.w,
    z: matrix[2] * point.x + matrix[6] * point.y + matrix[10] * point.z + matrix[14] * point.w,
    w: matrix[3] * point.x + matrix[7] * point.y + matrix[11] * point.z + matrix[15] * point.w,
  };
}

function inverseProjectedPoint(matrix: Matrix4, x: number, y: number): { x: number; y: number } | null {
  const a = matrix[0], b = matrix[4], c = matrix[12];
  const d = matrix[1], e = matrix[5], f = matrix[13];
  const g = matrix[3], h = matrix[7], i = matrix[15];
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
  const D = f * g - d * i, E = a * i - c * g, F = c * d - a * f;
  const G = d * h - e * g, H = b * g - a * h, I = a * e - b * d;
  const determinant = a * A + b * D + c * G;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-10) return null;
  const nx = (A * x + B * y + C) / determinant;
  const ny = (D * x + E * y + F) / determinant;
  const nw = (G * x + H * y + I) / determinant;
  if (!Number.isFinite(nx + ny + nw) || Math.abs(nw) < 1e-10) return null;
  return { x: nx / nw, y: ny / nw };
}

function projectedDepth(matrix: Matrix4, x: number, y: number): number {
  const w = matrix[3] * x + matrix[7] * y + matrix[15];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-10) return 0;
  return (matrix[2] * x + matrix[6] * y + matrix[10] * 0 + matrix[14]) / w;
}

function preserves3D(box: any): boolean {
  return hasPreserved3DContext(box);
}

/**
 * Busca el elemento en un punto. Recibe coordenadas de documento
 * (docX/docY = clientX + rootScroll) y de viewport (clientX/clientY).
 * Los elementos fixed se comparan en coordenadas de viewport.
 */
export function hitTest(root: any, docX: number, docY: number, clientX: number, clientY: number, rootScrollX: number, rootScrollY: number): HitResult | null {
  const ctx: HitCtx = { rootScrollX, rootScrollY };
  // Modal dialogs leave their DOM parent for painting and hit-testing while
  // retaining their DOM ancestry for event propagation. The top modal also
  // consumes hits on its backdrop so underlying page content stays inert.
  const modals: any[] = root?._rootModalBoxes ?? [];
  if (modals.length) {
    const top = modals[modals.length - 1];
    const hit = hitWalk(top, docX, docY, clientX, clientY, ctx, false, [], null, top.positioned === 'fixed');
    return hit ?? { element: top.element, docX, docY, clientX, clientY, box: top };
  }
  // El pintor compone los fixed del containing block inicial después de toda
  // la página; deben recibir primero el hit-test, en orden de pintura inverso.
  const fixed: any[] = root?._rootAbsoluteBoxes ?? [];
  for (let i = fixed.length - 1; i >= 0; i--) {
    const hit = hitWalk(fixed[i], docX, docY, clientX, clientY, ctx, false, [], null, fixed[i].positioned === 'fixed');
    if (hit) return hit;
  }
  return hitWalk(root, docX, docY, clientX, clientY, ctx);
}

/** Returns every hittable box in reverse paint order for CSSOM View. */
export function hitTestAll(root: any, docX: number, docY: number, clientX: number, clientY: number,
  rootScrollX: number, rootScrollY: number): HitResult[] {
  const hits: HitResult[] = [];
  const ctx: HitCtx = { rootScrollX, rootScrollY };
  const modals: any[] = root?._rootModalBoxes ?? [];
  if (modals.length) {
    const top = modals[modals.length - 1];
    hitWalk(top, docX, docY, clientX, clientY, ctx, false, [], null, top.positioned === 'fixed', false, null, hits);
    if (!hits.length) hits.push({ element: top.element, docX, docY, clientX, clientY, box: top });
    return hits;
  }
  const fixed: any[] = root?._rootAbsoluteBoxes ?? [];
  for (let i = fixed.length - 1; i >= 0; i--) {
    hitWalk(fixed[i], docX, docY, clientX, clientY, ctx, false, [], null, fixed[i].positioned === 'fixed', false, null, hits);
  }
  hitWalk(root, docX, docY, clientX, clientY, ctx, false, [], null, false, false, null, hits);
  const seen = new Set<Element>();
  return hits.filter(hit => !seen.has(hit.element) && !!seen.add(hit.element));
}

function hitWalk(
  box: any, docX: number, docY: number, clientX: number, clientY: number, ctx: HitCtx,
  fixedContext = false, ancestorTransforms: Matrix4[] = [], parentPerspective: Matrix4 | null = null,
  fixedToViewport = false, flattenAtParent = false, parentScroll: { x: number; y: number } | null = null,
  collectAll?: HitResult[],
): HitResult | null {
  // elementos con visibility: hidden no reciben eventos (CSS §11: los hijos
  // con visibility visible SÍ, pero este motor no los separa aún)
  if (box.style && box.style.get('visibility') === 'hidden') return null;
  if (box.display === 'none') return null;
  let ancestor = box.element?.parentElement;
  while (ancestor) {
    if (ancestor._computedStyle?.get('content-visibility') === 'hidden') return null;
    ancestor = ancestor.parentElement;
  }
  const isFixed = box.positioned === 'fixed';
  let bx: number, by: number, px: number, py: number;
  const isFixedToViewport = isFixed && fixedToViewport;
  if (isFixedToViewport) {
    bx = box.x; by = box.y;
    px = clientX; py = clientY;
  } else if (fixedContext) {
    bx = box.x; by = box.y;
    px = clientX; py = clientY;
  } else {
    bx = box.x; by = box.y;
    px = docX; py = docY;
  }

  const ownTransform = boxTransformMatrix(box, parentPerspective, flattenAtParent, parentScroll);
  const childTransforms = ownTransform ? [...ancestorTransforms, ownTransform] : ancestorTransforms;
  let worldHitTransform: Matrix4 | null = null;
  for (const matrix of childTransforms) {
    worldHitTransform = worldHitTransform
      ? matrix4Multiply(worldHitTransform, matrix)
      : matrix;
  }
  if (worldHitTransform) {
    // Invert the complete planar mapping in one step. In preserve-3d chains,
    // an intermediate ancestor can carry nonzero Z into the next transform;
    // inverting each ancestor as a separate 2D homography incorrectly drops
    // that depth. Flattening boundaries are already part of the composed map.
    const point = inverseProjectedPoint(worldHitTransform, px, py);
    if (!point) return null;
    let cameraPoint = { x: point.x, y: point.y, z: 0, w: 1 };
    for (const matrix of childTransforms) {
      cameraPoint = transformHomogeneousPoint(matrix, cameraPoint);
      // The inverse projective map also contains the back half of the plane;
      // CSS clips it at every camera plane in the transform chain.
      if (!Number.isFinite(cameraPoint.x + cameraPoint.y + cameraPoint.z + cameraPoint.w) || cameraPoint.w <= 1e-8) return null;
    }
    if (box.style?.get('backface-visibility') === 'hidden') {
      const screen = [
        [box.x, box.y], [box.x + box.width, box.y],
        [box.x + box.width, box.y + box.height], [box.x, box.y + box.height],
      ].map(([x, y]) => {
        const projected = transformHomogeneousPoint(worldHitTransform!, { x, y, z: 0, w: 1 });
        return Math.abs(projected.w) < 1e-8 ? null : {
          x: projected.x / projected.w,
          y: projected.y / projected.w,
        };
      });
      if (screen.every(Boolean)) {
        let area = 0;
        for (let i = 0; i < screen.length; i++) {
          const a = screen[i]!, b = screen[(i + 1) % screen.length]!;
          area += a.x * b.y - b.x * a.y;
        }
        if (area < -1e-7) return null;
      }
    }
    px = point.x; py = point.y;
  }
  const childPerspective = perspectiveForBox(box);
  const childFlattenAtParent = !preserves3D(box);

  const clipPath = box.style?.get('clip-path');
  if (clipPath && clipPath !== 'none') {
    const svgClipHit = clipPath.trim().toLowerCase().startsWith('url(')
      ? pointInsideSvgClipPath(box, clipPath, px, py, bx, by)
      : null;
    if (svgClipHit === false || svgClipHit === null && pointInsideBasicClip(box, clipPath, px, py, bx, by) === false) return null;
  }

  const inSelf = box.multiColumnFragments?.length
    ? box.multiColumnFragments.some((fragment: { x: number; y: number; width: number; height: number }) =>
      px >= fragment.x && px <= fragment.x + fragment.width &&
      py >= fragment.y && py <= fragment.y + fragment.height)
    : px >= bx && px <= bx + box.width && py >= by && py <= by + box.height;
  const hiddenContents = box.style?.get('content-visibility') === 'hidden';
  const overflowClip = getOverflowClipGeometry(box);
  const insideOverflowClip = !overflowClip || pointInsideOverflowClip(overflowClip, px, py);
  const children: any[] = hiddenContents || !insideOverflowClip ? [] : box.children ?? [];
  const preserve3D = preserves3D(box);
  let preserve3DWorld: Matrix4 | null = null;
  if (preserve3D) {
    let world = [...IDENTITY4] as Matrix4;
    for (const matrix of ancestorTransforms) world = matrix4Multiply(world, matrix);
    if (ownTransform) world = matrix4Multiply(world, ownTransform);
    else if (parentPerspective) world = matrix4Multiply(world, parentPerspective);
    if (childPerspective) world = matrix4Multiply(world, childPerspective);
    preserve3DWorld = world;
  }
  const depth = (child: any) => {
    const local = boxTransformMatrix(child, null);
    const world = local && preserve3DWorld ? matrix4Multiply(preserve3DWorld, local) : local ?? preserve3DWorld;
    return world ? projectedDepth(world, child.x + child.width / 2, child.y + child.height / 2) : 0;
  };
  const positives = children.filter(c => c.zIndex !== 'auto' && typeof c.zIndex === 'number' && c.zIndex > 0)
    .sort((a, b) => b.zIndex - a.zIndex || (preserve3D ? depth(b) - depth(a) : 0));
  const negatives = children.filter(c => c.zIndex !== 'auto' && typeof c.zIndex === 'number' && c.zIndex < 0)
    .sort((a, b) => a.zIndex - b.zIndex || (preserve3D ? depth(b) - depth(a) : 0));
  const posSet = new Set(positives);
  const negSet = new Set(negatives);
  const flow = children.filter(c => !posSet.has(c) && !negSet.has(c));
  if (preserve3D) flow.sort((a, b) => depth(b) - depth(a));

  const childFixedContext = fixedContext || isFixedToViewport;
  const childFixedToViewport = (child: any) => child.positioned === 'fixed' && !establishesFixedContainingBlock(box);
  const childScroll = (child: any) => childFixedToViewport(child) || !box.scroll
    ? null : { x: box.scroll.x, y: box.scroll.y };

  const mkResult = (el: any): HitResult => {
    // los items anónimos de texto (flex/grid) apuntan a su contenedor real
    while (el && (el as any)._isAnonymousText && (el as any)._owner) {
      el = (el as any)._owner;
    }
    return {
      element: el,
      docX, docY, clientX, clientY,
      localX: px, localY: py,
      box,
    };
  };
  const emit = (result: HitResult): HitResult | null => {
    if (!collectAll) return result;
    collectAll.push(result);
    return null;
  };
  const visit = (child: any) => hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext,
    childTransforms, childPerspective, childFixedToViewport(child), childFlattenAtParent, childScroll(child), collectAll);

  // 1) positivos por z (encima)
  for (const child of positives) {
    const r = visit(child);
    if (r) return r;
  }
  // 2) atomics inline (se pintan encima del texto del contenedor)
  const atomics = preserve3D ? flow.filter(c => c.isAtomicInline) : flow.filter(c => c.isAtomicInline).reverse();
  for (const child of atomics) {
    const r = visit(child);
    if (r) return r;
  }
  // 3) fragmentos de texto del propio box
  for (const frag of (hiddenContents ? [] : box.fragments ?? []).slice().reverse()) {
    let fx = frag.x, fyTop = frag.y - box.style.fontSizePx * 1.0;
    if (isFixed && !box._topLayerModal) { fx += ctx.rootScrollX; fyTop += ctx.rootScrollY; }
    const fyBottom = fyTop + box.style.fontSizePx * 1.4;
    if (px >= fx && px <= fx + frag.width && py >= fyTop && py <= fyBottom) {
      const result = emit(mkResult(frag.element));
      if (result) return result;
    }
  }
  // 4) resto del flujo en orden inverso
  const rest = preserve3D ? flow.filter(c => !c.isAtomicInline) : flow.filter(c => !c.isAtomicInline).reverse();
  for (const child of rest) {
    const r = visit(child);
    if (r) return r;
  }
  // 5) negativos
  for (const child of negatives) {
    const r = visit(child);
    if (r) return r;
  }
  if (inSelf && box.element?.namespace === 'svg' && box.element.tagName === 'svg') {
    const targets = hitTestSvgSubtreeAll(box.element, box.contentX, box.contentY, box.contentW, box.contentH, px, py);
    for (const target of targets) {
      const result = emit(mkResult(target));
      if (result) return result;
    }
  }
  // 6) el propio box
  if (inSelf && box.element && box.element.nodeType === ELEMENT_NODE && !box.isAnonymous && box.style?.get('pointer-events') !== 'none') {
    return emit(mkResult(box.element));
  }
  return null;
}

/** ¿El elemento acepta foco? */
export function isFocusable(el: Element): boolean {
  if (el.hasAttribute('tabindex')) return true;
  const tag = el.tagName;
  if ((tag === 'video' || tag === 'audio') && el.hasAttribute('controls')) return true;
  if (['input', 'textarea', 'select', 'button', 'a'].includes(tag)) {
    return !el.disabled && !(tag === 'a' && !el.hasAttribute('href'));
  }
  return false;
}
