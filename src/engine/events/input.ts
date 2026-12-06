// InputController — conecta los eventos reales del canvas anfitrión con el
// motor: hover, click, teclado, foco, edición de texto, rueda para scroll y
// acciones por defecto (labels, checkboxes, enlaces, submit).

import { Element, ELEMENT_NODE } from '../dom/nodes';
import { EngineEvent, dispatchEvent, hitTest, hitTestAll, isFocusable, HitResult } from './events';
import { Box } from '../layout/box';

export class InputController {
  canvas: HTMLCanvasElement;
  engine: any;
  hoverElement: Element | null = null;
  downElement: Element | null = null;
  downPoint = { x: 0, y: 0 };
  lastPoint = { x: 0, y: 0 };
  private _detach: Array<() => void> = [];

  constructor(canvas: HTMLCanvasElement, engine: any) {
    this.canvas = canvas;
    this.engine = engine;
    this.bind();
  }

  detach() {
    for (const fn of this._detach) fn();
    this._detach = [];
  }

  private on(target: any, type: string, fn: (e: any) => void, opts?: any) {
    target.addEventListener(type, fn, opts);
    this._detach.push(() => target.removeEventListener(type, fn, opts));
  }

  private bind() {
    const canvas = this.canvas;

    const toDoc = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = (e.clientX - rect.left) * (canvas.width / rect.width / (window.devicePixelRatio || 1));
      const clientY = (e.clientY - rect.top) * (canvas.height / rect.height / (window.devicePixelRatio || 1));
      const scroll = this.engine.rootScroll;
      return { clientX, clientY, docX: clientX + scroll.x, docY: clientY + scroll.y };
    };

    this.on(canvas, 'mousemove', (e: MouseEvent) => {
      const p = toDoc(e);
      this.lastPoint = { x: p.clientX, y: p.clientY };
      const hit = this.hit(p);
      const newHover = hit?.element ?? null;
      this.updateHover(newHover, p);
      if (newHover) {
        const ev = new EngineEvent('mousemove', {
          clientX: p.clientX, clientY: p.clientY,
          pageX: p.docX, pageY: p.docY,
          button: e.button, buttons: e.buttons,
          altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
        });
        dispatchEvent(newHover, ev);
        this.engine.requestPaint();
      }
    });

    this.on(canvas, 'mousedown', (e: MouseEvent) => {
      const p = toDoc(e);
      const hit = this.hit(p);
      const target = hit?.element ?? this.engine.document?.documentElement ?? null;
      this.downElement = target;
      this.downPoint = { x: p.clientX, y: p.clientY };
      if (target) {
        // :active
        this.setActiveChain(target, true);
        // foco
        if (isFocusable(target)) {
          this.engine.requestFocus(target);
        } else {
          this.engine.requestFocus(null);
        }
        const ev = new EngineEvent('mousedown', {
          clientX: p.clientX, clientY: p.clientY,
          pageX: p.docX, pageY: p.docY,
          button: e.button, buttons: e.buttons,
          altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
        });
        dispatchEvent(target, ev);
        this.engine.requestPaint();
      }
      e.preventDefault();
    });

    this.on(canvas, 'mouseup', (e: MouseEvent) => {
      const p = toDoc(e);
      const hit = this.hit(p);
      const target = hit?.element ?? this.engine.document?.documentElement ?? null;
      if (this.downElement) {
        this.setActiveChain(this.downElement, false);
        if (target) {
          const upEv = new EngineEvent('mouseup', {
            clientX: p.clientX, clientY: p.clientY,
            pageX: p.docX, pageY: p.docY,
            button: e.button,
          });
          dispatchEvent(target, upEv);
          // click si el down y el up están en el mismo elemento (o ancestro común)
          const dist = Math.hypot(p.clientX - this.downPoint.x, p.clientY - this.downPoint.y);
          if (dist < 6) {
            const clickTarget = this.commonClickable(this.downElement, target) ?? target;
            const clickEv = new EngineEvent('click', {
              clientX: p.clientX, clientY: p.clientY,
              pageX: p.docX, pageY: p.docY,
              button: e.button,
              detail: 1,
            });
            const notPrevented = dispatchEvent(clickTarget, clickEv);
            if (notPrevented) {
              this.defaultClickAction(clickTarget, p);
            }
          }
        }
        this.downElement = null;
        this.engine.requestPaint();
      }
      e.preventDefault();
    });

