// InputController — conecta los eventos reales del canvas anfitrión con el
// motor: hover, click, teclado, foco, edición de texto, rueda para scroll y
// acciones por defecto (labels, checkboxes, enlaces, submit).

import { Element, ELEMENT_NODE } from '../dom/nodes';
import { EngineEvent, dispatchEvent, hitTest, hitTestAll, isFocusable, HitResult } from './events';
import { Box, ResizeControlGeometry, resizeControlGeometry } from '../layout/box';

type ActiveTouchPoint = {
  identifier: number;
  target: Element;
  screenX: number;
  screenY: number;
  clientX: number;
  clientY: number;
  pageX: number;
  pageY: number;
  radiusX: number;
  radiusY: number;
  rotationAngle: number;
  force: number;
};

export class InputController {
  private static readonly MAX_GET_FORM_ENTRIES = 1024;
  private static readonly MAX_GET_FORM_URL_LENGTH = 65_536;

  canvas: HTMLCanvasElement;
  engine: any;
  hoverElement: Element | null = null;
  downElement: Element | null = null;
  downPoint = { x: 0, y: 0 };
  lastPoint = { x: 0, y: 0 };
  private readonly activeTouchPoints = new Map<number, ActiveTouchPoint>();
  private _detach: Array<() => void> = [];
  private resizeOutsideDetach: Array<() => void> = [];
  private resizeDrag: {
    element: Element; box: Box; startX: number; startY: number;
    startWidth: number; startHeight: number; handle: ResizeControlGeometry;
  } | null = null;

  constructor(canvas: HTMLCanvasElement, engine: any) {
    this.canvas = canvas;
    this.engine = engine;
    this.bind();
  }

  detach() {
    for (const fn of this._detach) fn();
    this._detach = [];
    this.resizeDrag = null;
    this.stopResizeOutsideTracking();
  }

  private focusedTextControl(): Element | null {
    const focused = this.engine.focusedElement as Element | null;
    if (!focused || (focused.tagName !== 'input' && focused.tagName !== 'textarea')
        || focused.disabled || focused.readOnly) return null;
    if (focused.tagName === 'input' && !['text', 'search', 'email', 'url', 'tel', 'number', 'password'].includes(focused.type)) {
      return null;
    }
    return focused;
  }

  private selectionFor(input: Element): { start: number; end: number } {
    const value = input.value ?? '';
    const state = input as any;
    const caret = Math.max(0, Math.min(value.length, Number.isFinite(state._caret) ? state._caret : value.length));
    const start = Math.max(0, Math.min(value.length, Number.isFinite(state._selectionStart) ? state._selectionStart : caret));
    const end = Math.max(start, Math.min(value.length, Number.isFinite(state._selectionEnd) ? state._selectionEnd : caret));
    return { start, end };
  }

  private dispatchBeforeInput(input: Element, data: string | null, inputType: string): boolean {
    return dispatchEvent(input, new EngineEvent('beforeinput', {
      data, inputType, bubbles: true, cancelable: true,
    }));
  }

  private dispatchInput(input: Element, data: string | null, inputType: string): void {
    dispatchEvent(input, new EngineEvent('input', {
      data, inputType, bubbles: true, cancelable: false,
    }));
  }

  /** Applies committed text received from the host IME to the focused control. */
  commitText(text: string): boolean {
    const input = this.focusedTextControl();
    if (!input) return false;
    const value = input.value ?? '';
    const selection = this.selectionFor(input);
    const state = input as any;
    const hasComposition = Number.isFinite(state._compositionStart) && Number.isFinite(state._compositionEnd);
    const start = hasComposition ? state._compositionStart : selection.start;
    const end = hasComposition ? state._compositionEnd : selection.end;
    const inserted = String(text);
    if (!this.dispatchBeforeInput(input, inserted, 'insertText')) return false;
    const maxLength = input.maxLength;
    const available = maxLength >= 0 ? Math.max(0, maxLength - (value.length - (end - start))) : inserted.length;
    const accepted = inserted.slice(0, available);
    input.value = value.slice(0, start) + accepted + value.slice(end);
    const caret = start + accepted.length;
    (input as any)._caret = caret;
    (input as any)._selectionStart = caret;
    (input as any)._selectionEnd = caret;
    delete (input as any)._compositionStart;
    delete (input as any)._compositionEnd;
    this.dispatchInput(input, accepted, 'insertText');
    this.engine.requestPaint();
    return true;
  }

