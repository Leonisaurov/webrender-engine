// Sistema de eventos — clase Event con captura/bubbling, preventDefault,
// stopPropagation; dispatch por ruta de nodos; hit-testing sobre el árbol de
// cajas (respeta transforms, scroll y clips aproximados).

import { DomNode, Element, Document, ELEMENT_NODE } from '../dom/nodes';
import { pointInsideBasicClip, pointInsideSvgClipPath } from '../css/clip-path';
import { IDENTITY4, Matrix4, matrix4Multiply, matrix4Translation, parseLengthValue, resolveLength, splitWhitespaceTopLevel } from '../css/values';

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
  // form
  detail: any = null;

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
      relatedTarget: init.relatedTarget ?? null,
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
  composedPath(): any[] {
    const path: any[] = [];
    let node: DomNode | null = this.target;
    while (node) {
      path.push(node);
      node = node.parentNode;
    }
    return path;
  }
  get srcElement(): any { return this.target; }
}

/** Construye la ruta de captura/bubbling desde target hasta la raíz. */
function eventPath(target: DomNode): DomNode[] {
  const path: DomNode[] = [];
  let node: DomNode | null = target;
  while (node) {
    path.push(node);
    node = node.parentNode;
  }
  return path; // [target, ..., document]
}

/**
 * Dispatch completo: fase captura (raíz→target), fase target, fase bubbling
 * (target→raíz). Devuelve false si preventDefault fue llamado.
 */
export function dispatchEvent(target: DomNode, event: EngineEvent): boolean {
  if (!target) return true;
  const path = eventPath(target);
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
      invokeListeners(node, event, true);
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
        invokeListeners(node, event, false);
        if (event.propagationStopped) break;
      }
    }
    return !event.defaultPrevented;
  } finally {
    event.currentTarget = null;
    event.eventPhase = 0;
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
}

interface HitCtx {
  rootScrollX: number;
  rootScrollY: number;
  scrollStack: Array<{ x: number; y: number }>;
}

