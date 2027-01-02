// InputController — conecta los eventos reales del canvas anfitrión con el
// motor: hover, click, teclado, foco, edición de texto, rueda para scroll y
// acciones por defecto (labels, checkboxes, enlaces, submit).

import { Element, ELEMENT_NODE } from '../dom/nodes';
import { EngineEvent, dispatchEvent, hitTest, hitTestAll, isFocusable, HitResult } from './events';
import { Box, ResizeControlGeometry, resizeControlGeometry } from '../layout/box';
import { caretUsable, caretAtPoint, caretIndex, stepCaret, caretBoundaries, singleLineTextControl, controlSelection, controlWordRange, passwordControl } from '../text/control-caret';

type ActiveTouchPoint = {
  identifier: number; target: Element; screenX: number; screenY: number;
  clientX: number; clientY: number; pageX: number; pageY: number;
  radiusX: number; radiusY: number; rotationAngle: number; force: number;
};

export interface NativeFormPostRequest { url: string; body: string; }

export class InputController {
  private static readonly MAX_GET_FORM_ENTRIES = 1024;
  private static readonly MAX_GET_FORM_URL_LENGTH = 65536;
  canvas: HTMLCanvasElement;
  engine: any;
  // Privileged host opt-in only; ordinary guest runtimes retain GET-only behavior.
  nativeFormPost: ((request: NativeFormPostRequest) => void) | null = null;
  /** Native mouse host opt-in; Android touch and browser event defaults remain unchanged. */
  nativeMouseSelection=false;
  private nativeSelectionDrag:{target:Element,anchorStart:number,anchorEnd:number,wordwise:boolean}|null=null;
  private nativePressMoved=false;
  private nativePressCount=1;
  hoverElement: Element | null = null;
  downElement: Element | null = null;
  downPoint = { x: 0, y: 0 };
  lastPoint = { x: 0, y: 0 };
  private readonly activeTouchPoints = new Map<number, ActiveTouchPoint>();
  private readonly activePointers = new Set<number>();
  private readonly pointerCaptureTargets = new Map<number, Element>();
  private readonly pendingPointerCaptureTargets = new Map<number, Element | null>();
  private readonly pointerDetails = new Map<number, { pointerType: string; isPrimary: boolean }>();
  private _detach: Array<() => void> = [];
  private resizeOutsideDetach: Array<() => void> = [];
  private resizeDrag: {
    element: Element; box: Box; startX: number; startY: number;
    startWidth: number; startHeight: number; handle: ResizeControlGeometry;
  } | null = null;
  private composition: { target: Element; start: number; end: number } | null = null;

  constructor(canvas: HTMLCanvasElement, engine: any) {
    this.canvas = canvas;
    this.engine = engine;
    this.bind();
  }

  detach() {
    this.cancelNativeMousePress();
    for (const fn of this._detach) fn();
    this._detach = [];
    this.resizeDrag = null;
    this.stopResizeOutsideTracking();
    this.activeTouchPoints.clear();
    this.activePointers.clear();
    this.pointerCaptureTargets.clear();
    this.pendingPointerCaptureTargets.clear();
    this.pointerDetails.clear();
    this.composition = null;
  }

  private editableTarget(): Element | null {
    const target = this.engine.focusedElement;
    if (!target || (target.tagName !== 'input' && target.tagName !== 'textarea')
      || target.disabled || target.readOnly) return null;
    return target;
  }

  private replaceEditableRange(target: Element, start: number, end: number, text: string, inputType: string): number {
    const value = String(target.value ?? '');
    const from = Math.max(0, Math.min(value.length, Math.floor(start)));
    const to = Math.max(from, Math.min(value.length, Math.floor(end)));
    const next = value.slice(0, from) + text + value.slice(to);
    target._setValueFromUserInput(next);
    (target as any)._caret = from + text.length;
    (target as any)._selectionStart = undefined;
    (target as any)._selectionEnd = undefined;
    dispatchEvent(target, new EngineEvent('input', {
      data: text, inputType, isComposing: inputType === 'insertCompositionText',
      bubbles: true, cancelable: false,
    }));
    this.engine.resetCaretBlink?.();
    this.engine.requestPaint();
    return from + text.length;
  }