  /** Replaces the current IME composing span without duplicating intermediate text. */
  setComposingText(text: string): boolean {
    const input = this.focusedTextControl();
    if (!input) return false;
    const value = input.value ?? '';
    const state = input as any;
    const hasComposition = Number.isFinite(state._compositionStart) && Number.isFinite(state._compositionEnd);
    const selection = this.selectionFor(input);
    const start = hasComposition ? state._compositionStart : selection.start;
    const end = hasComposition ? state._compositionEnd : selection.end;
    const inserted = String(text);
    if (!this.dispatchBeforeInput(input, inserted, 'insertCompositionText')) return false;
    const maxLength = input.maxLength;
    const available = maxLength >= 0 ? Math.max(0, maxLength - (value.length - (end - start))) : inserted.length;
    const accepted = inserted.slice(0, available);
    input.value = value.slice(0, start) + accepted + value.slice(end);
    const caret = start + accepted.length;
    state._compositionStart = start;
    state._compositionEnd = caret;
    state._caret = caret;
    state._selectionStart = caret;
    state._selectionEnd = caret;
    this.dispatchInput(input, accepted, 'insertCompositionText');
    this.engine.requestPaint();
    return true;
  }

  finishComposingText(): void {
    const input = this.focusedTextControl();
    if (!input) return;
    delete (input as any)._compositionStart;
    delete (input as any)._compositionEnd;
  }

  deleteSurroundingText(beforeLength: number, afterLength: number): boolean {
    const input = this.focusedTextControl();
    if (!input) return false;
    const value = input.value ?? '';
    const { start, end } = this.selectionFor(input);
    const from = Math.max(0, start - Math.max(0, Math.floor(beforeLength)));
    const to = Math.min(value.length, end + Math.max(0, Math.floor(afterLength)));
    if (from === to) return true;
    if (!this.dispatchBeforeInput(input, null, beforeLength > 0 ? 'deleteContentBackward' : 'deleteContentForward')) return false;
    input.value = value.slice(0, from) + value.slice(to);
    (input as any)._caret = from;
    (input as any)._selectionStart = from;
    (input as any)._selectionEnd = from;
    delete (input as any)._compositionStart;
    delete (input as any)._compositionEnd;
    this.dispatchInput(input, null, beforeLength > 0 ? 'deleteContentBackward' : 'deleteContentForward');
    this.engine.requestPaint();
    return true;
  }

  setSelection(start: number, end: number): boolean {
    const input = this.focusedTextControl();
    if (!input) return false;
    const length = (input.value ?? '').length;
    const selectionStart = Math.max(0, Math.min(length, Math.floor(start)));
    const selectionEnd = Math.max(selectionStart, Math.min(length, Math.floor(end)));
    (input as any)._selectionStart = selectionStart;
    (input as any)._selectionEnd = selectionEnd;
    (input as any)._caret = selectionEnd;
    return true;
  }

  private on(target: any, type: string, fn: (e: any) => void, opts?: any) {
    target.addEventListener(type, fn, opts);
    this._detach.push(() => target.removeEventListener(type, fn, opts));
  }

  private bind() {
    const canvas = this.canvas;

    const toDoc = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = (e.clientX - rect.left) * (canvas.width / rect.width / (window.devicePixelRatio || 1));
      const clientY = (e.clientY - rect.top) * (canvas.height / rect.height / (window.devicePixelRatio || 1));
      const scroll = this.engine.rootScroll;
      return { clientX, clientY, docX: clientX + scroll.x, docY: clientY + scroll.y };
    };

