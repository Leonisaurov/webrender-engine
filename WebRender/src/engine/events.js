const FOCUSABLE = new Set(['button', 'a', 'input', 'textarea', 'select', 'summary']);

export class EventSystem {
  constructor(engine, canvas) {
    this.engine = engine;
    this.canvas = canvas;
    this.pointerState = null;
    this.scrollFrame = null;
    this.bind();
  }

  bind() {
    this.canvas.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.canvas.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.canvas.addEventListener('pointerleave', (event) => this.onPointerLeave(event));
    this.canvas.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    this.canvas.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.canvas.addEventListener('keyup', (event) => this.onKeyUp(event));
    this.canvas.addEventListener('focus', () => this.engine.document._keyboardModality = true);
    this.canvas.addEventListener('pointerdown', () => this.engine.document._keyboardModality = false);
  }

  coordinates(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (this.engine.viewport.width / rect.width),
      y: (event.clientY - rect.top) * (this.engine.viewport.height / rect.height),
      clientX: (event.clientX - rect.left) * (this.engine.viewport.width / rect.width),
      clientY: (event.clientY - rect.top) * (this.engine.viewport.height / rect.height),
    };
  }

  onPointerMove(event) {
    const point = this.coordinates(event);
    const target = this.engine.layout.hitTest(point.x, point.y);
    const previous = this.engine.hoveredElement;
    if (target !== previous) {
      if (previous) {
        previous._pseudoState = { ...previous._pseudoState, hover: false };
        this.engine.runtime?.dispatchEvent('mouseout', previous, { ...point, relatedTarget: target });
        this.engine.runtime?.dispatchEvent('mouseleave', previous, { bubbles: false, ...point });
      }
      if (target) {
        target._pseudoState = { ...target._pseudoState, hover: true };
        this.engine.runtime?.dispatchEvent('mouseover', target, { ...point, relatedTarget: previous });
        this.engine.runtime?.dispatchEvent('mouseenter', target, { bubbles: false, ...point });
      }
      this.engine.hoveredElement = target;
      this.engine.invalidate();
    }
    this.engine.runtime?.dispatchEvent('pointermove', target || this.engine.document.body, { ...point, pointerType: event.pointerType || 'mouse' });
    this.engine.runtime?.dispatchEvent('mousemove', target || this.engine.document.body, point);
    this.canvas.style.cursor = target ? target.computedStyle?.cursor || 'default' : 'default';
  }

  onPointerDown(event) {
    const point = this.coordinates(event);
    const target = this.engine.layout.hitTest(point.x, point.y) || this.engine.document.body;
    this.pointerState = { target, x: point.x, y: point.y, button: event.button };
    target._pseudoState = { ...target._pseudoState, active: true };
    this.canvas.focus({ preventScroll: true });
    this.focus(target);
    this.engine.selectElement?.(target);
    this.engine.runtime?.dispatchEvent('pointerdown', target, { ...point, button: event.button, buttons: event.buttons });
    this.engine.runtime?.dispatchEvent('mousedown', target, { ...point, button: event.button, buttons: event.buttons });
    this.engine.invalidate();
  }

  onPointerUp(event) {
    const point = this.coordinates(event);
    const target = this.engine.layout.hitTest(point.x, point.y) || this.engine.document.body;
    const pressed = this.pointerState;
    if (pressed?.target?._pseudoState) pressed.target._pseudoState = { ...pressed.target._pseudoState, active: false };
    this.engine.runtime?.dispatchEvent('pointerup', target, { ...point, button: event.button });
    this.engine.runtime?.dispatchEvent('mouseup', target, { ...point, button: event.button });
    if (pressed && pressed.target === target && Math.hypot(point.x - pressed.x, point.y - pressed.y) < 8) {
      const result = this.activate(target);
      if (!result?.defaultPrevented && target.localName === 'a' && target.hasAttribute('href')) this.navigate(target.getAttribute('href'));
    }
    this.pointerState = null;
    this.engine.invalidate();
  }

  onPointerLeave() {
    if (this.engine.hoveredElement?._pseudoState) this.engine.hoveredElement._pseudoState.hover = false;
    this.engine.hoveredElement = null;
    this.engine.invalidate();
  }

  activate(target) {
    if (!target) return {};
    let clickable = target;
    if (target.localName === 'label' && target.getAttribute('for')) clickable = this.engine.document.getElementById(target.getAttribute('for')) || target;
    if (clickable.localName === 'input' && ['checkbox', 'radio'].includes(clickable.getAttribute('type') || 'text')) {
      const type = clickable.getAttribute('type');
      clickable.checked = type === 'checkbox' ? !clickable.checked : true;
      if (clickable.checked) clickable.setAttribute('checked', '');
      else clickable.removeAttribute('checked');
      this.engine.runtime?.dispatchEvent('change', clickable, {});
    }
    const result = this.engine.runtime?.dispatchEvent('click', clickable, { bubbles: true, cancelable: true, button: 0 });
    if (!result?.defaultPrevented) {
      if (clickable.localName === 'button' || (clickable.localName === 'input' && ['submit', 'button', 'reset'].includes(clickable.getAttribute('type') || ''))) {
        const form = clickable.closest('form');
        if (form) {
          if (clickable.getAttribute('type') === 'reset') this.resetForm(form);
          else this.engine.runtime?.dispatchEvent('submit', form, { bubbles: true, cancelable: true });
        }
      }
    }
    return result || {};
  }

  resetForm(form) {
    for (const control of form.querySelectorAll('input, textarea, select')) {
      control.value = control.getAttribute('value') || '';
      control.checked = control.hasAttribute('checked');
      this.engine.runtime?.dispatchEvent('reset', form, {});
    }
    this.engine.invalidate();
  }

  navigate(href) {
    if (!href) return;
    if (href.startsWith('#')) {
      const target = this.engine.document.getElementById(href.slice(1));
      this.engine.document._locationHash = href;
      if (target) {
        const rect = this.engine.layout.getBoundingClientRect(target);
        this.engine.scrollTo(this.engine.scrollX, rect.y + this.engine.scrollY);
      }
    } else this.engine.consoleMessage('info', `Navegación externa no permitida dentro del lienzo: ${href}`);
  }

  onKeyDown(event) {
    const target = this.engine.document.activeElement || this.engine.document.body;
    this.engine.document._keyboardModality = true;
    const init = { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, repeat: event.repeat };
    const result = this.engine.runtime?.dispatchEvent('keydown', target, init);
    if (result?.defaultPrevented) { event.preventDefault(); return; }
    if (event.key === 'Tab') {
      event.preventDefault();
      this.moveFocus(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === 'Escape') {
      const dialog = this.engine.document.querySelector('dialog[open]');
      if (dialog) { dialog.close(); this.engine.invalidate(); }
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && ['button', 'a', 'summary'].includes(target.localName)) {
      event.preventDefault();
      this.activate(target);
      return;
    }
    if (target.localName === 'input') {
      const type = target.getAttribute('type') || 'text';
      if (type === 'checkbox' || type === 'radio') {
        if (event.key === ' ') { event.preventDefault(); this.activate(target); }
      } else if (event.key === 'Backspace') {
        event.preventDefault(); target.value = target.value.slice(0, -1); this.engine.runtime?.dispatchEvent('input', target, { inputType: 'deleteContentBackward' });
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
        event.preventDefault(); target.value += event.key; this.engine.runtime?.dispatchEvent('input', target, { inputType: 'insertText', data: event.key });
      }
      this.engine.invalidate();
    } else if (target.localName === 'textarea' && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      event.preventDefault(); target.value += event.key; this.engine.runtime?.dispatchEvent('input', target, { inputType: 'insertText', data: event.key }); this.engine.invalidate();
    } else if (target.localName === 'textarea' && event.key === 'Backspace') {
      event.preventDefault(); target.value = target.value.slice(0, -1); this.engine.runtime?.dispatchEvent('input', target, {}); this.engine.invalidate();
    }
  }

  onKeyUp(event) {
    const target = this.engine.document.activeElement || this.engine.document.body;
    this.engine.runtime?.dispatchEvent('keyup', target, { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey });
  }

  moveFocus(direction) {
    const elements = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        const tabindex = child.getAttribute('tabindex');
        const focusable = (FOCUSABLE.has(child.localName) && (child.localName !== 'a' || child.hasAttribute('href'))) || tabindex === '0';
        if (focusable && tabindex !== '-1' && child.computedStyle?.display !== 'none' && !child.hasAttribute('disabled')) elements.push(child);
        visit(child);
      }
    };
    visit(this.engine.document.body);
    if (!elements.length) return;
    const current = elements.indexOf(this.engine.document.activeElement);
    const next = elements[(current + direction + elements.length) % elements.length];
    this.focus(next);
    const rect = this.engine.layout.getBoundingClientRect(next);
    if (rect.y < 0 || rect.y > this.engine.viewport.height - rect.height) this.engine.scrollTo(this.engine.scrollX, rect.y + this.engine.scrollY - 20);
  }

  focus(element) {
    const document = this.engine.document;
    if (document.activeElement === element) return;
    const previous = document.activeElement;
    if (previous) this.engine.runtime?.dispatchEvent('blur', previous, {});
    document.activeElement = element;
    if (element) {
      element.focus();
      this.engine.runtime?.dispatchEvent('focus', element, {});
      this.engine.runtime?.dispatchEvent('focusin', element, { bubbles: true });
    }
    this.engine.invalidate();
  }

  onWheel(event) {
    event.preventDefault();
    const deltaX = event.deltaX * (event.deltaMode === 1 ? 16 : 1);
    const deltaY = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    this.engine.scrollTo(this.engine.scrollX + deltaX, this.engine.scrollY + deltaY);
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.engine.runtime?.dispatchEvent('scroll', this.engine.document, {});
      this.engine.runtime?.dispatchEvent('scroll', this.engine.windowTarget || this.engine.document, {});
    });
  }
}