  setSelection(start: number, end: number): void {
    const target:Element|null=this.engine.focusedElement;
    if (!target||target.disabled||(target.tagName!=='input'&&target.tagName!=='textarea')) return;
    const length = String(target.value ?? '').length;
    const from = Math.max(0, Math.min(length, Math.floor(Number(start) || 0)));
    const to = Math.max(0, Math.min(length, Math.floor(Number(end) || 0)));
    (target as any)._selectionStart = Math.min(from, to);
    (target as any)._selectionEnd = Math.max(from, to);
    (target as any)._caret = to;
    this.composition = null;
    this.engine.resetCaretBlink?.();
    this.engine.requestPaint();
  }

  /** Privileged host clipboard edit. Native hosts own actual clipboard
   * access and authorization; the shared input controller owns mutation. */
  applyHostClipboardEdit(text: string, cut: boolean): boolean {
    const target=this.editableTarget();
    if(!target||(target.tagName!=='textarea'&&!singleLineTextControl(target))||(cut&&target.type==='password'))return false;
    const value=String(target.value??''),caret=caretIndex(target,value);
    const a=Number((target as any)._selectionStart),z=Number((target as any)._selectionEnd);
    const start=Number.isFinite(a)&&Number.isFinite(z)?Math.min(a,z):caret;
    const end=Number.isFinite(a)&&Number.isFinite(z)?Math.max(a,z):caret;
    if(cut&&start===end)return false;
    this.replaceEditableRange(target,start,end,cut?'':String(text).slice(0,4096),cut?'deleteByCut':'insertFromPaste');
    this.composition=null;return true;
  }

  setComposingText(text: string): void {
    const target = this.editableTarget();
    if (!target) return;
    const value = String(target.value ?? '');
    const selectionStart = Number((target as any)._selectionStart);
    const selectionEnd = Number((target as any)._selectionEnd);
    const caret = caretIndex(target,value);
    const start = this.composition?.target === target ? this.composition.start
      : Number.isFinite(selectionStart) && Number.isFinite(selectionEnd) ? Math.min(selectionStart, selectionEnd) : caret;
    const end = this.composition?.target === target ? this.composition.end
      : Number.isFinite(selectionStart) && Number.isFinite(selectionEnd) ? Math.max(selectionStart, selectionEnd) : caret;
    const bounded = String(text).slice(0, 4096);
    const nextCaret = this.replaceEditableRange(target, start, end, bounded, 'insertCompositionText');
    this.composition = { target, start, end: nextCaret };
  }

  finishComposingText(): void {
    this.composition = null;
  }

  commitText(text: string): void {
    const target = this.editableTarget();
    if (!target) return;
    const value = String(target.value ?? '');
    const selectionStart = Number((target as any)._selectionStart);
    const selectionEnd = Number((target as any)._selectionEnd);
    const caret = caretIndex(target,value);
    const start = this.composition?.target === target ? this.composition.start
      : Number.isFinite(selectionStart) && Number.isFinite(selectionEnd) ? Math.min(selectionStart, selectionEnd) : caret;
    const end = this.composition?.target === target ? this.composition.end
      : Number.isFinite(selectionStart) && Number.isFinite(selectionEnd) ? Math.max(selectionStart, selectionEnd) : caret;
    this.replaceEditableRange(target, start, end, String(text).slice(0, 4096), 'insertText');
    this.composition = null;
  }

  deleteSurroundingText(beforeLength: number, afterLength: number): void {
    const target = this.editableTarget();
    if (!target) return;
    const value = String(target.value ?? '');
    const caret = caretIndex(target,value);
    const before = Math.max(0, Math.min(65_536, Math.floor(Number(beforeLength) || 0)));
    const after = Math.max(0, Math.min(65_536, Math.floor(Number(afterLength) || 0)));
    this.replaceEditableRange(target, Math.max(0, caret - before), Math.min(value.length, caret + after), '', 'deleteContent');
    this.composition = null;
  }

  setPointerCapture(target: Element, pointerId: number): void {
    const id = Number(pointerId);
    if (!Number.isSafeInteger(id) || id < 0 || !this.activePointers.has(id)) {
      throw Object.assign(new Error('The pointer is not active'), { name: 'NotFoundError' });
    }
    if (!target || target.nodeType !== 1 || target.ownerDocument !== this.engine.document || target.isConnected === false) {
      throw Object.assign(new Error('Pointer capture requires a connected Element'), { name: 'InvalidStateError' });
    }
    this.pendingPointerCaptureTargets.set(id, target);
  }

  releasePointerCapture(target: Element, pointerId: number): void {
    const id = Number(pointerId);
    if (!Number.isSafeInteger(id) || id < 0 || !this.activePointers.has(id)) return;
    const pendingTarget = this.pendingPointerCaptureTargets.has(id)
      ? this.pendingPointerCaptureTargets.get(id)
      : this.pointerCaptureTargets.get(id);
    if (pendingTarget === target) this.pendingPointerCaptureTargets.set(id, null);
  }

