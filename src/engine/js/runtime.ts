import { supportsCondition, supportsDeclaration } from '../css/supports';
import { hasPreserved3DContext } from '../css/preserve-3d';
import { establishesFixedContainingBlock } from '../css/containing-block';
import {
  INITIAL_VALUES, SHORTHANDS, isComputationallyIndependentInitialValue,
  isSupportedPropertySyntax, propertySyntaxMatches,
} from '../css/cascade';
// Runtime JavaScript — QuickJS compilado a WebAssembly (quickjs-emscripten).
// El JS de la página objetivo corre en un contexto aislado con límites de
// memoria y tiempo. Los bindings exponen el DOM del motor (no el del host).

import {
  newQuickJSWASMModuleFromVariant, newVariant, QuickJSContext, QuickJSRuntime as QJSRuntime,
  QuickJSHandle, Scope, shouldInterruptAfterDeadline, type ExecutePendingJobsResult,
} from 'quickjs-emscripten-core';
import { EngineEvent, EngineHashChangeEvent, EnginePopStateEvent, dispatchEvent } from '../events/events';
import { resolveVirtualFetchResponseUrl, resolveVirtualFetchUrl } from '../scripting/virtual-fetch-origin';
import { collectFormDataEntries, MAX_FORM_DATA_BYTES, MAX_FORM_DATA_ENTRIES } from '../scripting/form-data';
import {
  Element, MAX_DOM_TRAVERSAL_NODES, measureUtf8BytesAtMost, prepareElementChildNodes,
} from '../dom/nodes';
import { MAX_DOM_NODE_SEQUENCE_LENGTH } from '../dom/limits';
import {
  createSelectorMatchBudget, MAX_DOM_SELECTOR_LENGTH, MAX_DOM_SELECTOR_MATCH_WORK,
  MAX_DOM_SELECTOR_RESULTS,
} from '../css/matcher';
import { InlineStyleDeclaration } from '../css/styledecl';
import { IDENTITY4, Matrix4, matrix4Multiply, matrix4Translation, parseLengthValue, parseTransformMatrix4, resolveCssPosition, resolveCssTransformOrigin, resolveLength, splitWhitespaceTopLevel } from '../css/values';
import { fontMetrics } from '../text/metrics';
import {
  createMutationObserver, destroyMutationObserver, disconnectMutationObserver,
  observeMutations, MutationRecordSnapshot, takeMutationRecords,
} from '../dom/mutation';
import { AURORA_WEB_IDL, type WebIDLInterface } from '../scripting/web-idl';
import { SELECTION_API_SOURCE } from './selection';
import { NODE_TRAVERSAL_API_SOURCE } from './traversal';
import { DOM_MATRIX_API_SOURCE } from './geometry';
import { resolveStaticModuleSpecifier } from './module-loader';
import { enqueuePlatformMicrotask as enqueueHostPlatformMicrotask } from '../scheduler';
import { boundingClientRectFor, clientRectsFor, viewportRectFor, type DOMRectReadOnlySnapshot } from '../layout/client-rects';
import { innerTextFor } from '../layout/inner-text';
import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync';

const RESET_FORM_CONTROL_TAGS = new Set(['input', 'select', 'textarea', 'button', 'option']);

function checkElementValidity(node: Element): boolean {
  const valid = node.checkValidity();
  if (!valid && node.willValidate) {
    dispatchEvent(node, new EngineEvent('invalid', { bubbles: false, cancelable: true }));
  }
  return valid;
}

type MediaQueryListRecord = {
  query: string;
  lastMatches: boolean;
  object: QuickJSHandle;
  listeners: Array<{ handle: QuickJSHandle; type: string; capture: boolean; once: boolean }>;
  onchange: QuickJSHandle | null;
};

type QuickJSIDLAttributeAdapter = {
  get: () => QuickJSHandle;
  set?: (value: QuickJSHandle) => void;
};

type QuickJSIDLOperationAdapter = (...args: QuickJSHandle[]) =>
  QuickJSHandle | { error: QuickJSHandle } | void;

interface FetchResponseByteBudget {
  maxBytes: number;
  reservedBytes: number;
}

interface FetchResponseByteLease {
  reserve(bytes: number): boolean;
  shrinkTo(bytes: number): boolean;
  release(): void;
}

interface QuickJSFetchRequest {
  controller: AbortController;
  responseBytes: FetchResponseByteLease;
}

interface InlineEventHandlerRecord {
  attributeName: string;
  source: string;
  sourceBytes: number;
  handle: QuickJSHandle;
  wrapper: (event: any) => void;
  activeCalls: number;
  disposeWhenIdle: boolean;
}

function createFetchResponseByteLease(budget: FetchResponseByteBudget): FetchResponseByteLease {
  let reservedBytes = 0;
  let released = false;
  return {
    reserve(bytes) {
      if (released || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > budget.maxBytes - budget.reservedBytes) {
        return false;
      }
      budget.reservedBytes += bytes;
      reservedBytes += bytes;
      return true;
    },
    shrinkTo(bytes) {
      if (released) return true;
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > reservedBytes) return false;
      budget.reservedBytes -= reservedBytes - bytes;
      reservedBytes = bytes;
      return true;
    },
    release() {
      if (released) return;
      released = true;
      budget.reservedBytes = Math.max(0, budget.reservedBytes - reservedBytes);
      reservedBytes = 0;
    },
  };
}

let modulePromise: Promise<any> | null = null;
const MAX_FETCH_REQUEST_BYTES = 1 * 1024 * 1024;
const MAX_JS_DOM_STRING_BYTES = 5 * 1024 * 1024;
const MAX_JS_DOM_VARIADIC_ARGUMENTS = 4_096;
const MAX_FETCH_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_JS_INFLIGHT_FETCH_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_JS_FETCH_REQUESTS = 64;
const MAX_JS_CALLBACK_TIMERS = 1024;
const MAX_JS_PENDING_MICROTASKS = 1024;
const MAX_JS_EVENT_LISTENERS = 4096;
const MAX_JS_INLINE_EVENT_HANDLER_SOURCE_BYTES = 1024 * 1024;
const MAX_JS_INLINE_EVENT_HANDLER_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_JS_MUTATION_OBSERVERS = 128;
const MAX_JS_MUTATION_RECORDS = 512;
const MAX_JS_TOTAL_MUTATION_RECORDS = 4096;

/** Inicializa el módulo WASM de QuickJS (una vez por app). */
export function getQuickJSModule(): Promise<any> {
  if (!modulePromise) {
    const variant = newVariant(RELEASE_SYNC, {
      emscriptenModule: {
        locateFile: (path: string) => {
          if (path.endsWith('.wasm')) return '/engine-wasm/quickjs.wasm';
          return path;
        },
      },
    });
    modulePromise = newQuickJSWASMModuleFromVariant(variant as any);
  }
  return modulePromise;
}

export class ScriptRuntime {
  vm: QJSRuntime | null = null;
  ctx: QuickJSContext | null = null;
  engine: any;
  private nodeWrappers = new Map<any, QuickJSHandle>();
  private nodeByUid = new Map<number, any>();
  private timerHandles = new Map<number, QuickJSHandle>();
  private timerArgs = new Map<number, QuickJSHandle[]>();
  private timerEngineIds = new Map<number, { engineId: number; kind: 'timeout' | 'interval' | 'raf' }>();
  private readonly dialogCloseEventTimerIds = new Set<number>();
  private fetchRequests = new Map<number, QuickJSFetchRequest>();
  private readonly fetchResponseBudget: FetchResponseByteBudget = {
    maxBytes: MAX_JS_INFLIGHT_FETCH_RESPONSE_BYTES,
    reservedBytes: 0,
  };
  private pendingMicrotaskHandles = new Map<number, QuickJSHandle>();
  private windowListeners = new Map<string, Array<{ handle: QuickJSHandle; capture: boolean; once: boolean }>>();
  private mediaQueryLists = new Set<MediaQueryListRecord>();
  private listenerHandles = new Map<number, { handle: QuickJSHandle; node: any; type: string; capture: boolean; wrapper: (ev: any) => void }>();
  private inlineEventHandlerHandles = new Map<any, Map<string, InlineEventHandlerRecord>>();
  private inlineEventHandlerBytes = 0;
  private listenerEquals: QuickJSHandle | null = null;
  private nullableDomStringCheck: QuickJSHandle | null = null;
  private legacyEventFactory: QuickJSHandle | null = null;
  private mediaQueryEventFactory: QuickJSHandle | null = null;
  private mutationRecordFactory: QuickJSHandle | null = null;
  private mutationObserverHandles = new Map<number, { callback: QuickJSHandle; observer: QuickJSHandle }>();
  private domStringPreflight: QuickJSHandle | null = null;
  private readonly mutationRecordBudget = { maxQueuedRecords: MAX_JS_TOTAL_MUTATION_RECORDS, queuedRecords: 0 };
  private domProxyFactories: QuickJSHandle | null = null;
  private timerSeq = 1;
  private fetchRequestSeq = 1;
  private microtaskSeq = 1;
  private promisePumpQueued = false;
  private promisePumpTicket = 0;
  private readonly moduleEvaluationCancels = new Set<() => void>();
  private listenerSeq = 1;
  private activeListenerCount = 0;
  private taskStartTime = 0;
  private taskBudgetMs = 2000;
  private interruptGeneration = 0;
  private disposed = false;
  private missingModuleRequest: string | null = null;
  private moduleResolutionError: Error | null = null;
  private readonly moduleLoadRequests = new Set<string>();
  consoleSink: (level: string, args: any[]) => void = () => {};
  onError: (err: any, source: string) => void = () => {};
  hostFns: Map<string, any> = new Map();