    this.on(canvas, 'dblclick', (e: MouseEvent) => {
      const p = toDoc(e);
      const hit = this.hit(p);
      if (hit) {
        dispatchEvent(hit.element, new EngineEvent('dblclick', { clientX: p.clientX, clientY: p.clientY, pageX: p.docX, pageY: p.docY, detail: 2 }));
      }
    });

    this.on(canvas, 'contextmenu', (e: MouseEvent) => {
      e.preventDefault();
    });

    this.on(canvas, 'wheel', (e: WheelEvent) => {
      const p = toDoc(e);
      const deltaMode = e.deltaMode;
      let dy = e.deltaY;
      let dx = e.deltaX;
      if (deltaMode === 1) { dy *= 33; dx *= 33; } // líneas → px aprox
      else if (deltaMode === 2) { dy *= 100; dx *= 100; }
      this.engine.scrollAt(p.clientX, p.clientY, dx, dy);
      e.preventDefault();
    }, { passive: false });

    this.on(canvas, 'keydown', (e: KeyboardEvent) => {
      const ev = new EngineEvent('keydown', {
        key: e.key, code: e.code, repeat: e.repeat,
        altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
        bubbles: true, cancelable: true,
      });
      const focused = this.engine.focusedElement ?? this.engine.document?.documentElement ?? null;
      let notPrevented = focused ? dispatchEvent(focused, ev) : !ev.defaultPrevented;
      if (ev.bubbles) {
        this.engine.scriptRuntime?.fireWindowEvent(ev);
        this.engine.luaRuntime?.dispatchWindowEvent(ev);
        notPrevented = notPrevented && !ev.defaultPrevented;
      }
      if (!notPrevented) e.preventDefault();
      if (e.key === 'Escape' || e.key === 'Esc') {
        const openModal = (this.engine.document?.querySelectorAll('dialog') ?? [])
          .filter((dialog: Element) => dialog.hasAttribute('open') && dialog._state.modal)
          .sort((a: Element, b: Element) => (b._state.modalOrder ?? 0) - (a._state.modalOrder ?? 0))[0];
        if (openModal) {
          // Escape solicita el cierre; cancel.preventDefault() permite a la
          // página conservar abierto el diálogo.
          if (notPrevented) {
            const cancel = new EngineEvent('cancel', { bubbles: false, cancelable: true });
            if (dispatchEvent(openModal, cancel)) {
              openModal.removeAttribute('open');
              openModal._state.modal = false;
              this.engine.invalidate('style');
              dispatchEvent(openModal, new EngineEvent('close', { bubbles: false, cancelable: false }));
            }
          }
          e.preventDefault();
          return;
        }
      }
      // edición de texto
      if (focused && (focused.tagName === 'input' || focused.tagName === 'textarea') && !focused.disabled && !focused.readOnly) {
        void focused;
        this.handleTextInput(focused, e, notPrevented);
        e.preventDefault();
        return;
      }
      // tecla /: foco a búsqueda (la página puede manejarla)
      if (notPrevented) {
        // acciones de teclado por defecto: espacio activa botón enfocado
        if (e.key === ' ' && focused && (focused.tagName === 'button' || (focused.tagName === 'input' && ['button', 'submit', 'reset'].includes(focused.type)))) {
          const clickEv = new EngineEvent('click', {});
          const ok = dispatchEvent(focused, clickEv);
          if (ok) this.defaultClickAction(focused, { clientX: 0, clientY: 0, docX: 0, docY: 0 });
          e.preventDefault();
        }
      }
    });

    this.on(canvas, 'keyup', (e: KeyboardEvent) => {
      const ev = new EngineEvent('keyup', {
        key: e.key, code: e.code,
        altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
        bubbles: true, cancelable: true,
      });
      const focused = this.engine.focusedElement ?? this.engine.document?.documentElement ?? null;
      if (focused) dispatchEvent(focused, ev);
      if (ev.bubbles) {
        this.engine.scriptRuntime?.fireWindowEvent(ev);
        this.engine.luaRuntime?.dispatchWindowEvent(ev);
      }
      if (ev.defaultPrevented) e.preventDefault();
    });