  hasPointerCapture(target: Element, pointerId: number): boolean {
    const id = Number(pointerId);
    if (!Number.isSafeInteger(id) || id < 0 || !this.activePointers.has(id)) return false;
    if (this.pendingPointerCaptureTargets.has(id)) return this.pendingPointerCaptureTargets.get(id) === target;
    return this.pointerCaptureTargets.get(id) === target;
  }

  private dispatchPointerCaptureEvent(type: 'gotpointercapture' | 'lostpointercapture', target: Element,
    pointerId: number, event: any): void {
    const details = this.pointerDetails.get(pointerId);
    dispatchEvent(target, new EngineEvent(type, {
      pointerId,
      pointerType: details?.pointerType ?? (typeof event.pointerType === 'string' ? event.pointerType : ''),
      isPrimary: details?.isPrimary ?? !!event.isPrimary,
      bubbles: true,
      cancelable: false,
    }));
  }

  private applyPendingPointerCapture(pointerId: number): void {
    if (!this.pendingPointerCaptureTargets.has(pointerId)) {
      if (this.pointerCaptureTargets.get(pointerId)?.isConnected === false) {
        this.pendingPointerCaptureTargets.set(pointerId, null);
      } else return;
    }
    let next = this.pendingPointerCaptureTargets.get(pointerId) ?? null;
    if (next?.isConnected === false) next = null;
    this.pendingPointerCaptureTargets.delete(pointerId);
    const previous = this.pointerCaptureTargets.get(pointerId) ?? null;
    if (previous === next) return;
    if (previous) {
      this.pointerCaptureTargets.delete(pointerId);
      this.dispatchPointerCaptureEvent('lostpointercapture', previous, pointerId, {});
    }
    if (next && this.activePointers.has(pointerId)) {
      this.pointerCaptureTargets.set(pointerId, next);
      this.dispatchPointerCaptureEvent('gotpointercapture', next, pointerId, {});
    }
  }

  private on(target: any, type: string, fn: (e: any) => void, opts?: any) {
    target.addEventListener(type, fn, opts);
    this._detach.push(() => target.removeEventListener(type, fn, opts));
  }

  private bind() {
    const canvas = this.canvas;

    const toDoc = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = (e.clientX - rect.left) * (canvas.width / rect.width / (this.engine.dpr || window.devicePixelRatio || 1));
      const clientY = (e.clientY - rect.top) * (canvas.height / rect.height / (this.engine.dpr || window.devicePixelRatio || 1));
      const scroll = this.engine.rootScroll;
      return { clientX, clientY, docX: clientX + scroll.x, docY: clientY + scroll.y };
    };

    const dispatchPointer = (type: string, e: any) => {
      const p = toDoc(e);
      const pointerId = Number(e.pointerId);
      const validPointerId = Number.isSafeInteger(pointerId) && pointerId >= 0;
      if (type === 'pointerdown' && validPointerId) {
        this.activePointers.add(pointerId);
        this.pointerDetails.set(pointerId, {
          pointerType: typeof e.pointerType === 'string' ? e.pointerType : '',
          isPrimary: !!e.isPrimary,
        });
      } else if (validPointerId) this.applyPendingPointerCapture(pointerId);

      const hit = this.hit(p);
      const target = (validPointerId ? this.pointerCaptureTargets.get(pointerId) : null)
        ?? hit?.element ?? this.engine.document?.documentElement ?? null;
      if (!target) return;
      const accepted = dispatchEvent(target, new EngineEvent(type, {
        clientX: p.clientX, clientY: p.clientY, pageX: p.docX, pageY: p.docY,
        pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
        width: e.width, height: e.height, pressure: e.pressure,
        tangentialPressure: e.tangentialPressure, tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist,
        button: e.button, buttons: e.buttons,
        altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
        bubbles: true, cancelable: type === 'pointerdown' || type === 'pointerup',
      }));
      if (!accepted) e.preventDefault?.();

      if ((type === 'pointerup' || type === 'pointercancel') && validPointerId) {
        const captured = this.pointerCaptureTargets.get(pointerId);
        this.pendingPointerCaptureTargets.delete(pointerId);
        this.activePointers.delete(pointerId);
        this.pointerDetails.delete(pointerId);
        this.pointerCaptureTargets.delete(pointerId);
        if (captured) this.dispatchPointerCaptureEvent('lostpointercapture', captured, pointerId, e);
      }

      if (e.pointerType !== 'touch' || !validPointerId) return;
      const identifier = pointerId;
      const previous = this.activeTouchPoints.get(identifier);
      if (type !== 'pointerdown' && !previous) return;
      const touchTarget = previous?.target ?? target;
      const touch: ActiveTouchPoint = {
        identifier, target: touchTarget,
        screenX: Number(e.screenX) || 0, screenY: Number(e.screenY) || 0,
        clientX: p.clientX, clientY: p.clientY, pageX: p.docX, pageY: p.docY,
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
      const touches = [...this.activeTouchPoints.values()].slice(0, 10);
      const touchAccepted = dispatchEvent(touchTarget, new EngineEvent(touchType, {
        clientX: p.clientX, clientY: p.clientY, pageX: p.docX, pageY: p.docY,
        touches,
        targetTouches: touches.filter(item => item.target === touchTarget),
        changedTouches: [touch],
        bubbles: true, cancelable: true,
      }));
      if (!touchAccepted) e.preventDefault?.();
    };

    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      this.on(canvas, type, event => dispatchPointer(type, event));
    }

