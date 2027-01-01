import { AndroidInspector } from './inspector';
import { RenderEngine, EngineScriptRuntime } from '../../src/engine/engine';
import { NetworkBackend, NetworkResponse, networkResponseOk, networkResponseText } from '../../src/engine/network';
import { CanvasPath2D, CanvasRecorder } from './canvas-recorder';
import { AndroidNativeScheduler, createAndroidScheduler } from './scheduler';
import { createAndroidTextBackend } from './text-backend';
import { AndroidGuestScriptRuntime, createAndroidGuestRuntime } from './guest-runtime';
import { androidHttpOrigin, resolveAndroidResourceUrl } from './http-origin';
import { installAndroidLuaHostPrimitives, createAndroidLuaStorageBackend } from './lua-platform';
import { traceSvgPathData } from '../../src/engine/svg/svgrender';
import { invalidateTextMetrics } from '../../src/engine/text/metrics';

declare const globalThis: any;

const host = globalThis as any;
const nativeResourceRequestBridge = host.__auroraNativeResourceRequest;
if (typeof nativeResourceRequestBridge !== 'function') {
  throw new Error('Android native resource bridge was not installed');
}
type ResourceDiagnostic = { url: string; destination: string; status?: number; error?: string; diagnosticMime?: string; diagnosticBytes?: number };
const nativeResourceDiagnostics: ResourceDiagnostic[] = [];
function nativeResourceRequest(url: string, destination: string, method: string): any {
  // Never record localStorage JSON, upload data, or URL query parameters.
  const reportable = /^https?:\/\//i.test(url) && destination !== 'storage';
  const record = (detail: { status?: number; error?: string; diagnosticMime?: string; diagnosticBytes?: number }) => {
    if (!reportable) return;
    const safeUrl = url.split(/[?#]/, 1)[0].replace(/^(https?:\/\/)[^/@]+@/i, '$1');
    nativeResourceDiagnostics.push({
      url: safeUrl.slice(0, 256), destination: destination.split('|', 1)[0].slice(0, 32), ...detail,
    });
    if (nativeResourceDiagnostics.length > 64) nativeResourceDiagnostics.shift();
  };
  try {
    const result = nativeResourceRequestBridge(url, destination, method);
    try { const mime=String(result?.headers?.['content-type']??'').split(';',1)[0].toLowerCase();
      record({ status: Number(result?.status) || 0,
        diagnosticMime: /^[a-z0-9.+-]{1,48}\/[a-z0-9.+-]{1,48}$/.test(mime)?mime:'other',
        diagnosticBytes: Number.isSafeInteger(result?.diagnosticBodyBytes)?result.diagnosticBodyBytes:undefined }); } catch { /* Diagnostics' allocation must not change request semantics. */ }
    return result;
  } catch (error: any) {
    // Do not copy arbitrary response bodies or user-controlled URLs into diagnostics.
    try {
      const message = String(error?.message ?? error).replace(/https?:\/\/[^\s)]+/gi, '[resource URL]');
      record({ error: message.slice(0, 200) });
    } catch { /* Preserve native errors even under heap pressure. */ }
    throw error;
  }
}
const nativeResourceStart = host.__auroraNativeResourceStart;
const nativeResourcePoll = host.__auroraNativeResourcePoll;
const nativeResourceCancel = host.__auroraNativeResourceCancel;

function startNativeResource(url: string, destination: string, method: string, options: string): number {
  const page = activeEngine;
  if (!page) throw new Error('Android resource request has no active document');
  const internalBlobImage = destination.startsWith('image-data|') &&
    /^blob:(?:https?:\/\/[^/\s]{1,320}\/|null\/)android-image-[1-9]\d{0,15}$/.test(url);
  const resolved = internalBlobImage ? url : resolveAndroidResourceUrl(url, page.currentUrl);
  if (!/^https?:\/\//i.test(resolved) && !internalBlobImage) {
    throw new Error('Android resource request requires an absolute HTTP(S) URL');
  }
  return nativeResourceStart(resolved, destination, method, options) as number;
}
if (typeof nativeResourceStart !== 'function' || typeof nativeResourcePoll !== 'function' ||
    typeof nativeResourceCancel !== 'function') {
  throw new Error('Android asynchronous page-fetch bridge was not installed');
}
delete host.__auroraNativeResourceRequest;
delete host.__auroraNativeResourceStart;
delete host.__auroraNativeResourcePoll;
delete host.__auroraNativeResourceCancel;
const nativeTextMeasure = host.__auroraNativeTextMeasure;
if (typeof nativeTextMeasure === 'function') delete host.__auroraNativeTextMeasure;
const nativeStyleGcBoundary = host.__auroraNativeStyleGcBoundary;
if (typeof nativeStyleGcBoundary === 'function') delete host.__auroraNativeStyleGcBoundary;
const nativeCanvasRead = host.__auroraNativeCanvasRead;
if (typeof nativeCanvasRead === 'function') delete host.__auroraNativeCanvasRead;
const nativeCryptoRandom = host.__auroraNativeCryptoRandom;
if (typeof nativeCryptoRandom === 'function') delete host.__auroraNativeCryptoRandom;
const nativeCryptoDigest = host.__auroraNativeCryptoDigest;
if (typeof nativeCryptoDigest === 'function') delete host.__auroraNativeCryptoDigest;
const nativeTextDecoderCanonicalize = host.__auroraNativeTextDecoderCanonicalize;
const nativeTextDecoderDecode = host.__auroraNativeTextDecoderDecode;
const nativeTextDecoderRelease = host.__auroraNativeTextDecoderRelease;
if (typeof nativeTextDecoderCanonicalize === 'function') delete host.__auroraNativeTextDecoderCanonicalize;
if (typeof nativeTextDecoderDecode === 'function') delete host.__auroraNativeTextDecoderDecode;
if (typeof nativeTextDecoderRelease === 'function') delete host.__auroraNativeTextDecoderRelease;
let invalidateActiveTextBackend: () => void = () => {};
let moduleScriptRequests = 0;
const nativeLuaModuleFactory = host.__auroraNativeLuaModule;
if (typeof nativeLuaModuleFactory === 'function') {
  delete host.__auroraNativeLuaModule;
  installAndroidLuaHostPrimitives(host);
}
const nativeGuestEval = host.__auroraNativeGuestEval;
const nativeGuestDispose = host.__auroraNativeGuestDispose;
if (typeof nativeGuestEval === 'function') delete host.__auroraNativeGuestEval;
if (typeof nativeGuestDispose === 'function') delete host.__auroraNativeGuestDispose;
const nativeScheduler: AndroidNativeScheduler = {
  requestFrame: typeof host.__auroraNativeRequestFrame === 'function'
    ? host.__auroraNativeRequestFrame.bind(host) : () => {},
  cancelFrame: typeof host.__auroraNativeCancelFrame === 'function'
    ? host.__auroraNativeCancelFrame.bind(host) : () => {},
  scheduleTimer: typeof host.__auroraNativeScheduleTimer === 'function'
    ? host.__auroraNativeScheduleTimer.bind(host) : () => {},
  cancelTimer: typeof host.__auroraNativeCancelTimer === 'function'
    ? host.__auroraNativeCancelTimer.bind(host) : () => {},
};

const nativeTextDecoderBridge = typeof nativeTextDecoderCanonicalize === 'function' &&
  typeof nativeTextDecoderDecode === 'function' && typeof nativeTextDecoderRelease === 'function'
  ? {
      canonicalize: (label: string, fatal: boolean, ignoreBOM: boolean) =>
        nativeTextDecoderCanonicalize.call(host, label, fatal, ignoreBOM) as string,
      decode: (id: number, label: string, fatal: boolean, ignoreBOM: boolean,
        data: string, length: number, stream: boolean) =>
        nativeTextDecoderDecode.call(host, id, label, fatal, ignoreBOM, data, length, stream) as string,
      release: (id: number) => { nativeTextDecoderRelease.call(host, id); },
    }
  : undefined;
const androidImageDecodeBridge = {
  start(url: string, contentType: string, dataBase64: string, length: number): number {
    const options = JSON.stringify({ headers: {}, hasBody: true, bodyLength: length, bodyBase64: dataBase64, redirect: 'follow' });
    return startNativeResource(url, `image-data|${encodeURIComponent(contentType)}`, 'GET', options);
  },
  poll(id: number) { return nativeResourcePoll.call(host, id); },
  cancel(id: number) { nativeResourceCancel.call(host, id); },
};
function androidStorageOperation(operation: string, origin: string, key?: string, value?: string, offset?: number): any {
  if (origin === 'null' || !/^https?:\/\//i.test(origin)) {
    const error = new Error('localStorage is unavailable for this opaque origin');
    error.name = 'SecurityError';
    throw error;
  }
  const request = JSON.stringify({ operation, origin, key, value, offset });
  const response = nativeResourceRequest(request, 'storage', 'GET') as NetworkResponse;
  if (!response || !networkResponseOk(response)) throw new Error('Android localStorage request failed');
  return JSON.parse(networkResponseText(response));
}
const androidStorageBridge = {
  load(origin: string, offset: number): { entries: Array<[string, string]>; nextOffset: number; done: boolean } {
    const page = androidStorageOperation('load', origin, undefined, undefined, offset);
    return page && Array.isArray(page.entries) ? page : { entries: [], nextOffset: offset, done: true };
  },
  set(origin: string, key: string, value: string): void {
    androidStorageOperation('set', origin, key, value);
  },
  remove(origin: string, key: string): void {
    androidStorageOperation('remove', origin, key);
  },
  clear(origin: string): void {
    androidStorageOperation('clear', origin);
  },
};
delete host.__auroraNativeRequestFrame;
delete host.__auroraNativeCancelFrame;
delete host.__auroraNativeScheduleTimer;
delete host.__auroraNativeCancelTimer;

host.console = host.console ?? { log() {}, info() {}, warn() {}, error() {} };
host.performance = host.performance ?? { now: () => Date.now() };
host.window = host.window ?? {
  devicePixelRatio: 1,
  location: { href: 'https://aurora.local/', origin: 'https://aurora.local', protocol: 'https:' },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {}, removeEventListener() {},
  __noShadows: true,
};
class AndroidPath2D extends CanvasPath2D {
  constructor(source?: string | CanvasPath2D) {
    super(source, (context, data) => traceSvgPathData(context, data));
  }
}
host.Path2D = AndroidPath2D;
host.window.Path2D = AndroidPath2D;
host.document = host.document ?? {
  createElement(tag: string) {
    if (tag.toLowerCase() === 'canvas') return new CanvasRecorder(1, 1, nativeCanvasRead?.bind(host)).canvas;
    throw new Error(`Android renderer does not provide host DOM element <${tag}>`);
  },
};

type AndroidFontListener = ((event: any) => void) | { handleEvent(event: any): void };
const androidFontFaces = new Set<AndroidFontFace>();

function fontFamilyFromShorthand(value: string): string {
  const source = String(value);
  const match = source.match(/(?:^|\s)(?:\d+(?:\.\d+)?(?:px|pt|pc|em|rem|%))(?:\s*\/\s*[^\s]+)?\s+(.+)$/i);
  return (match?.[1] ?? source).split(',')[0].trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase();
}

class AndroidFontFace {
  readonly family: string;
  readonly source: string;
  readonly status: 'unloaded' | 'loading' | 'loaded' | 'error' = 'unloaded';
  readonly weight: string;
  readonly style: string;
  readonly stretch: string;
  private loadPromise: Promise<this> | null = null;

  constructor(family: string, source: string, descriptors: Record<string, unknown> = {}) {
    this.family = String(family).trim().replace(/^['"]|['"]$/g, '');
    this.source = String(source);
    this.weight = String(descriptors.weight ?? 'normal');
    this.style = String(descriptors.style ?? 'normal');
    this.stretch = String(descriptors.stretch ?? 'normal');
    if (!this.family || this.family.length > 128 || this.source.length > 8192) {
      throw new TypeError('Invalid Android FontFace family or source');
    }
  }

  get loaded(): Promise<this> { return this.load(); }

  load(): Promise<this> {
    if (this.status === 'loaded') return Promise.resolve(this);
    if (this.loadPromise) return this.loadPromise;
    (this as any).status = 'loading';
    this.loadPromise = Promise.resolve().then(() => this.loadSynchronously()).catch((error) => {
      (this as any).status = 'error';
      this.loadPromise = null;
      throw error;
    });
    return this.loadPromise;
  }

  loadSynchronously(): this {
    if (this.status === 'loaded') return this;
    (this as any).status = 'loading';
    try {
      const page = activeEngine;
      if (!page) throw new Error('No Aurora document is active for FontFace.load()');
      const sourceMatch = /url\(\s*(?:['"]([^'"]+)['"]|([^)]*?))\s*\)/i.exec(this.source);
      const rawUrl = (sourceMatch?.[1] ?? sourceMatch?.[2] ?? '').trim();
      const weightMatch = this.weight.match(/\d{1,4}/);
      const numericWeight = Math.max(100, Math.min(900, Number(weightMatch?.[0] ?? (/bold/i.test(this.weight) ? 700 : 400))));
      if (!rawUrl) {
        const localMatch = /local\(\s*(?:['"]([^'"]+)['"]|([^)]*?))\s*\)/i.exec(this.source);
        const localFamily = (localMatch?.[1] ?? localMatch?.[2] ?? '').trim();
        if (!localFamily) throw new Error('Android FontFace requires an HTTP(S) url() or local() source');
        const localDestination = `font-local|${encodeURIComponent(this.family)}|${numericWeight}|${encodeURIComponent(this.style)}|${encodeURIComponent(localFamily)}`;
        const localResponse = nativeResourceRequest('https://aurora.font-cache.invalid/', localDestination, 'GET') as NetworkResponse;
        if (!localResponse || localResponse.status < 200 || localResponse.status >= 300 || localResponse.body !== 'registered') {
          throw new Error('Android could not resolve this local font family');
        }
        invalidateAndroidTextMeasurements(false);
        (this as any).status = 'loaded';
        return this;
      }
      const url = resolveAndroidResourceUrl(rawUrl, page.currentUrl);
      if (!/^https?:\/\//i.test(url)) throw new Error('Android FontFace only loads HTTP(S) URLs');
      if (/^https:\/\//i.test(page.currentUrl) && /^http:\/\//i.test(url)) {
        throw new Error('HTTPS pages cannot load cleartext HTTP fonts');
      }
      const nativeDestination = `font|${encodeURIComponent(this.family)}|${numericWeight}|${encodeURIComponent(this.style)}`;
      const response = nativeResourceRequest(url, nativeDestination, 'GET') as NetworkResponse;
      if (!response || response.status < 200 || response.status >= 300 || response.body !== 'registered') {
        throw new Error('Android could not load this web-font resource');
      }
      invalidateAndroidTextMeasurements(false);
      (this as any).status = 'loaded';
      return this;
    } catch (error) {
      (this as any).status = 'error';
      throw error;
    }
  }

  markLoaded(): void {
    (this as any).status = 'loaded';
    invalidateAndroidTextMeasurements(false);
  }

  unload(): void {
    (this as any).status = 'unloaded';
    this.loadPromise = null;
  }
}

class AndroidFontFaceSet implements Iterable<AndroidFontFace> {
  private readonly listeners = new Map<string, AndroidFontListener[]>();
  get size(): number { return androidFontFaces.size; }
  get status(): 'loading' | 'loaded' { return [...androidFontFaces].some(face => face.status === 'loading') ? 'loading' : 'loaded'; }
  get ready(): Promise<this> { return Promise.all([...androidFontFaces].map(face => face.loaded)).then(() => this); }
  add(face: AndroidFontFace): this {
    if (!(face instanceof AndroidFontFace)) throw new TypeError('FontFaceSet.add expects a FontFace');
    androidFontFaces.add(face);
    invalidateAndroidTextMeasurements(true);
    return this;
  }
  delete(face: AndroidFontFace): boolean {
    if (!androidFontFaces.delete(face)) return false;
    const weightMatch = face.weight.match(/\d{1,4}/);
    const weight = Math.max(100, Math.min(900, Number(weightMatch?.[0] ?? (/bold/i.test(face.weight) ? 700 : 400))));
    try {
      nativeResourceRequest('https://aurora.font-cache.invalid/',
        `font-remove|${encodeURIComponent(face.family)}|${weight}|${encodeURIComponent(face.style)}`, 'GET');
      invalidateAndroidTextMeasurements(true);
      face.unload();
    } catch { /* Cache eviction is best-effort while a document is closing. */ }
    return true;
  }
  clear(): void { for (const face of [...androidFontFaces]) this.delete(face); }
  has(face: AndroidFontFace): boolean { return androidFontFaces.has(face); }
  forEach(callback: (face: AndroidFontFace, sameFace: AndroidFontFace, set: AndroidFontFaceSet) => void, thisArg?: unknown): void {
    for (const face of androidFontFaces) callback.call(thisArg, face, face, this);
  }
  *[Symbol.iterator](): Iterator<AndroidFontFace> { yield* androidFontFaces; }
  check(font: string): boolean {
    const family = fontFamilyFromShorthand(font);
    return ![...androidFontFaces].some(face => face.family.toLowerCase() === family && face.status !== 'loaded');
  }
  load(font: string): Promise<AndroidFontFace[]> {
    const family = fontFamilyFromShorthand(font);
    const matches = [...androidFontFaces].filter(face => face.family.toLowerCase() === family);
    return Promise.all(matches.map(face => face.load()));
  }
  loadSynchronously(font: string): AndroidFontFace[] {
    const family = fontFamilyFromShorthand(font);
    const matches = [...androidFontFaces].filter(face => face.family.toLowerCase() === family);
    return matches.map(face => face.loadSynchronously());
  }
  addEventListener(type: string, listener: AndroidFontListener | null): void {
    if (!listener) return;
    const records = this.listeners.get(type) ?? [];
    if (!records.includes(listener)) records.push(listener);
    this.listeners.set(type, records);
  }
  removeEventListener(type: string, listener: AndroidFontListener | null): void {
    if (!listener) return;
    const records = (this.listeners.get(type) ?? []).filter(item => item !== listener);
    if (records.length) this.listeners.set(type, records); else this.listeners.delete(type);
  }
}

const androidFontFaceSet = new AndroidFontFaceSet();
const guestFontFaces = new Map<number, AndroidFontFace>();
const pendingGuestFontRequests = new Map<number, number>();
let nextGuestFontFaceId = 1;
const androidGuestFontBridge = {
  create(family: string, source: string, descriptors: Record<string, unknown>): number {
    if (guestFontFaces.size >= 128) throw new Error('Android page FontFace limit reached (128)');
    const id = nextGuestFontFaceId++;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Android FontFace identifiers are exhausted');
    guestFontFaces.set(id, new AndroidFontFace(family, source, descriptors));
    return id;
  },
  face(id: number): AndroidFontFace {
    const face = guestFontFaces.get(id);
    if (!Number.isSafeInteger(id) || !face) throw new Error('Unknown Android FontFace');
    return face;
  },
  startLoad(id: number): number {
    const face = this.face(id);
    const existing = pendingGuestFontRequests.get(id);
    if (existing !== undefined) return existing;
    const page = activeEngine;
    if (!page) throw new Error('No Aurora document is active for FontFace.load()');
    const sourceMatch = /url\(\s*(?:['"]([^'"]+)['"]|([^)]*?))\s*\)/i.exec(face.source);
    const rawUrl = (sourceMatch?.[1] ?? sourceMatch?.[2] ?? '').trim();
    const weightMatch = face.weight.match(/\d{1,4}/);
    const numericWeight = Math.max(100, Math.min(900, Number(weightMatch?.[0] ?? (/bold/i.test(face.weight) ? 700 : 400))));
    let url: string;
    let destination: string;
    if (!rawUrl) {
      const localMatch = /local\(\s*(?:['"]([^'"]+)['"]|([^)]*?))\s*\)/i.exec(face.source);
      const localFamily = (localMatch?.[1] ?? localMatch?.[2] ?? '').trim();
      if (!localFamily) throw new Error('Android FontFace requires an HTTP(S) url() or local() source');
      url = 'https://aurora.font-cache.invalid/';
      destination = `font-local|${encodeURIComponent(face.family)}|${numericWeight}|${encodeURIComponent(face.style)}|${encodeURIComponent(localFamily)}`;
    } else {
      url = resolveAndroidResourceUrl(rawUrl, page.currentUrl);
      if (!/^https?:\/\//i.test(url)) throw new Error('Android FontFace only loads HTTP(S) URLs');
      if (/^https:\/\//i.test(page.currentUrl) && /^http:\/\//i.test(url)) {
        throw new Error('HTTPS pages cannot load cleartext HTTP fonts');
      }
      destination = `font|${encodeURIComponent(face.family)}|${numericWeight}|${encodeURIComponent(face.style)}`;
    }
    const requestId = startNativeResource(url, destination, 'GET', JSON.stringify({ headers: {}, hasBody: false, bodyLength: 0 }));
    if (!Number.isSafeInteger(requestId) || requestId <= 0) throw new Error('Android returned an invalid FontFace request identifier');
    pendingGuestFontRequests.set(id, requestId);
    return requestId;
  },
  pollLoad(id: number, requestId: number): string | null {
    const face = this.face(id);
    if (pendingGuestFontRequests.get(id) !== requestId) throw new Error('Android FontFace request is unknown or expired');
    const response = nativeResourcePoll(requestId) as NetworkResponse | { __auroraError: string } | null;
    if (response === null) return null;
    pendingGuestFontRequests.delete(id);
    if (typeof response === 'object' && '__auroraError' in response) {
      throw new Error(String(response.__auroraError).slice(0, 512));
    }
    if (!response || response.status < 200 || response.status >= 300 || response.body !== 'registered') {
      throw new Error('Android could not load this web-font resource');
    }
    face.markLoaded();
    return face.status;
  },
  load(id: number): string { return this.face(id).loadSynchronously().status; },
  add(id: number): void {
    const face = this.face(id);
    androidFontFaceSet.add(face);
  },
  delete(id: number): boolean {
    const face = this.face(id);
    return androidFontFaceSet.delete(face);
  },
  size(): number { return androidFontFaceSet.size; },
  check(font: string): boolean { return androidFontFaceSet.check(font); },
  loadMatching(font: string): number { return androidFontFaceSet.loadSynchronously(font).length; },
  dispose(): void {
    for (const requestId of pendingGuestFontRequests.values()) {
      try { nativeResourceCancel(requestId); } catch { /* Best-effort cancellation during navigation. */ }
    }
    pendingGuestFontRequests.clear();
    guestFontFaces.clear();
  },
};
host.FontFace = AndroidFontFace;
host.FontFaceSet = AndroidFontFaceSet;
host.document.fonts = androidFontFaceSet;
host.window.FontFace = AndroidFontFace;
host.window.FontFaceSet = AndroidFontFaceSet;
host.window.document = host.document;

const androidScheduler = createAndroidScheduler(nativeScheduler);
const scheduler = androidScheduler.backend;

let activeGuestRuntime: AndroidGuestScriptRuntime | null = null;
let pageVisibilityState: 'visible' | 'hidden' = 'visible';

type PendingStylesheetLoad = {
  url: string;
  signal?: AbortSignal;
  resolve(value: string | null): void;
  requestId?: number;
  startAttempts: number;
  timer?: unknown;
  state: 'queued' | 'active' | 'done';
  outcome?: string;
  responseStatus?: number;
  responseLength?: number;
};

const pendingStylesheetLoads: PendingStylesheetLoad[] = [];
const activeStylesheetRequests = new Set<PendingStylesheetLoad>();
const completedStylesheetLoadDiagnostics: Array<{
  outcome: string; retries: number; responseStatus: number | null; responseLength: number | null;
  inputKind: string | null; baseKind: string | null; resolvedKind: string | null;
}> = [];
let activeStylesheetLoads = 0;
const MAX_ACTIVE_STYLESHEET_LOADS = 2;
const MAX_PENDING_STYLESHEET_LOADS = 8;
const MAX_STYLESHEET_START_RETRIES = 40;

function stylesheetUrlKind(value: string): string {
  if (/^https?:\/\//i.test(value)) return 'http';
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return 'other-scheme';
  return 'relative';
}

function recordStylesheetLoadAdmission(
  outcome: string, input = '', base = '', resolved = '',
): void {
  completedStylesheetLoadDiagnostics.push({
    outcome, retries: 0, responseStatus: null, responseLength: null,
    inputKind: input ? stylesheetUrlKind(input) : null,
    baseKind: base ? stylesheetUrlKind(base) : null,
    resolvedKind: resolved ? stylesheetUrlKind(resolved) : null,
  });
  if (completedStylesheetLoadDiagnostics.length > 8) completedStylesheetLoadDiagnostics.shift();
}

function finishStylesheetLoad(
  request: PendingStylesheetLoad,
  value: string | null,
  cancel = false,
  pump = true,
): void {
  if (request.state === 'done') return;
  const wasActive = request.state === 'active';
  request.state = 'done';
  completedStylesheetLoadDiagnostics.push({
    outcome: request.outcome ?? (value === null ? 'unclassified-null' : 'ok'),
    retries: request.startAttempts,
    responseStatus: request.responseStatus ?? null,
    responseLength: request.responseLength ?? null,
    inputKind: null,
    baseKind: null,
    resolvedKind: null,
  });
  if (completedStylesheetLoadDiagnostics.length > 8) completedStylesheetLoadDiagnostics.shift();
  const queuedIndex = pendingStylesheetLoads.indexOf(request);
  if (queuedIndex >= 0) pendingStylesheetLoads.splice(queuedIndex, 1);
  if (request.timer !== undefined) scheduler.clearTimeout(request.timer);
  if (cancel && request.requestId !== undefined) {
    try { nativeResourceCancel(request.requestId); } catch { /* Best-effort cancellation during stylesheet replacement. */ }
  }
  request.resolve(value);
  if (wasActive) {
    activeStylesheetRequests.delete(request);
    activeStylesheetLoads = Math.max(0, activeStylesheetLoads - 1);
  }
  if (pump) pumpStylesheetLoads();
}

function pumpStylesheetLoads(): void {
  while (activeStylesheetLoads < MAX_ACTIVE_STYLESHEET_LOADS && pendingStylesheetLoads.length) {
    const request = pendingStylesheetLoads.shift()!;
    if (request.signal?.aborted) {
      request.state = 'done';
      request.resolve(null);
      continue;
    }
    request.state = 'active';
    activeStylesheetRequests.add(request);
    activeStylesheetLoads++;
    const poll = () => {
      request.timer = undefined;
      if (request.signal?.aborted) {
        request.outcome = 'aborted';
        finishStylesheetLoad(request, null, true);
        return;
      }
      if (request.requestId === undefined) {
        try {
          const requestId = Number(startNativeResource(request.url, 'stylesheet', 'GET',
            JSON.stringify({ headers: {}, hasBody: false, bodyLength: 0 })));
          if (requestId === -1) {
            if (++request.startAttempts > MAX_STYLESHEET_START_RETRIES) {
              request.outcome = 'start-retry-limit';
              finishStylesheetLoad(request, null);
              return;
            }
            request.timer = scheduler.setTimeout(poll, 25);
            return;
          }
          if (!Number.isSafeInteger(requestId) || requestId <= 0) {
            request.outcome = 'invalid-request-id';
            finishStylesheetLoad(request, null);
            return;
          }
          request.requestId = requestId;
        } catch {
          request.outcome = 'start-error';
          finishStylesheetLoad(request, null);
          return;
        }
      }
      try {
        const response = nativeResourcePoll(request.requestId) as NetworkResponse | { __auroraError: string } | null;
        if (response === null) {
          request.timer = scheduler.setTimeout(poll, 25);
          return;
        }
        if (typeof response === 'object' && '__auroraError' in response) {
          request.outcome = 'native-error';
          finishStylesheetLoad(request, null);
          return;
        }
        request.responseStatus = response?.status ?? undefined;
        if (response && networkResponseOk(response)) {
          const text = networkResponseText(response);
          request.responseLength = text.length;
          request.outcome = 'ok';
          finishStylesheetLoad(request, text);
        } else {
          request.outcome = 'http-error';
          finishStylesheetLoad(request, null);
        }
      } catch {
        request.outcome = 'poll-error';
        finishStylesheetLoad(request, null, true);
      }
    };
    try { request.timer = scheduler.setTimeout(poll, 0); }
    catch { finishStylesheetLoad(request, null, true); }
  }
}

function loadStylesheetTextAsync(
  url: string,
  requestContext: { signal?: AbortSignal; initiatorUrl?: string },
): Promise<string | null> {
  if (requestContext.signal?.aborted) {
    recordStylesheetLoadAdmission('aborted-before-queue');
    return Promise.resolve(null);
  }
  const page = activeEngine;
  if (!page) {
    recordStylesheetLoadAdmission('missing-active-engine');
    return Promise.resolve(null);
  }
  const baseUrl = requestContext.initiatorUrl || page.currentUrl;
  const resolvedUrl = resolveAndroidResourceUrl(url, baseUrl);
  if (!/^https?:\/\//i.test(resolvedUrl)) {
    recordStylesheetLoadAdmission('non-http-url', url, baseUrl, resolvedUrl);
    return Promise.resolve(null);
  }
  if (/^https:/i.test(requestContext.initiatorUrl ?? '') && /^http:/i.test(resolvedUrl)) {
    recordStylesheetLoadAdmission('blocked-mixed-content');
    return Promise.resolve(null);
  }
  if (activeStylesheetLoads + pendingStylesheetLoads.length >= MAX_PENDING_STYLESHEET_LOADS) {
    recordStylesheetLoadAdmission('queue-capacity');
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    pendingStylesheetLoads.push({
      url: resolvedUrl,
      signal: requestContext.signal,
      resolve,
      startAttempts: 0,
      state: 'queued',
    });
    pumpStylesheetLoads();
  });
}

function disposeStylesheetLoads(): void {
  const requests = [...pendingStylesheetLoads, ...activeStylesheetRequests];
  pendingStylesheetLoads.length = 0;
  for (const request of requests) finishStylesheetLoad(request, null, true, false);
}

const androidPageRuntime = async (engine: RenderEngine): Promise<EngineScriptRuntime> => {
  if (typeof nativeGuestEval !== 'function' || typeof nativeGuestDispose !== 'function') {
    throw new Error('Isolated Android page JavaScript runtime is unavailable');
  }
  const runtime = createAndroidGuestRuntime(
    engine,
    nativeGuestEval.bind(host),
    nativeGuestDispose.bind(host),
    scheduler,
    {
      start: (url: string, method: string, options: string) => startNativeResource(url, 'fetch', method, options),
      poll: nativeResourcePoll.bind(host),
      cancel: nativeResourceCancel.bind(host),
    },
    nativeCanvasRead?.bind(host),
    androidGuestFontBridge,
    typeof nativeCryptoRandom === 'function' && typeof nativeCryptoDigest === 'function'
      ? {
          randomBytes: (length: number) => nativeCryptoRandom.call(host, length),
          digest: (algorithm: string, base64Input: string) => nativeCryptoDigest.call(host, algorithm, base64Input),
        }
      : undefined,
    nativeTextDecoderBridge,
    androidImageDecodeBridge,
    loadStylesheetTextAsync,
    androidStorageBridge,
  );
  runtime.setVisibilityState(pageVisibilityState);
  activeGuestRuntime = runtime;
  return runtime;
};

const networkBackend: NetworkBackend = {
  rasterizesExternalSvg: false,
  resolveUrl(url, baseUrl) {
    return resolveAndroidResourceUrl(url, baseUrl || activeEngine?.currentUrl || '');
  },
  async request(request) {
    const page = activeEngine;
    const url = resolveAndroidResourceUrl(request.url, request.initiatorUrl || page?.currentUrl || '');
    if ((request.method ?? 'GET').toUpperCase() !== 'GET' || request.body != null ||
        Object.keys(request.headers ?? {}).length > 0) {
      throw new Error('Android resource bridge supports header-free GET requests only');
    }
    if (request.signal?.aborted) throw new Error('Android resource request was cancelled');
    if (request.destination === 'module') moduleScriptRequests++;
    if (request.destination === 'fetch') {
      throw new Error('Page JavaScript networking is not available in the Android runtime');
    }
    if (request.destination === 'module' && request.initiatorUrl) {
      const requestOrigin = androidHttpOrigin(url);
      const initiatorOrigin = androidHttpOrigin(request.initiatorUrl);
      if (!requestOrigin || requestOrigin !== initiatorOrigin) {
        throw new Error('Cross-origin Android module scripts are blocked');
      }
    }
    if (request.destination !== 'document' &&
        /^https:/i.test(request.initiatorUrl || page?.currentUrl || '') && /^http:/i.test(url)) {
      throw new Error('HTTPS pages cannot load cleartext HTTP subresources');
    }
    return nativeResourceRequest(
      url,
      request.destination,
      request.method ?? 'GET',
    ) as NetworkResponse;
  },
};

type AndroidImageListener = ((event?: any) => void) | { handleEvent(event?: any): void };

class AndroidRasterImage {
  complete = false;
  naturalWidth = 0;
  naturalHeight = 0;
  width = 0;
  height = 0;
  crossOrigin: string | null = null;
  onload: AndroidImageListener | null = null;
  onerror: AndroidImageListener | null = null;
  __auroraAndroidImageId: string | null = null;
  private source = '';
  private requestGeneration = 0;
  private listeners = new Map<string, AndroidImageListener[]>();

  get src(): string { return this.source; }

  set src(value: string) {
    this.source = String(value ?? '');
    const source = this.source;
    const requestGeneration = ++this.requestGeneration;
    const page = activeEngine;
    this.complete = false;
    this.naturalWidth = this.naturalHeight = 0;
    this.width = this.height = 0;
    this.__auroraAndroidImageId = null;
    Promise.resolve().then(async () => {
      try {
        if (page !== activeEngine) return;
        const url = page ? resolveAndroidResourceUrl(source, page.currentUrl) : source;
        if (!/^https?:\/\//i.test(url)) throw new Error('Android raster images require an HTTP(S) URL');
        const response = await networkBackend.request({
          url,
          destination: 'image',
          method: 'GET',
          initiatorUrl: page?.currentUrl,
        });
        if (requestGeneration !== this.requestGeneration || page !== activeEngine) return;
        if (response.status < 200 || response.status >= 300) throw new Error('Android raster image request failed');
        const descriptor = JSON.parse(response.body ?? 'null');
        if (!descriptor || typeof descriptor.id !== 'string' || !/^[0-9a-f]{64}$/.test(descriptor.id)
            || !Number.isFinite(descriptor.width) || !Number.isFinite(descriptor.height)
            || descriptor.width <= 0 || descriptor.height <= 0) {
          throw new Error('Android image decoder returned invalid dimensions');
        }
        this.__auroraAndroidImageId = descriptor.id;
        this.naturalWidth = this.width = descriptor.width;
        this.naturalHeight = this.height = descriptor.height;
        this.complete = true;
        this.dispatch('load');
      } catch (error) {
        if (requestGeneration !== this.requestGeneration || page !== activeEngine) return;
        this.complete = true;
        this.dispatch('error', error);
      }
    });
  }

  addEventListener(type: string, listener: AndroidImageListener | null): void {
    if (!listener) return;
    const records = this.listeners.get(type) ?? [];
    if (!records.includes(listener)) records.push(listener);
    this.listeners.set(type, records);
  }

  removeEventListener(type: string, listener: AndroidImageListener | null): void {
    if (!listener) return;
    const records = (this.listeners.get(type) ?? []).filter(item => item !== listener);
    if (records.length) this.listeners.set(type, records);
    else this.listeners.delete(type);
  }

  decode(): Promise<void> {
    if (this.complete) return this.__auroraAndroidImageId ? Promise.resolve() : Promise.reject(new Error('Image decode failed'));
    return new Promise((resolve, reject) => {
      const onload = () => { this.removeEventListener('load', onload); this.removeEventListener('error', onerror); resolve(); };
      const onerror = () => { this.removeEventListener('load', onload); this.removeEventListener('error', onerror); reject(new Error('Image decode failed')); };
      this.addEventListener('load', onload);
      this.addEventListener('error', onerror);
    });
  }

  private dispatch(type: 'load' | 'error', error?: unknown): void {
    const event = { type, target: this, currentTarget: this, error };
    const property = type === 'load' ? this.onload : this.onerror;
    try {
      if (typeof property === 'function') property.call(this, event);
      else property?.handleEvent(event);
    } catch { /* Event listener errors do not change the network result. */ }
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      try {
        if (typeof listener === 'function') listener.call(this, event);
        else listener.handleEvent(event);
      } catch { /* Event listener errors do not change the network result. */ }
    }
  }
}

host.Image = AndroidRasterImage;
host.window.Image = AndroidRasterImage;

let activeEngine: RenderEngine | null = null;
let nativeDocumentGeneration = 0;
const inspector = new AndroidInspector(() => activeEngine);
let activeRecorder: CanvasRecorder | null = null;
let lastNativeTapTarget: { tag: string; id: string } | null = null;
let pendingNavigation: string | null = null;
let disposingActivePage = false;

function invalidateAndroidTextMeasurements(reflow: boolean): void {
  invalidateActiveTextBackend();
  invalidateTextMetrics();
  if (reflow && !disposingActivePage) activeEngine?.invalidate('layout');
}

function clearActivePage() {
  nativeDocumentGeneration++;
  inspector.reset();
  disposingActivePage = true;
  try {
    disposeStylesheetLoads();
    androidFontFaceSet.clear();
    if (activeEngine) activeEngine.destroy();
  } finally {
    disposingActivePage = false;
    activeGuestRuntime = null;
    androidScheduler.dispose();
    activeEngine = null;
    activeRecorder = null;
    invalidateActiveTextBackend = () => {};
    pendingNavigation = null;
  }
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
    focusedTag: focused?.tagName ?? null,
    focusedId: focused?.id ?? null,
    lastTapTargetTag: lastNativeTapTarget?.tag ?? null,
    lastTapTargetId: lastNativeTapTarget?.id ?? null,
  });
}