  static async create(engine: any): Promise<ScriptRuntime> {
    const rt = new ScriptRuntime();
    rt.engine = engine;
    const Module = await getQuickJSModule();
    console.log('[aurora-js] runtime creado');
    const vm = Module.newRuntime();
    rt.vm = vm;
    // límites de recursos
    vm.setMemoryLimit?.(256 * 1024 * 1024);
    vm.setMaxStackSize?.(1024 * 1024);
    vm.setInterruptHandler(() => {
      const interrupted = performance.now() - rt.taskStartTime > rt.taskBudgetMs;
      if (interrupted) rt.interruptGeneration++;
      return interrupted;
    });
    rt.taskStartTime = performance.now();
    const context = vm.newContext();
    rt.ctx = context;
    vm.setModuleLoader((moduleName) => {
      // QuickJS can call the loader with an empty name after its normalizer
      // rejects a dynamic import. Preserve the original URL/origin error
      // instead of turning that failure into a misleading cache miss.
      if (!moduleName && rt.moduleResolutionError) return { error: rt.moduleResolutionError };
      if (rt.engine.allowsCspResource?.('script', moduleName) === false) {
        const error = new Error(`ES module source blocked by Content Security Policy: ${moduleName}`);
        rt.moduleResolutionError = error;
        rt.engine.log?.(`[csp] script blocked by the document policy: ${moduleName}`, 'warn', 'engine');
        return { error };
      }
      const source = rt.engine.getPreloadedJavascriptModule?.(moduleName);
      if (source !== null && source !== undefined) {
        rt.moduleLoadRequests.add(moduleName);
        return source;
      }
      rt.missingModuleRequest = moduleName;
      return { error: new Error(`ES module source was not preloaded: ${moduleName}`) };
    }, (baseModuleName, requestedName) => {
      try {
        return resolveStaticModuleSpecifier(rt.engine.currentUrl, baseModuleName, requestedName);
      } catch (error: any) {
        const normalizedError = error instanceof Error ? error : new Error(String(error));
        rt.moduleResolutionError = normalizedError;
        return { error: normalizedError };
      }
    });
    rt.domStringPreflight = context.unwrapResult(context.evalCode(`(() => {
      const concat = String.prototype.concat;
      const apply = Reflect.apply;
      const encode = encodeURIComponent;
      const replace = RegExp.prototype[Symbol.replace];
      const loneHigh = /[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])/g;
      const orphanLow = /(^|[^\\uD800-\\uDBFF])([\\uDC00-\\uDFFF])/g;
      const percentByte = /%[0-9A-F]{2}/gi;
      loneHigh.exec = undefined;
      orphanLow.exec = undefined;
      percentByte.exec = undefined;
      const maximumBytes = ${MAX_JS_DOM_STRING_BYTES};
      return (inputs) => {
        let bytes = 0;
        const output = [0];
        for (let i = 0; i < inputs.length; i++) {
          const input = inputs[i];
          let value = typeof input === 'string' ? input : apply(concat, '', [input]);
          if (value.length > maximumBytes - bytes) return null;
          value = apply(replace, loneHigh, [value, '\\uFFFD']);
          value = apply(replace, orphanLow, [value, '$1\\uFFFD']);
          const encoded = apply(encode, undefined, [value]);
          const unescaped = apply(replace, percentByte, [encoded, '']);
          const escapeCount = (encoded.length - unescaped.length) / 3;
          bytes += encoded.length - 2 * escapeCount;
          if (bytes > maximumBytes) return null;
          output[output.length] = value;
        }
        output[0] = bytes;
        return output;
      };
    })()`, '<dom-string-preflight>'));
    console.log('[aurora-js] contexto creado');
    // El runtime puede empezar después de cargar CSS, fuentes e imágenes. Si
    // el reloj sigue en cero, una página lenta interrumpe el primer eval.
    rt.taskStartTime = performance.now();
    try {
      rt.installGlobals();
      console.log('[aurora-js] globals instalados');
      rt.scanInlineEventHandlers();
    } catch (err: any) {
      console.error('[aurora-js] fallo installGlobals:', err?.stack ?? err);
      throw err;
    }
    return rt;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of this.dialogCloseEventTimerIds) {
      try { this.engine.clearTimer?.(id); } catch { /* continue disposing the VM */ }
    }
    this.dialogCloseEventTimerIds.clear();
    for (const cancel of this.moduleEvaluationCancels) cancel();
    this.moduleEvaluationCancels.clear();
    this.promisePumpQueued = false;
    this.promisePumpTicket++;
    this.engine.cancelPlatformMicrotasks?.(this);
    const pendingFetches = [...this.fetchRequests.values()];
    this.fetchRequests.clear();
    for (const request of pendingFetches) request.responseBytes.release();
    for (const request of pendingFetches) {
      try { request.controller.abort(); } catch { /* Host abort is best-effort during disposal. */ }
    }
    for (const id of [...this.timerEngineIds.keys()]) {
      try { this.releaseTimer(id, true); } catch { /* keep disposing the runtime */ }
    }
    for (const id of new Set([...this.timerHandles.keys(), ...this.timerArgs.keys()])) {
      try { this.releaseTimer(id); } catch { /* keep disposing the runtime */ }
    }
    for (const id of [...this.pendingMicrotaskHandles.keys()]) {
      const handle = this.releasePendingMicrotask(id);
      try { handle?.dispose(); } catch { /* continue disposing pending microtasks */ }
    }
    for (const id of [...this.listenerHandles.keys()]) {
      try { this.releaseListener(id); } catch { /* continue disposing other listeners */ }
    }
    for (const [node, handlers] of [...this.inlineEventHandlerHandles]) {
      for (const type of [...handlers.keys()]) {
        try { this.releaseInlineEventHandler(node, type); } catch { /* continue disposing inline handlers */ }
      }
    }
    this.inlineEventHandlerHandles.clear();
    this.inlineEventHandlerBytes = 0;
    for (const [id, handles] of this.mutationObserverHandles) {
      destroyMutationObserver(id);
      handles.callback.dispose();
      handles.observer.dispose();
    }
    this.mutationObserverHandles.clear();
    this.domStringPreflight?.dispose();
    this.domStringPreflight = null;
    for (const list of this.windowListeners.values()) {
      for (const listener of list) {
        try { listener.handle.dispose(); } catch { /* continue disposing other listeners */ }
      }
    }
    this.windowListeners.clear();
    for (const record of this.mediaQueryLists) {
      for (const listener of record.listeners) {
        try { listener.handle.dispose(); } catch { /* continue disposing this media query list */ }
      }
      try { record.onchange?.dispose(); } catch { /* continue disposing this media query list */ }
      try { record.object.dispose(); } catch { /* continue disposing other media query lists */ }
    }
    this.mediaQueryLists.clear();
    this.activeListenerCount = 0;
    this.listenerEquals?.dispose();
    this.listenerEquals = null;
    this.nullableDomStringCheck?.dispose();
    this.nullableDomStringCheck = null;
    this.legacyEventFactory?.dispose();
    this.legacyEventFactory = null;
    this.mediaQueryEventFactory?.dispose();
    this.mediaQueryEventFactory = null;
    this.mutationRecordFactory?.dispose();
    this.mutationRecordFactory = null;
    for (const handle of this.nodeWrappers.values()) handle.dispose();
    this.nodeWrappers.clear();
    this.nodeByUid.clear();
    this.domProxyFactories?.dispose();
    this.domProxyFactories = null;
    try {
      this.ctx?.dispose();
    } catch { /* noop */ }
    this.ctx = null;
    try {
      this.vm?.dispose();
    } catch { /* noop */ }
    this.vm = null;
  }

  // -----------------------------------------------------------------------
  // Ejecución
  // -----------------------------------------------------------------------
  evalScript(code: string, filename = 'script.js'): any {
    if (!this.ctx) return undefined;
    this.taskStartTime = performance.now();
    try {
      const result = this.ctx.evalCode(code, filename);
      this.schedulePromiseJobPump(this.ctx);
      const unwrapped = this.ctx.unwrapResult(result);
      const value = this.dumpValue(unwrapped);
      unwrapped.dispose();
      return value;
    } catch (err: any) {
      this.onError(err, filename);
      return undefined;
    }
  }

  /** Ejecuta un módulo ES en su propio scope con el loader del runtime actual. */
  evalModule(code: string, filename = 'module.mjs'): any {
    const result = this.evaluateModuleAttempt(code, filename);
    if (result.status === 'missing') {
      this.onError(new Error(`ES module source was not preloaded: ${result.moduleUrl}`), filename);
      return undefined;
    }
    return result.status === 'evaluated' ? result.value : undefined;
  }

  /** Ejecuta un módulo o devuelve la URL que falta para que Engine la precargue. */
  evalModuleForEngine(code: string, filename: string):
    | { status: 'evaluated'; value: any; moduleUrls: string[]; completion?: Promise<boolean> }
    | { status: 'missing'; moduleUrl: string; moduleUrls: string[] }
    | { status: 'error'; moduleUrls: string[] } {
    return this.evaluateModuleAttempt(code, filename);
  }

  private evaluateModuleAttempt(code: string, filename: string):
    | { status: 'evaluated'; value: any; moduleUrls: string[]; completion?: Promise<boolean> }
    | { status: 'missing'; moduleUrl: string; moduleUrls: string[] }
    | { status: 'error'; moduleUrls: string[] } {
    if (!this.ctx) return { status: 'error', moduleUrls: [] };
    this.taskStartTime = performance.now();
    this.missingModuleRequest = null;
    this.moduleResolutionError = null;
    this.moduleLoadRequests.clear();
    try {
      const result = this.ctx.evalCode(code, filename, { type: 'module' });
      this.schedulePromiseJobPump(this.ctx);
      if (result.error) {
        const error = this.ctx.dump(result.error);
        result.error.dispose();
        if (this.missingModuleRequest) {
          return { status: 'missing', moduleUrl: this.missingModuleRequest, moduleUrls: [...this.moduleLoadRequests] };
        }
        this.onError(this.moduleResolutionError ?? error, filename);
        return { status: 'error', moduleUrls: [...this.moduleLoadRequests] };
      }
      const unwrapped = this.ctx.unwrapResult(result);
      const promiseState = this.ctx.getPromiseState(unwrapped);
      if (promiseState.type === 'pending') {
        const completion = this.trackModuleEvaluation(this.ctx, unwrapped, filename);
        unwrapped.dispose();
        this.schedulePromiseJobPump(this.ctx);
        return { status: 'evaluated', value: undefined, moduleUrls: [...this.moduleLoadRequests], completion };
      }
      if (promiseState.type === 'rejected') {
        const errorValue = this.ctx.dump(promiseState.error);
        const error = new Error(
          errorValue && typeof errorValue === 'object' && typeof errorValue.message === 'string'
            ? errorValue.message
            : String(errorValue),
        );
        if (errorValue && typeof errorValue === 'object') {
          if (typeof errorValue.name === 'string') error.name = errorValue.name;
          if (typeof errorValue.stack === 'string') error.stack = errorValue.stack;
        }
        promiseState.error.dispose();
        unwrapped.dispose();
        this.onError(error, filename);
        return {
          status: 'evaluated', value: undefined, moduleUrls: [...this.moduleLoadRequests],
          completion: Promise.resolve(false),
        };
      }
      if (!promiseState.notAPromise) {
        promiseState.value.dispose();
        unwrapped.dispose();
        return {
          status: 'evaluated', value: undefined, moduleUrls: [...this.moduleLoadRequests],
          completion: Promise.resolve(true),
        };
      }
      const value = this.dumpValue(unwrapped);
      unwrapped.dispose();
      return { status: 'evaluated', value, moduleUrls: [...this.moduleLoadRequests] };
    } catch (err: any) {
      if (this.missingModuleRequest) {
        return { status: 'missing', moduleUrl: this.missingModuleRequest, moduleUrls: [...this.moduleLoadRequests] };
      }
      this.onError(err, filename);
      return { status: 'error', moduleUrls: [...this.moduleLoadRequests] };
    }
  }

  private trackModuleEvaluation(ctx: QuickJSContext, promise: QuickJSHandle, filename: string): Promise<boolean> {
    let resolveCancelled!: (value: boolean) => void;
    const cancelled = new Promise<boolean>(resolve => { resolveCancelled = resolve; });
    const cancel = () => resolveCancelled(false);
    this.moduleEvaluationCancels.add(cancel);
    const settled = ctx.resolvePromise(promise).then(result => {
      if (this.disposed || this.ctx !== ctx) {
        result.dispose();
        return false;
      }
      try {
        const value = ctx.unwrapResult(result);
        value.dispose();
        return true;
      } catch (error) {
        this.onError(error, filename);
        return false;
      }
    }, error => {
      if (!this.disposed && this.ctx === ctx) this.onError(error, filename);
      return false;
    });
    return Promise.race([settled, cancelled]).finally(() => this.moduleEvaluationCancels.delete(cancel));
  }

  pumpJobs(maxJobs = 10000): boolean {
    const vm = this.vm;
    const ctx = this.ctx;
    if (!vm || !ctx) return false;
    let guard = 0;
    const started = performance.now();
    this.taskStartTime = started;
    while (guard < maxJobs && performance.now() - started <= this.taskBudgetMs) {
      const result: ExecutePendingJobsResult = vm.executePendingJobs(1);
      try {
        if (result.error) {
          const errorValue = result.error.context.dump(result.error);
          const jobError = new Error(
            errorValue && typeof errorValue === 'object' && typeof errorValue.message === 'string'
              ? errorValue.message
              : String(errorValue),
          );
          if (errorValue && typeof errorValue === 'object') {
            if (typeof errorValue.name === 'string') jobError.name = errorValue.name;
            if (typeof errorValue.stack === 'string') jobError.stack = errorValue.stack;
          }
          throw jobError;
        }
        const executedJobs = ctx.unwrapResult(result);
        if (executedJobs <= 0) return false;
        guard++;
      } finally {
        result.dispose();
      }
    }
    // The caller can schedule another bounded checkpoint if the job limit or
    // time budget was reached. A final no-op checkpoint is harmless when the
    // queue happened to empty at the boundary.
    return guard >= maxJobs || (guard > 0 && performance.now() - started > this.taskBudgetMs);
  }

  private schedulePromiseJobPump(ctx: QuickJSContext): void {
    const vm = this.vm;
    if (this.disposed || this.ctx !== ctx || !vm?.hasPendingJob() || this.promisePumpQueued) return;
    this.promisePumpQueued = true;
    const ticket = ++this.promisePumpTicket;
    const resetIfCurrent = () => {
      if (this.promisePumpTicket === ticket) this.promisePumpQueued = false;
    };
    try {
      const accepted = this.enqueuePlatformMicrotask(() => {
        if (this.promisePumpTicket !== ticket) return;
        this.promisePumpQueued = false;
        if (this.disposed || this.ctx !== ctx || this.vm !== vm) return;
        try {
          this.pumpJobs(1);
        } catch (error) {
          this.onError(error, 'promise');
        }
        if (!this.disposed && this.ctx === ctx && this.vm === vm && vm.hasPendingJob()) {
          this.schedulePromiseJobPump(ctx);
        }
      }, resetIfCurrent);
      if (!accepted) resetIfCurrent();
    } catch (error) {
      resetIfCurrent();
      throw error;
    }
  }

  /** Backward-compatible name for the host-settled fetch path. */
  private enqueueAsyncPromiseJobPump(ctx: QuickJSContext): void {
    this.schedulePromiseJobPump(ctx);
  }

  /** Llama a una función QuickJS (por handle) con argumentos host. */
  callFunction(fnHandle: QuickJSHandle, thisHandle: QuickJSHandle | null, args: QuickJSHandle[]): any {
    if (!this.ctx) return undefined;
    this.taskStartTime = performance.now();
    try {
      const result = this.ctx.callFunction(fnHandle, thisHandle ?? this.ctx.undefined, args);
      this.schedulePromiseJobPump(this.ctx);
      const unwrapped = this.ctx.unwrapResult(result);
      const value = this.dumpValue(unwrapped);
      unwrapped.dispose();
      return value;
    } catch (err: any) {
      this.onError(err, 'callback');
      return undefined;
    }
  }


  /** Añade un valor a un array QuickJS (no existe appendArrayElement en la API). */
  arrayPush(arr: QuickJSHandle, value: QuickJSHandle) {
    const ctx = this.ctx!;
    const lenH = ctx.getProp(arr, 'length');
    const len = ctx.typeof(lenH) === 'number' ? ctx.getNumber(lenH) : 0;
    lenH.dispose();
    ctx.setProp(arr, String(len), value);
    value.dispose();
  }

  /** Static NodeList/HTMLCollection snapshots retain Array behavior and item(). */
  private wrapNodeList(nodes: any[]): QuickJSHandle {
    const ctx = this.ctx!;
    if (nodes.length > MAX_DOM_NODE_SEQUENCE_LENGTH) {
      throw new Error(`DOM NodeList exceeds the ${MAX_DOM_NODE_SEQUENCE_LENGTH}-item sequence limit`);
    }
    const arr = ctx.newArray();
    for (const node of nodes) this.arrayPush(arr, this.wrapNode(node));
    const item = ctx.newFunction('item', (...args) => {
      const arg = args[0];
      const type = arg ? ctx.typeof(arg) : 'undefined';
      const raw = type === 'number' ? ctx.getNumber(arg)
        : type === 'boolean' ? (this.dumpBool(arg) ? 1 : 0)
        : type === 'string' ? Number(ctx.getString(arg))
        : type === 'undefined' || type === 'null' ? 0
        : Number(this.dumpValue(arg));
      const index = Number.isFinite(raw) ? Math.trunc(raw) : -1;
      if (index < 0 || index >= nodes.length) return ctx.null;
      return this.wrapNode(nodes[index]);
    });
    ctx.setProp(arr, 'item', item);
    item.dispose();
    return arr;
  }

  /** Build a bounded children snapshot without first allocating node.children. */
  private boundedElementChildren(node: any): any[] {
    const childNodes = node?.childNodes ?? [];
    if (childNodes.length > MAX_DOM_TRAVERSAL_NODES) {
      throw new Error(`DOM children exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node traversal limit`);
    }
    const children: any[] = [];
    for (let index = 0; index < childNodes.length; index++) {
      const child = childNodes[index];
      if (child?.nodeType !== 1) continue;
      if (children.length >= MAX_DOM_NODE_SEQUENCE_LENGTH) {
        throw new Error(`DOM children exceeds the ${MAX_DOM_NODE_SEQUENCE_LENGTH}-item sequence limit`);
      }
      children.push(child);
    }
    return children;
  }

  /** Read first/last element children without forcing the core's filtered array. */
  private boundedElementChild(node: any, fromEnd = false): any | null {
    const childNodes = node?.childNodes ?? [];
    const inspected = Math.min(childNodes.length, MAX_DOM_TRAVERSAL_NODES);
    for (let step = 0; step < inspected; step++) {
      const index = fromEnd ? childNodes.length - 1 - step : step;
      const child = childNodes[index];
      if (child?.nodeType === 1) return child;
    }
    if (childNodes.length > inspected) {
      throw new Error(`DOM element-child lookup exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node traversal limit`);
    }
    return null;
  }

  private mutationRecordToJs(record: MutationRecordSnapshot): QuickJSHandle {
    const ctx = this.ctx!;
    const data = ctx.newObject();
    this.setPropD(data, 'type', ctx.newString(record.type));
    this.setPropD(data, 'target', this.wrapNode(record.target));
    this.setPropD(data, 'addedNodes', this.wrapNodeList(record.addedNodes));
    this.setPropD(data, 'removedNodes', this.wrapNodeList(record.removedNodes));
    this.setPropD(data, 'previousSibling', record.previousSibling ? this.wrapNode(record.previousSibling) : ctx.null.dup());
    this.setPropD(data, 'nextSibling', record.nextSibling ? this.wrapNode(record.nextSibling) : ctx.null.dup());
    this.setPropD(data, 'attributeName', record.attributeName === null ? ctx.null : ctx.newString(record.attributeName));
    this.setPropD(data, 'attributeNamespace', record.attributeNamespace === null ? ctx.null : ctx.newString(record.attributeNamespace));
    this.setPropD(data, 'oldValue', record.oldValue === null ? ctx.null : ctx.newString(record.oldValue));
    if (!this.mutationRecordFactory) return data;
    const result = ctx.callFunction(this.mutationRecordFactory, ctx.undefined, [data]);
    data.dispose();
    return ctx.unwrapResult(result);
  }

  private mutationRecordsToJs(records: MutationRecordSnapshot[]): QuickJSHandle {
    const ctx = this.ctx!;
    const out = ctx.newArray();
    for (const record of records) this.arrayPush(out, this.mutationRecordToJs(record));
    return out;
  }

  private deliverMutationRecords(id: number, records: MutationRecordSnapshot[]): void {
    const ctx = this.ctx;
    const handles = this.mutationObserverHandles.get(id);
    if (!ctx || !handles || records.length === 0) return;
    const recordList = this.mutationRecordsToJs(records);
    const observer = handles.observer.dup();
    this.callFunction(handles.callback, null, [recordList, observer]);
    recordList.dispose();
    observer.dispose();
  }

  private queueDialogCloseEvent(node: any): void {
    if (this.disposed) return;
    const ownerDocument = node.ownerDocument;
    let timerId = 0;
    timerId = this.engine.scheduleTimeout(() => {
      this.dialogCloseEventTimerIds.delete(timerId);
      if (this.disposed || this.engine.document !== ownerDocument) return;
      dispatchEvent(node, new EngineEvent('close', { bubbles: false, cancelable: false }));
    }, 0);
    this.dialogCloseEventTimerIds.add(timerId);
  }

  dumpValue(handle: QuickJSHandle): any {
    if (!this.ctx) return undefined;
    try {
      const type = this.ctx.typeof(handle);
      switch (type) {
        case 'undefined': return undefined;
        case 'number': return this.ctx.getNumber(handle);
        case 'string': return this.ctx.getString(handle);
        case 'boolean': return this.ctx.dump(handle) === true;
        default: return this.ctx.dump(handle);
      }
    } catch {
      return undefined;
    }
  }

  dumpBool(handle: QuickJSHandle): boolean {
    return this.ctx!.dump(handle) === true;
  }

  private isNullishQuickJSValue(handle: QuickJSHandle): boolean {
    const ctx = this.ctx!;
    if (!this.nullableDomStringCheck) {
      this.nullableDomStringCheck = ctx.unwrapResult(
        ctx.evalCode('(function(value) { return value === null || value === undefined; })', '<nullable-dom-string>'),
      );
    }
    const result = ctx.unwrapResult(ctx.callFunction(this.nullableDomStringCheck, ctx.undefined, [handle]));
    try { return ctx.dump(result) === true; }
    finally { result.dispose(); }
  }

  /** JavaScript ToBoolean for values received by host-backed DOM setters. */
  private toBoolean(handle: QuickJSHandle): boolean {
    const ctx = this.ctx!;
    switch (ctx.typeof(handle)) {
      case 'undefined': case 'null': return false;
      case 'boolean': return this.dumpBool(handle);
      case 'number': {
        const value = ctx.getNumber(handle);
        return value !== 0 && !Number.isNaN(value);
      }
      case 'string': return ctx.getString(handle).length > 0;
      default: return true;
    }
  }

  /** Compare guest callback identity with JavaScript === inside QuickJS. */
  private sameListener(a: QuickJSHandle, b: QuickJSHandle): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.listenerEquals) return false;
    try {
      const result = ctx.callFunction(this.listenerEquals, ctx.undefined, [a, b]);
      const value = ctx.unwrapResult(result);
      const same = ctx.typeof(value) === 'boolean' && this.dumpBool(value);
      value.dispose();
      return same;
    } catch {
      return false;
    }
  }

  private releaseListener(id: number): void {
    const registration = this.listenerHandles.get(id);
    if (!registration) return;
    this.listenerHandles.delete(id);
    this.activeListenerCount--;
    try {
      registration.node.removeEventListener(registration.type, registration.wrapper, registration.capture);
    } finally {
      registration.handle.dispose();
    }
  }

  /** Compile the current on* content attribute and bind it as a bubbling listener. */
  syncInlineEventAttribute(node: any, attributeName: string): void {
    const ctx = this.ctx;
    if (this.disposed || !ctx || !node || typeof attributeName !== 'string') return;
    const name = attributeName.toLowerCase();
    if (!name.startsWith('on') || name.length <= 2) return;
    const type = name.slice(2);
    const source = node.getAttribute?.(attributeName) ?? node.getAttribute?.(name) ?? null;
    const handlers = this.inlineEventHandlerHandles.get(node);
    const current = handlers?.get(type);
    if (source === null) {
      this.releaseInlineEventHandler(node, type);
      return;
    }
    if (current?.source === source) return;
    const sourceBytes = measureUtf8BytesAtMost(String(source), MAX_JS_INLINE_EVENT_HANDLER_SOURCE_BYTES);
    if (sourceBytes === null) {
      this.releaseInlineEventHandler(node, type);
      this.onError(new Error(`Inline event handler exceeds the ${MAX_JS_INLINE_EVENT_HANDLER_SOURCE_BYTES}-byte source limit`), `inline-handler:${type}`);
      return;
    }
    const projectedBytes = this.inlineEventHandlerBytes - (current?.sourceBytes ?? 0) + sourceBytes;
    if (projectedBytes > MAX_JS_INLINE_EVENT_HANDLER_TOTAL_BYTES) {
      this.releaseInlineEventHandler(node, type);
      this.onError(new Error(`Inline event handlers exceed the ${MAX_JS_INLINE_EVENT_HANDLER_TOTAL_BYTES}-byte aggregate source limit`), `inline-handler:${type}`);
      return;
    }
    if (!current && this.activeEventListenerCount >= MAX_JS_EVENT_LISTENERS) {
      this.onError(new Error(`JavaScript event listener limit exceeded (${MAX_JS_EVENT_LISTENERS} active listeners per runtime)`), `inline-handler:${type}`);
      return;
    }
    try {
      if (this.engine?.allowsCspResource?.('script-attr', null) === false) {
        this.releaseInlineEventHandler(node, type);
        return;
      }
    } catch {
      this.releaseInlineEventHandler(node, type);
      return;
    }
    if (this.disposed || !this.ctx || this.engine?.pageScripting?.javascript === false) {
      this.releaseInlineEventHandler(node, type);
      return;
    }

    let functionConstructor: QuickJSHandle | null = null;
    let parameterName: QuickJSHandle | null = null;
    let body: QuickJSHandle | null = null;
    let functionResult: ReturnType<QuickJSContext['callFunction']> | null = null;
    let handler: QuickJSHandle | null = null;
    let listenerInstalled = false;
    let listenerWrapper: ((event: any) => void) | null = null;
    try {
      functionConstructor = ctx.getProp(ctx.global, 'Function');
      parameterName = ctx.newString('event');
      body = ctx.newString(String(source));
      functionResult = ctx.callFunction(functionConstructor, ctx.undefined, [parameterName, body]);
      handler = ctx.unwrapResult(functionResult);
      if (ctx.typeof(handler) !== 'function') throw new Error('QuickJS did not compile the inline event handler');
      const wrapper = (event: any) => {
        const active = this.inlineEventHandlerHandles.get(node)?.get(type);
        if (!active || node.getAttribute?.(active.attributeName) !== active.source) return;
        this.invokeInlineEventHandler(node, type, active, event);
      };
      listenerWrapper = current?.wrapper ?? wrapper;
      if (!current) {
        node.addEventListener(type, listenerWrapper);
        listenerInstalled = true;
      }
      const replacement: InlineEventHandlerRecord = {
        attributeName,
        source: String(source),
        sourceBytes,
        handle: handler,
        wrapper: listenerWrapper,
        activeCalls: 0,
        disposeWhenIdle: false,
      };
      let nodeHandlers = handlers;
      if (!nodeHandlers) {
        nodeHandlers = new Map();
        this.inlineEventHandlerHandles.set(node, nodeHandlers);
      }
      nodeHandlers.set(type, replacement);
      handler = null;
      this.inlineEventHandlerBytes = projectedBytes;
      if (!current) this.activeListenerCount++;
      else this.disposeInlineEventHandlerRecord(current);
    } catch (error) {
      if (listenerInstalled && listenerWrapper) {
        try { node.removeEventListener(type, listenerWrapper); } catch { /* continue reporting the compile error */ }
      }
      if (current) this.releaseInlineEventHandler(node, type);
      this.onError(error, `inline-handler-compile:${type}`);
    } finally {
      try { handler?.dispose(); } catch { /* preserve the compile error */ }
      try { body?.dispose(); } catch { /* preserve the compile error */ }
      try { parameterName?.dispose(); } catch { /* preserve the compile error */ }
      try { functionConstructor?.dispose(); } catch { /* preserve the compile error */ }
    }
  }

  private invokeInlineEventHandler(node: any, type: string, record: InlineEventHandlerRecord, event: any): void {
    if (this.disposed || !this.ctx || this.engine?.pageScripting?.javascript === false) return;
    if (this.inlineEventHandlerHandles.get(node)?.get(type) !== record) return;
    // Policies are queried for every invocation. createCspPolicyChecker notices
    // new meta elements, so a later policy can restrict already-compiled code.
    let allowed = false;
    try { allowed = this.engine?.allowsCspResource?.('script-attr', null) ?? true; }
    catch { allowed = false; }
    if (!allowed) return;
    let eventHandle: QuickJSHandle | null = null;
    let thisHandle: QuickJSHandle | null = null;
    record.activeCalls++;
    try {
      eventHandle = this.engineEventToJs(event, node);
      thisHandle = this.wrapNode(node);
      const result = this.callFunction(record.handle, thisHandle, [eventHandle]);
      if (result === false) event.preventDefault();
    } catch (error) {
      this.onError(error, `inline-handler:${type}`);
    } finally {
      record.activeCalls = Math.max(0, record.activeCalls - 1);
      if (record.activeCalls === 0 && record.disposeWhenIdle) {
        try { record.handle.dispose(); } catch { /* the owning runtime may already be disposed */ }
        record.disposeWhenIdle = false;
      }
      try { thisHandle?.dispose(); } catch { /* continue releasing the event wrapper */ }
      try { eventHandle?.dispose(); } catch { /* preserve the handler result */ }
    }
  }

  private releaseInlineEventHandler(node: any, type: string): void {
    const handlers = this.inlineEventHandlerHandles.get(node);
    const record = handlers?.get(type);
    if (!record || !handlers) return;
    handlers.delete(type);
    if (handlers.size === 0) this.inlineEventHandlerHandles.delete(node);
    this.activeListenerCount = Math.max(0, this.activeListenerCount - 1);
    this.inlineEventHandlerBytes = Math.max(0, this.inlineEventHandlerBytes - record.sourceBytes);
    try { node.removeEventListener(type, record.wrapper); }
    finally { this.disposeInlineEventHandlerRecord(record); }
  }

  private disposeInlineEventHandlerRecord(record: InlineEventHandlerRecord): void {
    if (record.activeCalls > 0) {
      record.disposeWhenIdle = true;
      return;
    }
    record.handle.dispose();
  }

  private scanInlineEventHandlers(): void {
    const document = this.engine?.document;
    if (!document) return;
    const stack = [...(document.childNodes ?? [])].reverse();
    let visited = 0;
    while (stack.length && visited < MAX_DOM_TRAVERSAL_NODES) {
      const node = stack.pop();
      if (!node) continue;
      visited++;
      if (node.nodeType === 1) {
        for (const name of node.getAttributeNames?.() ?? []) {
          if (typeof name === 'string' && name.toLowerCase().startsWith('on') && name.length > 2) {
            this.syncInlineEventAttribute(node, name);
          }
        }
      }
      const children = node.childNodes ?? [];
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    }
    if (stack.length) this.onError(new Error(`Inline handler initialization stopped after ${MAX_DOM_TRAVERSAL_NODES} DOM nodes`), 'inline-handler-init');
  }

  private get activeEventListenerCount(): number {
    return this.activeListenerCount;
  }

  /** Release the runtime record and retained handles, even if host cancellation fails. */
  private releaseTimer(id: number, cancelHost = false): void {
    const timer = this.timerEngineIds.get(id);
    this.timerEngineIds.delete(id);
    try {
      if (cancelHost && timer) {
        if (timer.engineId >= 0) {
          if (timer.kind === 'raf') this.engine?.cancelRaf(timer.engineId);
          else this.engine?.clearTimer(timer.engineId);
        }
      }
    } finally {
      const stored = this.timerHandles.get(id);
      this.timerHandles.delete(id);
      try { stored?.dispose(); } catch { /* release remaining retained arguments */ }
      const args = this.timerArgs.get(id) ?? [];
      this.timerArgs.delete(id);
      for (const handle of args) {
        try { handle.dispose(); } catch { /* continue releasing this timer */ }
      }
    }
  }

  /** Remove a queued host microtask before releasing its QuickJS callback handle. */
  private releasePendingMicrotask(id: number): QuickJSHandle | null {
    const handle = this.pendingMicrotaskHandles.get(id);
    if (!handle) return null;
    this.pendingMicrotaskHandles.delete(id);
    return handle;
  }

  private enqueuePlatformMicrotask(callback: () => void, onDiscard?: () => void): boolean {
    if (typeof this.engine.enqueuePlatformMicrotask === 'function') {
      return this.engine.enqueuePlatformMicrotask(callback, this, onDiscard);
    }
    enqueueHostPlatformMicrotask(callback);
    return true;
  }

  /** Install queueMicrotask as a native QuickJS Promise job. */
  private installQueueMicrotask(ctx: QuickJSContext): void {
    const global = ctx.global;
    const setProp = (name: string, value: QuickJSHandle) => {
      ctx.setProp(global, name, value);
      value.dispose();
    };
    setProp('__auroraRetainMicrotask', ctx.newFunction('__auroraRetainMicrotask', (...args) => {
      const callback = args[0];
      if (!callback || ctx.typeof(callback) !== 'function') {
        return { error: ctx.newError('queueMicrotask callback must be a function') };
      }
      if (this.pendingMicrotaskHandles.size >= MAX_JS_PENDING_MICROTASKS) {
        return { error: ctx.newError(`JavaScript queueMicrotask limit exceeded (${MAX_JS_PENDING_MICROTASKS} pending callbacks per runtime)`) };
      }
      const id = this.microtaskSeq++;
      let stored: QuickJSHandle | null = null;
      try {
        stored = callback.dup();
        this.pendingMicrotaskHandles.set(id, stored);
        stored = null;
        return ctx.newNumber(id);
      } catch (error) {
        try { stored?.dispose(); } catch { /* preserve the retention error */ }
        return { error: ctx.newError(error instanceof Error ? error.message : String(error)) };
      }
    }));
    setProp('__auroraReleaseMicrotask', ctx.newFunction('__auroraReleaseMicrotask', (...args) => {
      const id = Number(ctx.getNumber(args[0]));
      const callback = this.releasePendingMicrotask(id);
      try { callback?.dispose(); } catch { /* release remaining VM state */ }
      return ctx.undefined;
    }));
    setProp('__auroraReportMicrotaskError', ctx.newFunction('__auroraReportMicrotaskError', (...args) => {
      let dumped: any;
      try { dumped = ctx.dump(args[0]); } catch { dumped = 'queueMicrotask callback failed'; }
      const error = new Error(
        dumped && typeof dumped === 'object' && typeof dumped.message === 'string'
          ? dumped.message
          : String(dumped),
      );
      if (dumped && typeof dumped === 'object') {
        if (typeof dumped.name === 'string') error.name = dumped.name;
        if (typeof dumped.stack === 'string') error.stack = dumped.stack;
      }
      this.onError(error, 'queueMicrotask');
      return ctx.undefined;
    }));

    const installed = ctx.evalCode(`(() => {
      const NativePromise = Promise;
      const nativeResolve = NativePromise.resolve;
      const nativeThen = NativePromise.prototype.then;
      const nativeApply = Reflect.apply;
      const resolved = nativeApply(nativeResolve, NativePromise, []);
      const retain = globalThis.__auroraRetainMicrotask;
      const release = globalThis.__auroraReleaseMicrotask;
      const report = globalThis.__auroraReportMicrotaskError;
      function queueMicrotask(callback) {
        if (typeof callback !== 'function') throw new TypeError('queueMicrotask callback must be a function');
        const id = retain(callback);
        try {
          nativeApply(nativeThen, resolved, [() => {
            try { nativeApply(callback, undefined, []); }
            catch (error) { report(error); }
            finally { release(id); }
          }]);
        } catch (error) {
          release(id);
          throw error;
        }
      }
      Object.defineProperty(globalThis, 'queueMicrotask', {
        value: queueMicrotask, writable: true, configurable: true
      });
      delete globalThis.__auroraRetainMicrotask;
      delete globalThis.__auroraReleaseMicrotask;
      delete globalThis.__auroraReportMicrotaskError;
    })()`, '<aurora-queue-microtask>');
    try {
      const result = ctx.unwrapResult(installed);
      result.dispose();
    } catch (error) {
      installed.dispose();
      throw error;
    }
  }

  private duplicateHandles(handles: QuickJSHandle[]): QuickJSHandle[] {
    const duplicates: QuickJSHandle[] = [];
    try {
      for (const handle of handles) duplicates.push(handle.dup());
      return duplicates;
    } catch (error) {
      for (const duplicate of duplicates) duplicate.dispose();
      throw error;
    }
  }

  private quickJsHostError(ctx: QuickJSContext, error: unknown): { error: QuickJSHandle } {
    const hostError = error instanceof Error ? error : new Error(String(error));
    return { error: ctx.newError({ name: hostError.name, message: hostError.message }) };
  }

  /** Converts DOMString inputs inside QuickJS, then copies them to the host only if their
   * aggregate UTF-8 size is within the DOM bridge budget. */
  private boundedDomStrings(
    values: Array<QuickJSHandle | undefined>,
    operation: string,
    argumentCount = values.length,
  ): string[] {
    const ctx = this.ctx;
    const helper = this.domStringPreflight;
    if (!ctx || !helper) throw new Error('QuickJS DOM string preflight is unavailable');
    if (argumentCount > MAX_JS_DOM_VARIADIC_ARGUMENTS) {
      throw new RangeError(`DOM ${operation} exceeds the ${MAX_JS_DOM_VARIADIC_ARGUMENTS}-argument limit`);
    }
    const input = ctx.newArray();
    try {
      for (const value of values) this.arrayPush(input, (value ?? ctx.undefined).dup());
      const converted = ctx.unwrapResult(ctx.callFunction(helper, ctx.undefined, [input]));
      try {
        if (ctx.eq(converted, ctx.null)) {
          throw new RangeError(`DOM ${operation} exceeds the ${MAX_JS_DOM_STRING_BYTES}-byte host string limit`);
        }
        const total = ctx.getProp(converted, '0');
        const totalBytes = ctx.getNumber(total);
        total.dispose();
        if (!Number.isSafeInteger(totalBytes) || totalBytes < 0 || totalBytes > MAX_JS_DOM_STRING_BYTES) {
          throw new RangeError(`DOM ${operation} exceeds the ${MAX_JS_DOM_STRING_BYTES}-byte host string limit`);
        }
        const strings: string[] = [];
        for (let index = 0; index < values.length; index++) {
          const value = ctx.getProp(converted, String(index + 1));
          try { strings.push(ctx.getString(value)); }
          finally { value.dispose(); }
        }
        return strings;
      } finally {
        converted.dispose();
      }
    } finally {
      input.dispose();
    }
  }

  private invokeTimerCallback(id: number, releaseAfterFire: boolean, baseArgs: QuickJSHandle[] = [], requestPaint = false): void {
    const ctx = this.ctx;
    const stored = this.timerHandles.get(id);
    if (!ctx || !stored) return;

    let callback: QuickJSHandle | null = null;
    let args: QuickJSHandle[] = [];
    try {
      callback = stored.dup();
      args = this.duplicateHandles(baseArgs);
      const extraArgs = this.duplicateHandles(this.timerArgs.get(id) ?? []);
      try {
        for (const arg of extraArgs) args.push(arg);
      } catch (error) {
        for (const arg of extraArgs) {
          if (!args.includes(arg)) arg.dispose();
        }
        throw error;
      }
    } catch (error) {
      callback?.dispose();
      for (const arg of args) arg.dispose();
      if (releaseAfterFire) this.releaseTimer(id);
      this.onError(error, 'timer');
      return;
    }

    if (releaseAfterFire) this.releaseTimer(id);
    const interruptGeneration = this.interruptGeneration;
    try {
      this.callFunction(callback, ctx.undefined, args);
      if (!releaseAfterFire && this.interruptGeneration !== interruptGeneration && this.timerEngineIds.get(id)?.kind === 'interval') {
        this.releaseTimer(id, true);
      }
      if (requestPaint) this.engine.requestPaint();
    } finally {
      for (const arg of args) arg.dispose();
      callback.dispose();
    }
  }

  // -----------------------------------------------------------------------
  // Wrappers de nodos DOM
  // -----------------------------------------------------------------------
  wrapNode(node: any): QuickJSHandle {
    const ctx = this.ctx!;
    const cached = this.nodeWrappers.get(node);
    if (cached) return cached.dup();
    const obj = ctx.newObject();
    this.setPropD(obj, '__uid__', ctx.newNumber(node.uid));
    this.nodeWrappers.set(node, obj);
    this.nodeByUid.set(node.uid, node);
    this.defineNodeProperties(node, obj);
    return obj.dup();
  }

  /** setProp + dispose del valor (el caller posee el handle). */
  setPropD(obj: QuickJSHandle, name: string, value: QuickJSHandle) {
    const ctx = this.ctx!;
    ctx.setProp(obj, name, value);
    value.dispose();
  }

  private webIDLInterface(name: string): WebIDLInterface {
    const iface = AURORA_WEB_IDL.find((candidate) => candidate.name === name);
    if (!iface) throw new Error(`missing Aurora Web IDL interface ${name}`);
    return iface;
  }

  /** Install one declared interface's members using language-specific adapters. */
  private defineIDLInterfaceMembers(
    target: QuickJSHandle,
    interfaceName: string,
    attributeAdapters: Record<string, QuickJSIDLAttributeAdapter>,
    operationAdapters: Record<string, QuickJSIDLOperationAdapter>,
  ) {
    const ctx = this.ctx!;
    const iface = this.webIDLInterface(interfaceName);
    for (const attribute of iface.attributes) {
      const getter = attributeAdapters[attribute.getter];
      if (!getter) throw new Error(`missing QuickJS getter adapter ${attribute.getter}`);
      const setter = attribute.setter ? attributeAdapters[attribute.setter]?.set : undefined;
      if (attribute.setter && !setter) throw new Error(`missing QuickJS setter adapter ${attribute.setter}`);
      ctx.defineProp(target, attribute.name, {
        get: getter.get,
        set: setter ? (value) => setter(value) : undefined,
        enumerable: true,
        configurable: true,
      });
    }
    for (const operation of iface.operations) {
      const adapter = operationAdapters[operation.implementation];
      if (!adapter) throw new Error(`missing QuickJS operation adapter ${operation.implementation}`);
      const handle = ctx.newFunction(operation.name, (...args) => {
        try {
          return adapter(...args);
        } catch (error) {
          return this.quickJsHostError(ctx, error);
        }
      });
      ctx.setProp(target, operation.name, handle);
      handle.dispose();
    }
  }

  /** Keep the host-created object as a stable data property, as existing DOM wrappers do. */
  private setIDLAttributeValue(
    target: QuickJSHandle,
    interfaceName: string,
    implementation: string,
    value: QuickJSHandle,
  ) {
    const attribute = this.webIDLInterface(interfaceName).attributes.find(
      (candidate) => candidate.getter === implementation,
    );
    if (!attribute) {
      value.dispose();
      throw new Error(`missing Aurora Web IDL attribute ${interfaceName}.${implementation}`);
    }
    if (attribute.setter) {
      value.dispose();
      throw new Error(`QuickJS data binding cannot install writable attribute ${interfaceName}.${attribute.name}`);
    }
    this.setPropD(target, attribute.name, value);
  }

  private defineNodeProperties(node: any, obj: QuickJSHandle) {
    const ctx = this.ctx!;
    const isElement = node.nodeType === 1;
    const isDocument = node.nodeType === 9;
    const isDocumentFragment = node.nodeType === 11;
    const boundedStringGetter = (read: () => string) => () => ctx.newString(read());
    const domString = (value: QuickJSHandle | undefined, operation: string) =>
      this.boundedDomStrings([value], operation)[0]!;
    const boundedSelector = (value: QuickJSHandle | undefined, operation: string) => {
      const selector = domString(value, operation);
      if (selector.length > MAX_DOM_SELECTOR_LENGTH) {
        throw new RangeError(`DOM ${operation} exceeds the ${MAX_DOM_SELECTOR_LENGTH}-character selector limit`);
      }
      return selector;
    };
    const selectorBudget = () => createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK);

    // Métodos de estructura
    const method = (name: string, fn: (thisPtr: QuickJSHandle, ...args: QuickJSHandle[]) => QuickJSHandle) => {
      const handle = ctx.newFunction(name, (thisPtr, ...args) => {
        try {
          return fn(thisPtr, ...args);
        } catch (err: any) {
          return this.quickJsHostError(ctx, err);
        }
      });
      ctx.setProp(obj, name, handle);
      handle.dispose();
    };


    this.setPropD(obj, 'nodeType', ctx.newNumber(node.nodeType));
    if (isElement) {
      const isHtmlNamespace = node.namespaceURI === 'http://www.w3.org/1999/xhtml';
      this.setPropD(obj, 'tagName', ctx.newString(isHtmlNamespace ? node.tagName.toUpperCase() : node.tagName));
      this.setPropD(obj, 'localName', ctx.newString(node.localName));
      this.setPropD(obj, 'nodeName', ctx.newString(node.nodeName));
      this.setPropD(obj, 'namespaceURI', node.namespaceURI === null ? ctx.null : ctx.newString(node.namespaceURI));
    } else if (isDocument) {
      this.setPropD(obj, 'nodeName', ctx.newString('#document'));
    } else {
      this.setPropD(obj, 'nodeName', ctx.newString(node.nodeName));
    }
    if (node.nodeType === 3 || node.nodeType === 8) {
      // Text y Comment comparten CharacterData y tienen textContent propio.
      ctx.defineProp(obj, 'data', {
        get: boundedStringGetter(() => node.textContentBounded(MAX_DOM_TRAVERSAL_NODES, MAX_JS_DOM_STRING_BYTES)),
        set: (v) => { node.data = domString(v, 'CharacterData.data'); return undefined; },
        enumerable: true, configurable: true,
      });
      ctx.defineProp(obj, 'textContent', {
        get: boundedStringGetter(() => node.textContentBounded(MAX_DOM_TRAVERSAL_NODES, MAX_JS_DOM_STRING_BYTES)),
        set: (v) => { node.data = domString(v, 'CharacterData.textContent'); return undefined; },
        enumerable: true, configurable: true,
      });
    }

    // Referencias estructurales
    const refProp = (name: string, get: () => any) => {
      ctx.defineProp(obj, name, {
        get: () => {
          const v = get();
          if (v === null || v === undefined) return ctx.null;
          if (Array.isArray(v)) {
            return this.wrapNodeList(v);
          }
          return this.wrapNode(v);
        },
        set: undefined, enumerable: true, configurable: true,
      });
    };
    refProp('parentNode', () => node.parentNode);
    refProp('parentElement', () => node.parentElement ?? null);
    refProp('firstChild', () => node.firstChild);
    refProp('lastChild', () => node.lastChild);
    refProp('nextSibling', () => node.nextSibling);
    refProp('previousSibling', () => node.previousSibling);
    refProp('nextElementSibling', () => node.nextElementSibling);
    refProp('previousElementSibling', () => node.previousElementSibling);
    refProp('childNodes', () => node.childNodes);
    refProp('isConnected', () => (typeof node.isConnected === 'boolean' ? node.isConnected : undefined));
    refProp('ownerDocument', () => isDocument ? null : node.ownerDocument);
    ctx.defineProp(obj, 'nodeValue', {
      get: () => {
        const value = node.nodeValue;
        return value === null ? ctx.null : ctx.newString(value);
      },
      set: (value) => {
        node.nodeValue = this.isNullishQuickJSValue(value) ? null : domString(value, 'Node.nodeValue');
        return undefined;
      }, enumerable: true, configurable: true,
    });
    if (isElement || isDocumentFragment) {
      refProp('firstElementChild', () => this.boundedElementChild(node));
      refProp('lastElementChild', () => this.boundedElementChild(node, true));
      refProp('children', () => this.boundedElementChildren(node));
    }
    if (isDocument) {
      refProp('children', () => this.boundedElementChildren(node));
      refProp('documentElement', () => node.documentElement);
      refProp('head', () => node.head);
      refProp('body', () => node.body);
      refProp('doctype', () => node.doctype);
      refProp('activeElement', () => node.activeElement ?? null);
      refProp('forms', () => node.querySelectorAll(
        'form', MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES, selectorBudget(),
      ));
      refProp('images', () => node.querySelectorAll(
        'img', MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES, selectorBudget(),
      ));
      refProp('scripts', () => node.querySelectorAll(
        'script', MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES, selectorBudget(),
      ));
      ctx.defineProp(obj, 'compatMode', {
        get: () => ctx.newString(node.compatMode),
        set: undefined, enumerable: true, configurable: true,
      });
      this.setPropD(obj, 'documentURI', ctx.newString((node as any)._location?.href ?? ''));
      ctx.defineProp(obj, 'title', {
        get: () => ctx.newString(node.title ?? ''),
        set: (v) => { node.title = domString(v, 'Document.title'); return undefined; },
        enumerable: true, configurable: true,
      });
      ctx.defineProp(obj, 'readyState', {
        get: () => ctx.newString(node.readyState),
        set: undefined, enumerable: true, configurable: true,
      });
      // Métodos de Document
      method('getElementById', (...args) => {
        const found = node.getElementById(domString(args[0], 'Document.getElementById'), MAX_DOM_TRAVERSAL_NODES);
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('elementFromPoint', (...args) => {
        const x = args[0] ? ctx.getNumber(args[0]) : NaN;
        const y = args[1] ? ctx.getNumber(args[1]) : NaN;
        const found = node.elementFromPoint(x, y);
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('elementsFromPoint', (...args) => {
        const x = args[0] ? ctx.getNumber(args[0]) : NaN;
        const y = args[1] ? ctx.getNumber(args[1]) : NaN;
        return this.wrapNodeList(node.elementsFromPoint(x, y));
      });
      method('querySelector', (...args) => {
        const found = node.querySelector(
          boundedSelector(args[0], 'Document.querySelector'), MAX_DOM_TRAVERSAL_NODES, selectorBudget(),
        );
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('querySelectorAll', (...args) => {
        const list = node.querySelectorAll(
          boundedSelector(args[0], 'Document.querySelectorAll'),
          MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES, selectorBudget(),
        );
        return this.wrapNodeList(list);
      });
      method('getElementsByTagName', (...args) => {
        return this.wrapNodeList(node.getElementsByTagName(
          domString(args[0], 'Document.getElementsByTagName'), MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES,
        ));
      });
      method('getElementsByName', (...args) => {
        return this.wrapNodeList(node.getElementsByName(
          domString(args[0], 'Document.getElementsByName'), MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES,
        ));
      });
      method('createElement', (...args) => {
        const tag = domString(args[0], 'Document.createElement');
        const el = node.createElement(tag);
        if (!el.style) el.style = new InlineStyleDeclaration(el);
        return this.wrapNode(el);
      });
      method('createElementNS', (...args) => {
        if (args[0] === undefined) throw new TypeError('createElementNS requires a namespace argument');
        const namespaceIsNull = ctx.eq(args[0], ctx.null);
        const values = this.boundedDomStrings(namespaceIsNull ? [args[1]] : [args[0], args[1]], 'Document.createElementNS');
        const namespace = namespaceIsNull ? null : values[0]!;
        const qualifiedName = values[namespaceIsNull ? 0 : 1]!;
        const el = node.createElementNS(namespace, qualifiedName);
        return this.wrapNode(el);
      });
      method('createTextNode', (...args) => {
        return this.wrapNode(node.createTextNode(domString(args[0], 'Document.createTextNode')));
      });
      method('createComment', (...args) => {
        return this.wrapNode(node.createComment(domString(args[0], 'Document.createComment')));
      });
      method('createDocumentFragment', () => {
        return this.wrapNode(node.createDocumentFragment());
      });
      method('getElementsByClassName', (...args) => {
        return this.wrapNodeList(node.getElementsByClassName(
          domString(args[0], 'Document.getElementsByClassName'), MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES,
        ));
      });
      // document.write / writeln — usados por scripts antiguos para inyectar
      // marcado durante la carga; se inserta dentro de <body>.
      method('write', (...args) => {
        const html = this.boundedDomStrings(args, 'Document.write', args.length).join('');
        node.body?.insertAdjacentHTML?.('beforeend', html);
        this.engine.invalidate('dom');
        return ctx.undefined;
      });
      method('writeln', (...args) => {
        const lineBreak = ctx.newString('\n');
        let html: string;
        try { html = this.boundedDomStrings([...args, lineBreak], 'Document.writeln', args.length).join(''); }
        finally { lineBreak.dispose(); }
        node.body?.insertAdjacentHTML?.('beforeend', html);
        this.engine.invalidate('dom');
        return ctx.undefined;
      });
    }


    method('appendChild', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      if (child) {
        node.appendChild(child);
        this.engine.invalidate('layout');
      }
      return args[0] ? args[0].dup() : ctx.undefined;
    });
    method('insertBefore', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      const ref = this.nodeFromWrapper(args[1]);
      if (child) {
        node.insertBefore(child, ref ?? null);
        this.engine.invalidate('layout');
      }
      return args[0] ? args[0].dup() : ctx.undefined;
    });
    method('removeChild', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      if (child) {
        node.removeChild(child);
        this.engine.invalidate('layout');
      }
      return args[0] ? args[0].dup() : ctx.undefined;
    });
    method('replaceChild', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      const old = this.nodeFromWrapper(args[1]);
      if (child && old) {
        node.replaceChild(child, old);
        this.engine.invalidate('layout');
      }
      return args[1] ? args[1].dup() : ctx.undefined;
    });
    method('contains', (...args) => {
      const other = this.nodeFromWrapper(args[0]);
      return node.contains(other) ? ctx.true : ctx.false;
    });
    const cloneNodeMethod = ctx.newFunction('cloneNode', (...args) => {
      try {
        const deep = args[0] ? this.toBoolean(args[0]) : false;
        return this.wrapNode(node.cloneNode(deep));
      } catch (error) {
        return { error: ctx.newError(error instanceof Error ? error.message : String(error)) };
      }
    });
    ctx.setProp(obj, 'cloneNode', cloneNodeMethod);
    cloneNodeMethod.dispose();
    method('hasChildNodes', () => node.hasChildNodes() ? ctx.true : ctx.false);
    // getRootNode() — shared by Document, Element, Text and Comment wrappers.
    method('getRootNode', () => {
      if (typeof node.getRootNode === 'function') return this.wrapNode(node.getRootNode());
      let root: any = node;
      while (root.parentNode) root = root.parentNode;
      return this.wrapNode(root);
    });
    const isEqualNodeMethod = ctx.newFunction('isEqualNode', (...args) => {
      try {
        return node.isEqualNode(this.nodeFromWrapper(args[0] ?? null)) ? ctx.true : ctx.false;
      } catch (error) {
        return { error: ctx.newError(error instanceof Error ? error.message : String(error)) };
      }
    });
    ctx.setProp(obj, 'isEqualNode', isEqualNodeMethod);
    isEqualNodeMethod.dispose();
    const normalizeMethod = ctx.newFunction('normalize', () => {
      try {
        node.normalize();
        return ctx.undefined;
      } catch (error) {
        return { error: ctx.newError(error instanceof Error ? error.message : String(error)) };
      }
    });
    ctx.setProp(obj, 'normalize', normalizeMethod);
    normalizeMethod.dispose();

    this.defineEventMethods(node, obj, method, ctx);

    if (isElement) {
      // Atributos
      method('getAttribute', (...args) => {
        const name = domString(args[0], 'Element.getAttribute');
        const v = node.getAttribute(name);
        return v === null ? ctx.null : ctx.newString(v);
      });
      method('getAttributeNS', (...args) => {
        if (args.length < 2) throw new TypeError('getAttributeNS requires namespace and localName');
        const namespaceIsNull = ctx.eq(args[0]!, ctx.null);
        const values = this.boundedDomStrings(
          namespaceIsNull ? [args[1]] : [args[0], args[1]], 'Element.getAttributeNS',
        );
        const value = node.getAttributeNS(namespaceIsNull ? null : values[0]!, values[namespaceIsNull ? 0 : 1]!);
        return value === null ? ctx.null : ctx.newString(value);
      });
      method('setAttribute', (...args) => {
        const [name, value] = this.boundedDomStrings(args, 'Element.setAttribute');
        node.setAttribute(name!, value!);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('setAttributeNS', (...args) => {
        if (args.length < 3) throw new TypeError('setAttributeNS requires namespace, qualifiedName, and value');
        const namespaceIsNull = ctx.eq(args[0]!, ctx.null);
        const values = this.boundedDomStrings(
          namespaceIsNull ? [args[1], args[2]] : [args[0], args[1], args[2]], 'Element.setAttributeNS',
        );
        node.setAttributeNS(
          namespaceIsNull ? null : values[0]!,
          values[namespaceIsNull ? 0 : 1]!,
          values[namespaceIsNull ? 1 : 2]!,
        );
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('removeAttribute', (...args) => {
        node.removeAttribute(domString(args[0], 'Element.removeAttribute'));
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('hasAttributeNS', (...args) => {
        if (args.length < 2) throw new TypeError('hasAttributeNS requires namespace and localName');
        const namespaceIsNull = ctx.eq(args[0]!, ctx.null);
        const values = this.boundedDomStrings(
          namespaceIsNull ? [args[1]] : [args[0], args[1]], 'Element.hasAttributeNS',
        );
        return node.hasAttributeNS(namespaceIsNull ? null : values[0]!, values[namespaceIsNull ? 0 : 1]!)
          ? ctx.true : ctx.false;
      });
      method('removeAttributeNS', (...args) => {
        if (args.length < 2) throw new TypeError('removeAttributeNS requires namespace and localName');
        const namespaceIsNull = ctx.eq(args[0]!, ctx.null);
        const values = this.boundedDomStrings(
          namespaceIsNull ? [args[1]] : [args[0], args[1]], 'Element.removeAttributeNS',
        );
        node.removeAttributeNS(namespaceIsNull ? null : values[0]!, values[namespaceIsNull ? 0 : 1]!);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('hasAttribute', (...args) => {
        return node.hasAttribute(domString(args[0], 'Element.hasAttribute')) ? ctx.true : ctx.false;
      });
      method('getAttributeNames', () => {
        const arr = ctx.newArray();
        for (const n of node.getAttributeNames()) this.arrayPush(arr, ctx.newString(n));
        return arr;
      });
      // toggleAttribute(name, force?) — devuelve true si el atributo queda presente.
      method('toggleAttribute', (...args) => {
        const name = domString(args[0], 'Element.toggleAttribute');
        const hasForce = args.length > 1 && ctx.typeof(args[1]) !== 'undefined';
        const force = hasForce ? this.toBoolean(args[1]) : undefined;
        const present = typeof node.toggleAttribute === 'function'
          ? node.toggleAttribute(name, force)
          : (force === undefined ? !node.hasAttribute(name) : force);
        if (typeof node.toggleAttribute !== 'function') {
          if (present) node.setAttribute(name, '');
          else node.removeAttribute(name);
        }
        // Los atributos booleanos cambian validación/estado: recascada completa.
        this.engine.invalidate('style');
        return present ? ctx.true : ctx.false;
      });

      // Selección
      method('querySelector', (...args) => {
        const sel = boundedSelector(args[0], 'Element.querySelector');
        const found = node.querySelector(sel, MAX_DOM_TRAVERSAL_NODES, MAX_DOM_TRAVERSAL_NODES, selectorBudget());
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('querySelectorAll', (...args) => {
        const sel = boundedSelector(args[0], 'Element.querySelectorAll');
        return this.wrapNodeList(node.querySelectorAll(
          sel, MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES, MAX_DOM_TRAVERSAL_NODES, selectorBudget(),
        ));
      });
      method('matches', (...args) => {
        return node.matches(boundedSelector(args[0], 'Element.matches'), selectorBudget()) ? ctx.true : ctx.false;
      });
      method('closest', (...args) => {
        const found = node.closest(boundedSelector(args[0], 'Element.closest'), selectorBudget());
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('getBoundingClientRect', () => {
        return this.rectToJs(boundingClientRectFor(this.engine, node));
      });
      method('getClientRects', () => {
        const arr = ctx.newArray();
        for (const rect of clientRectsFor(this.engine, node)) {
          this.arrayPush(arr, this.rectToJs(viewportRectFor(this.engine, node, rect)));
        }
        return arr;
      });
      const readScrollRequest = (args: QuickJSHandle[], currentX: number, currentY: number) => {
        let left = currentX, top = currentY, behavior = 'auto';
        const first = args[0];
        if (first && ctx.typeof(first) === 'object') {
          const leftHandle = ctx.getProp(first, 'left'), topHandle = ctx.getProp(first, 'top');
          const behaviorHandle = ctx.getProp(first, 'behavior');
          if (ctx.typeof(leftHandle) === 'number') left = ctx.getNumber(leftHandle);
          if (ctx.typeof(topHandle) === 'number') top = ctx.getNumber(topHandle);
          if (ctx.typeof(behaviorHandle) === 'string') behavior = domString(behaviorHandle, 'Element.scrollIntoView.behavior');
          leftHandle.dispose(); topHandle.dispose(); behaviorHandle.dispose();
        } else {
          if (first && ctx.typeof(first) === 'number') left = ctx.getNumber(first);
          if (args[1] && ctx.typeof(args[1]) === 'number') top = ctx.getNumber(args[1]);
        }
        return { left, top, behavior };
      };
      const scrollElement = (relative: boolean, args: QuickJSHandle[]) => {
        const box = (node as any)._primaryBox;
        if (!box?.scroll) return;
        const currentX = box.scroll.x, currentY = box.scroll.y;
        const request = readScrollRequest(args, relative ? 0 : currentX, relative ? 0 : currentY);
        this.engine.setElementScroll(node, relative ? currentX + request.left : request.left,
          relative ? currentY + request.top : request.top,
          { behavior: /^(auto|smooth|instant)$/.test(request.behavior) ? request.behavior as 'auto' | 'smooth' | 'instant' : 'auto' });
      };
      method('scrollTo', (...args) => { scrollElement(false, args); return ctx.undefined; });
      method('scroll', (...args) => { scrollElement(false, args); return ctx.undefined; });
      method('scrollBy', (...args) => { scrollElement(true, args); return ctx.undefined; });
      method('scrollIntoView', (...args) => {
        const box = (node as any)._primaryBox;
        if (box) {
          let block = 'start', inline = 'nearest', behavior = 'auto';
          const first = args[0];
          if (first && ctx.typeof(first) === 'boolean') block = this.toBoolean(first) ? 'start' : 'end';
          else if (first && ctx.typeof(first) === 'object') {
            const blockHandle = ctx.getProp(first, 'block'), inlineHandle = ctx.getProp(first, 'inline');
            const behaviorHandle = ctx.getProp(first, 'behavior');
            if (ctx.typeof(blockHandle) === 'string') block = domString(blockHandle, 'Element.scrollTo.block');
            if (ctx.typeof(inlineHandle) === 'string') inline = domString(inlineHandle, 'Element.scrollTo.inline');
            if (ctx.typeof(behaviorHandle) === 'string') behavior = domString(behaviorHandle, 'Element.scrollTo.behavior');
            blockHandle.dispose(); inlineHandle.dispose(); behaviorHandle.dispose();
          }
          this.engine.scrollElementIntoView(node, { block, inline,
            behavior: /^(auto|smooth|instant)$/.test(behavior) ? behavior as 'auto' | 'smooth' | 'instant' : 'auto' });
        }
        return ctx.undefined;
      });

      // Manipulación de contenido
      method('append', (...args) => {
        if (args.length > MAX_JS_DOM_VARIADIC_ARGUMENTS) {
          throw new RangeError(`DOM Element.append exceeds the ${MAX_JS_DOM_VARIADIC_ARGUMENTS}-argument limit`);
        }
        const parsedNodes = args.map((arg) => this.argToNode(arg));
        const strings = this.boundedDomStrings(args.filter((_, index) => parsedNodes[index] === null), 'Element.append', args.length);
        let nextString = 0;
        const values = parsedNodes.map((parsed) => parsed ?? strings[nextString++]!);
        node.append(...prepareElementChildNodes(node, values));
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('prepend', (...args) => {
        if (args.length > MAX_JS_DOM_VARIADIC_ARGUMENTS) {
          throw new RangeError(`DOM Element.prepend exceeds the ${MAX_JS_DOM_VARIADIC_ARGUMENTS}-argument limit`);
        }
        const parsedNodes = args.map((arg) => this.argToNode(arg));
        const strings = this.boundedDomStrings(args.filter((_, index) => parsedNodes[index] === null), 'Element.prepend', args.length);
        let nextString = 0;
        const values = parsedNodes.map((parsed) => parsed ?? strings[nextString++]!);
        const nodes = prepareElementChildNodes(node, values);
        node.prepend(...nodes);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('remove', () => {
        node.remove();
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      const insertRelativeNodes = (kind: 'before' | 'after', args: QuickJSHandle[]) => {
        if (args.length > MAX_JS_DOM_VARIADIC_ARGUMENTS) {
          throw new RangeError(`DOM Element.${kind} exceeds the ${MAX_JS_DOM_VARIADIC_ARGUMENTS}-argument limit`);
        }
        const parsedNodes = args.map((arg) => this.argToNode(arg));
        const strings = this.boundedDomStrings(
          args.filter((_, index) => parsedNodes[index] === null), `Element.${kind}`, args.length,
        );
        let nextString = 0;
        const values = parsedNodes.map((parsed) => parsed ?? strings[nextString++]!);
        if (!node.parentNode) return ctx.undefined;
        const nodes = prepareElementChildNodes(node, values);
        node[kind](...nodes);
        this.engine.invalidate('layout');
        return ctx.undefined;
      };
      method('before', (...args) => insertRelativeNodes('before', args));
      method('after', (...args) => insertRelativeNodes('after', args));
      method('replaceWith', (...args) => {
        if (args.length > MAX_JS_DOM_VARIADIC_ARGUMENTS) {
          throw new RangeError(`DOM Element.replaceWith exceeds the ${MAX_JS_DOM_VARIADIC_ARGUMENTS}-argument limit`);
        }
        const parsedNodes = args.map((arg) => this.argToNode(arg));
        const strings = this.boundedDomStrings(args.filter((_, index) => parsedNodes[index] === null), 'Element.replaceWith', args.length);
        let nextString = 0;
        const values = parsedNodes.map((parsed) => parsed ?? strings[nextString++]!);
        const nodes = prepareElementChildNodes(node, values);
        node.replaceWith(...nodes);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('insertAdjacentHTML', (...args) => {
        const [position, html] = this.boundedDomStrings(args, 'Element.insertAdjacentHTML');
        node.insertAdjacentHTML(position as any, html);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('insertAdjacentElement', (...args) => {
        const pos = domString(args[0], 'Element.insertAdjacentElement') as any;
        const el = this.nodeFromWrapper(args[1]);
        if (el && typeof node.insertAdjacentElement === 'function') {
          node.insertAdjacentElement(pos, el);
          this.engine.invalidate('layout');
        }
        return args[1] ? args[1].dup() : ctx.undefined;
      });
      // replaceChildren(...nodes) — vacía y vuelve a llenar el nodo.
      method('replaceChildren', (...args) => {
        if (args.length > MAX_JS_DOM_VARIADIC_ARGUMENTS) {
          throw new RangeError(`DOM Element.replaceChildren exceeds the ${MAX_JS_DOM_VARIADIC_ARGUMENTS}-argument limit`);
        }
        const parsedNodes = args.map((arg) => this.argToNode(arg));
        const strings = this.boundedDomStrings(args.filter((_, index) => parsedNodes[index] === null), 'Element.replaceChildren', args.length);
        let nextString = 0;
        const values = parsedNodes.map((parsed) => parsed ?? strings[nextString++]!);
        const nodes = prepareElementChildNodes(node, values);
        if (typeof node.replaceChildren === 'function') node.replaceChildren(...nodes);
        this.engine.invalidate('dom');
        return ctx.undefined;
      });
      // reset() — devuelve el formulario (o sus campos) a valores iniciales.
      method('reset', () => {
        const target = node.tagName === 'form'
          ? node
          : RESET_FORM_CONTROL_TAGS.has(node.tagName) ? node.form : node.closest?.('form');
        if (target) target.reset?.();
        this.engine.invalidate('style');
        return ctx.undefined;
      });
      // Comportamiento básico de HTMLDialogElement. El top layer y el bloqueo
      // de foco de navegador aún no están implementados por el motor.
      method('show', () => {
        node.show();
        return ctx.undefined;
      });
      method('showModal', () => {
        this.engine.showModal(node);
        return ctx.undefined;
      });
      method('close', (...args) => {
        if (node.tagName === 'dialog' && node.hasAttribute('open')) {
          if (args[0] !== undefined) node._state.returnValue = domString(args[0], 'HTMLDialogElement.close');
          node.removeAttribute('open');
          node._state.modal = false;
          this.engine.invalidate('style');
          this.queueDialogCloseEvent(node);
        }
        return ctx.undefined;
      });
      method('focus', () => {
        this.engine.requestFocus(node);
        return ctx.undefined;
      });
      method('blur', () => {
        if (this.engine.focusedElement === node) this.engine.requestFocus(null);
        return ctx.undefined;
      });
      method('click', () => {
        node.click();
        return ctx.undefined;
      });
      method('checkValidity', () => checkElementValidity(node) ? ctx.true : ctx.false);
      method('reportValidity', () => checkElementValidity(node) ? ctx.true : ctx.false);

      // DOMTokenList is live: class/id mutations made through another route
      // must be immediately visible through this already-held object.
      const classListTarget = ctx.newObject();
      this.defineIDLInterfaceMembers(classListTarget, 'DOMTokenList', {
        'DOMTokenList.value': {
          get: () => ctx.newString(node.classList.value),
          set: (v) => { node.classList.value = domString(v, 'DOMTokenList.value'); return undefined; },
        },
        'DOMTokenList.length': { get: () => ctx.newNumber(node.classList.length) },
      }, {
        'DOMTokenList.add': (...args) => {
          node.classList.add(...this.boundedDomStrings(args, 'DOMTokenList.add'));
          return ctx.undefined;
        },
        'DOMTokenList.remove': (...args) => {
          node.classList.remove(...this.boundedDomStrings(args, 'DOMTokenList.remove'));
          return ctx.undefined;
        },
        'DOMTokenList.toggle': (...args) => {
          const token = domString(args[0], 'DOMTokenList.toggle');
          const force = args.length > 1 && args[1] !== undefined && ctx.typeof(args[1]) !== 'undefined'
            ? this.toBoolean(args[1]) : undefined;
          return node.classList.toggle(token, force as any) ? ctx.true : ctx.false;
        },
        'DOMTokenList.contains': (...args) =>
          node.classList.contains(domString(args[0], 'DOMTokenList.contains')) ? ctx.true : ctx.false,
        'DOMTokenList.replace': (...args) => {
          const [oldToken, newToken] = this.boundedDomStrings(args, 'DOMTokenList.replace');
          return node.classList.replace(oldToken, newToken) ? ctx.true : ctx.false;
        },
        'DOMTokenList.item': (...args) => {
          const token = node.classList.item(ctx.getNumber(args[0]));
          return token === null ? ctx.null : ctx.newString(token);
        },
      });
      const clExtension = (name: string, fn: (...args: QuickJSHandle[]) => any) => {
        const h = ctx.newFunction(name, (...args) => {
          try {
            return fn(...args);
          } catch (err: any) {
            return this.quickJsHostError(ctx, err);
          }
        });
        ctx.setProp(classListTarget, name, h);
        h.dispose();
      };
      clExtension('forEach', (...args) => {
        const callback = args[0];
        const thisArg = args[1] ?? ctx.undefined;
        if (ctx.typeof(callback) !== 'function') return ctx.undefined;
        const owner = this.wrapNode(node);
        const target = ctx.getProp(owner, 'classList');
        owner.dispose();
        const length = node.classList.length;
        for (let i = 0; i < length; i++) {
          const value = ctx.newString(node.classList.item(i) ?? '');
          const index = ctx.newNumber(i);
          this.callFunction(callback, thisArg, [value, index, target]);
          value.dispose(); index.dispose();
        }
        target.dispose();
        return ctx.undefined;
      });
      clExtension('toString', () => ctx.newString(node.classList.value));
      if (this.domProxyFactories) {
        const factory = ctx.getProp(this.domProxyFactories, 'classList');
        const proxy = ctx.unwrapResult(ctx.callFunction(factory, ctx.undefined, [classListTarget]));
        factory.dispose();
        classListTarget.dispose();
        this.setIDLAttributeValue(obj, 'Element', 'Element.classList', proxy);
      } else {
        this.setIDLAttributeValue(obj, 'Element', 'Element.classList', classListTarget);
      }

      // style
      const styleObj = ctx.newObject();
      const { CAMEL_PROPS } = cssPropsForBindings();
      this.defineIDLInterfaceMembers(styleObj, 'CSSStyleDeclaration', {
        'CSSStyleDeclaration.cssText': {
          get: () => ctx.newString(node.style?.cssText ?? ''),
          set: (value) => {
            if (node.style) node.style.cssText = domString(value, 'CSSStyleDeclaration.cssText');
            this.engine.invalidate('style');
            return undefined;
          },
        },
        'CSSStyleDeclaration.length': { get: () => ctx.newNumber(node.style?.length ?? 0) },
      }, {
        'CSSStyleDeclaration.setProperty': (...args) => {
          const hasPriority = args[2] !== undefined && ctx.typeof(args[2]) !== 'undefined';
          const values = this.boundedDomStrings(hasPriority ? args : args.slice(0, 2), 'CSSStyleDeclaration.setProperty');
          node.style.setProperty(values[0]!, values[1]!, values[2] ?? '');
          this.engine.invalidate('style');
          return ctx.undefined;
        },
        'CSSStyleDeclaration.item': (...args) => ctx.newString(node.style.item(ctx.getNumber(args[0]))),
        'CSSStyleDeclaration.getPropertyValue': (...args) =>
          ctx.newString(node.style.getPropertyValue(domString(args[0], 'CSSStyleDeclaration.getPropertyValue'))),
        'CSSStyleDeclaration.removeProperty': (...args) => {
          const value = node.style.removeProperty(domString(args[0], 'CSSStyleDeclaration.removeProperty'));
          this.engine.invalidate('style');
          return ctx.newString(value);
        },
        'CSSStyleDeclaration.getPropertyPriority': (...args) =>
          ctx.newString(node.style.getPropertyPriority(domString(args[0], 'CSSStyleDeclaration.getPropertyPriority'))),
      });
      for (const camel of CAMEL_PROPS) {
        ctx.defineProp(styleObj, camel, {
          get: () => {
            const cs = node._computedStyle;
            const kebab = camelToKebab(camel);
            const inline = node.style?.getProp?.(camel) ?? '';
            if (inline) return ctx.newString(inline);
            return ctx.newString(cs ? cs.get(kebab) : '');
          },
          set: (v) => {
            const val = domString(v, `CSSStyleDeclaration.${camel}`);
            node.style?.setProp?.(camel, val);
            this.engine.invalidate('style');
            return undefined;
          },
          enumerable: true, configurable: true,
        });
      }
      this.setIDLAttributeValue(obj, 'Element', 'Element.style', styleObj);

      // DOMStringMap is also live and writes through to data-* attributes.
      if (this.domProxyFactories) {
        const factory = ctx.getProp(this.domProxyFactories, 'dataset');
        const dataset = ctx.unwrapResult(ctx.callFunction(factory, ctx.undefined, [obj]));
        factory.dispose();
        this.setPropD(obj, 'dataset', dataset);
      } else {
        this.setPropD(obj, 'dataset', ctx.newObject());
      }
    }

    // --- Propiedades con get/set (contenido y formularios) ---
    const def = (name: string, get: () => QuickJSHandle, set?: (v: QuickJSHandle) => void) => {
      ctx.defineProp(obj, name, {
        get, set, enumerable: true, configurable: true,
      });
    };
    if (node.nodeType === 1) {
      def('willValidate', () => node.willValidate ? ctx.true : ctx.false);
      def('elements', () => this.wrapNodeList(node.getFormElements(
        MAX_DOM_SELECTOR_RESULTS, MAX_DOM_TRAVERSAL_NODES,
      )));
      def('innerHTML', boundedStringGetter(() => node.innerHTMLBounded(MAX_DOM_TRAVERSAL_NODES, MAX_JS_DOM_STRING_BYTES)), (v) => {
        node.innerHTML = domString(v, 'Element.innerHTML');
      });
      def('outerHTML', boundedStringGetter(() => node.outerHTMLBounded(MAX_DOM_TRAVERSAL_NODES, MAX_JS_DOM_STRING_BYTES)));
    }
    if (node.nodeType === 1 || node.nodeType === 9 || node.nodeType === 11) {
      def('textContent', boundedStringGetter(() => node.textContentBounded(MAX_DOM_TRAVERSAL_NODES, MAX_JS_DOM_STRING_BYTES)), (v) => {
        node.textContent = domString(v, 'Node.textContent');
      });
      def('innerText', () => ctx.newString(this.innerTextOf(node)), (v) => {
        node.textContent = domString(v, 'HTMLElement.innerText');
      });
    }
    if (node.nodeType === 1 && ['input', 'textarea', 'select', 'option', 'button'].includes(node.tagName)) {
      def('value', () => ctx.newString(node.value ?? ''), (v) => {
        node.value = domString(v, 'HTMLInputElement.value');
        this.engine.invalidate('layout');
      });
      def('defaultValue', () => ctx.newString(node.defaultValue), (v) => {
        node.defaultValue = domString(v, 'Element.defaultValue');
      });
      def('type', () => ctx.newString(node.type), (v) => { node.type = domString(v, 'HTMLInputElement.type'); });
      def('name', () => ctx.newString(node.name ?? ''), (v) => { node.name = domString(v, 'HTMLInputElement.name'); });
      def('placeholder', () => ctx.newString(node.placeholder ?? ''), (v) => { node.placeholder = domString(v, 'HTMLInputElement.placeholder'); });
      def('disabled', () => node.disabled ? ctx.true : ctx.false, (v) => {
        node.disabled = this.toBoolean(v);
        this.engine.invalidate('style');
      });
      def('readOnly', () => node.readOnly ? ctx.true : ctx.false, (v) => { node.readOnly = this.toBoolean(v); });
      def('required', () => node.required ? ctx.true : ctx.false, (v) => { node.required = this.toBoolean(v); });
      def('maxLength', () => ctx.newNumber(node.maxLength));
      def('minLength', () => ctx.newNumber(node.minLength));
      def('form', () => node.form ? this.wrapNode(node.form) : ctx.null);
      def('validity', () => {
        const vo = ctx.newObject();
        const snapshot = node.validity;
        for (const name of [
          'valueMissing', 'typeMismatch', 'patternMismatch', 'tooLong', 'tooShort',
          'stepMismatch', 'rangeUnderflow', 'rangeOverflow', 'badInput', 'customError', 'valid',
        ] as const) {
          ctx.defineProp(vo, name, {
            get: () => snapshot[name] ? ctx.true : ctx.false,
            enumerable: true,
            configurable: true,
          });
        }
        return vo;
      });
      this.setPropD(obj, 'checkValidity', ctx.newFunction('checkValidity', () => checkElementValidity(node) ? ctx.true : ctx.false));
      this.setPropD(obj, 'reportValidity', ctx.newFunction('reportValidity', () => checkElementValidity(node) ? ctx.true : ctx.false));
      def('validationMessage', () => ctx.newString(node.validationMessage));
      method('setCustomValidity', (...args) => {
        node.setCustomValidity(domString(args[0], 'Element.setCustomValidity'));
        return ctx.undefined;
      });
    }
    if (node.nodeType === 1 && ['input', 'option'].includes(node.tagName)) {
      def('checked', () => node.checked ? ctx.true : ctx.false, (v) => {
        node.checked = this.toBoolean(v);
        this.engine.invalidate('layout');
      });
    }
    if (node.nodeType === 1 && node.tagName === 'input') {
      def('defaultChecked', () => node.defaultChecked ? ctx.true : ctx.false, (v) => {
        node.defaultChecked = this.toBoolean(v);
      });
    }
    if (node.nodeType === 1) {
      // id / className
      def('id', () => ctx.newString(node.id ?? ''), (v) => { node.id = domString(v, 'Element.id'); });
      def('className', () => ctx.newString(node.className ?? ''), (v) => {
        node.className = domString(v, 'Element.className');
        this.engine.invalidate('style');
      });
      if (node.tagName === 'script') {
        def('async', () => node.async ? ctx.true : ctx.false, (v) => { node.async = this.toBoolean(v); });
      }
      if (node.tagName === 'dialog') {
        def('open', () => node.hasAttribute('open') ? ctx.true : ctx.false, (v) => {
          if (this.toBoolean(v)) node.setAttribute('open', '');
          else node.removeAttribute('open');
          this.engine.invalidate('style');
        });
        def('returnValue', () => ctx.newString(node._state.returnValue ?? ''), (v) => {
          node._state.returnValue = domString(v, 'HTMLDialogElement.returnValue');
        });
      }
      // Geometría
      def('scrollTop', () => {
        if (node === this.engine.document?.documentElement || node === this.engine.document?.body) {
          return ctx.newNumber(this.engine.rootScroll.y);
        }
        return ctx.newNumber((node as any)._scrollY ?? 0);
      }, (v) => {
        if (node === this.engine.document?.documentElement || node === this.engine.document?.body) {
          this.engine.setRootScroll(this.engine.rootScroll.x, v ? ctx.getNumber(v) : 0);
          return;
        }
        const box = (node as any)._primaryBox;
        if ((node as any)._computedStyle?.overflowY === 'clip') {
          (node as any)._scrollY = 0;
          if (box?.scroll) box.scroll.y = 0;
          return;
        }
        if (box?.scroll) {
          this.engine.setElementScroll(node, box.scroll.x, v ? ctx.getNumber(v) : 0);
        } else {
          (node as any)._scrollY = v ? ctx.getNumber(v) : 0;
        }
      });
      def('scrollLeft', () => {
        if (node === this.engine.document?.documentElement || node === this.engine.document?.body) {
          return ctx.newNumber(this.engine.rootScroll.x);
        }
        return ctx.newNumber((node as any)._scrollX ?? 0);
      }, (v) => {
        if (node === this.engine.document?.documentElement || node === this.engine.document?.body) {
          this.engine.setRootScroll(v ? ctx.getNumber(v) : 0, this.engine.rootScroll.y);
          return;
        }
        const box = (node as any)._primaryBox;
        if ((node as any)._computedStyle?.overflowX === 'clip') {
          (node as any)._scrollX = 0;
          if (box?.scroll) box.scroll.x = 0;
          return;
        }
        if (box?.scroll) {
          this.engine.setElementScroll(node, v ? ctx.getNumber(v) : 0, box.scroll.y);
        } else {
          (node as any)._scrollX = v ? ctx.getNumber(v) : 0;
        }
      });
      def('scrollHeight', () => {
        const box = (node as any)._primaryBox;
        if (box?.scroll) return ctx.newNumber(box.scroll.contentH);
        return ctx.newNumber(box ? box.height : 0);
      });
      def('scrollWidth', () => {
        const box = (node as any)._primaryBox;
        if (box?.scroll) return ctx.newNumber(box.scroll.contentW);
        return ctx.newNumber(box ? box.width : 0);
      });
      def('clientHeight', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.paddingBoxH : 0);
      });
      def('clientWidth', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.paddingBoxW : 0);
      });
      def('offsetWidth', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.width : 0);
      });
      def('offsetHeight', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.height : 0);
      });
      def('offsetParent', () => {
        this.engine.flushLayout?.();
        const box = (node as any)._primaryBox;
        if (!box || box.display === 'none' || node.tagName === 'body' || node.tagName === 'html' || box.positioned === 'fixed') return ctx.null;
        // offsetParent es el ancestro posicionado más cercano; tablas también
        // establecen el bloque de referencia para sus celdas y descendientes.
        let ancestor = node.parentElement;
        while (ancestor && ancestor.tagName !== 'body' && ancestor.tagName !== 'html') {
          const ancestorBox = (ancestor as any)._primaryBox;
          const position = ancestor._computedStyle?.get('position') ?? ancestorBox?.positioned ?? 'static';
          const display = ancestor._computedStyle?.get('display') ?? ancestorBox?.display ?? '';
          if (position !== 'static' || display === 'table-cell' || display === 'table') return this.wrapNode(ancestor);
          ancestor = ancestor.parentElement;
        }
        const body = node.ownerDocument?.body;
        return body ? this.wrapNode(body) : ctx.null;
      });
      def('hidden', () => node.hidden ? ctx.true : ctx.false, (v) => {
        node.hidden = this.toBoolean(v);
        this.engine.invalidate('layout');
      });
    }
  }

  private rectToJs(rect: DOMRectReadOnlySnapshot): QuickJSHandle {
    const ctx = this.ctx!;
    const r = ctx.newObject();
    for (const [k, v] of Object.entries(rect)) this.setPropD(r, k, ctx.newNumber(v));
    this.setPropD(r, 'toJSON', ctx.newFunction('toJSON', () => {
      const o = ctx.newObject();
      for (const [k2, v2] of Object.entries(rect)) this.setPropD(o, k2, ctx.newNumber(v2));
      return o;
    }));
    return r;
  }

  private innerTextOf(root: any): string {
    return innerTextFor(this.engine, root, MAX_JS_DOM_STRING_BYTES);
  }

  private defineEventMethods(node: any, obj: QuickJSHandle, _method: any, ctx: QuickJSContext) {
    const addH = ctx.newFunction('addEventListener', (...args) => {
      try {
        const type = ctx.getString(args[0]);
        const fnHandle = args[1];
        if (!fnHandle || ctx.typeof(fnHandle) !== 'function') return ctx.undefined;
        const optsArg = args[2];
        let capture = false;
        let once = false;
        if (optsArg && ctx.typeof(optsArg) === 'object') {
          const cap = ctx.getProp(optsArg, 'capture');
          const onceH = ctx.getProp(optsArg, 'once');
          capture = this.toBoolean(cap);
          once = this.toBoolean(onceH);
          cap.dispose(); onceH.dispose();
        } else if (optsArg && ctx.typeof(optsArg) === 'boolean') {
          capture = this.dumpBool(optsArg);
        }
        // EventTarget ignores a second registration with the same callback and
        // capture flag. Compare values inside QuickJS so function identity is
        // preserved across separate host bindings.
        for (const registration of this.listenerHandles.values()) {
          if (registration.node === node && registration.type === type && registration.capture === capture &&
              this.sameListener(registration.handle, fnHandle)) return ctx.undefined;
        }
        if (this.activeEventListenerCount >= MAX_JS_EVENT_LISTENERS) {
          return { error: ctx.newError(`JavaScript event listener limit exceeded (${MAX_JS_EVENT_LISTENERS} active listeners per runtime)`) };
        }
        const id = this.listenerSeq++;
        let stored: QuickJSHandle | null = null;
        try {
          stored = fnHandle.dup();
          const wrapper = (ev: any) => {
            const active = this.listenerHandles.get(id);
            if (!active) return;
            if (once) {
              let callback: QuickJSHandle;
              try {
                callback = active.handle.dup();
              } catch (err: any) {
                try { this.releaseListener(id); }
                catch (cleanupError: any) { this.onError(cleanupError, 'listener-remove:' + type); }
                this.onError(err, 'listener-once:' + type);
                return;
              }
              try { this.releaseListener(id); }
              catch (err: any) { this.onError(err, 'listener-remove:' + type); }
              try { this.dispatchToListener(callback, node, ev); }
              finally { callback.dispose(); }
            } else {
              this.dispatchToListener(active.handle, node, ev);
            }
          };
          this.listenerHandles.set(id, { handle: stored, node, type, capture, wrapper });
          this.activeListenerCount++;
          stored = null;
          node.addEventListener(type, wrapper, { capture, once });
        } catch (err: any) {
          if (this.listenerHandles.has(id)) {
            try { this.releaseListener(id); }
            catch (cleanupError: any) {
              console.error('[aurora-js] addEventListener rollback:', cleanupError?.message ?? cleanupError);
            }
          } else stored?.dispose();
          console.error('[aurora-js] addEventListener:', err?.message ?? err);
          return ctx.undefined;
        }
        return ctx.undefined;
      } catch (err: any) {
        console.error('[aurora-js] addEventListener:', err?.message ?? err);
        return ctx.undefined;
      }
    });
    ctx.setProp(obj, 'addEventListener', addH);
    addH.dispose();

    const removeH = ctx.newFunction('removeEventListener', (...args) => {
      const type = ctx.getString(args[0]);
      const fnHandle = args[1];
      if (!fnHandle || ctx.typeof(fnHandle) !== 'function') return ctx.undefined;
      const optsArg = args[2];
      let capture = false;
      if (optsArg && ctx.typeof(optsArg) === 'object') {
        const cap = ctx.getProp(optsArg, 'capture');
        capture = this.toBoolean(cap);
        cap.dispose();
      } else if (optsArg && ctx.typeof(optsArg) === 'boolean') {
        capture = this.dumpBool(optsArg);
      }
      for (const [id, registration] of this.listenerHandles) {
        if (registration.node === node && registration.type === type && registration.capture === capture &&
            this.sameListener(registration.handle, fnHandle)) {
          this.releaseListener(id);
          break;
        }
      }
      return ctx.undefined;
    });
    ctx.setProp(obj, 'removeEventListener', removeH);
    removeH.dispose();

    const dispatchH = ctx.newFunction('dispatchEvent', (...args) => {
      const evWrapper = args[0];
      if (!evWrapper || ctx.typeof(evWrapper) !== 'object') return ctx.false;
      const typeHandle = ctx.getProp(evWrapper, 'type');
      const type = ctx.getString(typeHandle);
      typeHandle.dispose();
      ctx.setProp(evWrapper, '__auroraDispatching', ctx.true);
      const ev = this.jsEventToEngineEvent(evWrapper, type);
      const allowed = dispatchEvent(node, ev);
      ctx.setProp(evWrapper, '__auroraDispatching', ctx.false);
      ctx.setProp(evWrapper, 'defaultPrevented', ev.defaultPrevented ? ctx.true : ctx.false);
      if (ev.target) {
        const target = this.wrapNode(ev.target);
        ctx.setProp(evWrapper, 'target', target);
        target.dispose();
      }
      ctx.setProp(evWrapper, 'currentTarget', ctx.null);
      this.setPropD(evWrapper, 'eventPhase', ctx.newNumber(0));
      return allowed ? ctx.true : ctx.false;
    });
    ctx.setProp(obj, 'dispatchEvent', dispatchH);
    dispatchH.dispose();
  }

  /** Envuelve un EngineEvent para entregarlo a un listener QuickJS. */
  engineEventToJs(ev: any, targetNode: any): QuickJSHandle {
    const ctx = this.ctx!;
    const obj = ctx.newObject();
    this.setPropD(obj, 'type', ctx.newString(ev.type));
    ctx.setProp(obj, 'bubbles', ev.bubbles ? ctx.true : ctx.false);
    ctx.setProp(obj, 'cancelable', ev.cancelable ? ctx.true : ctx.false);
    const targetIsWindow = ev.target && typeof ev.target === 'object' && '__auroraLuaWindow' in ev.target;
    if (ev.target) this.setPropD(obj, 'target', targetIsWindow ? ctx.global.dup() : this.wrapNode(ev.target));
    if (targetNode) this.setPropD(obj, 'currentTarget', this.wrapNode(targetNode));
    if (ev.target) this.setPropD(obj, 'srcElement', targetIsWindow ? ctx.global.dup() : this.wrapNode(ev.target));
    const numeric = ['clientX', 'clientY', 'pageX', 'pageY', 'button', 'buttons', 'deltaX', 'deltaY', 'deltaMode'];
    for (const k of numeric) {
      if (typeof ev[k] === 'number') this.setPropD(obj, k, ctx.newNumber(ev[k]));
    }
    for (const k of ['altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'repeat']) {
      if (typeof ev[k] === 'boolean') ctx.setProp(obj, k, ev[k] ? ctx.true : ctx.false);
    }
    for (const k of ['key', 'code', 'inputType']) {
      if (typeof ev[k] === 'string') this.setPropD(obj, k, ctx.newString(ev[k]));
    }
    this.setPropD(obj, 'data', ev.data === null || ev.data === undefined ? ctx.null : ctx.newString(ev.data));
    this.setPropD(obj, 'detail', ev.detail !== null && typeof ev.detail === 'number' ? ctx.newNumber(ev.detail) : ctx.newNumber(0));
    if (ev instanceof EnginePopStateEvent) {
      ctx.defineProp(obj, 'state', {
        get: () => ev.state === null ? ctx.null
          : typeof ev.state === 'string' ? ctx.newString(ev.state)
            : typeof ev.state === 'number' ? ctx.newNumber(ev.state)
              : ev.state ? ctx.true : ctx.false,
        set: undefined, enumerable: true, configurable: true,
      });
    }
    if (ev instanceof EngineHashChangeEvent) {
      ctx.defineProp(obj, 'oldURL', {
        get: () => ctx.newString(ev.oldURL),
        set: undefined, enumerable: true, configurable: true,
      });
      ctx.defineProp(obj, 'newURL', {
        get: () => ctx.newString(ev.newURL),
        set: undefined, enumerable: true, configurable: true,
      });
    }
    this.setPropD(obj, 'eventPhase', ctx.newNumber(ev.eventPhase ?? 0));
    ctx.setProp(obj, 'isTrusted', ctx.false);
    if (ev.relatedTarget) this.setPropD(obj, 'relatedTarget', this.wrapNode(ev.relatedTarget));
    const composedPath = ctx.newFunction('composedPath', () => {
      const path = ctx.newArray();
      for (const target of ev.composedPath?.() ?? []) {
        const isWindow = target && typeof target === 'object' && '__auroraLuaWindow' in target;
        this.arrayPush(path, isWindow ? ctx.global.dup() : this.wrapNode(target));
      }
      return path;
    });
    ctx.setProp(obj, 'composedPath', composedPath);
    composedPath.dispose();
    // métodos
    const pd = ctx.newFunction('preventDefault', () => {
      ev.preventDefault();
      return ctx.undefined;
    });
    ctx.setProp(obj, 'preventDefault', pd);
    pd.dispose();
    const sp = ctx.newFunction('stopPropagation', () => {
      ev.stopPropagation();
      return ctx.undefined;
    });
    ctx.setProp(obj, 'stopPropagation', sp);
    sp.dispose();
    const sip = ctx.newFunction('stopImmediatePropagation', () => {
      ev.stopImmediatePropagation();
      return ctx.undefined;
    });
    ctx.setProp(obj, 'stopImmediatePropagation', sip);
    sip.dispose();
    ctx.defineProp(obj, 'defaultPrevented', {
      get: () => ev.defaultPrevented ? ctx.true : ctx.false,
      set: undefined, enumerable: true, configurable: true,
    });
    return obj;
  }

  private dispatchToListener(fnHandle: QuickJSHandle, node: any, ev: any) {
    const ctx = this.ctx!;
    try {
      const evObj = this.engineEventToJs(ev, node);
      const thisHandle = node ? this.wrapNode(node) : ctx.global.dup();
      this.callFunction(fnHandle, thisHandle, [evObj]);
      thisHandle.dispose();
      evObj.dispose();
    } catch (err: any) {
      console.error('[aurora-js] dispatch ' + ev.type + ' →', err?.message ?? err);
    }
  }

  private jsEventToEngineEvent(wrapper: QuickJSHandle, type: string): any {
    const ctx = this.ctx!;
    const readBool = (name: string) => {
      const h = ctx.getProp(wrapper, name);
      const v = this.toBoolean(h);
      h.dispose();
      return v;
    };
    const readNum = (name: string) => {
      const h = ctx.getProp(wrapper, name);
      const v = ctx.typeof(h) === 'number' ? ctx.getNumber(h) : 0;
      h.dispose();
      return v;
    };
    const readStr = (name: string) => {
      const h = ctx.getProp(wrapper, name);
      const v = ctx.typeof(h) === 'string' ? ctx.getString(h) : '';
      h.dispose();
      return v;
    };
    const readNullableStr = (name: string) => {
      const h = ctx.getProp(wrapper, name);
      const value = ctx.typeof(h) === 'string' ? ctx.getString(h) : null;
      h.dispose();
      return value;
    };
    const bubbles = readBool('bubbles');
    const cancelable = readBool('cancelable');
    const stateHandle = ctx.getProp(wrapper, 'state');
    let stateType = 'undefined';
    let stateIsNull = false;
    let isPopStateEvent = false;
    let state: string | number | boolean | null = null;
    try {
      stateType = ctx.typeof(stateHandle);
      stateIsNull = stateType === 'object' && ctx.dump(stateHandle) === null;
      isPopStateEvent = stateType === 'string' || stateType === 'number' || stateType === 'boolean' || stateIsNull;
      if (stateType === 'string') state = ctx.getString(stateHandle);
      else if (stateType === 'number') state = ctx.getNumber(stateHandle);
      else if (stateType === 'boolean') state = this.dumpBool(stateHandle);
    } finally {
      stateHandle.dispose();
    }
    if (stateType !== 'undefined' && !isPopStateEvent) {
      throw new TypeError('Aurora PopStateEvent state supports only null, strings, booleans and finite numbers');
    }
    const oldURLHandle = ctx.getProp(wrapper, 'oldURL');
    const newURLHandle = ctx.getProp(wrapper, 'newURL');
    let oldURLType = 'undefined';
    let newURLType = 'undefined';
    let oldURL = '';
    let newURL = '';
    try {
      oldURLType = ctx.typeof(oldURLHandle);
      newURLType = ctx.typeof(newURLHandle);
      if (oldURLType === 'string') oldURL = ctx.getString(oldURLHandle);
      if (newURLType === 'string') newURL = ctx.getString(newURLHandle);
    } finally {
      oldURLHandle.dispose();
      newURLHandle.dispose();
    }
    const isHashChangeEvent = oldURLType === 'string' && newURLType === 'string';
    if ((oldURLType !== 'undefined' || newURLType !== 'undefined') && !isHashChangeEvent) {
      throw new TypeError('Aurora HashChangeEvent oldURL and newURL must both be strings');
    }
    const ev = isHashChangeEvent
      ? new EngineHashChangeEvent(type, { bubbles, cancelable, oldURL, newURL })
      : isPopStateEvent
        ? new EnginePopStateEvent(type, { bubbles, cancelable, state })
        : new EngineEvent(type, { bubbles, cancelable });
    ev.defaultPrevented = readBool('defaultPrevented');
    ev.propagationStopped = readBool('__auroraStopped');
    ev.immediateStopped = readBool('__auroraImmediateStopped');
    ev.clientX = readNum('clientX');
    ev.clientY = readNum('clientY');
    ev.pageX = readNum('pageX') || ev.clientX;
    ev.pageY = readNum('pageY') || ev.clientY;
    ev.key = readStr('key');
    ev.code = readStr('code');
    ev.data = readNullableStr('data');
    ev.inputType = readStr('inputType');
    ev.detail = readNum('detail');
    ev.button = readNum('button');
    ev.buttons = readNum('buttons');
    ev.deltaX = readNum('deltaX');
    ev.deltaY = readNum('deltaY');
    ev.deltaMode = readNum('deltaMode');
    ev.repeat = readBool('repeat');
    ev.altKey = readBool('altKey');
    ev.ctrlKey = readBool('ctrlKey');
    ev.shiftKey = readBool('shiftKey');
    ev.metaKey = readBool('metaKey');
    ev.relatedTarget = this.nodeFromWrapperSafe(wrapper, 'relatedTarget');
    return ev;
  }

  private nodeFromWrapperSafe(wrapper: QuickJSHandle, prop: string): any {
    const ctx = this.ctx!;
    const h = ctx.getProp(wrapper, prop);
    const node = this.nodeFromWrapper(h);
    h.dispose();
    return node;
  }

  /** Recupera el nodo del motor desde un wrapper QuickJS (o null). */
  nodeFromWrapper(handle: QuickJSHandle | null): any {
    if (!handle || !this.ctx) return null;
    const t = this.ctx.typeof(handle);
    if (t !== 'object' && t !== 'function') return null;
    const tag = this.ctx.getProp(handle, '__uid__');
    let node: any = null;
    if (this.ctx.typeof(tag) === 'number') {
      node = this.nodeByUid.get(this.ctx.getNumber(tag)) ?? null;
    }
    tag.dispose();
    return node;
  }

  private argToNode(handle: QuickJSHandle): any {
    return this.nodeFromWrapper(handle);
  }

  // -----------------------------------------------------------------------
  // Globals
  // -----------------------------------------------------------------------
  private installGlobals() {
    const ctx = this.ctx!;
    const global = ctx.global;
    this.taskStartTime = performance.now();
    this.listenerEquals = ctx.unwrapResult(ctx.evalCode('(function(a, b) { return a === b; })', '<listener-identity>'));

    const setProp = (obj: QuickJSHandle, name: string, value: QuickJSHandle) => {
      ctx.setProp(obj, name, value);
      value.dispose();
    };
    const step = (name: string, fn: () => void) => {
      try {
        fn();
      } catch (err: any) {
        console.error('[aurora-js] fallo en paso', name, ':', err?.message ?? err);
        throw err;
      }
    };

    // Guest-side Proxy traps keep DOMStringMap and DOMTokenList properties
    // live while delegating reads and writes to the engine's node wrappers.
    this.taskStartTime = performance.now();
    const factories = ctx.evalCode(`({
      dataset(el) {
        const toAttr = key => 'data-' + String(key).replace(/[A-Z]/g, c => '-' + c.toLowerCase());
        const toKey = attr => attr.slice(5).replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
        return new Proxy(Object.create(null), {
          get(_target, key) {
            if (key === Symbol.toStringTag) return 'DOMStringMap';
            if (typeof key !== 'string') return undefined;
            return el.getAttribute(toAttr(key)) ?? undefined;
          },
          set(_target, key, value) {
            if (typeof key !== 'string') return false;
            el.setAttribute(toAttr(key), String(value));
            return true;
          },
          deleteProperty(_target, key) {
            if (typeof key !== 'string') return false;
            el.removeAttribute(toAttr(key));
            return true;
          },
          has(_target, key) {
            return typeof key === 'string' && el.hasAttribute(toAttr(key));
          },
          ownKeys() {
            return el.getAttributeNames().filter(name => name.startsWith('data-')).map(toKey);
          },
          getOwnPropertyDescriptor(_target, key) {
            if (typeof key !== 'string') return undefined;
            const attr = toAttr(key);
            if (!el.hasAttribute(attr)) return undefined;
            return { configurable: true, enumerable: true, writable: true, value: el.getAttribute(attr) };
          }
        });
      },
      classList(list) {
        let proxy;
        proxy = new Proxy(list, {
          get(target, key) {
            if (key === Symbol.toStringTag) return 'DOMTokenList';
            if (key === Symbol.iterator) return function* () {
              for (let i = 0; i < target.length; i++) yield target.item(i);
            };
            if (key === 'entries') return function* () {
              for (let i = 0; i < target.length; i++) yield [i, target.item(i)];
            };
            if (key === 'keys') return function* () {
              for (let i = 0; i < target.length; i++) yield i;
            };
            if (key === 'values') return function* () {
              for (let i = 0; i < target.length; i++) yield target.item(i);
            };
            if (key === 'forEach') return (callback, thisArg) => {
              for (let i = 0; i < target.length; i++) callback.call(thisArg, target.item(i), i, proxy);
            };
            if (typeof key === 'string' && /^(0|[1-9]\\d*)$/.test(key)) {
              const index = Number(key);
              return index < target.length ? target.item(index) : undefined;
            }
            return Reflect.get(target, key, target);
          },
          has(target, key) {
            if (typeof key === 'string' && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < target.length;
            return Reflect.has(target, key);
          },
          ownKeys(target) {
            return [...Array.from({ length: target.length }, (_v, i) => String(i)), ...Reflect.ownKeys(target)];
          },
          getOwnPropertyDescriptor(target, key) {
            if (typeof key === 'string' && /^(0|[1-9]\\d*)$/.test(key)) {
              const index = Number(key);
              if (index < target.length) return { configurable: true, enumerable: true, value: target.item(index), writable: false };
            }
            return Reflect.getOwnPropertyDescriptor(target, key);
          }
        });
        return proxy;
      }
    })`, '<aurora-live-dom-collections>');
    this.domProxyFactories = ctx.unwrapResult(factories);

    const css = ctx.newObject();
    setProp(css, 'supports', ctx.newFunction('supports', (...args) => {
      const property = args[0];
      if (!property) return ctx.false;
      const first = this.formatValue(property);
      const hasValue = args.length > 1;
      const supported = hasValue
        ? supportsDeclaration(first, this.formatValue(args[1]))
        : supportsCondition(first);
      return supported ? ctx.true : ctx.false;
    }));
    setProp(css, 'escape', ctx.newFunction('escape', (value) =>
      ctx.newString(globalThis.CSS.escape(ctx.getString(value)))));
    setProp(css, 'registerProperty', ctx.newFunction('registerProperty', (...args) => {
      const fail = (name: string, message: string) => {
        const error = ctx.newError(message);
        this.setPropD(error, 'name', ctx.newString(name));
        return { error };
      };
      const options = args[0];
      if (!options || ctx.typeof(options) !== 'object') return fail('TypeError', 'CSS.registerProperty requires an options object');
      const read = (key: string) => {
        const value = ctx.getProp(options, key);
        const type = ctx.typeof(value);
        const formatted = this.formatValue(value);
        const boolean = this.toBoolean(value);
        value.dispose();
        return { type, value: formatted, boolean };
      };
      const name = read('name');
      const syntax = read('syntax');
      const inherits = read('inherits');
      const initial = read('initialValue');
      if (name.type === 'undefined' || syntax.type === 'undefined' || inherits.type === 'undefined') {
        return fail('TypeError', 'CSS.registerProperty requires name, syntax, and inherits');
      }
      if (!/^--[-\w]+$/.test(name.value)) return fail('SyntaxError', 'Invalid custom property name');
      if (!isSupportedPropertySyntax(syntax.value)) return fail('SyntaxError', 'Unsupported custom property syntax');
      const initialValue = initial.type === 'undefined' ? null : initial.value;
      if (initialValue === null && syntax.value.trim() !== '*') {
        return fail('SyntaxError', 'An initialValue is required for this syntax');
      }
      if (initialValue !== null && (
        /^(inherit|initial|unset|revert|revert-layer)$/i.test(initialValue.trim()) ||
        !propertySyntaxMatches(syntax.value, initialValue) ||
        syntax.value.trim() !== '*' && !isComputationallyIndependentInitialValue(initialValue)
      )) return fail('SyntaxError', 'Invalid or dependent custom property initialValue');
      const registered = this.engine.registerCustomProperty({
        type: 'property', name: name.value, syntax: syntax.value.trim(),
        inherits: inherits.boolean,
        initialValue,
        media: null,
      });
      if (!registered) return fail('InvalidModificationError', `The property ${name.value} is already registered`);
      return ctx.undefined;
    }));
    setProp(global, 'CSS', css);

    step('geometry-matrix', () => {
      const parseMatrix = ctx.newFunction('__auroraParseDOMMatrixString', (...args) => {
        const source = ctx.getString(args[0]);
        const fontSize = 16;
        const matrix = parseTransformMatrix4(source, 0, 0, (value, axis) => {
          const node = parseLengthValue(value);
          return node && (node.type === 'length' || node.type === 'percent' || node.type === 'calc')
            ? resolveLength(node, { fontSize, rootFontSize: 16, viewportW: 1280, viewportH: 800 }, axis === 'y' ? 'y' : 'x')
            : null;
        });
        return ctx.newString(matrix ? JSON.stringify(matrix) : 'null');
      });
      setProp(global, '__auroraParseDOMMatrixString', parseMatrix);
      this.evalScript(DOM_MATRIX_API_SOURCE, '<aurora-dom-matrix>');
    });

    // document
    step('document', () => {
      const doc = this.wrapNode(this.engine.document);
      setProp(global, 'document', doc);
    });

    // window = globalThis
    step('window-alias', () => {
      setProp(global, 'window', global.dup());
      setProp(global, 'self', global.dup());
      setProp(global, 'globalThis', global.dup());
      setProp(global, 'frames', global.dup());
      setProp(global, 'top', global.dup());
      setProp(global, 'parent', global.dup());
    });

    step('range-selection', () => {
      const getDocumentTextOffset = ctx.newFunction('__auroraGetDocumentTextOffset', (...args) => {
        const node = this.nodeFromWrapper(args[0]);
        if (!node) return ctx.newNumber(0);
        return ctx.newNumber(this.engine.documentTextOffset(node, ctx.getNumber(args[1])));
      });
      setProp(global, '__auroraGetDocumentTextOffset', getDocumentTextOffset);
      const setSelectionPaintRange = ctx.newFunction('__auroraSetSelectionPaintRange', (...args) => {
        const readOffset = (handle: QuickJSHandle | undefined) => {
          if (!handle || ctx.typeof(handle) !== 'number') return null;
          const value = ctx.getNumber(handle);
          return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null;
        };
        this.engine.setSelectionPaintRange(readOffset(args[0]), readOffset(args[1]));
        return ctx.undefined;
      });
      setProp(global, '__auroraSetSelectionPaintRange', setSelectionPaintRange);
      this.evalScript(SELECTION_API_SOURCE, '<aurora-range-selection>');
    });

    step('node-traversal', () => {
      this.evalScript(NODE_TRAVERSAL_API_SOURCE, '<aurora-node-traversal>');
    });

    // location
    let loc: QuickJSHandle | null = null;
    step('location', () => {
    loc = ctx.newObject();
    const locGet = (name: string, value: string | (() => string), setter?: (argument: QuickJSHandle) => void) => {
      ctx.defineProp(loc!, name, {
        get: () => ctx.newString(typeof value === 'function' ? value() : value),
        set: setter ? (argument) => { setter(argument); return undefined; } : undefined,
        enumerable: true, configurable: true,
      });
    };
    const currentLocationUrl = () => {
      const currentHref = this.engine.currentUrl && this.engine.currentUrl !== 'about:blank'
        ? this.engine.currentUrl : window.location.href;
      let href = currentHref;
      try { href = new URL(currentHref, window.location.href).href; } catch { /* conserva el valor virtual */ }
      try { return new URL(href, 'http://localhost/'); } catch { return null; }
    };
    const setLocationComponent = (property: 'protocol' | 'host' | 'hostname' | 'port' | 'pathname' | 'search', value: QuickJSHandle) => {
      const next = currentLocationUrl();
      if (!next) return;
      next[property] = this.formatValue(value);
      this.engine.navigate(next.href);
    };
    locGet('href', () => this.engine.currentUrl && this.engine.currentUrl !== 'about:blank'
      ? String(this.engine.currentUrl) : window.location.href,
    (value) => this.engine.navigate(this.formatValue(value)));
    locGet('protocol', () => currentLocationUrl()?.protocol ?? 'http:', (value) => setLocationComponent('protocol', value));
    locGet('host', () => currentLocationUrl()?.host ?? 'localhost', (value) => setLocationComponent('host', value));
    locGet('hostname', () => currentLocationUrl()?.hostname ?? 'localhost', (value) => setLocationComponent('hostname', value));
    locGet('port', () => currentLocationUrl()?.port ?? '', (value) => setLocationComponent('port', value));
    locGet('pathname', () => currentLocationUrl()?.pathname ?? '/', (value) => setLocationComponent('pathname', value));
    locGet('search', () => currentLocationUrl()?.search ?? '', (value) => setLocationComponent('search', value));
    locGet('hash', () => currentLocationUrl()?.hash ?? '', (value) => {
      const next = currentLocationUrl();
      if (!next) return;
      next.hash = this.formatValue(value);
      this.engine.navigate(next.href);
    });
    locGet('origin', () => currentLocationUrl()?.origin ?? 'http://localhost');
    setProp(loc, 'reload', ctx.newFunction('reload', () => {
      this.engine.reloadDocument();
      return ctx.undefined;
    }));
    setProp(loc, 'assign', ctx.newFunction('assign', (...args) => {
      this.engine.navigate(ctx.getString(args[0]));
      return ctx.undefined;
    }));
    setProp(loc, 'replace', ctx.newFunction('replace', (...args) => {
      this.engine.navigate(ctx.getString(args[0]), { kind: 'replace' });
      return ctx.undefined;
    }));
    });
    setProp(global, 'location', loc!);

    step('navigator', () => {
    // navigator
    const nav = ctx.newObject();
    const navigator = this.engine.navigator;
    setProp(nav, 'userAgent', ctx.newString(navigator.userAgent));
    setProp(nav, 'language', ctx.newString(navigator.language));
    setProp(nav, 'languages', (() => {
      const languages = ctx.newArray();
      for (const language of navigator.languages) this.arrayPush(languages, ctx.newString(language));
      return languages;
    })());
    setProp(nav, 'platform', ctx.newString(navigator.platform));
    setProp(nav, 'sendBeacon', ctx.newFunction('sendBeacon', () => ctx.newNumber(navigator.sendBeacon())));
    setProp(global, 'navigator', nav);

    });
    step('console', () => {
    // console
    const consoleObj = ctx.newObject();
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      const h = ctx.newFunction(level, (...args) => {
        const parts = args.map(a => this.formatValue(a));
        this.consoleSink(level === 'debug' ? 'log' : level, parts);
        return ctx.undefined;
      });
      setProp(consoleObj, level, h);
    }
    setProp(consoleObj, 'table', ctx.newFunction('table', (...args) => {
      const parts = args.map(a => this.formatValue(a));
      this.consoleSink('log', parts);
      return ctx.undefined;
    }));
    setProp(consoleObj, 'assert', ctx.newFunction('assert', (...args) => {
      const cond = args[0] ? this.toBoolean(args[0]) : false;
      if (!cond) {
        const parts = args.slice(1).map(a => this.formatValue(a));
        this.consoleSink('error', ['Assertion failed:', ...parts]);
      }
      return ctx.undefined;
    }));
    setProp(global, 'console', consoleObj);

    });
    step('mutation-observer', () => {
      const hostCreate = ctx.newFunction('__auroraCreateMutationObserver', (...args) => {
        if (!args[0] || !args[1] || ctx.typeof(args[1]) !== 'function') return ctx.newNumber(0);
        if (this.mutationObserverHandles.size >= MAX_JS_MUTATION_OBSERVERS) {
          return { error: ctx.newError(`JavaScript MutationObserver limit exceeded (${MAX_JS_MUTATION_OBSERVERS} observers per runtime)`) };
        }
        let observerHandle: QuickJSHandle | null = null;
        let callbackHandle: QuickJSHandle | null = null;
        let id: number | null = null;
        try {
          observerHandle = args[0].dup();
          callbackHandle = args[1].dup();
          id = createMutationObserver(records => this.deliverMutationRecords(id!, records), {
            maxQueuedRecords: MAX_JS_MUTATION_RECORDS,
            queueBudget: this.mutationRecordBudget,
            enqueueMicrotask: (callback, onDiscard) =>
              this.engine.enqueuePlatformMicrotask?.(callback, this, onDiscard) ?? enqueueHostPlatformMicrotask(callback),
            onOverflow: () => this.onError(
              new Error(`JavaScript MutationObserver dropped records after its ${MAX_JS_MUTATION_RECORDS}-record observer or ${MAX_JS_TOTAL_MUTATION_RECORDS}-record runtime queue filled`),
              'mutationobserver',
            ),
          });
          this.mutationObserverHandles.set(id, { callback: callbackHandle, observer: observerHandle });
          observerHandle = null;
          callbackHandle = null;
          return ctx.newNumber(id);
        } catch (error) {
          if (id !== null) {
            const retained = this.mutationObserverHandles.get(id);
            this.mutationObserverHandles.delete(id);
            destroyMutationObserver(id);
            try { retained?.callback.dispose(); } catch { /* preserve the construction error */ }
            try { retained?.observer.dispose(); } catch { /* preserve the construction error */ }
          }
          try { observerHandle?.dispose(); } catch { /* preserve the construction error */ }
          try { callbackHandle?.dispose(); } catch { /* preserve the construction error */ }
          return { error: ctx.newError(error instanceof Error ? error.message : String(error)) };
        }
      });
      setProp(global, '__auroraCreateMutationObserver', hostCreate);

      const hostObserve = ctx.newFunction('__auroraObserveMutations', (...args) => {
        const id = Number(ctx.getNumber(args[0]));
        const target = this.nodeFromWrapper(args[1]);
        if (!target) return ctx.false;
        let options: any;
        try { options = JSON.parse(ctx.getString(args[2])); } catch { return ctx.false; }
        return observeMutations(id, target, options) ? ctx.true : ctx.false;
      });
      setProp(global, '__auroraObserveMutations', hostObserve);

      const hostDisconnect = ctx.newFunction('__auroraDisconnectMutations', (...args) => {
        disconnectMutationObserver(Number(ctx.getNumber(args[0])));
        return ctx.undefined;
      });
      setProp(global, '__auroraDisconnectMutations', hostDisconnect);

      const hostTakeRecords = ctx.newFunction('__auroraTakeMutationRecords', (...args) => {
        const id = Number(ctx.getNumber(args[0]));
        return this.mutationRecordsToJs(takeMutationRecords(id));
      });
      setProp(global, '__auroraTakeMutationRecords', hostTakeRecords);

      this.evalScript(`(() => {
        const createObserver = globalThis.__auroraCreateMutationObserver;
        const observeChanges = globalThis.__auroraObserveMutations;
        const disconnectChanges = globalThis.__auroraDisconnectMutations;
        const takeChanges = globalThis.__auroraTakeMutationRecords;
        class MutationRecord {
          constructor() { throw new TypeError('Illegal constructor'); }
        }
        class MutationObserver {
          constructor(callback) {
            if (typeof callback !== 'function') throw new TypeError('MutationObserver callback must be a function');
            Object.defineProperty(this, '_auroraId', { value: createObserver(this, callback) });
          }
          observe(target, options = {}) {
            if (!target || typeof target.nodeType !== 'number') throw new TypeError('MutationObserver.observe target must be a Node');
            const hasFilter = options.attributeFilter !== undefined;
            const attributeOldValue = Boolean(options.attributeOldValue);
            const characterDataOldValue = Boolean(options.characterDataOldValue);
            const attributes = options.attributes === undefined ? attributeOldValue || hasFilter : Boolean(options.attributes);
            const childList = Boolean(options.childList);
            const characterData = options.characterData === undefined ? characterDataOldValue : Boolean(options.characterData);
            if (!childList && !attributes && !characterData) throw new TypeError('At least one MutationObserver option must be true');
            if ((attributeOldValue || hasFilter) && !attributes) throw new TypeError('attributeOldValue and attributeFilter require attributes');
            if (characterDataOldValue && !characterData) throw new TypeError('characterDataOldValue requires characterData');
            const normalized = {
              childList, attributes, characterData, subtree: Boolean(options.subtree),
              attributeOldValue, characterDataOldValue,
              attributeFilter: hasFilter ? Array.from(options.attributeFilter, name => String(name).toLowerCase()) : undefined
            };
            if (!observeChanges(this._auroraId, target, JSON.stringify(normalized))) {
              throw new TypeError('MutationObserver.observe target must be a Node');
            }
          }
          disconnect() { disconnectChanges(this._auroraId); }
          takeRecords() { return takeChanges(this._auroraId); }
        }
        globalThis.MutationRecord = MutationRecord;
        globalThis.MutationObserver = MutationObserver;
        globalThis.__auroraMakeMutationRecord = record => Object.assign(Object.create(MutationRecord.prototype), record);
      })()`, '<aurora-mutation-observer>');
      this.mutationRecordFactory = ctx.getProp(global, '__auroraMakeMutationRecord');
      this.evalScript(`delete globalThis.__auroraCreateMutationObserver;
        delete globalThis.__auroraObserveMutations;
        delete globalThis.__auroraDisconnectMutations;
        delete globalThis.__auroraTakeMutationRecords;
        delete globalThis.__auroraMakeMutationRecord;`, '<aurora-mutation-observer-cleanup>');
    });
    step('timers', () => {
    // Timers
    setProp(global, 'setTimeout', ctx.newFunction('setTimeout', (...args) => {
      const fn = args[0];
      const ms = args[1] && ctx.typeof(args[1]) === 'number' ? ctx.getNumber(args[1]) : 0;
      if (this.timerEngineIds.size >= MAX_JS_CALLBACK_TIMERS) {
        return { error: ctx.newError(`JavaScript callback timer limit exceeded (${MAX_JS_CALLBACK_TIMERS} active timers per runtime)`) };
      }
      const id = this.timerSeq++;
      this.timerEngineIds.set(id, { engineId: -1, kind: 'timeout' });
      let stored: QuickJSHandle | null = null;
      let extraArgs: QuickJSHandle[] = [];
      let idHandle: QuickJSHandle | null = null;
      try {
        idHandle = ctx.newNumber(id);
        stored = fn.dup();
        this.timerHandles.set(id, stored);
        stored = null;
        extraArgs = this.duplicateHandles(args.slice(2));
        this.timerArgs.set(id, extraArgs);
        extraArgs = [];
        const engineId = this.engine.scheduleTimeout(() => this.invokeTimerCallback(id, true, [], true), Math.max(0, ms));
        const timer = this.timerEngineIds.get(id);
        if (timer) timer.engineId = engineId;
        else this.engine.clearTimer(engineId); // A synchronous scheduler may have fired it during setup.
        if (!idHandle) throw new Error('QuickJS timer ID handle was not created');
        return idHandle;
      } catch (err) {
        idHandle?.dispose();
        stored?.dispose();
        for (const handle of extraArgs) handle.dispose();
        try { this.releaseTimer(id, true); } catch { /* retain the original setup error */ }
        return this.quickJsHostError(ctx, err);
      }
    }));
    setProp(global, 'setInterval', ctx.newFunction('setInterval', (...args) => {
      const fn = args[0];
      const ms = args[1] && ctx.typeof(args[1]) === 'number' ? ctx.getNumber(args[1]) : 0;
      if (this.timerEngineIds.size >= MAX_JS_CALLBACK_TIMERS) {
        return { error: ctx.newError(`JavaScript callback timer limit exceeded (${MAX_JS_CALLBACK_TIMERS} active timers per runtime)`) };
      }
      const id = this.timerSeq++;
      this.timerEngineIds.set(id, { engineId: -1, kind: 'interval' });
      let stored: QuickJSHandle | null = null;
      let extraArgs: QuickJSHandle[] = [];
      let idHandle: QuickJSHandle | null = null;
      try {
        idHandle = ctx.newNumber(id);
        stored = fn.dup();
        this.timerHandles.set(id, stored);
        stored = null;
        extraArgs = this.duplicateHandles(args.slice(2));
        this.timerArgs.set(id, extraArgs);
        extraArgs = [];
        const engineId = this.engine.scheduleInterval(() => this.invokeTimerCallback(id, false, [], true), Math.max(10, ms));
        const timer = this.timerEngineIds.get(id);
        if (timer) timer.engineId = engineId;
        else this.engine.clearTimer(engineId);
        if (!idHandle) throw new Error('QuickJS timer ID handle was not created');
        return idHandle;
      } catch (err) {
        idHandle?.dispose();
        stored?.dispose();
        for (const handle of extraArgs) handle.dispose();
        try { this.releaseTimer(id, true); } catch { /* retain the original setup error */ }
        return this.quickJsHostError(ctx, err);
      }
    }));
    setProp(global, 'clearTimeout', ctx.newFunction('clearTimeout', (...args) => {
      const id = ctx.getNumber(args[0]);
      const timerId = Number(id);
      const timer = this.timerEngineIds.get(timerId);
      if (timer && timer.kind === 'raf') return ctx.undefined;
      this.releaseTimer(timerId, true);
      return ctx.undefined;
    }));
    setProp(global, 'clearInterval', ctx.newFunction('clearInterval', (...args) => {
      const id = ctx.getNumber(args[0]);
      const timerId = Number(id);
      const timer = this.timerEngineIds.get(timerId);
      if (timer?.kind === 'raf') return ctx.undefined;
      this.releaseTimer(timerId, true);
      return ctx.undefined;
    }));
    this.installQueueMicrotask(ctx);
    setProp(global, 'requestAnimationFrame', ctx.newFunction('requestAnimationFrame', (...args) => {
      const fn = args[0];
      if (this.timerEngineIds.size >= MAX_JS_CALLBACK_TIMERS) {
        return { error: ctx.newError(`JavaScript callback timer limit exceeded (${MAX_JS_CALLBACK_TIMERS} active timers per runtime)`) };
      }
      const id = this.timerSeq++;
      this.timerEngineIds.set(id, { engineId: -1, kind: 'raf' });
      let stored: QuickJSHandle | null = null;
      let idHandle: QuickJSHandle | null = null;
      try {
        idHandle = ctx.newNumber(id);
        stored = fn.dup();
        this.timerHandles.set(id, stored);
        stored = null;
        this.timerArgs.set(id, []);
        const engineId = this.engine.scheduleRaf((timestamp: number) => {
          try {
            const timestampHandle = ctx.newNumber(timestamp);
            try { this.invokeTimerCallback(id, true, [timestampHandle]); }
            finally { timestampHandle.dispose(); }
          } catch (err) {
            this.releaseTimer(id);
            this.onError(err, 'requestAnimationFrame');
          }
        });
        const timer = this.timerEngineIds.get(id);
        if (timer) timer.engineId = engineId;
        else this.engine.cancelRaf(engineId);
        if (!idHandle) throw new Error('QuickJS animation frame ID handle was not created');
        return idHandle;
      } catch (err) {
        idHandle?.dispose();
        stored?.dispose();
        try { this.releaseTimer(id, true); } catch { /* retain the original setup error */ }
        return this.quickJsHostError(ctx, err);
      }
    }));
    setProp(global, 'cancelAnimationFrame', ctx.newFunction('cancelAnimationFrame', (...args) => {
      const id = Number(ctx.getNumber(args[0]));
      const timer = this.timerEngineIds.get(id);
      if (timer?.kind === 'raf') this.releaseTimer(id, true);
      return ctx.undefined;
    }));
    setProp(global, 'getComputedStyle', ctx.newFunction('getComputedStyle', (...args) => {
      const el = this.nodeFromWrapper(args[0]);
      if (!el) return ctx.newObject();
      return this.wrapComputedStyle(el);
    }));
    setProp(global, 'matchMedia', ctx.newFunction('matchMedia', (...args) => {
      const query = ctx.getString(args[0]);
      const mq = ctx.newObject();
      let record: MediaQueryListRecord | null = null;
      const ensureRecord = (target: QuickJSHandle) => {
        if (!record) {
          record = {
            query,
            lastMatches: this.engine.evaluateMediaQuery(query),
            object: target.dup(),
            listeners: [],
            onchange: null,
          };
          this.mediaQueryLists.add(record);
        }
        return record;
      };
      const releaseRecordIfUnused = () => {
        if (!record || record.listeners.length || record.onchange) return;
        this.mediaQueryLists.delete(record);
        record.object.dispose();
        record = null;
      };
      const listenerOptions = (options: QuickJSHandle | undefined) => {
        let capture = false, once = false;
        if (options && ctx.typeof(options) === 'object') {
          const captureHandle = ctx.getProp(options, 'capture');
          const onceHandle = ctx.getProp(options, 'once');
          capture = this.toBoolean(captureHandle);
          once = this.toBoolean(onceHandle);
          captureHandle.dispose(); onceHandle.dispose();
        } else if (options && ctx.typeof(options) === 'boolean') {
          capture = this.dumpBool(options);
        }
        return { capture, once };
      };
      const acceptsListener = (listener: QuickJSHandle | undefined) => {
        if (!listener) return false;
        const type = ctx.typeof(listener);
        if (type === 'function') return true;
        if (type !== 'object') return false;
        const method = ctx.getProp(listener, 'handleEvent');
        const valid = ctx.typeof(method) === 'function';
        method.dispose();
        return valid;
      };
      const runtime = this;
      const addListener = (target: QuickJSHandle, listener: QuickJSHandle | undefined, options: QuickJSHandle | undefined, type: string, legacy = false): QuickJSHandle | null => {
        if (!acceptsListener(listener)) return null;
        const { capture, once } = legacy ? { capture: false, once: false } : listenerOptions(options);
        if (record?.listeners.some(entry => entry.type === type && entry.capture === capture && this.sameListener(entry.handle, listener!))) return null;
        if (this.activeEventListenerCount >= MAX_JS_EVENT_LISTENERS) {
          return ctx.newError(`JavaScript event listener limit exceeded (${MAX_JS_EVENT_LISTENERS} active listeners per runtime)`);
        }
        const stored = listener!.dup();
        let entry: { handle: QuickJSHandle; type: string; capture: boolean; once: boolean } | null = null;
        try {
          const active = ensureRecord(target);
          entry = { handle: stored, type, capture, once };
          active.listeners.push(entry);
          runtime.activeListenerCount++;
          return null;
        } catch (err) {
          if (entry && record) {
            const index = record.listeners.indexOf(entry);
            if (index >= 0) record.listeners.splice(index, 1);
          }
          stored.dispose();
          releaseRecordIfUnused();
          throw err;
        }
      };
      const removeListener = (listener: QuickJSHandle | undefined, options: QuickJSHandle | undefined, type: string, legacy = false) => {
        if (!listener || !record) return;
        const capture = legacy ? false : listenerOptions(options).capture;
        const index = record.listeners.findIndex(entry => entry.type === type && entry.capture === capture && this.sameListener(entry.handle, listener));
        if (index >= 0) {
          const removed = record.listeners.splice(index, 1)[0];
          runtime.activeListenerCount--;
          try { removed.handle.dispose(); } catch { /* the registration is removed regardless */ }
        }
        releaseRecordIfUnused();
      };
      ctx.defineProp(mq, 'matches', {
        get: () => this.engine.evaluateMediaQuery(query) ? ctx.true : ctx.false,
        set: undefined, enumerable: true, configurable: true,
      });
      ctx.defineProp(mq, 'media', {
        get: () => ctx.newString(query),
        set: undefined, enumerable: true, configurable: true,
      });
      ctx.defineProp(mq, 'onchange', {
        get: () => record?.onchange?.dup() ?? ctx.null,
        set: function(this: QuickJSHandle, handler) {
          const isFunction = !!handler && ctx.typeof(handler) === 'function';
          if (isFunction && !record?.onchange && runtime.activeEventListenerCount >= MAX_JS_EVENT_LISTENERS) {
            throw ctx.newError(`JavaScript event listener limit exceeded (${MAX_JS_EVENT_LISTENERS} active listeners per runtime)`);
          }
          if (isFunction) {
            const replacement = handler!.dup();
            try {
              const active = ensureRecord(this);
              const previous = active.onchange;
              active.onchange = replacement;
              if (!previous) runtime.activeListenerCount++;
              previous?.dispose();
            } catch (err) {
              replacement.dispose();
              throw err;
            }
          } else if (record?.onchange) {
            const previous = record.onchange;
            record.onchange = null;
            runtime.activeListenerCount--;
            try { previous.dispose(); } catch { /* the registration is removed regardless */ }
          }
          releaseRecordIfUnused();
          return undefined;
        }, enumerable: true, configurable: true,
      });
      const addEventListener = ctx.newFunction('addEventListener', function(this: QuickJSHandle, ...listenerArgs) {
        const type = listenerArgs[0] ? ctx.getString(listenerArgs[0]) : '';
        const error = addListener(this, listenerArgs[1], listenerArgs[2], type);
        if (error) return { error };
        return ctx.undefined;
      });
      const removeEventListener = ctx.newFunction('removeEventListener', function(this: QuickJSHandle, ...listenerArgs) {
        const type = listenerArgs[0] ? ctx.getString(listenerArgs[0]) : '';
        removeListener(listenerArgs[1], listenerArgs[2], type);
        return ctx.undefined;
      });
      const addLegacyListener = ctx.newFunction('addListener', function(this: QuickJSHandle, ...listenerArgs) {
        const error = addListener(this, listenerArgs[0], undefined, 'change', true);
        if (error) return { error };
        return ctx.undefined;
      });
      const removeLegacyListener = ctx.newFunction('removeListener', function(this: QuickJSHandle, ...listenerArgs) {
        removeListener(listenerArgs[0], undefined, 'change', true);
        return ctx.undefined;
      });
      const dispatchEvent = ctx.newFunction('dispatchEvent', function(this: QuickJSHandle, ...eventArgs) {
        const event = eventArgs[0];
        if (!event || ctx.typeof(event) !== 'object') return { error: ctx.newError('expected Event object') };
        const typeHandle = ctx.getProp(event, 'type');
        const type = ctx.typeof(typeHandle) === 'string' ? ctx.getString(typeHandle) : '';
        typeHandle.dispose();
        const dispatching = ctx.getProp(event, '__auroraDispatching');
        const alreadyDispatching = runtime.dumpBool(dispatching);
        dispatching.dispose();
        if (alreadyDispatching) return { error: ctx.newError('Event is already being dispatched') };

        runtime.setPropD(event, 'target', this.dup());
        runtime.setPropD(event, 'currentTarget', this.dup());
        runtime.setPropD(event, 'eventPhase', ctx.newNumber(2));
        ctx.setProp(event, '__auroraDispatching', ctx.true);
        ctx.setProp(event, '__auroraStopped', ctx.false);
        ctx.setProp(event, '__auroraImmediateStopped', ctx.false);
        const activeRecord = record;
        try {
          if (activeRecord) {
            for (const listener of [...activeRecord.listeners]) {
              if (listener.type !== type || !activeRecord.listeners.includes(listener)) continue;
              const immediateHandle = ctx.getProp(event, '__auroraImmediateStopped');
              const immediateStopped = runtime.dumpBool(immediateHandle);
              immediateHandle.dispose();
              if (immediateStopped) break;
              if (listener.once) {
                let callback: QuickJSHandle;
                try { callback = listener.handle.dup(); }
                catch (error) {
                  const index = activeRecord.listeners.indexOf(listener);
                  if (index >= 0) {
                    const removed = activeRecord.listeners.splice(index, 1)[0];
                    runtime.activeListenerCount--;
                    try { removed.handle.dispose(); } catch { /* once registration is removed */ }
                  }
                  runtime.onError(error, 'media-query-once');
                  continue;
                }
                const index = activeRecord.listeners.indexOf(listener);
                if (index >= 0) {
                  const removed = activeRecord.listeners.splice(index, 1)[0];
                  runtime.activeListenerCount--;
                  try { removed.handle.dispose(); } catch { /* once registration is removed */ }
                }
                try { runtime.invokeMediaQueryListener(callback, event, this); }
                finally { callback.dispose(); }
              } else {
                runtime.invokeMediaQueryListener(listener.handle, event, this);
              }
            }
            const immediateHandle = ctx.getProp(event, '__auroraImmediateStopped');
            const immediateStopped = runtime.dumpBool(immediateHandle);
            immediateHandle.dispose();
            if (type === 'change' && !immediateStopped && activeRecord.onchange) {
              runtime.invokeMediaQueryListener(activeRecord.onchange, event, this);
            }
          }
          const defaultPrevented = ctx.getProp(event, 'defaultPrevented');
          const canceled = runtime.dumpBool(defaultPrevented);
          defaultPrevented.dispose();
          return canceled ? ctx.false.dup() : ctx.true.dup();
        } finally {
          ctx.setProp(event, 'currentTarget', ctx.null);
          runtime.setPropD(event, 'eventPhase', ctx.newNumber(0));
          ctx.setProp(event, '__auroraDispatching', ctx.false);
        }
      });
      for (const [name, handle] of [
        ['addEventListener', addEventListener], ['removeEventListener', removeEventListener],
        ['addListener', addLegacyListener], ['removeListener', removeLegacyListener],
        ['dispatchEvent', dispatchEvent],
      ] as const) {
        ctx.setProp(mq, name, handle);
        handle.dispose();
      }
      return mq;
    }));

    });
    step('dimensiones-de-viewport-y-scro', () => {
    // dimensiones de viewport y scroll
    const viewportGetter = (name: string, get: () => number) => {
      ctx.defineProp(global, name, {
        get: () => ctx.newNumber(get()),
        set: undefined, enumerable: true, configurable: true,
      });
    };
    viewportGetter('innerWidth', () => this.engine.viewport.width);
    viewportGetter('innerHeight', () => this.engine.viewport.height);
    viewportGetter('outerWidth', () => this.engine.viewport.width);
    viewportGetter('outerHeight', () => this.engine.viewport.height);
    viewportGetter('scrollX', () => this.engine.rootScroll.x);
    viewportGetter('pageXOffset', () => this.engine.rootScroll.x);
    viewportGetter('scrollY', () => this.engine.rootScroll.y);
    viewportGetter('pageYOffset', () => this.engine.rootScroll.y);
    viewportGetter('devicePixelRatio', () => this.engine.dpr ?? 1);

    const rootScrollRequest = (args: QuickJSHandle[], relative: boolean) => {
      const current = this.engine.rootScroll;
      let left = relative ? 0 : current.x, top = relative ? 0 : current.y, behavior = 'auto';
      const first = args[0];
      if (first && ctx.typeof(first) === 'object') {
        const topH = ctx.getProp(first, 'top'), leftH = ctx.getProp(first, 'left');
        const behaviorH = ctx.getProp(first, 'behavior');
        if (ctx.typeof(topH) === 'number') top = ctx.getNumber(topH);
        if (ctx.typeof(leftH) === 'number') left = ctx.getNumber(leftH);
        if (ctx.typeof(behaviorH) === 'string') behavior = ctx.getString(behaviorH);
        topH.dispose(); leftH.dispose(); behaviorH.dispose();
      } else {
        if (first && ctx.typeof(first) === 'number') left = ctx.getNumber(first);
        if (args[1] && ctx.typeof(args[1]) === 'number') top = ctx.getNumber(args[1]);
      }
      if (relative) { left += current.x; top += current.y; }
      return { left, top, behavior: /^(auto|smooth|instant)$/.test(behavior) ? behavior as 'auto' | 'smooth' | 'instant' : 'auto' };
    };
    setProp(global, 'scrollTo', ctx.newFunction('scrollTo', (...args) => {
      const request = rootScrollRequest(args, false);
      this.engine.setRootScroll(request.left, request.top, { behavior: request.behavior });
      return ctx.undefined;
    }));
    const scrollDup = ctx.getProp(global, 'scrollTo');
    ctx.setProp(global, 'scroll', scrollDup);
    scrollDup.dispose();
    setProp(global, 'scrollBy', ctx.newFunction('scrollBy', (...args) => {
      const request = rootScrollRequest(args, true);
      this.engine.setRootScroll(request.left, request.top, { behavior: request.behavior });
      return ctx.undefined;
    }));

    });
    step('performance', () => {
    // performance
    const perf = ctx.newObject();
    setProp(perf, 'now', ctx.newFunction('now', () => ctx.newNumber(performance.now())));
    setProp(global, 'performance', perf);

    });
    step('localstorage-stub-memoria', () => {
    // Each Storage object points at its own in-memory area for this origin.
    const createStorage = (store: any) => {
      const storage = ctx.newObject();
      ctx.defineProp(storage, 'length', {
        get: () => ctx.newNumber(store.length),
        set: undefined, enumerable: true, configurable: true,
      });
      setProp(storage, 'key', ctx.newFunction('key', (...args) => {
        const key = store.key(args[0] ? ctx.getNumber(args[0]) : 0);
        return key === null ? ctx.null : ctx.newString(key);
      }));
      setProp(storage, 'getItem', ctx.newFunction('getItem', (...args) => {
        const v = store.getItem(args[0] ? ctx.getString(args[0]) : 'undefined');
        return v === null ? ctx.null : ctx.newString(v);
      }));
      setProp(storage, 'setItem', ctx.newFunction('setItem', (...args) => {
        store.setItem(args[0] ? ctx.getString(args[0]) : 'undefined', args[1] ? ctx.getString(args[1]) : 'undefined');
        return ctx.undefined;
      }));
      setProp(storage, 'removeItem', ctx.newFunction('removeItem', (...args) => {
        store.removeItem(args[0] ? ctx.getString(args[0]) : 'undefined');
        return ctx.undefined;
      }));
      setProp(storage, 'clear', ctx.newFunction('clear', () => {
        store.clear();
        return ctx.undefined;
      }));
      return storage;
    };
    setProp(global, 'localStorage', createStorage(this.engine.localStorageArea));
    setProp(global, 'sessionStorage', createStorage(this.engine.sessionStorageArea));

    });
    step('eventos-clases-event-mouseeven', () => {
    // Las clases deben vivir en QuickJS: las funciones host de QuickJS no son
    // constructibles con `new` y tampoco producen instancias de Event.
    this.evalScript(`(() => {
      class Event {
        constructor(type, init = {}) {
          this.type = String(type);
          this.bubbles = Boolean(init.bubbles);
          this.cancelable = Boolean(init.cancelable);
          this.composed = Boolean(init.composed);
          this.defaultPrevented = false;
          this.target = null;
          this.currentTarget = null;
          this.eventPhase = 0;
          this.isTrusted = false;
          this.timeStamp = performance.now();
          this.__auroraStopped = false;
          this.__auroraImmediateStopped = false;
        }
        get srcElement() { return this.target; }
        preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
        stopPropagation() { this.__auroraStopped = true; }
        stopImmediatePropagation() { this.__auroraStopped = true; this.__auroraImmediateStopped = true; }
        initEvent(type, bubbles = false, cancelable = false) {
          if (this.__auroraDispatching) return;
          this.type = String(type); this.bubbles = Boolean(bubbles); this.cancelable = Boolean(cancelable);
          this.defaultPrevented = false;
        }
        composedPath() {
          const path = []; let node = this.target;
          while (node) { path.push(node); node = node.parentNode; }
          return path;
        }
      }
      class UIEvent extends Event { constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? 0; this.view = init.view ?? null; } }
      class MouseEvent extends UIEvent {
        constructor(type, init = {}) {
          super(type, init);
          for (const key of ['clientX','clientY','pageX','pageY','screenX','screenY','button','buttons','movementX','movementY']) this[key] = Number(init[key] ?? 0);
          for (const key of ['altKey','ctrlKey','shiftKey','metaKey']) this[key] = Boolean(init[key]);
          this.relatedTarget = init.relatedTarget ?? null;
        }
      }
      class PointerEvent extends MouseEvent { constructor(type, init = {}) { super(type, init); this.pointerId = Number(init.pointerId ?? 0); this.pointerType = init.pointerType ?? ''; this.isPrimary = Boolean(init.isPrimary); } }
      class KeyboardEvent extends UIEvent {
        constructor(type, init = {}) {
          super(type, init); this.key = init.key ?? ''; this.code = init.code ?? '';
          this.location = Number(init.location ?? 0); this.repeat = Boolean(init.repeat);
          for (const key of ['altKey','ctrlKey','shiftKey','metaKey']) this[key] = Boolean(init[key]);
          this.keyCode = Number(init.keyCode ?? 0); this.which = Number(init.which ?? this.keyCode);
        }
      }
      class WheelEvent extends MouseEvent { constructor(type, init = {}) { super(type, init); this.deltaX = Number(init.deltaX ?? 0); this.deltaY = Number(init.deltaY ?? 0); this.deltaZ = Number(init.deltaZ ?? 0); this.deltaMode = Number(init.deltaMode ?? 0); } }
      class CustomEvent extends Event {
        constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? null; }
        initCustomEvent(type, bubbles = false, cancelable = false, detail = null) {
          this.initEvent(type, bubbles, cancelable); this.detail = detail;
        }
      }
      class PopStateEvent extends Event {
        constructor(type, init = {}) {
          super(type, init);
          const state = init.state === undefined ? null : init.state;
          if (state !== null && typeof state !== 'string' && typeof state !== 'boolean'
              && (typeof state !== 'number' || !Number.isFinite(state))) {
            throw new TypeError('Aurora PopStateEvent state supports only null, strings, booleans and finite numbers');
          }
          Object.defineProperty(this, 'state', { value: state, enumerable: true, configurable: false, writable: false });
          this.key = ''; this.code = ''; this.repeat = false;
          for (const key of ['altKey','ctrlKey','shiftKey','metaKey']) this[key] = false;
          for (const key of ['clientX','clientY','pageX','pageY','button','buttons','deltaX','deltaY','deltaMode']) this[key] = 0;
          this.data = null; this.inputType = ''; this.detail = 0; this.relatedTarget = null;
        }
      }
      class HashChangeEvent extends Event {
        constructor(type, init = {}) {
          super(type, init);
          Object.defineProperty(this, 'oldURL', { value: String(init.oldURL ?? ''), enumerable: true, configurable: false, writable: false });
          Object.defineProperty(this, 'newURL', { value: String(init.newURL ?? ''), enumerable: true, configurable: false, writable: false });
          this.key = ''; this.code = ''; this.repeat = false;
          for (const key of ['altKey','ctrlKey','shiftKey','metaKey']) this[key] = false;
          for (const key of ['clientX','clientY','pageX','pageY','button','buttons','deltaX','deltaY','deltaMode']) this[key] = 0;
          this.data = null; this.inputType = ''; this.detail = 0; this.relatedTarget = null;
        }
      }
      class InputEvent extends UIEvent { constructor(type, init = {}) { super(type, init); this.data = init.data ?? null; this.inputType = init.inputType ?? ''; this.isComposing = Boolean(init.isComposing); } }
      class FocusEvent extends UIEvent { constructor(type, init = {}) { super(type, init); this.relatedTarget = init.relatedTarget ?? null; } }
      class SubmitEvent extends Event { constructor(type, init = {}) { super(type, init); this.submitter = init.submitter ?? null; } }
      class ResizeEvent extends Event {}
      class MediaQueryListEvent extends Event {
        constructor(type, init = {}) {
          super(type, init);
          this.media = String(init.media ?? ''); this.matches = Boolean(init.matches);
          this.key = String(init.key ?? ''); this.code = String(init.code ?? '');
          this.repeat = Boolean(init.repeat);
          for (const key of ['altKey','ctrlKey','shiftKey','metaKey']) this[key] = Boolean(init[key]);
          for (const key of ['clientX','clientY','pageX','pageY','button','buttons','deltaX','deltaY','deltaMode']) {
            this[key] = Number(init[key] ?? 0);
          }
          this.data = init.data ?? null; this.inputType = init.inputType ?? '';
          this.detail = Number(init.detail ?? 0); this.relatedTarget = init.relatedTarget ?? null;
        }
      }
      Object.assign(globalThis, { Event, UIEvent, MouseEvent, PointerEvent, KeyboardEvent, WheelEvent, CustomEvent, PopStateEvent, HashChangeEvent, InputEvent, FocusEvent, SubmitEvent, ResizeEvent, MediaQueryListEvent });
      globalThis.__auroraCreateMediaQueryEvent = (type, init) => new MediaQueryListEvent(type, init);
      globalThis.__auroraCreateLegacyEvent = function(kind) {
        const name = String(kind).toLowerCase();
        const event = name.includes('mouse') ? new MouseEvent('')
          : name.includes('keyboard') ? new KeyboardEvent('')
          : name.includes('custom') ? new CustomEvent('')
          : name.includes('ui') ? new UIEvent('') : new Event('');
        event.initEvent('', false, false);
        if (event instanceof MouseEvent) event.initMouseEvent = function(type, bubbles, cancelable, view, detail, screenX, screenY, clientX, clientY, ctrlKey, altKey, shiftKey, metaKey, button, relatedTarget) {
          this.initEvent(type, bubbles, cancelable); this.view = view ?? null; this.detail = detail ?? 0;
          Object.assign(this, { screenX: screenX ?? 0, screenY: screenY ?? 0, clientX: clientX ?? 0, clientY: clientY ?? 0,
            ctrlKey: Boolean(ctrlKey), altKey: Boolean(altKey), shiftKey: Boolean(shiftKey), metaKey: Boolean(metaKey), button: button ?? 0, relatedTarget: relatedTarget ?? null });
        };
        return event;
      };
    })()`, '<aurora-event-api>');
    this.legacyEventFactory = ctx.getProp(global, '__auroraCreateLegacyEvent');
    this.mediaQueryEventFactory = ctx.getProp(global, '__auroraCreateMediaQueryEvent');
    this.evalScript('delete globalThis.__auroraCreateLegacyEvent', '<aurora-event-api-cleanup>');
    this.evalScript('delete globalThis.__auroraCreateMediaQueryEvent', '<aurora-event-api-cleanup>');
    // Eventos sintéticos creados desde el documento (createEvent).
    step('createEvent', () => {
      const factory = ctx.newFunction('createEvent', (...args) => {
        const kind = args[0] ? ctx.getString(args[0]) : 'Event';
        if (!this.legacyEventFactory) return ctx.newObject();
        const kindHandle = ctx.newString(kind);
        const created = ctx.callFunction(this.legacyEventFactory, ctx.undefined, [kindHandle]);
        kindHandle.dispose();
        return ctx.unwrapResult(created);
      });
      const documentWrapper = this.wrapNode(this.engine.document);
      setProp(documentWrapper, 'createEvent', factory);
      documentWrapper.dispose();
    });

    });
    step('formdata', () => {
      // FormData y URLSearchParams se definen como clases del propio guest:
      // así `new FormData()` y `instanceof` funcionan igual que en el navegador.
      const hostEntries = ctx.newFunction('__hostFormDataEntries', (...args) => {
        const form = this.nodeFromWrapper(args[0]);
        const pairs = collectFormDataEntries(form, {
          maxEntries: MAX_FORM_DATA_ENTRIES,
          maxBytes: MAX_FORM_DATA_BYTES,
          maxVisitedNodes: MAX_DOM_TRAVERSAL_NODES,
        });
        return ctx.newString(JSON.stringify(pairs));
      });
      setProp(global, '__hostFormDataEntries', hostEntries);
      const hostUrlData = ctx.newFunction('__auroraURLData', (...args) => {
        try {
          const href = ctx.getString(args[0]);
          const base = args[1] && ctx.typeof(args[1]) === 'string' ? ctx.getString(args[1]) : undefined;
          const url = base ? new URL(href, base) : new URL(href);
          return ctx.newString(JSON.stringify({
            href: url.href, protocol: url.protocol, username: url.username, password: url.password,
            host: url.host, hostname: url.hostname, port: url.port, pathname: url.pathname,
            search: url.search, hash: url.hash, origin: url.origin,
          }));
        } catch (error: any) {
          return ctx.newString(JSON.stringify({ error: error?.message || 'URL inválida' }));
        }
      });
      setProp(global, '__auroraURLData', hostUrlData);

      const guestSource = String.raw`
(function () {
  const hostEntries = globalThis.__hostFormDataEntries;
  if (typeof hostEntries !== 'function') return;
  const MAX_FORM_DATA_ENTRIES = ${MAX_FORM_DATA_ENTRIES};
  const MAX_FORM_DATA_BYTES = ${MAX_FORM_DATA_BYTES};
  function utf8Bytes(value) {
    let bytes = 0;
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code <= 0x7f) bytes++;
      else if (code <= 0x7ff) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i++; }
        else bytes += 3;
      } else bytes += 3;
      if (bytes > MAX_FORM_DATA_BYTES) return bytes;
    }
    return bytes;
  }

  function entryBytes(entry) { return utf8Bytes(entry[0]) + utf8Bytes(entry[1]); }
  function entriesBytes(entries) {
    if (entries.length > MAX_FORM_DATA_ENTRIES) throw new TypeError('FormData exceeds the 4096-entry limit');
    let bytes = 0;
    for (const entry of entries) {
      bytes += entryBytes(entry);
      if (bytes > MAX_FORM_DATA_BYTES) throw new TypeError('FormData exceeds the 4194304-byte limit');
    }
    return bytes;
  }
  class FormData {
    constructor(form) {
      this._entries = [];
      this._bytes = 0;
      if (form) {
        const raw = hostEntries(form);
        if (raw) this._entries = JSON.parse(raw);
      }
      this._bytes = entriesBytes(this._entries);
    }
    append(name, value) {
      if (this._entries.length >= MAX_FORM_DATA_ENTRIES) throw new TypeError('FormData exceeds the 4096-entry limit');
      const entry = [String(name), String(value)];
      const bytes = entryBytes(entry);
      if (this._bytes + bytes > MAX_FORM_DATA_BYTES) throw new TypeError('FormData exceeds the 4194304-byte limit');
      this._entries.push(entry);
      this._bytes += bytes;
    }
    set(name, value) {
      const key = String(name);
      const at = this._entries.findIndex((e) => e[0] === key);
      const entry = [key, String(value)];
      const replacement = this._entries.filter((e) => e[0] !== key);
      if (at === -1) {
        if (replacement.length >= MAX_FORM_DATA_ENTRIES) throw new TypeError('FormData exceeds the 4096-entry limit');
        replacement.push(entry);
      } else replacement.splice(at, 0, entry);
      const bytes = entriesBytes(replacement);
      this._entries = replacement;
      this._bytes = bytes;
    }
    get(name) {
      const key = String(name);
      const found = this._entries.find((e) => e[0] === key);
      return found ? found[1] : null;
    }
    getAll(name) {
      const key = String(name);
      return this._entries.filter((e) => e[0] === key).map((e) => e[1]);
    }
    has(name) { return this._entries.some((e) => e[0] === String(name)); }
    delete(name) {
      const key = String(name);
      const replacement = this._entries.filter((e) => e[0] !== key);
      this._bytes = entriesBytes(replacement);
      this._entries = replacement;
    }
    entries() { return this._entries[Symbol.iterator](); }
    keys() { return this._entries.map((e) => e[0])[Symbol.iterator](); }
    values() { return this._entries.map((e) => e[1])[Symbol.iterator](); }
    forEach(cb, thisArg) {
      for (const [k, v] of this._entries) cb.call(thisArg, v, k, this);
    }
    [Symbol.iterator]() { return this.entries(); }
  }
  class URLSearchParams {
    constructor(init) {
      this._entries = [];
      this._onUpdate = null;
      if (typeof init === 'string') {
        const src = init.replace(/^\?/, '');
        if (src) {
          for (const part of src.split('&')) {
            if (!part) continue;
            const at = part.indexOf('=');
            const k = decodeURIComponent((at < 0 ? part : part.slice(0, at)).replace(/\+/g, ' '));
            const v = at < 0 ? '' : decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' '));
            this._entries.push([k, v]);
          }
        }
      } else if (init && typeof init === 'object') {
        const source = init instanceof FormData ? init._entries : (typeof init[Symbol.iterator] === 'function' ? init : Object.entries(init));
        for (const [k, v] of source) this._entries.push([String(k), String(v)]);
      }
    }
    _changed() { if (this._onUpdate) this._onUpdate(); }
    append(name, value) { this._entries.push([String(name), String(value)]); this._changed(); }
    set(name, value) {
      const key = String(name);
      const at = this._entries.findIndex((e) => e[0] === key);
      this._entries = this._entries.filter((e) => e[0] !== key);
      const entry = [key, String(value)];
      if (at === -1) this._entries.push(entry);
      else this._entries.splice(at, 0, entry);
      this._changed();
    }
    get(name) {
      const key = String(name);
      const found = this._entries.find((e) => e[0] === key);
      return found ? found[1] : null;
    }
    getAll(name) {
      const key = String(name);
      return this._entries.filter((e) => e[0] === key).map((e) => e[1]);
    }
    has(name) { return this._entries.some((e) => e[0] === String(name)); }
    delete(name) {
      const key = String(name);
      this._entries = this._entries.filter((e) => e[0] !== key);
      this._changed();
    }
    sort() { this._entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); this._changed(); }
    toString() {
      return this._entries
        .map((e) => encodeURIComponent(e[0]).replace(/%20/g, '+') + '=' + encodeURIComponent(e[1]).replace(/%20/g, '+'))
        .join('&');
    }
    entries() { return this._entries[Symbol.iterator](); }
    keys() { return this._entries.map((e) => e[0])[Symbol.iterator](); }
    values() { return this._entries.map((e) => e[1])[Symbol.iterator](); }
    [Symbol.iterator]() { return this.entries(); }
  }
  class URL {
    constructor(input, base) {
      this._base = base == null ? null : String(base);
      this._set(String(input), this._base);
      this.searchParams = new URLSearchParams(this.search);
      this.searchParams._onUpdate = () => {
        const next = this._href.split('#')[0].split('?')[0] + (this.searchParams.toString() ? '?' + this.searchParams.toString() : '') + this.hash;
        this._set(next, this._base);
      };
    }
    _set(input, base) {
      const raw = __auroraURLData(input, base == null ? '' : String(base));
      const data = JSON.parse(raw);
      if (data.error) throw new TypeError('URL inválida: ' + data.error);
      this._protocol = data.protocol; this._username = data.username; this._password = data.password;
      this._host = data.host; this._hostname = data.hostname; this._port = data.port;
      this._pathname = data.pathname; this._search = data.search; this._hash = data.hash;
      this._origin = data.origin;
      this._href = data.href;
    }
    _change(next) { this._set(next, this._base); }
    get href() { return this._href; }
    set href(value) { this._change(String(value)); }
    get protocol() { return this._protocol; }
    set protocol(value) { this._change(this._href.replace(/^[a-z][a-z0-9+.-]*:/i, String(value).endsWith(':') ? String(value) : String(value) + ':')); }
    get username() { return this._username; }
    set username(value) { this._change(this._href.replace(/^(\w+:\/\/)[^/@]*@/, '$1') ); const auth = String(value) + (this.password ? ':' + this.password : '') + '@'; this._change(this._href.replace(/^(\w+:\/\/)/, '$1' + auth)); }
    get password() { return this._password; }
    set password(value) { const auth = (this.username ? this.username : '') + ':' + String(value) + '@'; this._change(this._href.replace(/^(\w+:\/\/)(?:[^/@]*@)?/, '$1' + auth)); }
    get host() { return this._host; }
    set host(value) { this._change(this._href.replace(/^(\w+:\/\/)[^/?#]*/, '$1' + String(value))); }
    get hostname() { return this._hostname; }
    set hostname(value) { const port = this.port ? ':' + this.port : ''; this.host = String(value) + port; }
    get port() { return this._port; }
    set port(value) { this.host = this.hostname + (String(value) ? ':' + String(value) : ''); }
    get pathname() { return this._pathname; }
    set pathname(value) { const path = String(value).startsWith('/') ? String(value) : '/' + String(value); this._change(this._href.replace(/^(\w+:\/\/[^/?#]*)([^?#]*)/, '$1' + path)); }
    get search() { return this._search; }
    set search(value) { const search = String(value); const clean = search && search !== '?' ? (search.startsWith('?') ? search : '?' + search) : ''; this._change(this._href.split('#')[0].split('?')[0] + clean + this.hash); this.searchParams = new URLSearchParams(this.search); this.searchParams._onUpdate = () => { const next = this._href.split('#')[0].split('?')[0] + (this.searchParams.toString() ? '?' + this.searchParams.toString() : '') + this.hash; this._set(next, this._base); }; }
    get hash() { return this._hash; }
    set hash(value) { const hash = String(value); const clean = hash && hash !== '#' ? (hash.startsWith('#') ? hash : '#' + hash) : ''; this._change(this._href.split('#')[0] + clean); }
    get origin() { return this._origin; }
    toString() { return this._href; }
    toJSON() { return this._href; }
    static canParse(input, base) { try { new URL(input, base); return true; } catch { return false; } }
    static parse(input, base) { try { return new URL(input, base); } catch { return null; } }
  }
  globalThis.FormData = FormData;
  globalThis.URLSearchParams = URLSearchParams;
  globalThis.URL = URL;
})();
`;
      this.evalScript(guestSource, '<aurora-formdata>');
    });

    step('alert-confirm-prompt-consola', () => {
    // alert/confirm/prompt → consola
    setProp(global, 'alert', ctx.newFunction('alert', (...args) => {
      this.consoleSink('log', ['[alert] ' + (args[0] ? ctx.getString(args[0]) : '')]);
      return ctx.undefined;
    }));
    setProp(global, 'confirm', ctx.newFunction('confirm', () => ctx.newNumber(1)));
    setProp(global, 'prompt', ctx.newFunction('prompt', () => ctx.null));
    setProp(global, 'history', (() => {
      const h = ctx.newObject();
      const readHistoryState = (handle?: QuickJSHandle): string | number | boolean | null => {
        if (!handle) return null;
        const type = ctx.typeof(handle);
        if (type === 'string') return ctx.getString(handle);
        if (type === 'number') return ctx.getNumber(handle);
        if (type === 'boolean') return this.dumpBool(handle);
        if (type === 'undefined') return null;
        try { if (ctx.dump(handle) === null) return null; } catch { /* Reject values that cannot be inspected. */ }
        throw new TypeError('Aurora History state currently supports only null, strings, booleans and finite numbers');
      };
      ctx.defineProp(h, 'length', {
        get: () => ctx.newNumber(this.engine.sessionHistory.length),
        set: undefined, enumerable: true, configurable: true,
      });
      ctx.defineProp(h, 'state', {
        get: () => {
          const state = this.engine.sessionHistory.state;
          return state === null ? ctx.null
            : typeof state === 'string' ? ctx.newString(state)
              : typeof state === 'number' ? ctx.newNumber(state)
                : state ? ctx.true : ctx.false;
        },
        set: undefined, enumerable: true, configurable: true,
      });
      setProp(h, 'pushState', ctx.newFunction('pushState', (...args) => {
        const state = readHistoryState(args[0]);
        const title = args[1] ? this.formatValue(args[1]) : '';
        const url = args[2] ? ctx.getString(args[2]) : undefined;
        this.engine.sessionHistory.pushState(state, title, url);
        return ctx.undefined;
      }));
      setProp(h, 'replaceState', ctx.newFunction('replaceState', (...args) => {
        const state = readHistoryState(args[0]);
        const title = args[1] ? this.formatValue(args[1]) : '';
        const url = args[2] ? ctx.getString(args[2]) : undefined;
        this.engine.sessionHistory.replaceState(state, title, url);
        return ctx.undefined;
      }));
      setProp(h, 'go', ctx.newFunction('go', (...args) => {
        const delta = args[0] ? Number(this.formatValue(args[0])) : 0;
        this.engine.sessionHistory.go(delta);
        return ctx.undefined;
      }));
      setProp(h, 'back', ctx.newFunction('back', () => {
        this.engine.sessionHistory.back();
        return ctx.undefined;
      }));
      setProp(h, 'forward', ctx.newFunction('forward', () => {
        this.engine.sessionHistory.forward();
        return ctx.undefined;
      }));
      return h;
    })());

    });
    step('fetch-no-soportado-error-expl-', () => {
    // Puente asíncrono con el fetch del host. El contexto del motor recibe una
    // respuesta de texto y construye sus propios Request/Response/Headers; el
    // navegador host sigue aplicando CORS y las reglas de red.
    setProp(global, '__auroraFetchRaw', ctx.newFunction('__auroraFetchRaw', (urlHandle, initHandle) => {
      const deferred = ctx.newPromise();
      const schedulePump = () => {
        if (this.disposed || this.ctx !== ctx) return;
        deferred.settled.then(() => {
          if (!this.disposed && this.ctx === ctx) this.enqueueAsyncPromiseJobPump(ctx);
        });
      };
      const rawUrl = ctx.getString(urlHandle);
      let init: any = {};
      try { init = JSON.parse(ctx.getString(initHandle)); } catch { /* init vacío */ }
      const documentUrl = String(this.engine.currentUrl ?? '');
      let url = '';
      try {
        url = resolveVirtualFetchUrl(documentUrl, rawUrl);
      } catch (error: any) {
        deferred.reject(ctx.newError(error?.message || 'URL inválida en fetch(): ' + rawUrl));
        schedulePump();
        return deferred.handle;
      }
      if (typeof this.engine.allowsCspResource === 'function'
        && !this.engine.allowsCspResource('connect', url)) {
        deferred.reject(ctx.newError('fetch() bloqueado por la política CSP del documento'));
        schedulePump();
        return deferred.handle;
      }
      const requestBody = init.body == null ? undefined : String(init.body);
      if (requestBody !== undefined
        && new TextEncoder().encode(requestBody).byteLength > MAX_FETCH_REQUEST_BYTES) {
        deferred.reject(ctx.newError('El cuerpo de la petición supera el límite de 1 MiB'));
        schedulePump();
        return deferred.handle;
      }
      if (this.fetchRequests.size >= MAX_JS_FETCH_REQUESTS) {
        deferred.reject(ctx.newError(`JavaScript fetch request limit exceeded (${MAX_JS_FETCH_REQUESTS} pending requests per runtime)`));
        schedulePump();
        return deferred.handle;
      }
      const requestId = this.fetchRequestSeq++;
      if (!Number.isSafeInteger(requestId)) {
        deferred.reject(ctx.newError('JavaScript fetch request ID space exhausted'));
        schedulePump();
        return deferred.handle;
      }
      let request: QuickJSFetchRequest;
      try {
        request = {
          controller: new AbortController(),
          responseBytes: createFetchResponseByteLease(this.fetchResponseBudget),
        };
      } catch (error) {
        deferred.reject(ctx.newError(error instanceof Error ? error.message : String(error)));
        schedulePump();
        return deferred.handle;
      }
      this.fetchRequests.set(requestId, request);
      const isCurrentRequest = () => !this.disposed && this.ctx === ctx && this.fetchRequests.get(requestId) === request;
      const requestInit: RequestInit = {
        method: String(init.method || 'GET').toUpperCase(),
        headers: Array.isArray(init.headers) ? init.headers : undefined,
        body: requestBody,
        mode: 'cors',
        // El origen del canvas no es el origen de la página emulada; no filtrar
        // las cookies de la aplicación dentro del documento ejecutado.
        credentials: 'omit',
        // Do not let host fetch follow a redirect before the virtual-origin
        // policy can inspect it. The emulated API currently rejects redirects.
        redirect: 'error',
        cache: init.cache === 'no-store' ? 'no-store' : 'default',
        signal: request.controller.signal,
      };
      try {
        fetch(url, requestInit).then(async response => {
          if (!isCurrentRequest()) return null;
          const responseUrl = resolveVirtualFetchResponseUrl(documentUrl, url, response.url || url);
          const body = await readResponseTextWithLimit(
            response,
            MAX_FETCH_RESPONSE_BYTES,
            request.responseBytes,
          );
          if (!isCurrentRequest()) return null;
          return JSON.stringify({
            body, status: response.status, statusText: response.statusText,
            ok: response.ok, url: responseUrl, redirected: response.redirected,
            type: response.type, headers: Array.from(response.headers.entries()),
          });
        }).then(serialized => {
          if (serialized === null || !isCurrentRequest()) return;
          deferred.resolve(ctx.newString(serialized));
        }).catch((error: any) => {
          if (!isCurrentRequest()) return;
          deferred.reject(ctx.newError(error?.message || 'Error de red en fetch()'));
        }).finally(() => {
          // Keep the body budget until JSON serialization and QuickJS string
          // allocation have both completed. dispose() can release it earlier;
          // the lease makes this cleanup safe when the chain settles later.
          request.responseBytes.release();
          if (this.fetchRequests.get(requestId) !== request) return;
          this.fetchRequests.delete(requestId);
          schedulePump();
        });
      } catch (error) {
        const wasCurrent = isCurrentRequest();
        if (wasCurrent) deferred.reject(ctx.newError(error instanceof Error ? error.message : String(error)));
        request.responseBytes.release();
        if (this.fetchRequests.get(requestId) === request) this.fetchRequests.delete(requestId);
        schedulePump();
      }
      return deferred.handle;
    }));
    this.evalScript(`
      (function () {
        class Headers {
          constructor(init) {
            this._map = new Map();
            if (init instanceof Headers) init.forEach((v, k) => this.append(k, v));
            else if (Array.isArray(init)) { for (const pair of init) if (pair && pair.length >= 2) this.append(pair[0], pair[1]); }
            else if (init && typeof init === 'object') { for (const key of Object.keys(init)) this.append(key, init[key]); }
          }
          append(name, value) { const k = String(name).toLowerCase(); const v = String(value).trim(); this._map.set(k, this._map.has(k) ? this._map.get(k) + ', ' + v : v); }
          set(name, value) { this._map.set(String(name).toLowerCase(), String(value).trim()); }
          get(name) { return this._map.get(String(name).toLowerCase()) ?? null; }
          has(name) { return this._map.has(String(name).toLowerCase()); }
          delete(name) { this._map.delete(String(name).toLowerCase()); }
          forEach(callback, thisArg) { for (const [k, v] of this._map) callback.call(thisArg, v, k, this); }
          *entries() { yield* this._map.entries(); }
          *keys() { yield* this._map.keys(); }
          *values() { yield* this._map.values(); }
          [Symbol.iterator]() { return this.entries(); }
        }
        class Request {
          constructor(input, init) {
            init = init || {};
            const source = input instanceof Request ? input : null;
            const inputUrl = String(input);
            this.url = source ? source.url : (/^[a-z][a-z\d+.-]*:/i.test(inputUrl) ? new URL(inputUrl).href : new URL(inputUrl, location.href).href);
            this.method = String(init.method ?? source?.method ?? 'GET').toUpperCase();
            this.headers = new Headers(init.headers ?? source?.headers);
            this.body = init.body !== undefined ? init.body : (source ? source.body : null);
            this.mode = init.mode ?? source?.mode ?? 'cors';
            this.credentials = init.credentials ?? source?.credentials ?? 'same-origin';
            this.redirect = init.redirect ?? source?.redirect ?? 'follow';
            this.cache = init.cache ?? source?.cache ?? 'default';
            if ((this.method === 'GET' || this.method === 'HEAD') && this.body != null) throw new TypeError('GET y HEAD no aceptan body');
          }
          clone() { return new Request(this); }
        }
        class Response {
          constructor(body, init) {
            init = init || {};
            this._body = body == null ? '' : String(body);
            this.bodyUsed = false;
            this.status = init.status ?? 200;
            this.statusText = init.statusText ?? '';
            this.headers = new Headers(init.headers);
            this.url = init.url ?? '';
            this.redirected = !!init.redirected;
            this.type = init.type ?? 'default';
            this.ok = this.status >= 200 && this.status < 300;
          }
          text() { if (this.bodyUsed) return Promise.reject(new TypeError('El cuerpo ya fue leído')); this.bodyUsed = true; return Promise.resolve(this._body); }
          json() { return this.text().then(text => JSON.parse(text)); }
          arrayBuffer() { return this.text().then(text => { const bytes = unescape(encodeURIComponent(text)); const out = new Uint8Array(bytes.length); for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i); return out.buffer; }); }
          clone() { if (this.bodyUsed) throw new TypeError('El cuerpo ya fue leído'); return new Response(this._body, { status: this.status, statusText: this.statusText, headers: this.headers, url: this.url, redirected: this.redirected, type: this.type }); }
          static error() { return new Response('', { status: 0, type: 'error' }); }
          static redirect(url, status) { return new Response('', { status: status ?? 302, headers: { location: new URL(url, location.href).href }, type: 'default' }); }
          static json(data, init) { init = init || {}; const headers = new Headers(init.headers); if (!headers.has('content-type')) headers.set('content-type', 'application/json'); return new Response(JSON.stringify(data), { ...init, headers }); }
        }
        Object.defineProperty(globalThis, 'Headers', { value: Headers, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'Request', { value: Request, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'Response', { value: Response, configurable: true, writable: true });
        globalThis.fetch = function (input, init) {
          let request;
          try { request = new Request(input, init); } catch (error) { return Promise.reject(error); }
          if (request.body != null && String(request.body).length > ${MAX_FETCH_REQUEST_BYTES}) {
            return Promise.reject(new TypeError('El cuerpo de la petición supera el límite de 1 MiB'));
          }
          const payload = JSON.stringify({ method: request.method, headers: Array.from(request.headers.entries()), body: request.body == null ? null : String(request.body), credentials: request.credentials, redirect: request.redirect, cache: request.cache });
          return __auroraFetchRaw(request.url, payload).then(raw => {
            const data = JSON.parse(raw);
            return new Response(data.body, { status: data.status, statusText: data.statusText, headers: data.headers, url: data.url, redirected: data.redirected, type: data.type });
          });
        };
        // Capture the policy-enforcing bridge so XHR cannot fall through to a
        // page-replaced global fetch implementation.
        const auroraFetch = globalThis.fetch;

        class XMLHttpRequest {
          constructor() {
            this.readyState = 0;
            this.status = 0;
            this.statusText = '';
            this.responseURL = '';
            this.responseType = '';
            this.response = null;
            this.responseText = '';
            this.timeout = 0;
            this.withCredentials = false;
            this.onreadystatechange = null;
            this.onloadstart = null;
            this.onprogress = null;
            this.onload = null;
            this.onerror = null;
            this.onabort = null;
            this.ontimeout = null;
            this.onloadend = null;
            this._method = 'GET';
            this._url = '';
            this._async = true;
            this._sendFlag = false;
            this._generation = 0;
            this._requestHeaders = new Map();
            this._responseHeaders = new Map();
            this._listeners = new Map();
            this._timeoutTimer = 0;
            this._overrideMime = '';
            this.upload = { addEventListener() {}, removeEventListener() {} };
          }
          addEventListener(type, callback) {
            if (typeof callback !== 'function') return;
            const key = String(type).toLowerCase();
            const list = this._listeners.get(key) || [];
            if (!list.includes(callback)) list.push(callback);
            this._listeners.set(key, list);
          }
          removeEventListener(type, callback) {
            const key = String(type).toLowerCase();
            const list = this._listeners.get(key);
            if (list) this._listeners.set(key, list.filter(fn => fn !== callback));
          }
          _fire(type, extra) {
            const event = Object.assign({ type, target: this, currentTarget: this, loaded: 0, total: 0, lengthComputable: false,
              preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }, extra || {});
            const handler = this['on' + type];
            if (typeof handler === 'function') handler.call(this, event);
            for (const callback of [...(this._listeners.get(type) || [])]) callback.call(this, event);
          }
          _setState(state) {
            this.readyState = state;
            this._fire('readystatechange');
          }
          open(method, url, async) {
            if (this._sendFlag) throw new Error('No se puede llamar open() durante una solicitud activa');
            this._method = String(method || 'GET').toUpperCase();
            const rawUrl = String(url);
            this._url = /^[a-z][a-z\d+.-]*:/i.test(rawUrl)
              ? new URL(rawUrl).href : new URL(rawUrl, location.href).href;
            this._async = async !== false;
            if (!this._async) throw new Error('XMLHttpRequest síncrono no está soportado');
            this.status = 0;
            this.statusText = '';
            this.responseURL = '';
            this.response = null;
            this.responseText = '';
            this._requestHeaders.clear();
            this._responseHeaders.clear();
            this._setState(1);
          }
          setRequestHeader(name, value) {
            if (this.readyState !== 1 || this._sendFlag) throw new Error('setRequestHeader() requiere una solicitud abierta');
            const key = String(name).toLowerCase();
            const text = String(value).trim();
            this._requestHeaders.set(key, this._requestHeaders.has(key) ? this._requestHeaders.get(key) + ', ' + text : text);
          }
          overrideMimeType(mime) {
            if (this.readyState === 3 || this.readyState === 4) throw new Error('No se puede cambiar el tipo MIME después de recibir la respuesta');
            this._overrideMime = String(mime);
          }
          getResponseHeader(name) {
            if (this.readyState < 2) return null;
            return this._responseHeaders.get(String(name).toLowerCase()) ?? null;
          }
          getAllResponseHeaders() {
            if (this.readyState < 2) return '';
            return [...this._responseHeaders].map(([name, value]) => name + ': ' + value + '\\r\\n').join('');
          }
          send(body) {
            if (this.readyState !== 1 || this._sendFlag) throw new Error('send() requiere una solicitud abierta y sin enviar');
            this._sendFlag = true;
            const generation = ++this._generation;
            this._fire('loadstart');
            if (this.timeout > 0) {
              this._timeoutTimer = setTimeout(() => {
                if (!this._sendFlag || generation !== this._generation) return;
                this._generation++;
                this._sendFlag = false;
                this.status = 0;
                this.response = null;
                this.responseText = '';
                this._setState(4);
                this._fire('timeout');
                this._fire('loadend');
              }, Number(this.timeout));
            }
            const init = { method: this._method, headers: Object.fromEntries(this._requestHeaders),
              body: body == null ? null : String(body), credentials: 'omit', redirect: 'error' };
            auroraFetch(this._url, init).then(async response => {
              if (generation !== this._generation) return;
              this.status = response.status;
              this.statusText = response.statusText;
              this.responseURL = response.url;
              this._responseHeaders = new Map(response.headers.entries());
              this._setState(2);
              const text = this._method === 'HEAD' ? '' : await response.text();
              if (generation !== this._generation) return;
              if (text.length > ${MAX_FETCH_RESPONSE_BYTES}) throw new Error('La respuesta supera el límite de texto de 16 MiB');
              this.responseText = text;
              if (this.responseType === 'json') {
                try { this.response = text === '' ? null : JSON.parse(text); } catch { this.response = null; }
              } else this.response = text;
              this._setState(3);
              this._fire('progress', { loaded: text.length, total: text.length, lengthComputable: true });
              this._sendFlag = false;
              if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
              this._setState(4);
              this._fire('load', { loaded: text.length, total: text.length, lengthComputable: true });
              this._fire('loadend', { loaded: text.length, total: text.length, lengthComputable: true });
            }).catch(() => {
              if (generation !== this._generation) return;
              this._sendFlag = false;
              if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
              this.status = 0;
              this.statusText = '';
              this.responseURL = '';
              this.response = null;
              this.responseText = '';
              this._setState(4);
              this._fire('error');
              this._fire('loadend');
            });
          }
          abort() {
            if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
            const active = this._sendFlag;
            this._generation++;
            this._sendFlag = false;
            this.status = 0;
            this.statusText = '';
            this.response = null;
            this.responseText = '';
            this.responseURL = '';
            if (active) {
              this._setState(4);
              this._fire('abort');
              this._fire('loadend');
            }
            this.readyState = 0;
          }
        }
        XMLHttpRequest.UNSENT = 0;
        XMLHttpRequest.OPENED = 1;
        XMLHttpRequest.HEADERS_RECEIVED = 2;
        XMLHttpRequest.LOADING = 3;
        XMLHttpRequest.DONE = 4;
        globalThis.XMLHttpRequest = XMLHttpRequest;
      })();
    `, '<aurora-fetch-api>');
    });
    step('window-listeners', () => {
      setProp(global, 'addEventListener', ctx.newFunction('addEventListener', (...args) => {
        const type = ctx.getString(args[0]);
        const fn = args[1];
        if (fn && ctx.typeof(fn) === 'function') {
          const list = this.windowListeners.get(type);
          const opts = args[2];
          let capture = false, once = false;
          if (opts && ctx.typeof(opts) === 'object') {
            const cap = ctx.getProp(opts, 'capture');
            const onceH = ctx.getProp(opts, 'once');
            capture = this.toBoolean(cap); once = this.toBoolean(onceH);
            cap.dispose(); onceH.dispose();
          } else if (opts && ctx.typeof(opts) === 'boolean') capture = this.dumpBool(opts);
          if (list?.some(entry => entry.capture === capture && this.sameListener(entry.handle, fn))) return ctx.undefined;
          if (this.activeEventListenerCount >= MAX_JS_EVENT_LISTENERS) {
            return { error: ctx.newError(`JavaScript event listener limit exceeded (${MAX_JS_EVENT_LISTENERS} active listeners per runtime)`) };
          }
          const stored = fn.dup();
          const targetList = list ?? [];
          const entry = { handle: stored, capture, once };
          try {
            targetList.push(entry);
            if (!list) this.windowListeners.set(type, targetList);
            this.activeListenerCount++;
          } catch (err) {
            const index = targetList.indexOf(entry);
            if (index >= 0) targetList.splice(index, 1);
            stored.dispose();
            throw err;
          }
        }
        return ctx.undefined;
      }));
      setProp(global, 'removeEventListener', ctx.newFunction('removeEventListener', (...args) => {
        const type = ctx.getString(args[0]);
        const fn = args[1];
        if (!fn || ctx.typeof(fn) !== 'function') return ctx.undefined;
        const list = this.windowListeners.get(type);
        if (list) {
          const opts = args[2];
          let capture = false;
          if (opts && ctx.typeof(opts) === 'object') {
            const cap = ctx.getProp(opts, 'capture');
            capture = this.toBoolean(cap); cap.dispose();
          } else if (opts && ctx.typeof(opts) === 'boolean') capture = this.dumpBool(opts);
          const index = list.findIndex(entry => entry.capture === capture && this.sameListener(entry.handle, fn));
          if (index >= 0) {
            const removed = list.splice(index, 1)[0];
            this.activeListenerCount--;
            try { removed.handle.dispose(); } catch { /* the registration is removed regardless */ }
          }
          if (list.length === 0) this.windowListeners.delete(type);
        }
        return ctx.undefined;
      }));
    });

    step('custom-event-dispatch', () => {
      // CustomEvent helper: new CustomEvent + dispatchEvent global
      setProp(global, 'dispatchEvent', ctx.newFunction('dispatchEvent', (...args) => {
        const wrapper = args[0];
        if (!wrapper || ctx.typeof(wrapper) !== 'object') return ctx.false;
        const typeHandle = ctx.getProp(wrapper, 'type');
        const type = ctx.getString(typeHandle);
        typeHandle.dispose();
        setProp(wrapper, '__auroraDispatching', ctx.true);
        const ev = this.jsEventToEngineEvent(wrapper, type);
        const luaRuntime = this.engine.luaRuntime;
        if (luaRuntime) ev.target = luaRuntime.windowFacade;
        const quickJsAllowed = this.dispatchWindowEvent(ev);
        const luaAllowed = !ev.immediateStopped && luaRuntime
          ? luaRuntime.dispatchWindowEvent(ev, true)
          : true;
        const allowed = quickJsAllowed && luaAllowed;
        setProp(wrapper, '__auroraDispatching', ctx.false);
        setProp(wrapper, 'defaultPrevented', ev.defaultPrevented ? ctx.true : ctx.false);
        this.setPropD(wrapper, 'target', ctx.global.dup());
        setProp(wrapper, 'currentTarget', ctx.null);
        setProp(wrapper, 'eventPhase', ctx.newNumber(0));
        return allowed ? ctx.true : ctx.false;
      }));
    });
    global.dispose();
  }

  /** Dispara un evento a los listeners de window registrados por la página. */
  fireWindowEvent(ev: any, targetWindow = true, eventPhase: 1 | 2 | 3 = 2) {
    return this.dispatchWindowEvent(ev, targetWindow, eventPhase);
  }

  /** Reevalúa las MediaQueryList registradas después de cambiar el viewport. */
  fireMediaQueryChanges() {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const record of [...this.mediaQueryLists]) {
      const matches = this.engine.evaluateMediaQuery(record.query);
      if (matches === record.lastMatches) continue;
      record.lastMatches = matches;

      let immediateStopped = false;
      let event: QuickJSHandle;
      if (this.mediaQueryEventFactory) {
        const typeHandle = ctx.newString('change');
        const init = ctx.newObject();
        this.setPropD(init, 'media', ctx.newString(record.query));
        this.setPropD(init, 'matches', matches ? ctx.true.dup() : ctx.false.dup());
        this.setPropD(init, 'bubbles', ctx.false.dup());
        this.setPropD(init, 'cancelable', ctx.false.dup());
        const created = ctx.callFunction(this.mediaQueryEventFactory, ctx.undefined, [typeHandle, init]);
        typeHandle.dispose(); init.dispose();
        event = ctx.unwrapResult(created);
      } else {
        event = ctx.newObject();
        this.setPropD(event, 'type', ctx.newString('change'));
        this.setPropD(event, 'media', ctx.newString(record.query));
        this.setPropD(event, 'matches', matches ? ctx.true.dup() : ctx.false.dup());
        this.setPropD(event, 'bubbles', ctx.false.dup());
        this.setPropD(event, 'cancelable', ctx.false.dup());
        this.setPropD(event, 'defaultPrevented', ctx.false.dup());
      }
      this.setPropD(event, 'isTrusted', ctx.true.dup());
      this.setPropD(event, 'eventPhase', ctx.newNumber(2));
      this.setPropD(event, 'target', record.object.dup());
      this.setPropD(event, 'currentTarget', record.object.dup());
      const stopImmediatePropagation = ctx.newFunction('stopImmediatePropagation', () => {
        immediateStopped = true;
        return ctx.undefined;
      });
      this.setPropD(event, 'stopImmediatePropagation', stopImmediatePropagation);

      for (const listener of [...record.listeners]) {
        if (immediateStopped) break;
        if (listener.type !== 'change') continue;
        if (!record.listeners.includes(listener)) continue;
        if (listener.once) {
          let callback: QuickJSHandle;
          try {
            callback = listener.handle.dup();
          } catch (err) {
            const index = record.listeners.indexOf(listener);
            if (index >= 0) {
              const removed = record.listeners.splice(index, 1)[0];
              this.activeListenerCount--;
              try { removed.handle.dispose(); } catch { /* once registration is removed */ }
            }
            this.onError(err, 'media-query-once');
            continue;
          }
          const index = record.listeners.indexOf(listener);
          if (index >= 0) {
            const removed = record.listeners.splice(index, 1)[0];
            this.activeListenerCount--;
            try { removed.handle.dispose(); } catch { /* once registration is removed */ }
          }
          try { this.invokeMediaQueryListener(callback, event, record.object); }
          finally { callback.dispose(); }
        } else {
          this.invokeMediaQueryListener(listener.handle, event, record.object);
        }
      }
      if (!immediateStopped && record.onchange) {
        this.invokeMediaQueryListener(record.onchange, event, record.object);
      }
      ctx.setProp(event, 'currentTarget', ctx.null);
      this.setPropD(event, 'eventPhase', ctx.newNumber(0));
      event.dispose();
      if (record.listeners.length === 0 && !record.onchange) this.releaseMediaQueryList(record);
    }
  }

  private invokeMediaQueryListener(listener: QuickJSHandle, event: QuickJSHandle, target: QuickJSHandle) {
    const ctx = this.ctx;
    if (!ctx) return;
    let fn = listener;
    let thisArg = target.dup();
    if (ctx.typeof(listener) === 'object') {
      fn = ctx.getProp(listener, 'handleEvent');
      thisArg.dispose();
      thisArg = listener.dup();
      if (ctx.typeof(fn) !== 'function') {
        fn.dispose();
        thisArg.dispose();
        return;
      }
    }
    const eventArg = event.dup();
    this.callFunction(fn, thisArg, [eventArg]);
    eventArg.dispose();
    thisArg.dispose();
    if (fn !== listener) fn.dispose();
  }

  private releaseMediaQueryList(record: MediaQueryListRecord) {
    if (!this.mediaQueryLists.delete(record)) return;
    this.activeListenerCount -= record.listeners.length + (record.onchange ? 1 : 0);
    for (const listener of record.listeners) {
      try { listener.handle.dispose(); } catch { /* continue releasing this media query list */ }
    }
    record.listeners.length = 0;
    try { record.onchange?.dispose(); } catch { /* the record is removed regardless */ }
    record.onchange = null;
    try { record.object.dispose(); } catch { /* the record is removed regardless */ }
  }

  private dispatchWindowEvent(ev: any, targetWindow = true, eventPhase: 1 | 2 | 3 = 2): boolean {
    const ctx = this.ctx;
    if (!ctx) return !ev.defaultPrevented;
    const list = this.windowListeners.get(ev.type);
    if (!list) return !ev.defaultPrevented;
    const evObj = this.engineEventToJs(ev, null);
    if (targetWindow) this.setPropD(evObj, 'target', ctx.global.dup());
    this.setPropD(evObj, 'currentTarget', ctx.global.dup());
    this.setPropD(evObj, 'eventPhase', ctx.newNumber(eventPhase));
    const thisArg = ctx.global.dup();
    const captureGroups = eventPhase === 2 ? [true, false] : [eventPhase === 1];
    for (const capture of captureGroups) {
      for (const entry of [...list]) {
        if (entry.capture !== capture || !list.includes(entry)) continue;
        let callback = entry.handle;
        if (entry.once) {
          const index = list.indexOf(entry);
          if (index >= 0) {
            list.splice(index, 1);
            this.activeListenerCount--;
          }
          try {
            callback = entry.handle.dup();
          } catch (err) {
            try { entry.handle.dispose(); } catch { /* once registration is already removed */ }
            this.onError(err, 'window-once:' + ev.type);
            continue;
          }
          try { entry.handle.dispose(); } catch { /* once registration is already removed */ }
        }
        try {
          this.callFunction(callback, thisArg, [evObj]);
        } catch (err: any) {
          this.onError(err, 'window:' + ev.type);
        } finally {
          if (entry.once) callback.dispose();
        }
        if (ev.immediateStopped) break;
      }
      if (ev.immediateStopped) break;
    }
    ctx.setProp(evObj, 'currentTarget', ctx.null);
    this.setPropD(evObj, 'eventPhase', ctx.newNumber(0));
    thisArg.dispose();
    evObj.dispose();
    if (list.length === 0) this.windowListeners.delete(ev.type);
    return !ev.defaultPrevented;
  }

  /** Objeto estilo getComputedStyle (lectura de valores computados). */
  private computedStyleValue(style: any, property: string, element?: any): string {
    if (property.startsWith('--')) return style.customProps.get(property) ?? '';
    const side = /^border-(top|right|bottom|left)-width$/.exec(property);
    if (side) return `${style.borderWidthPx(side[1])}px`;
    if (property === 'border-width') {
      return (['top', 'right', 'bottom', 'left'] as const).map(name => `${style.borderWidthPx(name)}px`).join(' ');
    }
    if (property === 'translate') {
      const raw = style.get(property).trim();
      if (!raw || raw === 'none') return 'none';
      const parts = splitWhitespaceTopLevel(raw);
      if (parts.length < 1 || parts.length > 3) return raw;
      const box = element?._primaryBox;
      const width = box?.width ?? 0, height = box?.height ?? 0;
      const context = {
        fontSize: style.fontSizePx,
        rootFontSize: style.rootFontSizeRef ?? 16,
        viewportW: style.viewportRef?.width ?? 1280,
        viewportH: style.viewportRef?.height ?? 800,
        queryContainerW: style.queryContainerSizes?.width,
        queryContainerH: style.queryContainerSizes?.height,
        queryContainerI: style.queryContainerSizes?.inline,
        queryContainerB: style.queryContainerSizes?.block,
        containerW: width,
        containerH: height,
      };
      const computed = parts.map((part, index) => {
        if (/%/.test(part)) return part;
        const node = parseLengthValue(part);
        if (!node || node.type === 'keyword') return part;
        if (node.type === 'number' && node.num === 0) return '0px';
        const length = node.type === 'length' || node.type === 'calc'
          ? resolveLength(node, context, index === 1 ? 'y' : 'x')
          : null;
        return length === null ? part : cssomPixels(length);
      });
      if (computed.length === 3 && computed[2] === '0px') computed.pop();
      return computed.join(' ');
    }
    if (property === 'rotate') {
      const raw = style.get(property).trim();
      if (!raw || raw === 'none') return 'none';
      const parts = splitWhitespaceTopLevel(raw);
      const angleToDegrees = (value: string): number | null => {
        const match = value.toLowerCase().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(deg|grad|rad|turn)$/);
        if (!match) return null;
        const amount = Number(match[1]);
        switch (match[2]) {
          case 'deg': return amount;
          case 'grad': return amount * 0.9;
          case 'rad': return amount * 180 / Math.PI;
          case 'turn': return amount * 360;
          default: return null;
        }
      };
      if (parts.length === 1) {
        const angle = angleToDegrees(parts[0]);
        return angle === null ? raw : `${cssomNumber(angle)}deg`;
      }
      if (parts.length === 2 && ['x', 'y', 'z'].includes(parts[0].toLowerCase())) {
        const angle = angleToDegrees(parts[1]);
        return angle === null ? raw : `${parts[0].toLowerCase()} ${cssomNumber(angle)}deg`;
      }
      if (parts.length === 4 && parts.slice(0, 3).every(value => Number.isFinite(Number(value)))) {
        const angle = angleToDegrees(parts[3]);
        if (angle === null) return raw;
        const [x, y, z] = parts.slice(0, 3).map(Number);
        const axis = Math.abs(x) === 1 && y === 0 && z === 0 ? 'x' :
          x === 0 && Math.abs(y) === 1 && z === 0 ? 'y' :
          x === 0 && y === 0 && Math.abs(z) === 1 ? 'z' : null;
        if (!axis) return `${x} ${y} ${z} ${cssomNumber(angle)}deg`;
        const direction = axis === 'x' ? x : axis === 'y' ? y : z;
        const resolvedAngle = cssomNumber(angle * direction);
        return axis === 'x' || axis === 'y' ? `${axis} ${resolvedAngle}deg` : `${resolvedAngle}deg`;
      }
      return raw;
    }
    if (property === 'scale') {
      const raw = style.get(property).trim();
      if (!raw || raw === 'none') return 'none';
      const parts = splitWhitespaceTopLevel(raw);
      return parts.every(value => Number.isFinite(Number(value)))
        ? parts.map(value => cssomNumber(Number(value))).join(' ')
        : raw;
    }
    if (property === 'transform') {
      const raw = style.get('transform').trim();
      if (!raw || raw === 'none') return 'none';
      const box = element?._primaryBox;
      const reference = {
        x: 0, y: 0, width: box?.width ?? 0, height: box?.height ?? 0,
      };
      const context = {
        fontSize: style.fontSizePx,
        rootFontSize: style.rootFontSizeRef ?? 16,
        viewportW: style.viewportRef?.width ?? 1280,
        viewportH: style.viewportRef?.height ?? 800,
        queryContainerW: style.queryContainerSizes?.width,
        queryContainerH: style.queryContainerSizes?.height,
        queryContainerI: style.queryContainerSizes?.inline,
        queryContainerB: style.queryContainerSizes?.block,
        containerW: reference.width,
        containerH: reference.height,
      };
      const matrix = parseTransformMatrix4(raw, reference.width, reference.height, (value, axis) => {
        const node = parseLengthValue(value);
        return node && (node.type === 'length' || node.type === 'percent' || node.type === 'calc')
          ? resolveLength(node, context, axis === 'y' ? 'y' : 'x')
          : null;
      });
      if (!matrix) return 'none';
      const is2D = Math.abs(matrix[2]) < 1e-10 && Math.abs(matrix[3]) < 1e-10 &&
        Math.abs(matrix[6]) < 1e-10 && Math.abs(matrix[7]) < 1e-10 &&
        Math.abs(matrix[8]) < 1e-10 && Math.abs(matrix[9]) < 1e-10 &&
        Math.abs(matrix[11]) < 1e-10 && Math.abs(matrix[14]) < 1e-10 &&
        Math.abs(matrix[10] - 1) < 1e-10 && Math.abs(matrix[15] - 1) < 1e-10;
      const values = is2D
        ? [matrix[0], matrix[1], matrix[4], matrix[5], matrix[12], matrix[13]]
        : matrix;
      return `${is2D ? 'matrix' : 'matrix3d'}(${values.map(cssomNumber).join(', ')})`;
    }
    if (property === 'transform-origin' || property === 'perspective-origin') {
      const box = element?._primaryBox;
      // CSSOM resolves these position properties against the element's border
      // box. transform-box still controls where the transform is applied, but
      // Chromium's resolved-value serialization uses border-box coordinates.
      const reference = { x: 0, y: 0, width: box?.width ?? 0, height: box?.height ?? 0 };
      const context = {
        fontSize: style.fontSizePx,
        rootFontSize: style.rootFontSizeRef ?? 16,
        viewportW: style.viewportRef?.width ?? 1280,
        viewportH: style.viewportRef?.height ?? 800,
        queryContainerW: style.queryContainerSizes?.width,
        queryContainerH: style.queryContainerSizes?.height,
        queryContainerI: style.queryContainerSizes?.inline,
        queryContainerB: style.queryContainerSizes?.block,
        containerW: reference.width,
        containerH: reference.height,
      };
      if (property === 'transform-origin') {
        const origin = resolveCssTransformOrigin(style.get(property), reference.width, reference.height, context);
        if (!origin) return '50% 50%';
        const resolved = `${cssomPixels(reference.x + origin.x)} ${cssomPixels(reference.y + origin.y)}`;
        return Math.abs(origin.z) < 1e-10 ? resolved : `${resolved} ${cssomPixels(origin.z)}`;
      }
      const origin = resolveCssPosition(style.get(property) || '50% 50%', reference.width, reference.height, context);
      return origin ? `${cssomPixels(origin.x)} ${cssomPixels(origin.y)}` : '50% 50%';
    }
    if (property === 'perspective') {
      const raw = style.get(property).trim();
      if (!raw || raw === 'none') return 'none';
      const node = parseLengthValue(raw);
      if (!node || node.type === 'keyword' || node.type === 'percent') return 'none';
      const box = element?._primaryBox;
      const distance = resolveLength(node, {
        fontSize: style.fontSizePx,
        rootFontSize: style.rootFontSizeRef ?? 16,
        viewportW: style.viewportRef?.width ?? 1280,
        viewportH: style.viewportRef?.height ?? 800,
        queryContainerW: style.queryContainerSizes?.width,
        queryContainerH: style.queryContainerSizes?.height,
        queryContainerI: style.queryContainerSizes?.inline,
        queryContainerB: style.queryContainerSizes?.block,
        containerW: box?.width ?? 0,
        containerH: box?.height ?? 0,
      }, 'x');
      return distance !== null && distance > 0 ? `${cssomNumber(distance)}px` : 'none';
    }
    return style.get(property);
  }

  wrapComputedStyle(el: any): QuickJSHandle {
    const ctx = this.ctx!;
    const obj = ctx.newObject();
    const { KEBAB_PROPS, CAMEL_PROPS } = cssComputedPropsForBindings();
    ctx.defineProp(obj, 'length', {
      get: () => ctx.newNumber(KEBAB_PROPS.length),
      set: undefined, enumerable: true, configurable: true,
    });
    for (let i = 0; i < KEBAB_PROPS.length; i++) {
      const kebab = KEBAB_PROPS[i];
      const camel = CAMEL_PROPS[i];
      ctx.defineProp(obj, camel, {
        get: () => {
          this.engine.flushLayout?.();
          const cs = el._computedStyle;
          return ctx.newString(cs ? this.computedStyleValue(cs, kebab, el) : '');
        },
        set: undefined, enumerable: true, configurable: true,
      });
      if (kebab !== camel) {
        ctx.defineProp(obj, kebab, {
          get: () => {
            this.engine.flushLayout?.();
            const cs = el._computedStyle;
            return ctx.newString(cs ? this.computedStyleValue(cs, kebab, el) : '');
          },
          set: undefined, enumerable: false, configurable: true,
        });
      }
    }
    this.setPropD(obj, 'getPropertyValue', ctx.newFunction('getPropertyValue', (...args) => {
      this.engine.flushLayout?.();
      const cs = el._computedStyle;
      return ctx.newString(cs ? this.computedStyleValue(cs, ctx.getString(args[0]), el) : '');
    }));
    this.setPropD(obj, 'getPropertyPriority', ctx.newFunction('getPropertyPriority', () => ctx.newString('')));
    this.setPropD(obj, 'item', ctx.newFunction('item', (...args) => {
      const i = args[0] && ctx.typeof(args[0]) === 'number' ? Math.trunc(ctx.getNumber(args[0])) : Number(ctx.getString(args[0]));
      return i >= 0 && i < KEBAB_PROPS.length ? ctx.newString(KEBAB_PROPS[i]) : ctx.newString('');
    }));
    return obj;
  }

  formatValue(handle: QuickJSHandle): string {
    if (!this.ctx) return '';
    const t = this.ctx.typeof(handle);
    switch (t) {
      case 'string': return this.ctx.getString(handle);
      case 'number': return String(this.ctx.getNumber(handle));
      case 'boolean': return this.dumpBool(handle) ? 'true' : 'false';
      case 'undefined': return 'undefined';
      case 'null' as any: return 'null';
      case 'function': return 'ƒ ()';
      default: {
        try {
          return JSON.stringify(this.ctx.dump(handle)) ?? String(this.ctx.dump(handle));
        } catch {
          return '[object]';
        }
      }
    }
  }
}

function camelToKebab(name: string): string {
  return name.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}

/** Lista de propiedades CSS expuestas a los bindings (camelCase + kebab). */
export function cssPropsForBindings(): { CAMEL_PROPS: string[]; KEBAB_PROPS: string[] } {
  const kebab = [...new Set([
    ...Object.keys(INITIAL_VALUES), ...SHORTHANDS,
    'top', 'right', 'bottom', 'left', 'word-wrap', 'font-variant-numeric',
    'backdrop-filter', 'clip-path',
  ])];
  return { KEBAB_PROPS: kebab, CAMEL_PROPS: kebab.map(camelToKebabInverse) };
}

function cssComputedPropsForBindings(): { CAMEL_PROPS: string[]; KEBAB_PROPS: string[] } {
  const kebab = [...new Set([
    ...Object.keys(INITIAL_VALUES), ...SHORTHANDS, 'font-variant-numeric', 'word-wrap',
    'backdrop-filter', 'clip-path',
  ])];
  return { KEBAB_PROPS: kebab, CAMEL_PROPS: kebab.map(camelToKebabInverse) };
}

async function readResponseTextWithLimit(
  response: Response,
  maximumBytes: number,
  lease: FetchResponseByteLease,
): Promise<string> {
  const contentLength = response.headers?.get?.('content-length');
  if (contentLength !== null && contentLength !== undefined) {
    const declaredBytes = Number(contentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maximumBytes) {
      try { await response.body?.cancel(); } catch { /* Preserve the size error. */ }
      throw new Error('La respuesta supera el límite de texto de 16 MiB');
    }
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    // A non-streaming body cannot be checked incrementally. Reserve its full
    // per-response maximum before text() materializes it, then return unused
    // capacity once the decoded size is known.
    if (!lease.reserve(maximumBytes)) {
      try { await response.body?.cancel(); } catch { /* Preserve the budget error. */ }
      throw new Error('La respuesta excede el presupuesto agregado de cuerpos QuickJS en vuelo');
    }
    try {
      const text = await response.text();
      const actualBytes = measureUtf8BytesAtMost(text, maximumBytes);
      if (actualBytes === null) {
        throw new Error('La respuesta supera el límite de texto de 16 MiB');
      }
      lease.shrinkTo(actualBytes);
      return text;
    } catch (error) {
      try { await response.body?.cancel(); } catch { /* Preserve the read or size error. */ }
      throw error;
    }
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (value.byteLength > maximumBytes - totalBytes) {
        try { await reader.cancel(); } catch { /* Preserve the size error. */ }
        throw new Error('La respuesta supera el límite de texto de 16 MiB');
      }
      if (!lease.reserve(value.byteLength)) {
        try { await reader.cancel(); } catch { /* Preserve the budget error. */ }
        throw new Error('La respuesta excede el presupuesto agregado de cuerpos QuickJS en vuelo');
      }
      totalBytes += value.byteLength;
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* A cancelled stream may be released already. */ }
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function camelToKebabInverse(kebab: string): string {
  return kebab.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function cssomNumber(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-12) return '0';
  const rounded = Number(value.toPrecision(6));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function cssomPixels(value: number): string {
  return `${cssomNumber(value)}px`;
}

export { Scope, shouldInterruptAfterDeadline };