    const dispatchPointer = (type: string, e: any) => {
      const p = toDoc(e);
      const hit = this.hit(p);
      const target = hit?.element ?? this.engine.document?.documentElement ?? null;
      if (!target) return;
      const accepted = dispatchEvent(target, new EngineEvent(type, {
        clientX: p.clientX, clientY: p.clientY,
        pageX: p.docX, pageY: p.docY,
        pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
        width: e.width, height: e.height, pressure: e.pressure,
        tangentialPressure: e.tangentialPressure, tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist,
        button: e.button, buttons: e.buttons,
        altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
        bubbles: true, cancelable: type === 'pointerdown' || type === 'pointerup',
      }));
      if (!accepted) e.preventDefault?.();

      if (e.pointerType !== 'touch' || !Number.isSafeInteger(e.pointerId) || e.pointerId < 0) return;
      const identifier = Number(e.pointerId);
      const previous = this.activeTouchPoints.get(identifier);
      if (type !== 'pointerdown' && !previous) return;
      const touchTarget = previous?.target ?? target;
      const touch: ActiveTouchPoint = {
        identifier,
        target: touchTarget,
        screenX: Number(e.screenX) || 0,
        screenY: Number(e.screenY) || 0,
        clientX: p.clientX,
        clientY: p.clientY,
        pageX: p.docX,
        pageY: p.docY,
        radiusX: Math.max(0, Number(e.width) || 1) / 2,
        radiusY: Math.max(0, Number(e.height) || 1) / 2,
        rotationAngle: Number(e.twist) || 0,
        force: Math.max(0, Math.min(1, Number(e.pressure) || 0)),
      };
      const touchType = type === 'pointerdown' ? 'touchstart'
        : type === 'pointermove' ? 'touchmove'
          : type === 'pointerup' ? 'touchend' : 'touchcancel';
      if (type === 'pointerdown' || type === 'pointermove') this.activeTouchPoints.set(identifier, touch);
      else this.activeTouchPoints.delete(identifier);
      const touches = [...this.activeTouchPoints.values()];
      const touchAccepted = dispatchEvent(touchTarget, new EngineEvent(touchType, {
        clientX: p.clientX, clientY: p.clientY, pageX: p.docX, pageY: p.docY,
        touches,
        targetTouches: touches.filter(item => item.target === touchTarget),
        changedTouches: [touch],
        bubbles: true,
        cancelable: true,
      }));
      if (!touchAccepted) e.preventDefault?.();
    };

    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      this.on(canvas, type, event => dispatchPointer(type, event));
    }

    this.on(canvas, 'mousemove', (e: MouseEvent) => {
      const p = toDoc(e);
      this.lastPoint = { x: p.clientX, y: p.clientY };
      if (this.resizeDrag) this.updateResizeDrag(p);
      else this.updateResizeCursor(p);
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
      const resizeHit = this.findResizeTarget(p);
      if (resizeHit) {
        this.beginResizeDrag(resizeHit, p);
        this.trackResizeOutside(canvas, toDoc);
      }
      const hit = resizeHit ? { element: resizeHit.element } : this.hit(p);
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
      this.resizeDrag = null;
      this.stopResizeOutsideTracking();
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
      this.updateResizeCursor(p);
      e.preventDefault();
    });

    this.on(canvas, 'touchstart', (e: TouchEvent) => {
      if (this.resizeDrag || e.changedTouches.length === 0) return;
      const touch = e.changedTouches[0];
      const point = toDoc(touch);
      const target = this.findResizeTarget(point);
      if (!target) return;
      this.beginResizeDrag(target, point);
      e.preventDefault();
    }, { passive: false });
    this.on(canvas, 'touchmove', (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!this.resizeDrag || !touch) return;
      this.updateResizeDrag(toDoc(touch));
      e.preventDefault();
    }, { passive: false });
    const finishTouchResize = (e: TouchEvent) => {
      if (!this.resizeDrag || e.touches.length > 0) return;
      this.resizeDrag = null;
      this.engine.requestPaint();
      e.preventDefault();
    };
    this.on(canvas, 'touchend', finishTouchResize, { passive: false });
    this.on(canvas, 'touchcancel', finishTouchResize, { passive: false });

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
      const notPrevented = focused ? dispatchEvent(focused, ev) : true;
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
        bubbles: true,
      });
      const focused = this.engine.focusedElement ?? this.engine.document?.documentElement ?? null;
      if (focused) dispatchEvent(focused, ev);
    });

    // mantener foco en el canvas para recibir teclado
    canvas.tabIndex = 0;
    canvas.style.outline = 'none';
    this.on(canvas, 'mousedown', () => {
      // Android's headless canvas host may not provide browser timers. It can
      // focus synchronously there; browser hosts retain the deferred focus.
      if (typeof setTimeout === 'function') setTimeout(() => canvas.focus(), 0);
      else canvas.focus();
    });
  }

  private handleTextInput(input: Element, e: KeyboardEvent, keyNotPrevented: boolean) {
    void keyNotPrevented;
    const isMultiline = input.tagName === 'textarea';
    let value = input.value ?? '';
    const selection = this.selectionFor(input);
    let start = selection.start;
    let end = selection.end;
    let caret = end;
    let changed = false;
    let inputType = 'insertText';

    if (e.key === 'Backspace') {
      inputType = 'deleteContentBackward';
      if (start !== end) {
        value = value.slice(0, start) + value.slice(end);
        caret = start;
        changed = true;
      } else if (caret > 0) {
        value = value.slice(0, caret - 1) + value.slice(caret);
        caret--;
        changed = true;
      }
    } else if (e.key === 'Delete') {
      inputType = 'deleteContentForward';
      if (start !== end) {
        value = value.slice(0, start) + value.slice(end);
        caret = start;
        changed = true;
      } else if (caret < value.length) {
        value = value.slice(0, caret) + value.slice(caret + 1);
        changed = true;
      }
    } else if (e.key === 'ArrowLeft') {
      caret = start === end ? Math.max(0, caret - 1) : start;
    } else if (e.key === 'ArrowRight') {
      caret = start === end ? Math.min(value.length, caret + 1) : end;
    } else if (e.key === 'Home') {
      caret = 0;
    } else if (e.key === 'End') {
      caret = value.length;
    } else if (e.key === 'Enter') {
      if (isMultiline) {
        inputType = 'insertLineBreak';
        value = value.slice(0, caret) + '\n' + value.slice(caret);
        caret++;
        changed = true;
      } else {
        // envío implícito del formulario
        const form = input.form;
        if (form) {
          const submitBtn = form.querySelectorAll('button, input').find(control =>
            !control.disabled && (control.tagName === 'button'
              ? !control.getAttribute('type') || control.getAttribute('type')?.toLowerCase() === 'submit'
              : control.type.toLowerCase() === 'submit'));
          if (submitBtn) {
            const clickEv = new EngineEvent('click', {});
            const ok = dispatchEvent(submitBtn, clickEv);
            if (ok) this.defaultClickAction(submitBtn, { clientX: 0, clientY: 0, docX: 0, docY: 0 });
          }
        }
      }
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const maxLength = input.maxLength;
      if (maxLength >= 0 && value.length - (end - start) >= maxLength) {
        (input as any)._caret = caret;
        (input as any)._selectionStart = caret;
        (input as any)._selectionEnd = caret;
        this.engine.requestPaint();
        return;
      }
      const accepted = maxLength >= 0 ? e.key.slice(0, Math.max(0, maxLength - (value.length - (end - start)))) : e.key;
      if (start !== end) value = value.slice(0, start) + accepted + value.slice(end);
      else value = value.slice(0, caret) + accepted + value.slice(caret);
      caret = start + accepted.length;
      changed = true;
    }

    (input as any)._caret = caret;
    (input as any)._selectionStart = caret;
    (input as any)._selectionEnd = caret;
    if (changed) {
      input.value = value;
      this.dispatchInput(input, e.key.length === 1 ? e.key : null, inputType);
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
    const inputType = tag === 'input' ? el.type.toLowerCase() : '';
    if (el.disabled && (tag === 'button' || tag === 'input' && ['button', 'submit', 'reset'].includes(inputType))) return;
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
    if (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')) {
      this.activateCheckable(el);
      return;
    }
    if (tag === 'input' && ['text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(inputType)) {
      this.engine.requestFocus(el);
      return;
    }
    if (tag === 'textarea') {
      this.engine.requestFocus(el);
      return;
    }
    if (tag === 'button' || (tag === 'input' && ['button', 'submit', 'reset'].includes(inputType))) {
      // submit/reset implícitos
      const buttonType = (el.getAttribute('type') ?? (tag === 'button' ? 'submit' : inputType)).toLowerCase();
      if (buttonType === 'submit') {
        this.submitFormOf(el, el);
      } else if (buttonType === 'reset') {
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
    const form = el.form;
    return form?.tagName === 'form' ? form : null;
  }

  private formControls(form: Element, selector: string): Element[] {
    const document = form.ownerDocument ?? this.engine.document;
    const candidates = [
      ...document.querySelectorAll(selector),
      ...form.querySelectorAll(selector),
    ];
    return [...new Set(candidates)].filter(control => control.form === form);
  }

  requestSubmit(form: Element, submitter: Element | null = null): void {
    if (form?.tagName !== 'form') throw new TypeError('requestSubmit requires a form element');
    if (submitter) {
      const tag = submitter.tagName;
      const type = String(submitter.getAttribute('type') ?? (tag === 'button' ? 'submit' : 'text')).toLowerCase();
      const isSubmitter = (tag === 'button' && type === 'submit') ||
        (tag === 'input' && (type === 'submit' || type === 'image'));
      if (!isSubmitter || this.closestForm(submitter) !== form) {
        const error = new Error('The submitter must be a submit button owned by this form');
        error.name = 'InvalidStateError';
        throw error;
      }
    }
    this.submitFormOf(form, submitter);
  }

  submit(form: Element): void {
    if (form?.tagName !== 'form') throw new TypeError('submit requires a form element');
    this.submitFormOf(form, null, { dispatchSubmit: false, validate: false });
  }

  private submitFormOf(
    el: Element,
    submitter: Element | null = null,
    options: { dispatchSubmit?: boolean; validate?: boolean } = {},
  ) {
    const form = el.tagName === 'form' ? el : this.closestForm(el);
    if (!form) return;
    if (submitter && this.closestForm(submitter) !== form) submitter = null;
    // validación nativa si el form la pide
    const skipValidation = form.hasAttribute('novalidate') || !!submitter?.hasAttribute('formnovalidate');
    if (options.validate !== false && !skipValidation) {
      let firstInvalid: Element | null = null;
      for (const input of this.formControls(form, 'input, textarea, select')) {
        if (!this.isDisabledFormControl(input) && !input.checkValidity()) {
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
    if (options.dispatchSubmit !== false) {
      const ev = new EngineEvent('submit', { bubbles: true, cancelable: true, submitter });
      if (!dispatchEvent(form, ev)) return;
    }

    const rawMethod = submitter?.hasAttribute('formmethod')
      ? submitter.getAttribute('formmethod')
      : form.getAttribute('method');
    const method = (rawMethod ?? 'get').trim().toLowerCase() || 'get';
    if (method !== 'get') {
      this.engine.log?.(`[form] método ${method.toUpperCase()} no soportado; solo se admite GET`, 'warn', 'engine');
      return;
    }

    const rawAction = submitter?.hasAttribute('formaction')
      ? submitter.getAttribute('formaction')
      : form.getAttribute('action');
    const action = rawAction
      ? this.engine.resources.resolveUrl(rawAction, this.engine.currentUrl)
      : this.engine.currentUrl;
    const entries = this.formEntries(form, submitter);
    if (!entries) {
      this.engine.log?.('[form] se excedió el límite de controles del envío GET', 'warn', 'engine');
      return;
    }
    const target = this.appendFormQuery(action || this.engine.currentUrl || '', entries);
    if (!target) {
      this.engine.log?.('[form] la URL de envío GET excede 64 KiB', 'warn', 'engine');
      return;
    }
    this.engine.navigate(target);
  }

  private isDisabledFormControl(control: Element): boolean {
    if (control.disabled) return true;
    let parent = control.parentElement;
    while (parent) {
      if (parent.tagName === 'fieldset' && parent.disabled) {
        const firstLegend = parent.children.find(child => child.tagName === 'legend');
        if (!firstLegend?.contains(control)) return true;
      }
      parent = parent.parentElement;
    }
    return false;
  }

  private optionValue(option: Element): string {
    const value = option.getAttribute('value');
    return value === null ? (option.textContent ?? '').trim().replace(/\s+/g, ' ') : value;
  }

  private selectValues(select: Element, maxValues: number): string[] | null {
    const options = select.querySelectorAll('option');
    const isDisabledOption = (option: Element) => {
      if (option.disabled) return true;
      let parent = option.parentElement;
      while (parent && parent !== select) {
        if ((parent.tagName === 'optgroup' || parent.tagName === 'select') && parent.disabled) return true;
        parent = parent.parentElement;
      }
      return false;
    };
    const selected: Element[] = [];
    for (const option of options) {
      if (option.selected && !isDisabledOption(option)) {
        selected.push(option);
        if (selected.length > maxValues) return null;
      }
    }
    if (select.hasAttribute('multiple')) {
      if (selected.length) return selected.map(option => this.optionValue(option));
      const currentValue = (select as any)._value;
      if (currentValue !== null && currentValue !== undefined) return [String(currentValue)];
      return [];
    }
    if (selected.length) return [this.optionValue(selected[selected.length - 1])];
    const currentValue = (select as any)._value;
    if (currentValue !== null && currentValue !== undefined) return [String(currentValue)];
    const firstAvailable = options.find(option => !isDisabledOption(option));
    return firstAvailable ? [this.optionValue(firstAvailable)] : [];
  }

  private formEntries(form: Element, submitter: Element | null): Array<[string, string]> | null {
    const entries: Array<[string, string]> = [];
    const append = (name: string, value: string): boolean => {
      if (entries.length >= InputController.MAX_GET_FORM_ENTRIES) return false;
      entries.push([name, value]);
      return true;
    };
    for (const control of this.formControls(form, 'input, textarea, select, button')) {
      const name = control.getAttribute('name') ?? '';
      if (!name || this.isDisabledFormControl(control)) continue;
      if (control.tagName === 'button') {
        const type = (control.getAttribute('type') ?? 'submit').toLowerCase();
        if (control !== submitter || type !== 'submit') continue;
        if (!append(name, control.getAttribute('value') ?? '')) return null;
        continue;
      }
      if (control.tagName === 'select') {
        const values = this.selectValues(control, InputController.MAX_GET_FORM_ENTRIES - entries.length);
        if (!values) return null;
        for (const value of values) if (!append(name, value)) return null;
        continue;
      }
      if (control.tagName === 'textarea') {
        if (!append(name, String(control.value ?? '').replace(/\r\n|\r|\n/g, '\r\n'))) return null;
        continue;
      }
      const type = control.type.toLowerCase();
      if (type === 'submit') {
        if (control === submitter && !append(name, control.getAttribute('value') ?? '')) return null;
        continue;
      }
      if (['button', 'reset', 'image', 'file'].includes(type)) continue;
      if ((type === 'checkbox' || type === 'radio') && !control.checked) continue;
      if (!append(name, String(control.value ?? ''))) return null;
    }
    return entries;
  }

  private encodeFormComponent(value: string): string | null {
    if (value.length > InputController.MAX_GET_FORM_URL_LENGTH) return null;
    const wellFormed = Array.from(value, character => {
      const codePoint = character.codePointAt(0)!;
      return codePoint >= 0xd800 && codePoint <= 0xdfff ? '\ufffd' : character;
    }).join('');
    const encoded = encodeURIComponent(wellFormed)
      .replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
      .replace(/%20/g, '+');
    return encoded.length <= InputController.MAX_GET_FORM_URL_LENGTH ? encoded : null;
  }

  private appendFormQuery(action: string, entries: Array<[string, string]>): string {
    const hashAt = action.indexOf('#');
    const fragment = hashAt < 0 ? '' : action.slice(hashAt);
    const head = hashAt < 0 ? action : action.slice(0, hashAt);
    if (head.length + fragment.length > InputController.MAX_GET_FORM_URL_LENGTH) return '';
    if (!entries.length) return action;
    const queryAt = head.indexOf('?');
    const existing = queryAt < 0 ? '' : head.slice(queryAt + 1);
    const prefix = queryAt < 0 ? `${head}?` : `${head}${existing && !existing.endsWith('&') ? '&' : ''}`;
    let totalLength = prefix.length + fragment.length;
    const parts: string[] = [];
    for (const [name, value] of entries) {
      const encodedName = this.encodeFormComponent(name);
      const encodedValue = this.encodeFormComponent(value);
      if (encodedName === null || encodedValue === null) return '';
      const part = `${encodedName}=${encodedValue}`;
      totalLength += part.length + (parts.length ? 1 : 0);
      if (totalLength > InputController.MAX_GET_FORM_URL_LENGTH) return '';
      parts.push(part);
    }
    return `${prefix}${parts.join('&')}${fragment}`;
  }

  private resetForm(form: Element) {
    for (const input of this.formControls(form, 'input, textarea')) {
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

  private findResizeTarget(p: { clientX: number; clientY: number; docX: number; docY: number }) {
    for (const hit of this.hits(p)) {
      const handle = resizeControlGeometry(hit.box as Box);
      if (!handle) continue;
      if (p.docX >= handle.x && p.docX <= handle.x + handle.width &&
          p.docY >= handle.y && p.docY <= handle.y + handle.height) return { ...hit, handle };
    }
    return null;
  }

  private updateResizeCursor(p: { clientX: number; clientY: number; docX: number; docY: number }) {
    this.canvas.style.cursor = this.findResizeTarget(p)?.handle.cursor ?? '';
  }

  private beginResizeDrag(hit: HitResult & { handle: ResizeControlGeometry },
    point: { clientX: number; clientY: number; docX: number; docY: number }) {
    const box = hit.box as Box;
    this.resizeDrag = {
      element: hit.element, box, startX: point.clientX, startY: point.clientY,
      startWidth: box.style.boxSizing === 'border-box' ? box.width : box.contentW,
      startHeight: box.style.boxSizing === 'border-box' ? box.height : box.contentH,
      handle: hit.handle,
    };
  }

  private trackResizeOutside(canvas: HTMLCanvasElement,
    toDoc: (event: { clientX: number; clientY: number }) => { clientX: number; clientY: number; docX: number; docY: number }) {
    this.stopResizeOutsideTracking();
    const move = (event: MouseEvent) => {
      if (event.target === canvas || !this.resizeDrag) return;
      this.updateResizeDrag(toDoc(event));
    };
    const up = (event: MouseEvent) => {
      if (event.target === canvas || !this.resizeDrag) return;
      const point = toDoc(event);
      const drag = this.resizeDrag;
      this.resizeDrag = null;
      this.stopResizeOutsideTracking();
      if (this.downElement) this.setActiveChain(this.downElement, false);
      dispatchEvent(drag.element, new EngineEvent('mouseup', {
        clientX: point.clientX, clientY: point.clientY,
        pageX: point.docX, pageY: point.docY, button: event.button,
      }));
      this.downElement = null;
      this.engine.requestPaint();
      event.preventDefault();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    this.resizeOutsideDetach.push(() => window.removeEventListener('mousemove', move));
    this.resizeOutsideDetach.push(() => window.removeEventListener('mouseup', up));
  }

  private stopResizeOutsideTracking() {
    for (const detach of this.resizeOutsideDetach) detach();
    this.resizeOutsideDetach = [];
  }

  private updateResizeDrag(p: { clientX: number; clientY: number }) {
    const drag = this.resizeDrag;
    if (!drag) return;
    const { box, element, handle } = drag;
    const cs = box.style;
    const parentBox = (element.parentElement as any)?._primaryBox as Box | undefined;
    const widthBasis = parentBox?.contentW ?? this.engine.viewport.width;
    const heightBasis = parentBox?.contentH ?? this.engine.viewport.height;
    const resolveLimit = (property: string, axis: 'x' | 'y'): number | null => {
      const raw = cs.get(property);
      if (!raw || raw === 'none' || raw === 'auto') return null;
      return this.engine.layoutEngine.resolveLen(cs, raw, widthBasis, heightBasis, axis);
    };
    const clamp = (value: number, min: number | null, max: number | null) =>
      Math.max(min ?? 0, Math.min(max ?? Number.POSITIVE_INFINITY, value));
    let changed = false;
    if (handle.axisX) {
      const min = resolveLimit('min-width', 'x'), max = resolveLimit('max-width', 'x');
      const value = clamp(drag.startWidth + (p.clientX - drag.startX) * handle.signX, min, max);
      if (Number.isFinite(value)) { element.style.setProperty('width', `${Math.round(value * 1000) / 1000}px`); changed = true; }
    }
    if (handle.axisY) {
      const min = resolveLimit('min-height', 'y'), max = resolveLimit('max-height', 'y');
      const value = clamp(drag.startHeight + (p.clientY - drag.startY) * handle.signY, min, max);
      if (Number.isFinite(value)) { element.style.setProperty('height', `${Math.round(value * 1000) / 1000}px`); changed = true; }
    }
    if (changed) {
      this.engine.flushLayout();
      this.engine.requestPaint();
    }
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
