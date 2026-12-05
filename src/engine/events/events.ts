// Sistema de eventos — clase Event con captura/bubbling, preventDefault,
// stopPropagation; dispatch por ruta de nodos; hit-testing sobre el árbol de
// cajas (respeta transforms, scroll y clips aproximados).

import { DomNode, Element, Document, ELEMENT_NODE } from '../dom/nodes';
import { pointInsideBasicClip, pointInsideSvgClipPath } from '../css/clip-path';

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
    const hit = hitWalk(top, docX, docY, clientX, clientY, ctx);
    return hit ?? { element: top.element, docX, docY, clientX, clientY, box: top };
  }
  // El pintor compone los fixed del containing block inicial después de toda
  // la página; deben recibir primero el hit-test, en orden de pintura inverso.
  const fixed: any[] = root?._rootAbsoluteBoxes ?? [];
  for (let i = fixed.length - 1; i >= 0; i--) {
    const hit = hitWalk(fixed[i], docX, docY, clientX, clientY, ctx);
    if (hit) return hit;
  }
  return hitWalk(root, docX, docY, clientX, clientY, ctx);
}

function hitWalk(box: any, docX: number, docY: number, clientX: number, clientY: number, ctx: HitCtx, fixedContext = false): HitResult | null {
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
  if (isFixed) {
    bx = box.x; by = box.y;
    px = clientX; py = clientY;
  } else if (fixedContext) {
    bx = box.x + offX; by = box.y + offY;
    px = clientX + offX; py = clientY + offY;
  } else {
    bx = box.x + offX; by = box.y + offY;
    px = docX + offX; py = docY + offY;
  }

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
  const positives = children.filter(c => c.zIndex !== 'auto' && typeof c.zIndex === 'number' && c.zIndex > 0)
    .sort((a, b) => b.zIndex - a.zIndex);
  const negatives = children.filter(c => c.zIndex !== 'auto' && typeof c.zIndex === 'number' && c.zIndex < 0)
    .sort((a, b) => a.zIndex - b.zIndex);
  const posSet = new Set(positives);
  const negSet = new Set(negatives);
  const flow = children.filter(c => !posSet.has(c) && !negSet.has(c));

  const enterScroll = (b: any) => {
    if (b.scroll) ctx.scrollStack.push({ x: -b.scroll.x, y: -b.scroll.y });
    else ctx.scrollStack.push({ x: 0, y: 0 });
  };
  const exitScroll = () => ctx.scrollStack.pop();
  const childFixedContext = fixedContext || isFixed;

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
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext);
    exitScroll();
    if (r) return r;
  }
  // 2) atomics inline (se pintan encima del texto del contenedor)
  const atomics = flow.filter(c => c.isAtomicInline).reverse();
  for (const child of atomics) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext);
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
  const rest = flow.filter(c => !c.isAtomicInline).reverse();
  for (const child of rest) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext);
    exitScroll();
    if (r) return r;
  }
  // 5) negativos
  for (const child of negatives) {
    enterScroll(child);
    const r = hitWalk(child, docX, docY, clientX, clientY, ctx, childFixedContext);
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