    this.on(canvas, 'mousemove', (e: MouseEvent) => {
      const p = toDoc(e);
      this.lastPoint = { x: p.clientX, y: p.clientY };
      if(this.nativeMouseSelection&&(e.buttons&1))this.nativeUpdateSelection(p);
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
      if(this.nativeMouseSelection){this.cancelNativeMousePress();this.nativePressCount=Math.max(1,Math.min(2,e.detail||1));}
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
          const box=(target as any)._primaryBox as Box|undefined;
          if(caretUsable(target)&&box&&!resizeHit){
            const value=String(target.value??'');
            const px=this.nativeMouseSelection&&hit&&'localX' in hit&&typeof hit.localX==='number'&&Number.isFinite(hit.localX)?hit.localX:p.docX;
            const caret=caretAtPoint(box,value,px,this.engine.textBackend);
            if(this.nativeMouseSelection&&e.button===0&&value.length<=65536){
              const old=caretIndex(target,value),selected=controlSelection(target,value);
              let anchor=e.shiftKey&&this.engine.focusedElement===target?(selected?(old===selected.start?selected.end:selected.start):old):caret;
              this.engine.requestFocus(target);
              if(this.nativePressCount===2){
                const range=passwordControl(target)?{start:0,end:value.length}:controlWordRange(value,caret);
                this.nativeSelectionDrag={target,anchorStart:range.start,anchorEnd:range.end,wordwise:true};this.setSelection(range.start,range.end);
              }else{
                this.nativeSelectionDrag={target,anchorStart:anchor,anchorEnd:anchor,wordwise:false};this.setSelection(anchor,caret);
              }
            }else {
              (target as any)._caret=caret;(target as any)._selectionStart=undefined;(target as any)._selectionEnd=undefined;
            }
          }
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
      if(this.nativeMouseSelection)this.nativeUpdateSelection(p);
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
          if (dist < 6 && (!this.nativeMouseSelection||!this.nativePressMoved)) {
            const clickTarget = this.commonClickable(this.downElement, target) ?? target;
            const clickEv = new EngineEvent('click', {
              clientX: p.clientX, clientY: p.clientY,
              pageX: p.docX, pageY: p.docY,
              button: e.button,
              detail: this.nativeMouseSelection?this.nativePressCount:1,
            });
            const notPrevented = dispatchEvent(clickTarget, clickEv);
            if (notPrevented) {
              this.defaultClickAction(clickTarget, p, e.isTrusted !== false);
            }
          }
        }
        this.downElement = null;
        this.nativeSelectionDrag=null;this.nativePressMoved=false;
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
      if (focused && (focused.tagName === 'textarea' || (focused.tagName === 'input' && ['text','search','email','password','tel','url','number'].includes(focused.type))) && !focused.disabled && !focused.readOnly) {
        void focused;
        this.handleTextInput(focused, e, notPrevented);
        e.preventDefault();
        return;
      }
      if (notPrevented && focused && (focused.tagName === 'video' || focused.tagName === 'audio') && focused.hasAttribute('controls')) {
        const session = this.engine.media.get(focused);
        if (session) {
          const media = session.media;
          let handled = true;
          if (e.key === ' ' || e.key === 'Enter') {
            if (media.paused) void session.play().catch(() => {}); else session.pause();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            media.volume = Math.max(0, Math.min(1, media.volume + (e.key === 'ArrowUp' ? 0.1 : -0.1)));
            media.muted = false;
          } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && Number.isFinite(media.duration)) {
            media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + (e.key === 'ArrowRight' ? 5 : -5)));
          } else if (e.key.toLowerCase() === 'm') {
            media.muted = !media.muted;
          } else handled = false;
          if (handled) { e.preventDefault(); return; }
        }
      }
      // tecla /: foco a búsqueda (la página puede manejarla)
      if (notPrevented) {
        if (e.key === ' ' && focused?.tagName === 'input' && ['checkbox','radio'].includes(focused.type.toLowerCase())) {
          if (!e.repeat && !this.isDisabledFormControl(focused)) {
            const click = new EngineEvent('click', { bubbles: true, cancelable: true });
            if (dispatchEvent(focused, click)) this.activateCheckable(focused);
          }
          e.preventDefault();
          return;
        }
        // acciones de teclado por defecto: espacio activa botón enfocado
        if (e.key === ' ' && focused && (focused.tagName === 'button' || (focused.tagName === 'input' && ['button', 'submit', 'reset'].includes(focused.type)))) {
          const clickEv = new EngineEvent('click', {});
          const ok = dispatchEvent(focused, clickEv);
          if (ok) this.defaultClickAction(focused, { clientX: 0, clientY: 0, docX: 0, docY: 0 }, e.isTrusted !== false && !e.repeat);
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
    this.on(canvas,'blur',()=>this.engine.stopCaretBlink?.());
    this.on(canvas,'focus',()=>this.engine.resetCaretBlink?.());
    this.on(canvas, 'mousedown', () => {
      this.engine.scheduleTimeout(() => canvas.focus(), 0);
    });
  }

  /** Cancel only the host's outstanding physical mouse sequence, without a
   * synthetic click or guest navigation. Used on resize, focus loss, tab switch. */
  cancelNativeMousePress():boolean{
    if(!this.nativeMouseSelection)return false;
    const changed=!!this.downElement||!!this.nativeSelectionDrag||!!this.resizeDrag;
    if(this.downElement)this.setActiveChain(this.downElement,false);
    this.downElement=null;this.nativeSelectionDrag=null;this.nativePressMoved=false;
    this.resizeDrag=null;this.stopResizeOutsideTracking();return changed;
  }
  private nativeUpdateSelection(p:{clientX:number,clientY:number,docX:number,docY:number}):void{
    if(!this.nativeMouseSelection||!this.downElement)return;
    if(Math.hypot(p.clientX-this.downPoint.x,p.clientY-this.downPoint.y)>=6)this.nativePressMoved=true;
    const drag=this.nativeSelectionDrag;if(!drag||!this.nativePressMoved||this.engine.focusedElement!==drag.target||!caretUsable(drag.target))return;
    const box=(drag.target as any)._primaryBox as Box|undefined;if(!box)return;
    const value=String(drag.target.value??'');if(value.length>65536)return;
    const hit=this.hit(p),px=hit?.element===drag.target&&Number.isFinite(hit.localX)?hit.localX!:p.docX;
    const caret=caretAtPoint(box,value,px,this.engine.textBackend);
    if(!drag.wordwise){this.setSelection(drag.anchorStart,caret);return;}
    const range=passwordControl(drag.target)?{start:0,end:value.length}:controlWordRange(value,caret);
    if(caret<drag.anchorStart)this.setSelection(drag.anchorEnd,Math.min(drag.anchorStart,range.start));
    else if(caret>drag.anchorEnd)this.setSelection(drag.anchorStart,Math.max(drag.anchorEnd,range.end));
    else this.setSelection(drag.anchorStart,drag.anchorEnd);
  }

  private handleTextInput(input: Element, e: KeyboardEvent, keyNotPrevented: boolean) {
    void keyNotPrevented;
    const isMultiline = input.tagName === 'textarea';
    const singleLine=singleLineTextControl(input);
    let value = input.value ?? '';
    let caret = caretIndex(input,value);
    const selected=singleLine?controlSelection(input,value):null;
    const anchor=selected?(caret===selected.start?selected.end:selected.start):caret;
    if(singleLine&&(e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='a'){
      if(keyNotPrevented)this.setSelection(0,value.length);
      return;
    }
    let changed = false, handled=true, motion=false;
    const removeSelection=()=>{
      if(!selected)return false;
      value=value.slice(0,selected.start)+value.slice(selected.end);
      caret=selected.start;changed=true;return true;
    };

    const moveCaret = (delta: number) => {
      caret = stepCaret(value,caret,delta);
    };

    if (e.key === 'Backspace') {
      if (!removeSelection()&&caret > 0) {
        const previous=stepCaret(value,caret,-1);
        value = value.slice(0, previous) + value.slice(caret);
        caret=previous;
        changed = true;
      }
    } else if (e.key === 'Delete') {
      if (!removeSelection()&&caret < value.length) {
        value = value.slice(0, caret) + value.slice(stepCaret(value,caret,1));
        changed = true;
      }
    } else if (e.key === 'ArrowLeft') {
      motion=true;if(selected&&!e.shiftKey)caret=selected.start;else moveCaret(-1);
    } else if (e.key === 'ArrowRight') {
      motion=true;if(selected&&!e.shiftKey)caret=selected.end;else moveCaret(1);
    } else if (e.key === 'Home') {
      motion=true;caret = 0;
    } else if (e.key === 'End') {
      motion=true;caret = value.length;
    } else if (e.key === 'Enter') {
      if (isMultiline) {
        value = value.slice(0, caret) + '\n' + value.slice(caret);
        caret++;
        changed = true;
      } else {
        // envío implícito del formulario
        const form = input.form;
        if (form) {
          // HTML implicit submission uses the first submit control owned by
          // this form, even when it is outside the form's DOM subtree. A
          // disabled default button blocks implicit submission, not fallback.
          const submitBtn = this.formControls(form, 'button,input').find(control => this.isSubmitControl(control)) ?? null;
          if (submitBtn) {
            if (!this.isDisabledFormControl(submitBtn)) {
              const clickEv = new EngineEvent('click', { bubbles: true, cancelable: true });
              if (dispatchEvent(submitBtn, clickEv))
                this.defaultClickAction(submitBtn, { clientX: 0, clientY: 0, docX: 0, docY: 0 }, e.isTrusted !== false && keyNotPrevented && !e.repeat);
            }
          } else {
            const blocking = this.formControls(form, 'input').filter(control =>
              ['text','search','tel','url','email','password','date','month','week','time','datetime-local','number'].includes(control.type.toLowerCase()));
            if (blocking.length <= 1) this.submitFormOf(form, null, { userInitiated: e.isTrusted !== false && keyNotPrevented && !e.repeat });
          }
        }
      }
    } else if (e.key.length>0 && caretBoundaries(e.key).length===2 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      removeSelection();
      value = value.slice(0, caret) + e.key + value.slice(caret);
      caret+=e.key.length;
      changed = true;
    } else handled=false;

    if(!handled)return;
    if(singleLine&&motion&&e.shiftKey&&anchor!==caret){
      (input as any)._selectionStart=Math.min(anchor,caret);(input as any)._selectionEnd=Math.max(anchor,caret);
    }else{
      (input as any)._selectionStart=undefined;(input as any)._selectionEnd=undefined;
    }
    (input as any)._caret = caret;
    if (changed) {
      input._setValueFromUserInput(value);
      const inputEv = new EngineEvent('input', { data: e.key, inputType: 'insertText', bubbles: true, cancelable: false });
      dispatchEvent(input, inputEv);
    }
    this.engine.resetCaretBlink?.();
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
  defaultClickAction(el: Element, p: { clientX: number; clientY: number; docX: number; docY: number }, userInitiated = false) {
    // An image or text descendant of a button or label participates in
    // its default activation; an independently interactive descendant does not.
    for (let candidate: Element | null = el; candidate; candidate = candidate.parentElement) {
      if (candidate.tagName === 'label' || candidate.tagName === 'button') { el = candidate; break; }
      const t = candidate.tagName;
      if (['button','input','select','textarea','summary','details','iframe','embed'].includes(t) ||
          (t === 'a' && candidate.hasAttribute('href')) ||
          (t === 'img' && candidate.hasAttribute('usemap')) ||
          ((t === 'video' || t === 'audio') && candidate.hasAttribute('controls')) ||
          candidate.hasAttribute('contenteditable')) break;
    }
    const tag = el.tagName;
    const type = el.type.toLowerCase();
    if (['input','button','select','textarea'].includes(tag) && this.isDisabledFormControl(el)) return;
    if ((tag === 'video' || tag === 'audio') && el.hasAttribute('controls')) {
      const hit = this.hit(p);
      if (hit?.element !== el || hit.localX === undefined || hit.localY === undefined) return;
      const session = this.engine.media.get(el);
      const box = hit.box;
      if (session && box && hit.localY >= box.contentY + box.contentH - Math.min(40, box.contentH) && hit.localY <= box.contentY + box.contentH) {
        const x = hit.localX - box.contentX, width = box.contentW;
        if (x < 0 || x > width) return;
        const media = session.media;
        if (x < 35) { if (media.paused) void session.play().catch(() => {}); else session.pause(); }
        else if (x >= width - 45) media.muted = !media.muted;
        else if (width >= 150 && x >= width - 96) { media.volume = Math.max(0, Math.min(1, (x - (width - 96)) / 50)); media.muted = false; }
        else if (Number.isFinite(media.duration) && width > 136) media.currentTime = Math.max(0, Math.min(1, (x - 35) / (width - 136))) * media.duration;
      }
      return;
    }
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
      const labelable = (element: Element | null): element is Element => !!element &&
        ['button','input','meter','output','progress','select','textarea'].includes(element.tagName) &&
        !(element.tagName === 'input' && element.type === 'hidden');
      const forId = el.getAttribute('for');
      const candidate = forId !== null
        ? el.ownerDocument?.getElementById(forId) ?? null
        : el.querySelectorAll('button,input,meter,output,progress,select,textarea').find(labelable) ?? null;
      if (labelable(candidate) && !this.isDisabledFormControl(candidate)) {
        if (isFocusable(candidate)) this.engine.requestFocus(candidate);
        if (candidate.tagName === 'input' && ['checkbox','radio'].includes(candidate.type.toLowerCase())) {
          const click = new EngineEvent('click', { bubbles: true, cancelable: true });
          if (dispatchEvent(candidate, click)) this.activateCheckable(candidate);
        }
      }
      return;
    }
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      this.activateCheckable(el);
      return;
    }
    if (tag === 'input' && ['text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(type)) {
      this.engine.requestFocus(el);
      return;
    }
    if (tag === 'textarea') {
      this.engine.requestFocus(el);
      return;
    }
    if (tag === 'button' || (tag === 'input' && ['button', 'submit', 'reset'].includes(type))) {
      if (this.isSubmitControl(el)) this.submitFormOf(el, el, { userInitiated });
      else if (type === 'reset') this.closestForm(el)?.reset();
      return;
    }
    // botón genérico dentro de form con type implícito submit — cubierto arriba
  }

  private activateCheckable(input: Element) {
    if (this.isDisabledFormControl(input)) return;
    if (input.type.toLowerCase() === 'radio') {
      // The DOM setter already applies the actual form-owner radio grouping,
      // including externally associated controls. Do not uncheck DOM siblings
      // owned by other forms or synthesize change on the unchecked peer.
      if (input.checked) return;
      input.checked = true;
    } else {
      input.checked = !input.checked;
    }
    dispatchEvent(input, new EngineEvent('input', { bubbles: true, cancelable: false }));
    dispatchEvent(input, new EngineEvent('change', { bubbles: true }));
    this.engine.invalidate('layout');
    this.engine.requestPaint();
  }

  private closestForm(el: Element): Element | null {
    // Explicit form="" or a missing form id disassociates a control, even
    // when it has a form ancestor. Element.form is the authoritative owner.
    const owner = el.form;
    return owner?.tagName === 'form' ? owner : null;
  }

  private isSubmitControl(control: Element): boolean {
    const type = (control.getAttribute('type') ?? '').toLowerCase();
    if (control.tagName === 'button') return type !== 'button' && type !== 'reset';
    return control.tagName === 'input' && (type === 'submit' || type === 'image');
  }

  requestSubmit(form: Element, submitter: Element | null = null): void {
    if (form?.tagName !== 'form') throw new TypeError('requestSubmit requires a form element');
    if (submitter) {
      if (!this.isSubmitControl(submitter) || submitter.form !== form) {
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

  private formControls(form: Element, selector: string): Element[] {
    const document = form.ownerDocument ?? this.engine.document;
    return [...new Set([...document.querySelectorAll(selector), ...form.querySelectorAll(selector)])]
      .filter(control => control.form === form);
  }

  private submitFormOf(
    el: Element,
    submitter: Element | null = null,
    options: { dispatchSubmit?: boolean; validate?: boolean; userInitiated?: boolean } = {},
  ) {
    const form = el.tagName === 'form' ? el : this.closestForm(el);
    if (!form) return;
    if (submitter && submitter.form !== form) submitter = null;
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
    const rawMethod = submitter?.hasAttribute('formmethod') ? submitter.getAttribute('formmethod') : form.getAttribute('method');
    const method = (rawMethod ?? 'get').trim().toLowerCase();
    if (method !== 'get' && (method !== 'post' || !options.userInitiated || !this.nativeFormPost)) return;
    const rawAction = submitter?.hasAttribute('formaction') ? submitter.getAttribute('formaction') : form.getAttribute('action');
    const action = rawAction ? this.engine.resources.resolveUrl(rawAction, this.engine.currentUrl) : this.engine.currentUrl;
    if (method === 'post') {
      const rawEnctype = submitter?.hasAttribute('formenctype') ? submitter.getAttribute('formenctype') : form.getAttribute('enctype');
      const enctype = (rawEnctype || 'application/x-www-form-urlencoded').trim().toLowerCase();
      if (enctype !== 'application/x-www-form-urlencoded') throw new Error('Native POST supports URL-encoded forms only');
      const rawTarget = submitter?.hasAttribute('formtarget') ? submitter.getAttribute('formtarget') : form.getAttribute('target');
      if (rawTarget && !['_self', '_top', '_parent'].includes(rawTarget.trim().toLowerCase())) throw new Error('Native POST does not open other browsing contexts');
      if (this.formControls(form, 'input').some(control => control.type.toLowerCase() === 'file' && !this.isDisabledFormControl(control))) {
        throw new Error('Native POST file controls are unsupported');
      }
    }
    const entries = this.formEntries(form, submitter);
    if (!entries) {
      if (method === 'post') throw new Error('Native POST form entry budget exceeded');
      return;
    }
    if (method === 'post') {
      const body = this.encodeFormBody(entries, InputController.MAX_GET_FORM_URL_LENGTH);
      if (body === null) throw new Error('Native POST body budget exceeded');
      this.nativeFormPost!({ url: action || this.engine.currentUrl || '', body });
      return;
    }
    const target = this.appendFormQuery(action || this.engine.currentUrl || '', entries);
    if (target) this.engine.navigate(target);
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

  private formEntries(form: Element, submitter: Element | null): Array<[string, string]> | null {
    const entries: Array<[string, string]> = [];
    const append = (name: string, value: string) => {
      if (entries.length >= InputController.MAX_GET_FORM_ENTRIES) return false;
      entries.push([name, value]); return true;
    };
    for (const control of this.formControls(form, 'input, textarea, select, button')) {
      const name = control.getAttribute('name') ?? '';
      if (!name || this.isDisabledFormControl(control)) continue;
      if (control.tagName === 'button') {
        if (control === submitter && this.isSubmitControl(control)
          && !append(name, control.getAttribute('value') ?? '')) return null;
        continue;
      }
      if (control.tagName === 'select') {
        const options = control.querySelectorAll('option');
        const selected = options.filter(option =>
          (option.hasAttribute('selected') || control.value === this.optionValue(option))
          && !option.disabled && !option.parentElement?.disabled);
        const values = control.hasAttribute('multiple') ? selected : selected.slice(-1);
        for (const option of values) if (!append(name, this.optionValue(option))) return null;
        continue;
      }
      if (control.tagName === 'textarea') {
        if (!append(name, String(control.value ?? '').replace(/\r\n|\r|\n/g, '\r\n'))) return null;
        continue;
      }
      const type = control.type.toLowerCase();
      if (type === 'submit') { if (control === submitter && !append(name, control.getAttribute('value') ?? '')) return null; continue; }
      if (['button', 'reset', 'image', 'file'].includes(type)) continue;
      if ((type === 'checkbox' || type === 'radio') && !control.checked) continue;
      if (!append(name, String(control.value ?? ''))) return null;
    }
    return entries;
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
    const body = this.encodeFormBody(entries, InputController.MAX_GET_FORM_URL_LENGTH - prefix.length - fragment.length);
    return body === null ? '' : `${prefix}${body}${fragment}`;
  }

  private encodeFormBody(entries: Array<[string, string]>, limit: number): string | null {
    let totalLength = 0;
    const parts: string[] = [];
    for (const [name, value] of entries) {
      const encode = (input: string) => {
        const wellFormed = Array.from(input, character => {
          const point = character.codePointAt(0)!;
          return point >= 0xd800 && point <= 0xdfff ? '\ufffd' : character;
        }).join('');
        return encodeURIComponent(wellFormed).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
      };
      const part = `${encode(name)}=${encode(value)}`;
      totalLength += part.length + (parts.length ? 1 : 0);
      if (totalLength > limit) return null;
      parts.push(part);
    }
    return parts.join('&');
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