    // mantener foco en el canvas para recibir teclado
    canvas.tabIndex = 0;
    canvas.style.outline = 'none';
    this.on(canvas, 'mousedown', () => {
      setTimeout(() => canvas.focus(), 0);
    });
  }

  private handleTextInput(input: Element, e: KeyboardEvent, keyNotPrevented: boolean) {
    void keyNotPrevented;
    const isMultiline = input.tagName === 'textarea';
    let value = input.value ?? '';
    let caret = (input as any)._caret ?? value.length;
    let changed = false;

    const moveCaret = (delta: number) => {
      caret = Math.max(0, Math.min(value.length, caret + delta));
    };

    if (e.key === 'Backspace') {
      if (caret > 0) {
        value = value.slice(0, caret - 1) + value.slice(caret);
        caret--;
        changed = true;
      }
    } else if (e.key === 'Delete') {
      if (caret < value.length) {
        value = value.slice(0, caret) + value.slice(caret + 1);
        changed = true;
      }
    } else if (e.key === 'ArrowLeft') {
      moveCaret(-1);
    } else if (e.key === 'ArrowRight') {
      moveCaret(1);
    } else if (e.key === 'Home') {
      caret = 0;
    } else if (e.key === 'End') {
      caret = value.length;
    } else if (e.key === 'Enter') {
      if (isMultiline) {
        value = value.slice(0, caret) + '\n' + value.slice(caret);
        caret++;
        changed = true;
      } else {
        // envío implícito del formulario
        const form = input.form;
        if (form) {
          const submitBtn = form.querySelector('button[type=submit], input[type=submit]');
          if (submitBtn) {
            const clickEv = new EngineEvent('click', {});
            const ok = dispatchEvent(submitBtn, clickEv);
            if (ok) this.defaultClickAction(submitBtn, { clientX: 0, clientY: 0, docX: 0, docY: 0 });
          }
        }
      }
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      value = value.slice(0, caret) + e.key + value.slice(caret);
      caret++;
      changed = true;
    }

    (input as any)._caret = caret;
    if (changed) {
      input.value = value;
      const inputEv = new EngineEvent('input', { data: e.key, inputType: 'insertText', bubbles: true, cancelable: false });
      dispatchEvent(input, inputEv);
    }
    this.engine.requestPaint();
  }

  private commonClickable(down: Element, up: Element): Element | null {
    // si down es ancestro de up (o viceversa), el objetivo del click es down
    if (down === up) return down;
    if (down.contains(up)) return down;
    if (up.contains(down)) return up;
    // ancestro común
    let p: Element | null = up;
    while (p) {
      if (p.contains(down)) return p;
      p = p.parentElement;
    }
    return (up ?? down) as Element;
  }

  /** Acciones por defecto tras un click no prevenido. */
  defaultClickAction(el: Element, p: { clientX: number; clientY: number; docX: number; docY: number }) {
    void p;
    const tag = el.tagName;
    if (tag === 'a') {
      const href = el.getAttribute('href') ?? '';
      if (href.startsWith('#')) {
        const id = href.slice(1);
        const target = this.engine.document?.getElementById(id);
        if (target) {
          this.engine.scrollElementIntoView(target);
        }
      } else {
        this.engine.navigate(href);
      }
      return;
    }
    if (tag === 'label') {
      const forId = el.getAttribute('for');
      let target: Element | null = forId ? this.engine.document?.getElementById(forId) : null;
      if (!target) {
        target = el.querySelector('input, textarea, select');
      }
      if (target) {
        if (isFocusable(target)) this.engine.requestFocus(target);
        if (target.tagName === 'input' && (target.type === 'checkbox' || target.type === 'radio')) {
          this.activateCheckable(target);
        }
      }
      return;
    }
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
      this.activateCheckable(el);
      return;
    }
    if (tag === 'input' && ['text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(el.type)) {
      this.engine.requestFocus(el);
      return;
    }
    if (tag === 'textarea') {
      this.engine.requestFocus(el);
      return;
    }
    if (tag === 'button' || (tag === 'input' && ['button', 'submit', 'reset'].includes(el.type))) {
      // submit/reset implícitos
      if (el.type === 'submit' || (tag === 'button' && (!el.getAttribute('type') || el.getAttribute('type') === 'submit'))) {
        this.submitFormOf(el);
      } else if (el.type === 'reset' || (tag === 'button' && el.getAttribute('type') === 'reset')) {
        const form = this.closestForm(el);
        if (form) {
          const ev = new EngineEvent('reset', { bubbles: true });
          const ok = dispatchEvent(form, ev);
          if (ok) this.resetForm(form);
        }
      }
      return;
    }
    // botón genérico dentro de form con type implícito submit — cubierto arriba
  }

  private activateCheckable(input: Element) {
    if (input.disabled) return;
    if (input.type === 'radio') {
      // deseleccionar el grupo
      const form = this.closestForm(input);
      const name = input.getAttribute('name');
      const scope: Element = form ?? this.engine.document?.documentElement;
      if (name && scope) {
        for (const other of scope.querySelectorAll(`input[type=radio][name="${name}"]`)) {
          if (other !== input) {
            other.checked = false;
            const changeEv = new EngineEvent('change', { bubbles: true });
            dispatchEvent(other, changeEv);
          }
        }
      }
      input.checked = true;
    } else {
      input.checked = !input.checked;
    }
    const changeEv = new EngineEvent('change', { bubbles: true });
    dispatchEvent(input, changeEv);
    const inputEv = new EngineEvent('input', { bubbles: true, cancelable: false });
    dispatchEvent(input, inputEv);
    this.engine.invalidate('layout');
    this.engine.requestPaint();
  }

  private closestForm(el: Element): Element | null {
    let p = el.parentElement;
    while (p && p.tagName !== 'form') p = p.parentElement;
    return p;
  }

  private submitFormOf(el: Element) {
    const form = this.closestForm(el);
    if (!form) return;
    const ev = new EngineEvent('submit', { bubbles: true, cancelable: true });
    const notPrevented = dispatchEvent(form, ev);
    if (!notPrevented) return;
    // validación nativa si el form la pide
    if (!form.hasAttribute('novalidate')) {
      let firstInvalid: Element | null = null;
      for (const input of form.querySelectorAll('input, textarea, select')) {
        if (!input.checkValidity()) {
          if (!firstInvalid) firstInvalid = input;
          const invalidEv = new EngineEvent('invalid', {});
          dispatchEvent(input, invalidEv);
        }
      }
      if (firstInvalid) {
        this.engine.requestFocus(firstInvalid);
        return;
      }
    }
    this.engine.console?.log?.('[form] submit cancelado: no hay navegación en el motor', 'info');
  }

  private resetForm(form: Element) {
    for (const input of form.querySelectorAll('input, textarea')) {
      input.value = input.getAttribute('value') ?? '';
      if (input.type === 'checkbox' || input.type === 'radio') {
        input.checked = input.hasAttribute('checked');
      }
    }
    this.engine.invalidate('layout');
    this.engine.requestPaint();
  }

  private setActiveChain(el: Element, active: boolean) {
    let node: Element | null = el;
    let changed = false;
    while (node) {
      if (node._state.active !== active) changed = true;
      node._state.active = active;
      node = node.parentElement;
    }
    if (active && changed) {
      // :active en la cadena; recascada acotada al subárbol del elemento
      const clear = (n: any) => {
        if (n.nodeType === 1) { n._computedStyle = undefined; n._cascadeDirty = true; }
        for (const c of n.childNodes) clear(c);
      };
      clear(el);
      this.engine.invalidateScopedDom();
    }
    this.engine.requestPaint();
  }

  private updateHover(newHover: Element | null, p: { clientX: number; clientY: number }) {
    void p;
    const old = this.hoverElement;
    if (old === newHover) return;
    // salir de la cadena antigua
    const clearChain: Element[] = [];
    let n = old;
    while (n) { clearChain.push(n); n = n.parentElement; }
    const enterChain: Element[] = [];
    n = newHover;
    while (n) { enterChain.push(n); n = n.parentElement; }
    for (const el of clearChain) {
      if (!enterChain.includes(el)) {
        el._state.hover = false;
        const ev = new EngineEvent('mouseout', { relatedTarget: newHover, bubbles: true });
        dispatchEvent(el, ev);
        if (el.parentElement) {
          const leaveEv = new EngineEvent('mouseleave', { relatedTarget: newHover, bubbles: false });
          dispatchEvent(el, leaveEv);
        }
      }
    }
    for (const el of enterChain) {
      if (!clearChain.includes(el)) {
        el._state.hover = true;
        const ev = new EngineEvent('mouseover', { relatedTarget: old, bubbles: true });
        dispatchEvent(el, ev);
        if (el.parentElement) {
          const enterEv = new EngineEvent('mouseenter', { relatedTarget: old, bubbles: false });
          dispatchEvent(el, enterEv);
        }
      }
    }
    this.hoverElement = newHover;
    // recascada acotada: los pseudo-estados :hover cambian en las dos cadenas
    // afectadas. `.x:hover` en self/descendientes (subárbol) y hermanos
    // (`.a:hover + .b`). Si algo más depende de hover global, la próxima
    // invalidación 'style' completa lo cubre.
    const markSubtree = (el: Element | null) => {
      if (!el) return;
      const clear = (n: any) => {
        if (n.nodeType === 1) { n._computedStyle = undefined; n._cascadeDirty = true; }
        for (const c of n.childNodes) clear(c);
      };
      clear(el);
      const p = el.parentNode;
      if (p) for (const sib of p.childNodes) {
        if (sib !== el && sib.nodeType === 1) clear(sib);
      }
    };
    for (const el of clearChain) if (!enterChain.includes(el)) markSubtree(el);
    for (const el of enterChain) if (!clearChain.includes(el)) markSubtree(el);
    this.engine.invalidateScopedDom();
  }

  /** Sintetiza un clic completo sobre un elemento (usado por Element.click()). */
  synthesizeClick(el: Element) {
    // Element.click() (DOM §2.4): evento click sintético EN el propio elemento,
    // SIN hit-test de por medio (el hit-test solo aplica a clicks de puntero)
    const x = 0, y = 0;
    this.downElement = el;
    this.downPoint = { x, y };
    this.setActiveChain(el, true);
    if (isFocusable(el)) this.engine.requestFocus(el);
    dispatchEvent(el, new EngineEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
    dispatchEvent(el, new EngineEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
    const clickEv = new EngineEvent('click', { bubbles: true, clientX: x, clientY: y, detail: 1 });
    const notPrevented = dispatchEvent(el, clickEv);
    this.setActiveChain(el, false);
    if (notPrevented) this.defaultClickAction(el, { clientX: x, clientY: y, docX: x, docY: y });
    this.engine.requestPaint();
  }

  hit(p: { clientX: number; clientY: number; docX: number; docY: number }): HitResult | null {
    const root = this.engine.rootBox;
    if (!root) return null;
    const scroll = this.engine.rootScroll;
    if (this.engine.inspectMode) {
      // en modo inspector el hit-test se usa para selección (llamado aparte)
    }
    return hitTest(root, p.docX, p.docY, p.clientX, p.clientY, scroll.x, scroll.y);
  }

  hits(p: { clientX: number; clientY: number; docX: number; docY: number }): HitResult[] {
    const root = this.engine.rootBox;
    if (!root) return [];
    const scroll = this.engine.rootScroll;
    return hitTestAll(root, p.docX, p.docY, p.clientX, p.clientY, scroll.x, scroll.y);
  }

  /** Encuentra el contenedor scrollable más profundo bajo el punto. */
  findScrollableAt(clientX: number, clientY: number): Box | null {
    return this.findScrollableChainAt(clientX, clientY)[0] ?? null;
  }

  /** Scrollers bajo el punto, del más profundo al más externo. */
  findScrollableChainAt(clientX: number, clientY: number): Box[] {
    const root = this.engine.rootBox;
    if (!root) return [];
    const scroll = this.engine.rootScroll;
    const docX = clientX + scroll.x;
    const docY = clientY + scroll.y;
    const candidates: Box[] = [];
    const walk = (box: Box, offX: number, offY: number, fixedContext = false) => {
      const isFixed = fixedContext || box.positioned === 'fixed';
      const bx = box.x + offX, by = box.y + offY;
      const px = isFixed ? clientX : docX + offX;
      const py = isFixed ? clientY : docY + offY;
      const inSelf = px >= bx && px <= bx + box.width && py >= by && py <= by + box.height;
      if (box.scroll && (box.scroll.enabledX || box.scroll.enabledY) && inSelf) {
        const canV = box.scroll.enabledY && box.scroll.contentH > box.contentH + 1;
        const canH = box.scroll.enabledX && box.scroll.contentW > box.contentW + 1;
        if (canV || canH) candidates.push(box);
      }
      for (const child of box.children) {
        const scrollX = box.scroll ? -box.scroll.x : 0;
        const scrollY = box.scroll ? -box.scroll.y : 0;
        walk(child, isFixed ? scrollX : offX + scrollX, isFixed ? scrollY : offY + scrollY, isFixed);
      }
    };
    walk(root, 0, 0);
    for (const absoluteBox of (root as any)._rootAbsoluteBoxes ?? []) {
      walk(absoluteBox, 0, 0, absoluteBox.positioned === 'fixed');
    }
    return candidates.reverse();
  }

  scrollToBox(box: Box) {
    // comprobar si es visible dentro de los scrollables
    const root = this.engine.rootBox;
    if (!root) return;
    // scroll del root si el box está fuera del viewport
    const scroll = this.engine.rootScroll;
    const viewportH = this.engine.viewport.height;
    const top = box.y - scroll.y;
    if (top < 0) {
      this.engine.setRootScroll(scroll.x, scroll.y + top - 8);
    } else if (top + box.height > viewportH) {
      this.engine.setRootScroll(scroll.x, scroll.y + (top + box.height - viewportH) + 8);
    }
    void root;
  }
}