function transformOrigin(box: any): { x: number; y: number; z: number } {
  const parts = splitWhitespaceTopLevel(box.style?.get('transform-origin') || '50% 50%');
  const reference = box.transformReferenceBox?.() ?? { x: 0, y: 0, width: box.width, height: box.height };
  let x = parts[0] ?? '50%', y = parts[1] ?? '50%', z = parts[2] ?? '0px';
  if (parts.length === 1) {
    if (/^(top|bottom)$/i.test(x)) { y = x; x = '50%'; }
    else y = '50%';
  } else if (/^(top|bottom)$/i.test(x) && /^(left|right)$/i.test(y)) [x, y] = [y, x];
  const resolve = (raw: string, axis: 'x' | 'y' | 'z', size: number): number => {
    const keyword = raw.toLowerCase();
    if (keyword === 'center') return size / 2;
    if (keyword === 'left' || keyword === 'top') return 0;
    if (keyword === 'right' || keyword === 'bottom') return size;
    if (raw.endsWith('%') && axis !== 'z') return (Number.parseFloat(raw) || 0) * size / 100;
    const node = parseLengthValue(raw);
    return node ? resolveLength(node, {
      fontSize: box.style.fontSizePx,
      rootFontSize: box.style.rootFontSizeRef ?? 16,
      viewportW: box.style.viewportRef?.width ?? 1280,
      viewportH: box.style.viewportRef?.height ?? 800,
      queryContainerW: box.style.queryContainerSizes?.width,
      queryContainerH: box.style.queryContainerSizes?.height,
      queryContainerI: box.style.queryContainerSizes?.inline,
      queryContainerB: box.style.queryContainerSizes?.block,
      containerW: reference.width, containerH: reference.height,
    }, axis === 'y' ? 'y' : 'x') ?? 0 : 0;
  };
  return {
    x: reference.x + resolve(x, 'x', reference.width),
    y: reference.y + resolve(y, 'y', reference.height),
    z: resolve(z, 'z', 0),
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
  const parts = splitWhitespaceTopLevel(box.style.get('perspective-origin') || '50% 50%');
  let x = '50%', y = '50%';
  const horizontal = (value: string) => /^(left|right)$/i.test(value);
  const vertical = (value: string) => /^(top|bottom)$/i.test(value);
  if (parts.length === 1) {
    if (vertical(parts[0])) y = parts[0]; else x = parts[0];
  } else if (parts.length >= 2) {
    const [first, second] = parts;
    if (horizontal(first) && vertical(second)) { x = first; y = second; }
    else if (vertical(first) && horizontal(second)) { x = second; y = first; }
    else if (horizontal(first)) { x = first; y = second; }
    else if (vertical(first)) { x = second; y = first; }
    else if (horizontal(second)) { x = second; y = first; }
    else { x = first; y = second; }
  }
  const position = (value: string, size: number, axis: 'x' | 'y') => {
    const keyword = value.toLowerCase();
    if (keyword === 'center') return size / 2;
    if (keyword === 'left' || keyword === 'top') return 0;
    if (keyword === 'right' || keyword === 'bottom') return size;
    if (value.endsWith('%')) return (Number.parseFloat(value) || 0) * size / 100;
    const node = parseLengthValue(value);
    return node ? resolveLength(node, context, axis) ?? size / 2 : size / 2;
  };
  const matrix: Matrix4 = [...IDENTITY4];
  matrix[11] = -1 / distance;
  const ox = box.x + position(x, box.width, 'x'), oy = box.y + position(y, box.height, 'y');
  return matrix4Multiply(matrix4Translation(ox, oy, 0), matrix4Multiply(matrix, matrix4Translation(-ox, -oy, 0)));
}

function boxTransformMatrix(box: any, parentPerspective: Matrix4 | null): Matrix4 | null {
  const local = box.transform3D as Matrix4 | null;
  if (!local) return null;
  const origin = transformOrigin(box);
  const around = matrix4Multiply(
    matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
    matrix4Multiply(local, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
  );
  return parentPerspective ? matrix4Multiply(parentPerspective, around) : around;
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
  const style = box.style;
  if (!style || style.get('transform-style') !== 'preserve-3d') return false;
  return (box.opacity ?? style.opacity ?? 1) >= 1 &&
    (style.get('filter') || 'none') === 'none' &&
    (style.get('backdrop-filter') || style.get('-webkit-backdrop-filter') || 'none') === 'none' &&
    (style.get('clip-path') || 'none') === 'none' &&
    (style.get('mask-image') || style.get('-webkit-mask-image') || 'none') === 'none' &&
    (style.get('mask-border-source') || 'none') === 'none' &&
    (style.get('mix-blend-mode') || 'normal') === 'normal' &&
    (style.get('isolation') || 'auto') !== 'isolate' &&
    (style.get('clip') || 'auto') === 'auto' &&
    style.get('content-visibility') !== 'hidden' &&
    style.overflowX === 'visible' && style.overflowY === 'visible' &&
    !style.hasContainment('paint') && !box.scroll;
}

function establishesFixedContainingBlock(box: any): boolean {
  const style = box.style;
  return !!style && (
    style.get('transform') !== 'none' || style.get('translate') !== 'none' ||
    style.get('rotate') !== 'none' || style.get('scale') !== 'none' ||
    style.get('perspective') !== 'none' || style.get('filter') !== 'none' ||
    (style.get('backdrop-filter') || 'none') !== 'none' ||
    (style.get('-webkit-backdrop-filter') || 'none') !== 'none' ||
    style.hasContainment('layout') || style.hasContainment('paint'));
}

/**
 * Busca el elemento en un punto. Recibe coordenadas de documento
 * (docX/docY = clientX + rootScroll) y de viewport (clientX/clientY).
 * Los elementos fixed se comparan en coordenadas de viewport.
 */
export function hitTest(root: any, docX: number, docY: number, clientX: number, clientY: number, rootScrollX: number, rootScrollY: number): HitResult | null {
  const ctx: HitCtx = { rootScrollX, rootScrollY, scrollStack: [] };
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

function hitWalk(
  box: any, docX: number, docY: number, clientX: number, clientY: number, ctx: HitCtx,
  fixedContext = false, ancestorTransforms: Matrix4[] = [], parentPerspective: Matrix4 | null = null,
  fixedToViewport = false,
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
  // scroll acumulado de contenedores interiores
  let offX = 0, offY = 0;
  for (const s of ctx.scrollStack) { offX += s.x; offY += s.y; }

  let bx: number, by: number, px: number, py: number;
  const isFixedToViewport = isFixed && fixedToViewport;
  if (isFixedToViewport) {
    bx = box.x; by = box.y;
    px = clientX; py = clientY;
  } else if (fixedContext) {
    bx = box.x + offX; by = box.y + offY;
    px = clientX + offX; py = clientY + offY;
  } else {
    bx = box.x + offX; by = box.y + offY;
    px = docX + offX; py = docY + offY;
  }

  // Undo ancestor transforms from outermost to innermost so hit testing uses
  // the same untransformed coordinate plane as the layout boxes.
  for (const matrix of ancestorTransforms) {
    const point = inverseProjectedPoint(matrix, px, py);
    if (!point) return null;
    px = point.x; py = point.y;
  }
  const ownTransform = boxTransformMatrix(box, parentPerspective);
  if (ownTransform) {
    const point = inverseProjectedPoint(ownTransform, px, py);
    if (!point) return null;
    if (box.style?.get('backface-visibility') === 'hidden') {
      const origin = transformOrigin(box);
      const projected = [
        [box.x, box.y], [box.x + box.width, box.y],
        [box.x + box.width, box.y + box.height], [box.x, box.y + box.height],
      ].map(([x, y]) => {
        const ax = x - box.x - origin.x, ay = y - box.y - origin.y;
        const { x: ox, y: oy, z: oz } = origin;
        const px0 = box.x + ox + ax, py0 = box.y + oy + ay;
        return { x: px0, y: py0 };
      });
      const screen = projected.map(({ x, y }) => {
        const p = ownTransform;
        const w = p[3] * x + p[7] * y + p[15];
        return Math.abs(w) < 1e-8 ? null : {
          x: (p[0] * x + p[4] * y + p[12]) / w,
          y: (p[1] * x + p[5] * y + p[13]) / w,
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
  const childTransforms = ownTransform ? [...ancestorTransforms, ownTransform] : ancestorTransforms;
  const childPerspective = perspectiveForBox(box);

  const clipPath = box.style?.get('clip-path');
  if (clipPath && clipPath !== 'none') {
    const svgClipHit = clipPath.trim().toLowerCase().startsWith('url(')
      ? pointInsideSvgClipPath(box, clipPath, px, py, bx, by)
      : null;
    if (svgClipHit === false || svgClipHit === null && pointInsideBasicClip(box, clipPath, px, py, bx, by) === false) return null;
  }

  const inSelf = px >= bx && px <= bx + box.width && py >= by && py <= by + box.height;
  const clips = box.style && (box.style.overflowY !== 'visible' || box.style.overflowX !== 'visible');
  if (clips && !inSelf) return null;

  const hiddenContents = box.style?.get('content-visibility') === 'hidden';
  const paintContained = box.style?.hasContainment('paint') === true;
  const paddingBox = {
    left: bx + (box.borders?.[3]?.width ?? 0),
    top: by + (box.borders?.[0]?.width ?? 0),
    right: bx + box.width - (box.borders?.[1]?.width ?? 0),
    bottom: by + box.height - (box.borders?.[2]?.width ?? 0),
  };
  const insidePaintClip = !paintContained ||
    px >= paddingBox.left && px <= paddingBox.right && py >= paddingBox.top && py <= paddingBox.bottom;
  const children: any[] = hiddenContents || !insidePaintClip ? [] : box.children ?? [];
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

  const enterScroll = (b: any) => {
    if (b.scroll) ctx.scrollStack.push({ x: -b.scroll.x, y: -b.scroll.y });
    else ctx.scrollStack.push({ x: 0, y: 0 });
  };
  const exitScroll = () => ctx.scrollStack.pop();
  const childFixedContext = fixedContext || isFixedToViewport;
  const childFixedToViewport = (child: any) => child.positioned === 'fixed' && !establishesFixedContainingBlock(box);

  const mkResult = (el: any): HitResult => {
    // los items anónimos de texto (flex/grid) apuntan a su contenedor real
    while (el && (el as any)._isAnonymousText && (el as any)._owner) {
      el = (el as any)._owner;
    }
    return {
      element: el,
      docX, docY, clientX, clientY,
      box,
    };
  };

  // 1) positivos por z (encima)
  for (const child of positives) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext, childTransforms, childPerspective, childFixedToViewport(child));
    exitScroll();
    if (r) return r;
  }
  // 2) atomics inline (se pintan encima del texto del contenedor)
  const atomics = preserve3D ? flow.filter(c => c.isAtomicInline) : flow.filter(c => c.isAtomicInline).reverse();
  for (const child of atomics) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext, childTransforms, childPerspective, childFixedToViewport(child));
    exitScroll();
    if (r) return r;
  }
  // 3) fragmentos de texto del propio box
  for (const frag of (hiddenContents ? [] : box.fragments ?? []).slice().reverse()) {
    let fx = frag.x + offX, fyTop = frag.y - box.style.fontSizePx * 1.0 + offY;
    if (isFixed && !box._topLayerModal) { fx += ctx.rootScrollX; fyTop += ctx.rootScrollY; }
    const fyBottom = fyTop + box.style.fontSizePx * 1.4;
    if (px >= fx && px <= fx + frag.width && py >= fyTop && py <= fyBottom) {
      return mkResult(frag.element);
    }
  }
  // 4) resto del flujo en orden inverso
  const rest = preserve3D ? flow.filter(c => !c.isAtomicInline) : flow.filter(c => !c.isAtomicInline).reverse();
  for (const child of rest) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext, childTransforms, childPerspective, childFixedToViewport(child));
    exitScroll();
    if (r) return r;
  }
  // 5) negativos
  for (const child of negatives) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext, childTransforms, childPerspective, childFixedToViewport(child));
    exitScroll();
    if (r) return r;
  }
  // 6) el propio box
  if (inSelf && box.element && box.element.nodeType === ELEMENT_NODE && !box.isAnonymous && box.style?.get('pointer-events') !== 'none') {
    return mkResult(box.element);
  }
  return null;
}

/** ¿El elemento acepta foco? */
export function isFocusable(el: Element): boolean {
  if (el.hasAttribute('tabindex')) return true;
  const tag = el.tagName;
  if (['input', 'textarea', 'select', 'button', 'a'].includes(tag)) {
    return !el.disabled && !(tag === 'a' && !el.hasAttribute('href'));
  }
  return false;
}
