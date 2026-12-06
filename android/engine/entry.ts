import { RenderEngine, EngineScriptRuntime } from '../../src/engine/engine';
import { NetworkBackend, NetworkResponse } from '../../src/engine/network';
import { TextBackend } from '../../src/engine/text/metrics';
import { SchedulerBackend } from '../../src/engine/scheduler';
import { CanvasRecorder } from './canvas-recorder';

declare const globalThis: any;

const host = globalThis as any;
const nativeResourceRequest = host.__auroraNativeResourceRequest;
if (typeof nativeResourceRequest !== 'function') {
  throw new Error('Android native resource bridge was not installed');
}
delete host.__auroraNativeResourceRequest;

host.console = host.console ?? { log() {}, info() {}, warn() {}, error() {} };
host.performance = host.performance ?? { now: () => Date.now() };
host.window = host.window ?? {
  devicePixelRatio: 1,
  location: { href: 'https://aurora.local/', origin: 'https://aurora.local', protocol: 'https:' },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {}, removeEventListener() {},
  __noShadows: true,
};
host.document = host.document ?? {
  createElement(tag: string) {
    if (tag.toLowerCase() === 'canvas') return new CanvasRecorder(1, 1).canvas;
    throw new Error(`Android renderer does not provide host DOM element <${tag}>`);
  },
};