function scheduledCallbackFailure(error: unknown): Error {
  if (error instanceof Error) return error;
  const value = error as { name?: unknown; message?: unknown; stack?: unknown } | null;
  const name = value && typeof value.name === 'string' ? value.name : typeof error;
  const message = value && typeof value.message === 'string' ? value.message : String(error);
  const stack = value && typeof value.stack === 'string' ? value.stack.slice(0, 4096) : '';
  return new Error(`Android scheduler callback threw ${name}: ${message}${stack ? `\n${stack}` : ''}`);
}

function dispatchPointerInputs(type: string, pointerEvents: unknown, repaint = true): string {
  if (!activeRecorder) throw new Error('No Aurora page is loaded');
  if (!['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].includes(type)) {
    throw new TypeError('Unsupported Android pointer event');
  }
  if (!Array.isArray(pointerEvents) || pointerEvents.length > 10) {
    throw new TypeError('Android pointer event batch is invalid');
  }
  activeRecorder.resetCommands();
  try {
    for (const value of pointerEvents) {
      if (!value || typeof value !== 'object') throw new TypeError('Android pointer sample is invalid');
      const sample = value as Record<string, unknown>;
      const pointerId = Number(sample.pointerId);
      const clientX = Number(sample.clientX);
      const clientY = Number(sample.clientY);
      if (!Number.isSafeInteger(pointerId) || pointerId < 1 ||
          !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
        throw new TypeError('Android pointer coordinates or identifier are invalid');
      }
      const pointerType = sample.pointerType === 'pen' ? 'pen' : 'touch';
      activeRecorder.dispatchHostEvent(type, {
        clientX, clientY, screenX: Number(sample.screenX) || 0, screenY: Number(sample.screenY) || 0,
        pointerId, pointerType, isPrimary: !!sample.isPrimary,
        width: Math.max(1, Number(sample.width) || 1), height: Math.max(1, Number(sample.height) || 1),
        pressure: Math.max(0, Math.min(1, Number(sample.pressure) || 0)),
        button: Number(sample.button ?? (type === 'pointerup' || type === 'pointercancel' ? -1 : 0)),
        buttons: Math.max(0, Math.min(1, Number(sample.buttons) || 0)),
        cancelable: type !== 'pointercancel',
      });
    }
  } catch (error: any) {
    throw new Error(`Android pointer event dispatch failed: ${error?.message ?? String(error)}`);
  }
  return repaint ? repaintActivePage('pointer') : '';
}

host.AuroraAndroid = Object.freeze({
  async load(html: string | null, width: number, height: number, url: string, luaOnly = false): Promise<string> {
    let loadPhase = 'page reset';
    let styleGcCollections = 0;
    let styleGcReclaimedBytes = 0;
    let styleGcLastDiagnostic = '';
    const collectStyleGc = () => {
      if (typeof nativeStyleGcBoundary !== 'function') return;
      const collected = nativeStyleGcBoundary();
      if (typeof collected === 'string') {
        const memory = /^(\d+)>(\d+)\/(\d+)$/.exec(collected);
        if (memory) {
          styleGcCollections++;
          styleGcReclaimedBytes += Math.max(0, Number(memory[1]) - Number(memory[2]));
          styleGcLastDiagnostic = collected;
        }
      }
    };
    nativeResourceDiagnostics.length = 0;
    clearActivePage();
    // The JNI evaluation-entry GC runs before the old document is detached.
    // Reclaim it now, before allocating the next DOM/cascade.
    collectStyleGc();
    moduleScriptRequests = 0;
    const recorder = new CanvasRecorder(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)), nativeCanvasRead?.bind(host));
    const textBackend = createAndroidTextBackend(nativeTextMeasure);
    invalidateActiveTextBackend = () => textBackend.invalidateCache();
    const engine = new RenderEngine({
      canvas: recorder.canvas,
      viewport: { width, height },
      dpr: 1,
      textBackend,
      mediaBackendFactory: null,
      mediaUnavailableReason: 'Android native media playback and adaptive streaming are not yet supported; the media element is rendered without a decoder.',
      compositorPixelReadback: nativeCanvasRead ? CanvasRecorder.readCompositorPixels : undefined,
      scheduler,
      networkBackend,
      scriptRuntimeFactory: androidPageRuntime,
      styleBatchBoundary: collectStyleGc,
      layoutBatchBoundary: collectStyleGc,
      deferInitialPaint: true,
      luaModuleFactory: typeof nativeLuaModuleFactory === 'function' ? nativeLuaModuleFactory.bind(host) : undefined,
      storageBackends: typeof nativeLuaModuleFactory === 'function'
        ? { local: createAndroidLuaStorageBackend(() => activeEngine?.currentUrl ?? url, androidStorageBridge) }
        : undefined,
      pageScripting: {
        javascript: !luaOnly && typeof nativeGuestEval === 'function' && typeof nativeGuestDispose === 'function',
        lua: typeof nativeLuaModuleFactory === 'function',
      },
      showScrollbars: false,
      mediaFeatures: { pointer: 'coarse', anyPointer: ['coarse'], hover: 'none', anyHover: 'none', scripting: typeof nativeLuaModuleFactory === 'function' || (!luaOnly && typeof nativeGuestEval === 'function' && typeof nativeGuestDispose === 'function') ? 'enabled' : 'none', displayMode: 'standalone' },
    });
    lastNativeTapTarget = null;
    activeRecorder = recorder;
    activeEngine = engine;
    engine.navigate = (target: string) => {
      const resolved = resolveAndroidResourceUrl(target, engine.currentUrl);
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
      loadPhase = 'document request and parse';
      if (html === null) await engine.loadUrl(url);
      else await engine.loadDocument(html, url);
      if (engine.loadError) {
        loadPhase = 'document network request or initial rendering';
        throw new Error(engine.loadError);
      }
      engine.document?.addEventListener('mousedown', (event: any) => {
        const target = event?.target;
        lastNativeTapTarget = {
          tag: typeof target?.tagName === 'string' ? target.tagName : '',
          id: typeof target?.id === 'string' ? target.id : '',
        };
      });
      if (engine.document) {
        loadPhase = 'document image loading';
        await engine.resources.loadDocumentImages(engine.document, engine.currentUrl);
        recorder.resetCommands();
        loadPhase = 'initial layout';
        engine.flushLayout(phase => {
          loadPhase = phase === 'style' ? 'initial style computation' : 'initial layout';
        }, collectStyleGc);
        loadPhase = 'initial paint';
        engine.paint();
      }
      loadPhase = 'display-list serialization';
      return recorder.toJSON();
    } catch (error: any) {
      if (activeEngine === engine) {
        try { clearActivePage(); } catch { /* Preserve the original load failure. */ }
      }
      // A hard-cap allocation failure can surface as a null rejection.
      // Re-arm the native collector before formatting diagnostics.
      try { collectStyleGc(); } catch { /* The original error remains authoritative. */ }
      const detail = error instanceof Error
        ? `${error.name}: ${error.message}`
        : error === null ? 'null rejection (possible native heap exhaustion)' : error === undefined ? 'undefined rejection' : String(error);
      const status = engine.status ? `; Aurora status=${engine.status}` : '';
      const styleProgress = engine.styleElementsVisited > 0
        ? `; style elements visited/computed=${engine.styleElementsVisited}/${engine.styleElementsComputed}` : '';
      const styleGc = styleGcCollections > 0
        ? `; Android platform GC collections=${styleGcCollections}, reclaimed=${styleGcReclaimedBytes}, last before/after/limit=${styleGcLastDiagnostic}`
        : '';
      throw new Error(`Android page load failed during ${loadPhase}${status}${styleProgress}${styleGc}: ${detail}`);
    }
  },
  // Native comparison synchronization exchanges only root CSS-pixel coordinates.
  // It intentionally does not expose a guest RPC or synthesize wheel/touch events.
  getRootScroll() {
    const engine = activeEngine;
    if (!engine?.document || !engine.rootBox) return null;
    const maxX = Math.max(0, engine.documentWidth - engine.viewport.width);
    const maxY = Math.max(0, engine.documentHeight - engine.viewport.height);
    if (![engine.rootScroll.x, engine.rootScroll.y, maxX, maxY].every(Number.isFinite)) return null;
    return { generation: nativeDocumentGeneration, x: engine.rootScroll.x, y: engine.rootScroll.y, maxX, maxY };
  },
  setRootScroll(generation: number, x: number, y: number): string | null {
    const engine = activeEngine;
    if (!engine?.document || !activeRecorder || !Number.isSafeInteger(generation) ||
        generation !== nativeDocumentGeneration || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    engine.flushLayout();
    const maxX = Math.max(0, engine.documentWidth - engine.viewport.width);
    const maxY = Math.max(0, engine.documentHeight - engine.viewport.height);
    if (!Number.isFinite(maxX) || !Number.isFinite(maxY)) return null;
    const nx = Math.max(0, Math.min(maxX, x)), ny = Math.max(0, Math.min(maxY, y));
    // Use the same root-scroll behavior as the web comparison (instant, scroll
    // snapping and genuine scroll events). Never align by a percentage.
    activeRecorder.resetCommands();
    engine.setRootScroll(nx, ny, { behavior: 'instant', userInitiated: true });
    return repaintActivePage('comparison scroll');
  },
  inspectAt(x: number, y: number) { return inspector.at(x, y); },
  inspectSelect(generation: number, id: number) { return inspector.select(generation, id); },
  inspectTree(generation?: number, parentId = 0, offset = 0) { return inspector.tree(generation, parentId, offset); },
  inspectMetadata() { return inspector.metadata(); },
  inspectClear() { return inspector.clear(); },
  inspectConsole() { return inspector.console(); },
  inspectEdit(generation: number, nodeId: number, ruleId: number, name: string, value: string, important: boolean, original?: {index:number;name:string;value:string;important:boolean}) {
    if (!activeRecorder) throw new Error('No Aurora page is loaded');
    const selection = inspector.edit(generation, nodeId, ruleId, name, value, important, original);
    activeRecorder.resetCommands();
    return { selection, display: repaintActivePage('DevTools style edit') };
  },
  async inspectEvaluate(language: string, source: string) {
    const engine = activeEngine, generation = nativeDocumentGeneration;
    if (!engine || !activeRecorder) throw new Error('No Aurora page is loaded');
    if (typeof source !== 'string' || !source.trim() || source.length > 16384) throw new Error('Invalid console command');
    if (language !== 'js' && language !== 'lua') throw new Error('Invalid console language');
    const prefix = language === 'js' ? 'JS' : 'Lua';
    engine.log('> ' + prefix + ' ' + source.slice(0, 2048), 'info', 'engine');
    let success = false;
    try {
      let result: string | null;
      if (language === 'js') {
        if (typeof nativeGuestEval !== 'function' || typeof nativeGuestDispose !== 'function') throw new Error('JavaScript no disponible');
        const runtime = await engine.ensureScriptRuntime(true);
        if (!(runtime instanceof AndroidGuestScriptRuntime)) throw new Error('JavaScript no disponible');
        if (engine !== activeEngine || generation !== nativeDocumentGeneration) throw new Error('Documento reemplazado');
        result = runtime.evaluateConsole(source);
      } else {
        if (!engine.luaRuntime && !await engine.runLuaScript('', '<aurora-devtools-lua>')) throw new Error('Lua no disponible');
        if (engine !== activeEngine || generation !== nativeDocumentGeneration || !engine.luaRuntime) throw new Error('Documento reemplazado');
        result = engine.luaRuntime.evaluateConsole(source);
      }
      if (result !== null) engine.log(prefix + ' ← ' + result, 'log', 'engine');
      success = true;
    } catch (error: any) {
      engine.log(prefix + ' ! ' + String(error?.message ?? error).slice(0, 4096), 'error', 'engine');
    }
    if (engine !== activeEngine || generation !== nativeDocumentGeneration || !activeRecorder) return null;
    activeRecorder.resetCommands();
    return { success, display: repaintActivePage('DevTools console'), entries: inspector.console() };
  },

  /** Diagnostic-only test overlay. Do not distribute or merge. No raw document, text, URLs, attributes or JS source in this projection. */
  getModernDiagnostic() {
    const engine = activeEngine, doc = engine?.document, recorder = activeRecorder;
    if (!engine || !doc || !recorder) return { available: false };
    const tagNames = new Set(['html','head','body','main','header','footer','nav','section','article','aside','div','span','h1','h2','h3','p','a','form','input','button','label','select','textarea','ul','ol','li','img','svg','path','g','canvas','script','style','link','meta','title','noscript','template','iframe','video','audio','picture','source','br','strong','small']);
    const tag = (el:any) => { const t=String(el?.tagName??'').toLowerCase();return tagNames.has(t)?t:'other'; };
    const size = (v:any) => typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e6?Math.round(v*10)/10:null;
    const enumValue = (value:any,allowed:string[]) => allowed.includes(String(value))?String(value):'other';
    const summary = (el:any,depth=0,parent='') => {
      const style=el?._computedStyle,box=el?._primaryBox;
      const v = (name:string)=>style?.get?.(name);
      const boxSummary=box?{x:size(box.x),y:size(box.y),w:size(box.width),h:size(box.height)}:null;
      return {tag:tag(el),depth,parent,children:Math.min(4096,el?.children?.length??0),
        hiddenAttribute:el?.hasAttribute?.('hidden')===true, ariaHidden:el?.getAttribute?.('aria-hidden')==='true',
        style:style?{display:enumValue(v('display'),['none','block','inline','inline-block','flex','inline-flex','grid','inline-grid','contents','table','list-item','flow-root']),
          visibility:enumValue(v('visibility'),['visible','hidden','collapse']),
          opacity:size(Number(v('opacity'))),
          contentVisibility:enumValue(v('content-visibility'),['visible','hidden','auto']),
          position:enumValue(v('position'),['static','relative','absolute','fixed','sticky']),
          overflowX:enumValue(v('overflow-x'),['visible','hidden','clip','scroll','auto']),
          overflowY:enumValue(v('overflow-y'),['visible','hidden','clip','scroll','auto']),
          transformed:v('transform')!=='none',
          colorTransparent:v('color')==='transparent',fontSize:size(style.fontSizePx)}:null,
        geometry:boxSummary};
    };
    const counts:Record<string,number>={},hiddenReasons:Record<string,number>={};
    let visited=0,styleCount=0,boxes=0,visibleBoxes=0,interactive=0,visibleInteractive=0,textNodes=0,nonemptyTextNodes=0;
    const nodes:any[]=[],stack:Array<{el:any,depth:number,parent:string,hidden:boolean}>=[];
    if(doc.documentElement)stack.push({el:doc.documentElement,depth:0,parent:'',hidden:false});
    const vx=engine.rootScroll.x,vy=engine.rootScroll.y,vw=engine.viewport.width,vh=engine.viewport.height;
    while(stack.length&&visited<4096){
      const {el,depth,parent,hidden:ancestorHidden}=stack.pop()!;
      visited++;const t=tag(el);counts[t]=(counts[t]??0)+1;
      const st=el._computedStyle,box=el._primaryBox;
      if(st)styleCount++;if(box)boxes++;
      const ownHidden=st?.get?.('display')==='none'||st?.get?.('visibility')==='hidden'||st?.get?.('visibility')==='collapse'||Number(st?.get?.('opacity'))===0||st?.get?.('content-visibility')==='hidden';
      const hidden=ancestorHidden||ownHidden;
      if(ownHidden)hiddenReasons.displayOrVisibilityOrOpacity=(hiddenReasons.displayOrVisibilityOrOpacity??0)+1;
      const intersects=!!box&&box.width>0&&box.height>0&&box.x+box.width>vx&&box.y+box.height>vy&&box.x<vx+vw&&box.y<vy+vh;
      if(intersects&&!hidden)visibleBoxes++;
      const interactiveTag=['input','button','form','textarea','select','a'].includes(t);
      if(interactiveTag){interactive++;if(intersects&&!hidden)visibleInteractive++;}
      for(const c of Array.from(el.childNodes??[]).slice(0,256) as any[]){if(c.nodeType===3){textNodes++;if(String(c.nodeValue??'').trim())nonemptyTextNodes++;}}
      if(nodes.length<64&&(depth<=4||interactiveTag||t==='main'||t==='svg')&&!['script','style','path','meta','link','g'].includes(t))nodes.push({...summary(el,depth,parent),ancestorHidden,intersects});
      if(depth<24){const kids=Array.from(el.children??[]).slice(0,512);for(let i=kids.length-1;i>=0;i--)stack.push({el:kids[i],depth:depth+1,parent:t,hidden});}
    }
    const scripts=doc.getElementsByTagName('script').slice(0,512), scriptKinds:Record<string,number>={};
    for(const script of scripts){
      const raw=(script.getAttribute('type')??'').toLowerCase().trim();
      const kind=raw==='module'?'module':!raw||['text/javascript','application/javascript'].includes(raw)?'classic':raw==='application/json'||raw==='application/ld+json'?'json':'other';
      const key=kind+(script.getAttribute('src')?'External':'Inline');scriptKinds[key]=(scriptKinds[key]??0)+1;
    }
    const errorCategories:Record<string,number>={}, missingApis:Record<string,number>={};
    for(const entry of engine.consoleEntries.slice(-128)){
      if(entry.level!=='error'&&entry.level!=='warn')continue;
      const message=entry.parts.filter(p=>typeof p==='string').join(' ').slice(0,1024);
      const category=/ReferenceError/.test(message)?'ReferenceError':/TypeError/.test(message)?'TypeError':/SyntaxError/.test(message)?'SyntaxError':/RangeError/.test(message)?'RangeError':/budget|limit|timed? ?out/i.test(message)?'budgetOrTimeout':/not supported|unsupported|not implemented/i.test(message)?'unsupported':/failed to load|no se pudo cargar|network|HTTP \d{3}/i.test(message)?'networkOrLoad':/Error/.test(message)?'Error':'other';
      const key=entry.level+':'+category;errorCategories[key]=(errorCategories[key]??0)+1;
      const missing=/\b([A-Za-z_$][A-Za-z0-9_$.]{0,60}) (?:is not defined|is not a function)\b/.exec(message);
      if(missing&&Object.keys(missingApis).length<24)missingApis[missing[1]]=(missingApis[missing[1]]??0)+1;
    }
    const resources=nativeResourceDiagnostics.slice(-64).map(item=>({destination:enumValue(item.destination,['document','stylesheet','svg','script','module','image','font','fetch','other']),status:item.status??null,mime:item.diagnosticMime??null,bytes:item.diagnosticBytes??null,error:item.error?'transportError':null}));
    const commands:Record<string,number>={};
    let commandCount=0;
    const visit=(list:any[],level=0)=>{if(level>8)return;for(const cmd of list){if(++commandCount>10000)return;const op=enumValue(cmd.op,['clear','rect','text','line','path','save','restore','clip','image']);commands[op]=(commands[op]??0)+1;const nested=cmd.__sourceSnapshot?.commands;if(Array.isArray(nested))visit(nested,level+1);}};
    visit(recorder.commands);
    return {available:true,viewport:{w:size(vw),h:size(vh)},documentSize:{w:size(engine.documentWidth),h:size(engine.documentHeight)},
      root:doc.documentElement?summary(doc.documentElement):null,body:doc.body?summary(doc.body):null,
      counts,visited,styleCount,boxes,visibleBoxes,interactive,visibleInteractive,textNodes,nonemptyTextNodes,hiddenReasons,nodes,
      stylesheetCount:engine.styleSheets.length,scriptKinds,scriptEvaluations:engine.scriptEvaluations,moduleEvaluations:engine.moduleScriptEvaluations,moduleRequests:moduleScriptRequests,guestActive:!!activeGuestRuntime,
      errorCategories,missingApis,resources,stylesheetAdmissions:completedStylesheetLoadDiagnostics.slice(-8).map(item=>({outcome:enumValue(item.outcome,['loaded','http-error','rejected','cancelled','error','success','timeout']),status:item.responseStatus??null,length:item.responseLength??null,retries:item.retries??0})),commandCount,commands};
  },
  getResourceDiagnostics(): ResourceDiagnostic[] { return nativeResourceDiagnostics.slice(); },
  getPageErrors(): string[] {
    if (!activeEngine) return [];
    return activeEngine.consoleEntries
      .filter(entry => entry.level === 'error')
      .slice(-16)
      .map(entry => entry.parts.map(part => typeof part === 'string' ? part : String(part)).join(' ').slice(0, 4096));
  },
  getPageConsole(): Array<{ level: string; source: string; message: string }> {
    if (!activeEngine) return [];
    return activeEngine.consoleEntries.slice(-24).map(entry => ({
      level: String(entry.level), source: String(entry.source),
      message: entry.parts.map(part => typeof part === 'string' ? part : String(part)).join(' ').slice(0, 4096),
    }));
  },
  getEngineWarnings(): string[] {
    if (!activeEngine) return [];
    return activeEngine.consoleEntries
      .filter(entry => entry.source === 'engine' && entry.level === 'warn')
      .slice(-8)
      .map(entry => entry.parts.map(part => typeof part === 'string' ? part : String(part)).join(' ').slice(0, 512));
  },
  getEngineFontDiagnostics(): { sheets: number; rules: number; parsedRules: number; remoteRules: number; registeredFaces: number; loadedFaces: number } {
    const sheets = activeEngine?.styleSheets ?? [];
    let rules = 0, parsedRules = 0, remoteRules = 0;
    for (const sheet of sheets) {
      for (const rule of sheet.rules) {
        rules++;
        if ('family' in rule && typeof rule.src === 'string') {
          parsedRules++;
          if (/\burl\s*\(/i.test(rule.src)) remoteRules++;
        }
      }
    }
    const faces = [...androidFontFaces];
    return { sheets: sheets.length, rules, parsedRules, remoteRules, registeredFaces: faces.length,
      loadedFaces: faces.filter(face => face.status === 'loaded').length };
  },
  getImageDecodeDiagnostics() { return activeGuestRuntime?.imageDecodeDiagnostics() ?? []; },
  getModuleDiagnostics(): { scriptTags: number; moduleTags: number; externalModuleTags: number; moduleRequests: number; scriptEvaluations: number; moduleEvaluations: number } {
    const scripts = activeEngine?.document?.getElementsByTagName('script') ?? [];
    const modules = scripts.filter(script => (script.getAttribute('type') ?? '').trim().toLowerCase() === 'module');
    return {
      scriptTags: scripts.length,
      moduleTags: modules.length,
      externalModuleTags: modules.filter(script => !!script.getAttribute('src')).length,
      moduleRequests: moduleScriptRequests,
      scriptEvaluations: activeEngine?.scriptEvaluations ?? 0,
      moduleEvaluations: activeEngine?.moduleScriptEvaluations ?? 0,
    };
  },
  getStylesheetDiagnostics(): {
    active: number;
    queued: number;
    requests: Array<{ state: string; retries: number; started: boolean; timerPending: boolean; aborted: boolean }>;
    replacements: Array<{ state: string; stage: string; loaderCalls: number }>;
    recentLoads: Array<{
      outcome: string; retries: number; responseStatus: number | null; responseLength: number | null;
      inputKind: string | null; baseKind: string | null; resolvedKind: string | null;
    }>;
  } {
    return {
      active: activeStylesheetLoads,
      queued: pendingStylesheetLoads.length,
      requests: [...activeStylesheetRequests].slice(0, 8).map(request => ({
        state: request.state,
        retries: request.startAttempts,
        started: request.requestId !== undefined,
        timerPending: request.timer !== undefined,
        aborted: !!request.signal?.aborted,
      })),
      replacements: activeGuestRuntime?.stylesheetReplacementDiagnostics() ?? [],
      recentLoads: completedStylesheetLoadDiagnostics.slice(-8),
    };
  },
  setVisibilityState(state: 'visible' | 'hidden'): string {
    if (state !== 'visible' && state !== 'hidden') throw new TypeError('Document visibility state must be visible or hidden');
    pageVisibilityState = state;
    activeGuestRuntime?.setVisibilityState(state);
    return state;
  },
  scrollAt(x: number, y: number, deltaX: number, deltaY: number, dispatchWheel = true,
           pointerMoves: unknown[] = []): string {
    if (!activeRecorder) throw new Error('No Aurora page is loaded');
    if (!Array.isArray(pointerMoves) || pointerMoves.length > 10) throw new TypeError('Android pointer move batch is invalid');
    if (pointerMoves.length > 0) dispatchPointerInputs('pointermove', pointerMoves, false);
    else dispatchPointerInputs('pointermove', [{
      clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true,
      width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
    }], false);
    if (dispatchWheel) activeRecorder.dispatchHostEvent('wheel', {
      clientX: x, clientY: y, deltaX, deltaY, deltaMode: 0, cancelable: true,
    });
    return repaintActivePage('scroll');
  },
  pointerEvent(type: string, x: number, y: number, buttons: number): string {
    return dispatchPointerInputs(type, [{
      clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true,
      width: 1, height: 1, pressure: buttons ? 0.5 : 0,
      button: 0, buttons, cancelable: type !== 'pointercancel',
    }]);
  },
  pointerEvents(type: string, pointerEvents: unknown): string {
    return dispatchPointerInputs(type, pointerEvents);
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
  consumeNavigation(): string {
    const address = pendingNavigation;
    pendingNavigation = null;
    return address ?? '';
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
  runScheduledFrame(id: number, timestamp: number): string {
    if (!activeEngine || !activeRecorder) return 'null';
    activeRecorder.resetCommands();
    try {
      if (!androidScheduler.dispatchFrame(Number(id), Number(timestamp))) {
        return 'null';
      }
      const displayList = activeRecorder.toJSON();
      return displayList === '[]' ? 'null' : displayList;
    } catch (error) {
      throw scheduledCallbackFailure(error);
    }
  },
  runScheduledTimer(id: number): string {
    if (!activeEngine || !activeRecorder) return 'null';
    activeRecorder.resetCommands();
    try {
      if (!androidScheduler.dispatchTimer(Number(id))) return 'null';
      const displayList = activeRecorder.toJSON();
      return displayList === '[]' ? 'null' : displayList;
    } catch (error) {
      throw scheduledCallbackFailure(error);
    }
  },
  dispatchGuestRpc(requestJson: string): string {
    if (!activeGuestRuntime) return JSON.stringify({ __auroraError: 'Android page runtime is not ready' });
    return activeGuestRuntime.dispatchGuestRpc(requestJson);
  },
  close(): void {
    clearActivePage();
  },
});