const textBackend: TextBackend = {
  measureText(text, style) {
    const widthOf = (character: string) => {
      if (/\s/.test(character)) return style.size * 0.29;
      if (/[ilI.,'`!:;|]/.test(character)) return style.size * 0.29;
      if (/[MW@#%&]/.test(character)) return style.size * 0.86;
      if (/[\u2e80-\u9fff\uf900-\ufaff]/.test(character)) return style.size;
      return style.size * (style.weight >= 600 ? 0.59 : 0.54);
    };
    const glyphWidth = Array.from(text).reduce((sum, character) => sum + widthOf(character), 0);
    return glyphWidth + Math.max(0, Array.from(text).length - 1) * (style.letterSpacing ?? 0);
  },
  fontMetrics(style) {
    return { ascent: style.size * 0.8, descent: style.size * 0.2, lineHeight: style.size * 1.2, xHeight: style.size * 0.5 };
  },
  tabularDigitAdvance(style) { return style.size * 0.58; },
  inlineLineAdvance() { return null; },
  lineStrutMetrics() { return null; },
  alignedBaselineShift(parent, child, align) { return align === 'super' ? -parent.size * 0.35 : child.size * 0.2; },
};

let nextFrame = 1;
const scheduler: SchedulerBackend = {
  now: () => Date.now(),
  requestFrame: () => nextFrame++,
  cancelFrame() {},
  setTimeout: () => nextFrame++,
  clearTimeout() {},
  setInterval: () => nextFrame++,
  clearInterval() {},
};

const unavailablePageRuntime = async (): Promise<EngineScriptRuntime> => {
  throw new Error('Guest JavaScript is not connected to the Android engine runtime yet');
};

const networkBackend: NetworkBackend = {
  async request(request) {
    if ((request.method ?? 'GET').toUpperCase() !== 'GET' || request.body != null ||
        Object.keys(request.headers ?? {}).length > 0) {
      throw new Error('Android resource bridge supports header-free GET requests only');
    }
    if (request.signal?.aborted) throw new Error('Android resource request was cancelled');
    if (request.destination === 'fetch') {
      throw new Error('Page JavaScript networking is not available in the Android runtime');
    }
    if (request.destination !== 'document' &&
        /^https:/i.test(request.initiatorUrl ?? '') && /^http:/i.test(request.url)) {
      throw new Error('HTTPS pages cannot load cleartext HTTP subresources');
    }
    return nativeResourceRequest(
      request.url,
      request.destination,
      request.method ?? 'GET',
    ) as NetworkResponse;
  },
};

let activeEngine: RenderEngine | null = null;
let activeRecorder: CanvasRecorder | null = null;
let pendingNavigation: string | null = null;

function clearActivePage() {
  if (activeEngine) activeEngine.destroy();
  activeEngine = null;
  activeRecorder = null;
  pendingNavigation = null;
}

function repaintActivePage(operation: string): string {
  if (!activeEngine || !activeRecorder) throw new Error('No Aurora page is loaded');
  let phase = `${operation} layout`;
  try {
    activeEngine.flushLayout();
    phase = `${operation} paint`;
    activeEngine.paint();
    phase = `${operation} serialization`;
    return activeRecorder.toJSON();
  } catch (error: any) {
    throw new Error(`Android ${phase} failed: ${error?.message ?? String(error)}`);
  }
}

function getTextInputState(): string {
  const focused = activeEngine?.focusedElement;
  const supportedTypes = ['text', 'search', 'email', 'url', 'tel', 'number', 'password'];
  const editable = Boolean(focused && (focused.tagName === 'textarea'
    || focused.tagName === 'input' && supportedTypes.includes(focused.type))
    && !focused.disabled && !focused.readOnly);
  const value = editable ? String(focused.value ?? '').slice(0, 65_536) : '';
  const caret = editable ? Math.max(0, Math.min(value.length,
    Number.isFinite(focused._caret) ? focused._caret : value.length)) : 0;
  const selectionStart = editable ? Math.max(0, Math.min(value.length,
    Number.isFinite(focused._selectionStart) ? focused._selectionStart : caret)) : 0;
  const selectionEnd = editable ? Math.max(selectionStart, Math.min(value.length,
    Number.isFinite(focused._selectionEnd) ? focused._selectionEnd : caret)) : 0;
  return JSON.stringify({
    editable,
    multiline: editable && focused.tagName === 'textarea',
    inputType: editable && focused.tagName === 'input' ? focused.type : 'text',
    value,
    selectionStart,
    selectionEnd,
  });
}

host.AuroraAndroid = Object.freeze({
  async load(html: string | null, width: number, height: number, url: string): Promise<string> {
    clearActivePage();
    const recorder = new CanvasRecorder(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    const engine = new RenderEngine({
      canvas: recorder.canvas,
      viewport: { width, height },
      dpr: 1,
      textBackend,
      scheduler,
      networkBackend,
      scriptRuntimeFactory: unavailablePageRuntime,
      showScrollbars: false,
      mediaFeatures: { pointer: 'coarse', anyPointer: ['coarse'], hover: 'none', anyHover: 'none', scripting: 'none', displayMode: 'standalone' },
    });
    activeRecorder = recorder;
    activeEngine = engine;
    engine.navigate = (target: string) => {
      const resolved = engine.resources.resolveUrl(target, engine.currentUrl);
      const fragmentAt = resolved.indexOf('#');
      if (fragmentAt >= 0 && resolved.slice(0, fragmentAt) === engine.currentUrl.split('#')[0]) {
        let id = resolved.slice(fragmentAt + 1);
        try { id = decodeURIComponent(id); } catch { /* Keep the literal fragment. */ }
        const fragmentTarget = engine.document?.getElementById(id);
        if (fragmentTarget) {
          engine.scrollElementIntoView(fragmentTarget);
          return;
        }
      }
      pendingNavigation = resolved;
    };
    try {
      if (html === null) await engine.loadUrl(url);
      else await engine.loadDocument(html, url);
      if (engine.loadError) throw new Error(engine.loadError);
      return recorder.toJSON();
    } catch (error: any) {
      engine.destroy();
      if (activeEngine === engine) {
        activeEngine = null;
        activeRecorder = null;
      }
      throw error;
    }
  },
  scrollAt(x: number, y: number, deltaX: number, deltaY: number): string {
    if (!activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    try {
      activeRecorder.dispatchHostEvent('wheel', {
        clientX: x, clientY: y, deltaX, deltaY, deltaMode: 0, cancelable: true,
      });
    } catch (error: any) {
      throw new Error(`Android scroll event dispatch failed: ${error?.message ?? String(error)}`);
    }
    return repaintActivePage('scroll');
  },
  setViewport(width: number, height: number): string {
    if (!activeRecorder || !activeEngine) throw new Error('No Aurora page is loaded');
    const viewportWidth = Math.max(1, Math.ceil(width));
    const viewportHeight = Math.max(1, Math.ceil(height));
    activeRecorder.canvas.width = viewportWidth;
    activeRecorder.canvas.height = viewportHeight;
    activeRecorder.resetCommands();
    activeEngine.setViewport(width, height);
    return repaintActivePage('resize');
  },
  tapAt(x: number, y: number): string {
    if (!activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    pendingNavigation = null;
    activeRecorder.dispatchHostEvent('mousedown', {
      clientX: x, clientY: y, button: 0, buttons: 1, cancelable: true,
    });
    activeRecorder.dispatchHostEvent('mouseup', {
      clientX: x, clientY: y, button: 0, buttons: 0, cancelable: true,
    });
    const navigation = pendingNavigation;
    pendingNavigation = null;
    if (navigation) return `${JSON.stringify(navigation)}\n`;
    return `null\n${repaintActivePage('tap')}`;
  },
  textInputState(): string {
    return getTextInputState();
  },
  commitText(text: string): string {
    if (!activeEngine || !activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    const boundedText = String(text).slice(0, 4096);
    activeEngine.input.commitText(boundedText);
    return repaintActivePage('text input');
  },
  setComposingText(text: string): string {
    if (!activeEngine || !activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    activeEngine.input.setComposingText(String(text).slice(0, 4096));
    return repaintActivePage('composing text');
  },
  finishComposingText(): string {
    if (!activeEngine || !activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    activeEngine.input.finishComposingText();
    return repaintActivePage('finish composing text');
  },
  deleteSurroundingText(beforeLength: number, afterLength: number): string {
    if (!activeEngine || !activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    activeEngine.input.deleteSurroundingText(
      Math.max(0, Math.min(65_536, Math.floor(Number(beforeLength) || 0))),
      Math.max(0, Math.min(65_536, Math.floor(Number(afterLength) || 0))),
    );
    return repaintActivePage('delete text');
  },
  setTextSelection(start: number, end: number): string {
    if (!activeEngine || !activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    activeEngine.input.setSelection(Number(start) || 0, Number(end) || 0);
    return repaintActivePage('select text');
  },
  dispatchKey(key: string, code = ''): string {
    if (!activeRecorder) throw new Error('No Aurora page is loaded');
    activeRecorder.resetCommands();
    const normalizedKey = String(key).slice(0, 64);
    const normalizedCode = String(code).slice(0, 64);
    activeRecorder.dispatchHostEvent('keydown', { key: normalizedKey, code: normalizedCode, bubbles: true, cancelable: true });
    activeRecorder.dispatchHostEvent('keyup', { key: normalizedKey, code: normalizedCode, bubbles: true });
    return repaintActivePage('keyboard');
  },
  close(): void {
    clearActivePage();
  },
});
