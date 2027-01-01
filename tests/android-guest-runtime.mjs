import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import vm from 'node:vm';
import { build } from 'esbuild';
import { getQuickJS } from 'quickjs-emscripten';

const bundle = await build({
  stdin: {
    contents: `
      export { AndroidGuestScriptRuntime } from './android/engine/guest-runtime.ts';
      export { Document } from './src/engine/dom/nodes.ts';
      export { domHooks } from './src/engine/dom/nodes.ts';
      export { EngineEvent, dispatchEvent } from './src/engine/events/events.ts';
      export { CanvasRecorder } from './android/engine/canvas-recorder.ts';
      export { InputController } from './src/engine/events/input.ts';
      export { HTMLParser } from './src/engine/html/parser.ts';
      export { parseStylesheet } from './src/engine/css/parser.ts';
    `,
    resolveDir: process.cwd(),
    sourcefile: 'android-guest-runtime-test.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
const { AndroidGuestScriptRuntime, Document, domHooks, EngineEvent, dispatchEvent, CanvasRecorder, InputController, parseStylesheet } = await import(moduleUrl);
globalThis.window = { devicePixelRatio: 1 };
assert.equal(typeof domHooks.parseFragment, 'function', 'HTML parser fragment hook is installed for DOM API tests');

const document = new Document();
const html = document.createElement('html');
const head = document.createElement('head');
const body = document.createElement('body');
document.documentElement = html;
document.head = head;
document.body = body;
document.appendChild(html);
html.appendChild(head);
html.appendChild(body);

const scheduledTimers = new Map();
const scheduledFrames = new Map();
let nextScheduledId = 1;
const scheduler = {
  setTimeout(callback) { const id = nextScheduledId++; scheduledTimers.set(id, callback); return id; },
  clearTimeout(id) { scheduledTimers.delete(id); },
  setInterval(callback) { const id = nextScheduledId++; scheduledTimers.set(id, callback); return id; },
  clearInterval(id) { scheduledTimers.delete(id); },
  requestFrame(callback) { const id = nextScheduledId++; scheduledFrames.set(id, callback); return id; },
  cancelFrame(id) { scheduledFrames.delete(id); },
  now() { return 100; },
};

const engine = {
  document,
  viewport: { width: 320, height: 600 },
  listeners: new Map(),
  logEntries: [],
  log(message, level = 'log', source = 'page') { this.logEntries.push({ message, level, source }); },
  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(callback);
    return () => this.listeners.get(event)?.delete(callback);
  },
  emit(event, value) { for (const callback of this.listeners.get(event) ?? []) callback(value); },
  requestPaint() { this.invalidate('paint'); },
  scheduleTimeout(callback, delayMs) { return scheduler.setTimeout(callback, delayMs); },
  currentUrl: 'https://aurora.test/page',
  styleSheets: [{
    url: 'https://aurora.test/styles.css', layerOrder: [], rules: [
      { selectorText: '.card', declarations: [
        { prop: 'color', value: 'teal', important: true },
        { prop: 'font-size', value: '18px', important: false },
      ] },
      { name: 'fade', frames: [
        { offset: 0, declarations: [{ prop: 'opacity', value: '0', important: false }] },
        { offset: 1, declarations: [{ prop: 'opacity', value: '1', important: false }] },
      ] },
    ],
  }],
  textBackend: {
    measureText(text, style) { return Array.from(text).length * style.size * 0.5 + Math.max(0, Array.from(text).length - 1) * style.letterSpacing; },
    fontMetrics() { return { ascent: 8, descent: 2, lineHeight: 12, xHeight: 6 }; },
  },
  layoutEngine: { fontStyleOf(style) { return style ?? {}; } },
  viewportWidth: 320,
  rootScroll: { x: 0, y: 0 },
  resources: {
    imageCache: new Map(),
    pendingImages: new Map(),
    onImageSettled() { this.imageSettledCount = (this.imageSettledCount ?? 0) + 1; },
    resolveUrl(url, base) { return new URL(url, base).href; },
    loadImage(url) { this.lastImageUrl = url; return Promise.resolve({ src: url, naturalWidth: 16, naturalHeight: 8, __auroraAndroidImageId: 'c'.repeat(64) }); },
  },
  navigate(url) { this.lastNavigation = url; },
  evaluateMediaQuery(query) { return query.includes('min-width: 500px') && this.viewportWidth >= 500; },
  getComputedStyleInfo(element) { return { computed: { color: element.style.getPropertyValue('color') || 'rgb(0, 0, 0)' } }; },
  invalidate(kind) { this.lastInvalidation = kind; },
  setStyleSheetDisabled(sheet, disabled) {
    sheet.disabled = disabled;
    this.lastDisabledStyleSheet = sheet;
    this.invalidate('style');
    return true;
  },
  replaceStyleSheetRules(sheet, cssText) {
    const parsed = parseStylesheet(cssText, sheet.url);
    sheet.rules.splice(0, sheet.rules.length,
      ...parsed.rules.filter(rule => !('type' in rule && rule.type === 'import')));
    sheet.layerOrder = parsed.layerOrder;
    this.lastReplacedStyleSheet = sheet;
    this.invalidate('style');
    return true;
  },
  async replaceStyleSheetRulesAsync(sheet, cssText, { signal, loadStylesheetText } = {}) {
    this.lastAsyncReplacedStyleSheet = sheet;
    if (signal?.aborted) return false;
    const parsed = parseStylesheet(cssText, sheet.url);
    const rules = [];
    for (const rule of parsed.rules) {
      if (rule?.type !== 'import') { rules.push(rule); continue; }
      const url = new URL(rule.url, sheet.url).href;
      const importedText = loadStylesheetText
        ? await loadStylesheetText(url, { signal, initiatorUrl: sheet.url })
        : '.cssom-mock-import { color: blue; }';
      this.lastAsyncStylesheetText = importedText;
      this.lastAsyncStylesheetUrl = url;
      rules.push(...parseStylesheet(importedText ?? '', url).rules);
    }
    sheet.rules.splice(0, sheet.rules.length, ...rules);
    sheet.layerOrder = parsed.layerOrder;
    this.invalidate('style');
    return true;
  },
  isStyleSheetActive(sheet) {
    const media = String(sheet.mediaText ?? '');
    return !sheet.disabled && (!media.includes('min-width: 500px') || this.viewportWidth >= 500);
  },
  setStyleSheetMedia(sheet, mediaText) {
    sheet.mediaText = mediaText;
    if (sheet.ownerNode) {
      if (mediaText) sheet.ownerNode.setAttribute('media', mediaText);
      else sheet.ownerNode.removeAttribute('media');
    }
    this.lastMediaStyleSheet = sheet;
    this.invalidate('style');
    return true;
  },
  flushLayout() {},
  setRootScroll(x, y) { this.rootScroll = { x, y }; },
  setElementScroll(element, x, y) { element._primaryBox.scroll.x = x; element._primaryBox.scroll.y = y; },
  scrollElementIntoView(element, options) { this.scrolledIntoView = { element, options }; },
  documentTextOffset(target, targetOffset) {
    let total = 0;
    const visit = node => {
      if (node === target) {
        if (node.nodeType === 3 || node.nodeType === 8) total += Math.min(Math.max(0, targetOffset), node.data.length);
        else for (const child of node.childNodes.slice(0, Math.max(0, targetOffset))) total += child.textContent.length;
        return true;
      }
      if (node.nodeType === 3) { total += node.data.length; return false; }
      for (const child of node.childNodes) if (visit(child)) return true;
      return false;
    };
    visit(document);
    return total;
  },
  setSelectionPaintRange(start, end) { this.selectionPaintRange = start == null || end == null ? null : { start, end }; },
};
const stylesheetOwner = document.createElement('style');
stylesheetOwner.setAttribute('title', 'Aurora fixture stylesheet');
head.appendChild(stylesheetOwner);
engine.styleSheets[0].ownerNode = stylesheetOwner;
engine.input = {
  requestSubmit(form, submitter) {
    if (submitter && submitter.tagName !== 'button') {
      const error = new Error('Invalid form submitter');
      error.name = 'InvalidStateError';
      throw error;
    }
    engine.lastRequestSubmit = { form, submitter };
    dispatchEvent(form, new EngineEvent('submit', { bubbles: true, cancelable: true, submitter }));
  },
  submit(form) { engine.lastDirectSubmit = form; },
};
const context = vm.createContext({});
let disposedNativeRuntime = false;
let runtime;
let nextFakeFetchId = 200;
const cancelledFetches = [];
const startedPageRequests = new Map();
const canvasReadbackCalls = [];
const localStorageBacking = new Map();
const nativeModuleEvaluations = [];
const storageBridge = {
  load(origin, offset) {
    const entries = [...(localStorageBacking.get(origin) ?? new Map()).entries()];
    const nextOffset = Math.min(offset + 32, entries.length);
    return { entries: entries.slice(offset, nextOffset), nextOffset, done: nextOffset >= entries.length };
  },
  set(origin, key, value) {
    if (!localStorageBacking.has(origin)) localStorageBacking.set(origin, new Map());
    localStorageBacking.get(origin).set(key, value);
  },
  remove(origin, key) { localStorageBacking.get(origin)?.delete(key); },
  clear(origin) { localStorageBacking.get(origin)?.clear(); },
};
const fetchBridge = {
  start(url, method, requestOptions) {
    const id = nextFakeFetchId++;
    startedPageRequests.set(id, { url, method, options: JSON.parse(requestOptions), polls: 0 });
    return id;
  },
  poll(id) {
    const request = startedPageRequests.get(id);
    if (++request.polls === 1) return null;
    if (request.url.includes('/binary-echo')) {
      const bodyBase64 = request.options.bodyBase64 ?? '';
      return {
        status: 200, statusText: 'OK', url: request.url, redirected: false, type: 'basic',
        headers: { 'content-type': 'application/octet-stream' }, bodyBase64,
        bodyLength: request.options.bodyLength,
      };
    }
    if (request.url.includes('/binary')) return {
      status: 200, statusText: 'OK', url: request.url, redirected: false, type: 'basic',
      headers: { 'content-type': 'application/octet-stream' }, bodyBase64: 'AP9Bw6k=', bodyLength: 5,
    };
    if (request.url.includes('cross-origin')) return {
      status: 200, statusText: 'OK', url: request.url, redirected: false, type: 'basic', headers: {},
      bodyBase64: Buffer.from('private').toString('base64'), bodyLength: Buffer.byteLength('private'),
    };
    const requestBody = request.options.hasBody
      ? Buffer.from(request.options.bodyBase64 ?? '', 'base64').toString('utf8') : '';
    const body = request.method === 'GET' ? '{"api":"ready"}' : `created:${requestBody}`;
    return {
      status: 200, statusText: 'OK', url: request.url, redirected: false, type: 'basic',
      headers: { 'content-type': request.method === 'GET' ? 'application/json' : 'text/plain' },
      bodyBase64: Buffer.from(body).toString('base64'), bodyLength: Buffer.byteLength(body),
    };
  },
  cancel(id) { cancelledFetches.push(id); },
};
const fakeFonts = new Map();
const fakeFontPollCounts = new Map();
const cryptoRandomLengths = [];
const cryptoDigestCalls = [];
let nextCryptoByte = 0;
const cryptoBridge = {
  randomBytes(length) {
    cryptoRandomLengths.push(length);
    const bytes = Buffer.alloc(length);
    for (let index = 0; index < length; index++) bytes[index] = nextCryptoByte++ & 255;
    return bytes.toString('base64');
  },
  digest(algorithm, base64Input) {
    cryptoDigestCalls.push({ algorithm, encodedLength: base64Input.length });
    return createHash(algorithm.toLowerCase().replace('-', ''))
      .update(Buffer.from(base64Input, 'base64'))
      .digest('base64');
  },
};
const nativeTextDecoderStates = new Map();
const nativeTextDecoderBridge = {
  canonicalize(label, fatal, ignoreBOM) {
    return new TextDecoder(label, { fatal, ignoreBOM }).encoding;
  },
  decode(id, label, fatal, ignoreBOM, encoded, expectedLength, stream) {
    const bytes = Buffer.from(encoded, 'base64');
    assert.equal(bytes.length, expectedLength, 'native TextDecoder receives bounded bytes');
    let record = nativeTextDecoderStates.get(id);
    if (record) assert.deepEqual([record.label, record.fatal, record.ignoreBOM], [label, fatal, ignoreBOM]);
    if (!record) record = { label, fatal, ignoreBOM, decoder: new TextDecoder(label, { fatal, ignoreBOM }) };
    try {
      const output = record.decoder.decode(bytes, { stream });
      if (stream) nativeTextDecoderStates.set(id, record);
      else nativeTextDecoderStates.delete(id);
      return output;
    } catch (error) {
      nativeTextDecoderStates.delete(id);
      throw error;
    }
  },
  release(id) { nativeTextDecoderStates.delete(id); },
};
const imageDecodeCalls = [];
const imageDecodeBridge = {
  start(url, contentType, dataBase64, length) {
    imageDecodeCalls.push({ url, contentType, bytes: Buffer.from(dataBase64, 'base64'), length });
    return 900 + imageDecodeCalls.length;
  },
  poll(id) {
    const call = imageDecodeCalls[id - 901];
    assert.ok(call, 'Blob image decoding polls its asynchronous Android request');
    return { status: 200, statusText: 'OK', url: call.url, redirected: false, type: 'basic', headers: {},
      body: JSON.stringify({ id: 'd'.repeat(64), width: 16, height: 8 }) };
  },
  cancel(id) { imageDecodeCalls.push({ cancelled: id }); },
};
let synchronousFontLoads = 0;
let nextFakeFontId = 1;
const fontBridge = {
  create(family, source, descriptors) {
    const id = nextFakeFontId++;
    fakeFonts.set(id, { family, source, descriptors, status: 'unloaded', registered: false });
    return id;
  },
  startLoad(id) {
    const face = fakeFonts.get(id);
    face.status = 'loading';
    fakeFontPollCounts.set(id, 0);
    return id;
  },
  pollLoad(id, requestId) {
    assert.equal(requestId, id, 'guest font polling retains its bounded native request ID');
    const face = fakeFonts.get(id);
    const polls = (fakeFontPollCounts.get(id) ?? 0) + 1;
    fakeFontPollCounts.set(id, polls);
    if (polls === 1) return null;
    if (face.family === 'Broken Aurora') { face.status = 'error'; return face.status; }
    face.status = 'loaded';
    return face.status;
  },
  load(id) { synchronousFontLoads++; const face = fakeFonts.get(id); face.status = 'loaded'; return face.status; },
  add(id) { fakeFonts.get(id).registered = true; },
  delete(id) { fakeFonts.get(id).registered = false; return true; },
  size() { return [...fakeFonts.values()].filter(face => face.registered).length; },
  check(font) {
    const family = String(font).match(/\d+(?:\.\d+)?px\s+(.+)$/)?.[1]?.replace(/^['"]|['"]$/g, '').toLowerCase();
    return ![...fakeFonts.values()].some(face => face.family.toLowerCase() === family && face.status !== 'loaded');
  },
  loadMatching(font) {
    const family = String(font).match(/\d+(?:\.\d+)?px\s+(.+)$/)?.[1]?.replace(/^['"]|['"]$/g, '').toLowerCase();
    for (const face of fakeFonts.values()) if (face.family.toLowerCase() === family) face.status = 'loaded';
    return [...fakeFonts.values()].filter(face => face.family.toLowerCase() === family).length;
  },
  dispose() { fakeFonts.clear(); },
};
context.__auroraGuestRpc = request => runtime.dispatchGuestRpc(request);
let guestBootstrapSource = null;
runtime = new AndroidGuestScriptRuntime(
  engine,
  (source, filename, module = false, origin = '') => {
    if (filename === '<aurora-android-bootstrap>') guestBootstrapSource = source;
    if (module) { nativeModuleEvaluations.push({ source, filename, origin }); return undefined; }
    return vm.runInContext(source, context, { filename, timeout: 5000 });
  },
  () => { disposedNativeRuntime = true; },
  scheduler,
  fetchBridge,
  (...args) => {
    canvasReadbackCalls.push(args);
    const pixels = Buffer.alloc(args[3] * args[4] * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([255, 0, 0, 255], offset);
    return pixels.toString('base64');
  },
  fontBridge,
  cryptoBridge,
  nativeTextDecoderBridge,
  imageDecodeBridge,
  async (url, { signal, initiatorUrl } = {}) => {
    if (signal?.aborted) return null;
    engine.lastStylesheetTextRequest = { url, initiatorUrl };
    return '.cssom-mock-import { color: blue; }';
  },
  storageBridge,
);
const runtimeErrors = [];
runtime.onError = (error, source) => runtimeErrors.push({ message: String(error?.message ?? error), source });

assert.equal(typeof guestBootstrapSource, 'string', 'the Android runtime installs its isolated guest bootstrap');
const bootstrapSourceBytes = Buffer.byteLength(guestBootstrapSource, 'utf8');
assert.ok(bootstrapSourceBytes > 256 * 1024 && bootstrapSourceBytes <= 384 * 1024,
  `the privileged Android bootstrap (${bootstrapSourceBytes} bytes) fits its dedicated native source cap`);
const quickJsModule = await getQuickJS();
const quickJsRuntime = quickJsModule.newRuntime();
quickJsRuntime.setMemoryLimit(16 * 1024 * 1024);
quickJsRuntime.setMaxStackSize(512 * 1024);
const quickJsContext = quickJsRuntime.newContext();
try {
  const guestRpc = quickJsContext.newFunction('__auroraGuestRpc', () => quickJsContext.newString('null'));
  quickJsContext.setProp(quickJsContext.global, '__auroraGuestRpc', guestRpc);
  guestRpc.dispose();
  const evaluateQuickJs = source => {
    const outcome = quickJsContext.evalCode(source, '<aurora-android-bootstrap-test>');
    if (outcome.error) {
      const detail = quickJsContext.dump(outcome.error);
      outcome.error.dispose();
      throw new Error(`QuickJS Android guest bootstrap failed: ${JSON.stringify(detail)}`);
    }
    const value = quickJsContext.dump(outcome.value);
    outcome.value.dispose();
    return value;
  };
  evaluateQuickJs(guestBootstrapSource);
  const guestGlobals = JSON.parse(evaluateQuickJs(
    "JSON.stringify(['document','console','fetch','XMLHttpRequest','FormData','location','navigator','DOMException','EventTarget','AbortController','AbortSignal'].map(key=>[key,typeof globalThis[key]]))",
  ));
  assert.deepEqual(guestGlobals, [
    ['document', 'object'], ['console', 'object'], ['fetch', 'function'],
    ['XMLHttpRequest', 'function'], ['FormData', 'function'], ['location', 'object'],
    ['navigator', 'object'], ['DOMException', 'function'], ['EventTarget', 'function'],
    ['AbortController', 'function'], ['AbortSignal', 'function'],
  ], 'QuickJS guest bootstrap must install page globals over its built-in read-only navigator');
  assert.equal(evaluateQuickJs(
    "(()=>{const controller=new AbortController(),reason=new DOMException('cancelled','AbortError');let events=0,target=false;"
      + "controller.signal.addEventListener('abort',event=>{events++;target=event instanceof Event&&event.target===controller.signal});"
      + "controller.abort(reason);controller.abort();const left=new AbortController(),right=new AbortController(),"
      + "combined=AbortSignal.any([left.signal,right.signal]);let combinedEvents=0;combined.addEventListener('abort',()=>combinedEvents++);"
      + "right.abort(reason);left.abort();return String(controller.signal instanceof EventTarget&&controller.signal.reason===reason"
      + "&&events===1&&target&&combined.aborted&&combined.reason===reason&&combinedEvents===1)})()",
  ), 'true', 'QuickJS Android bootstrap must install working EventTarget, DOMException, and AbortSignal globals');
} finally {
  quickJsContext.dispose();
  quickJsRuntime.dispose();
}

runtime.evalModule('import { helper } from "./helper.js"; export { helper };', 'https://aurora.test/app.js');
assert.deepEqual(nativeModuleEvaluations, [{
  source: 'import { helper } from "./helper.js"; export { helper };',
  filename: 'https://aurora.test/app.js',
  origin: 'https://aurora.test',
}], 'Android guest module evaluation preserves its URL and page origin for the native loader');

runtime.evalScript(`
  const randomBytes = new Uint8Array(8);
  const randomView = randomBytes.subarray(2, 7);
  const returnedRandomView = crypto.getRandomValues(randomView);
  const uuid = crypto.randomUUID();
  let dataViewError = '', floatArrayError = '', quotaError = '';
  try { crypto.getRandomValues(new DataView(new ArrayBuffer(4))); } catch (error) { dataViewError = error.name; }
  try { crypto.getRandomValues(new Float32Array(1)); } catch (error) { floatArrayError = error.name; }
  try { crypto.getRandomValues(new Uint8Array(65537)); } catch (error) { quotaError = error.name; }
  const zeroLength = new Uint8Array(0);
  const emptyRandomView = crypto.getRandomValues(zeroLength);
  globalThis.cryptoResult = [isSecureContext, window.isSecureContext, crypto === window.crypto,
    Object.prototype.toString.call(crypto), returnedRandomView === randomView, randomBytes.join(','),
    uuid, dataViewError, floatArrayError, quotaError, emptyRandomView === zeroLength].join('|');
`);
assert.ok('cryptoResult' in context,
  `guest secure crypto script failed: ${JSON.stringify(runtimeErrors)}`);
const cryptoResult = vm.runInContext('cryptoResult', context).split('|');
assert.deepEqual(cryptoResult.slice(0, 5), ['true', 'true', 'true', '[object Crypto]', 'true'],
  'Web Crypto exposes an immutable Crypto object and recognizes HTTPS as a secure context');
assert.equal(cryptoResult[5], '0,0,0,1,2,3,4,0',
  'getRandomValues fills only the requested integer typed-array view');
assert.match(cryptoResult[6], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  'randomUUID sets the RFC 4122 version 4 and variant bits');
assert.deepEqual(cryptoResult.slice(7), ['TypeError', 'TypeError', 'QuotaExceededError', 'true'],
  'getRandomValues rejects DataView, floating views and oversized requests, while accepting empty arrays');
assert.deepEqual(cryptoRandomLengths, [5, 16],
  'guest cryptographic requests use the native secure random bridge and skip zero length arrays');
runtime.evalScript(`
  const digestBuffer = new Uint8Array([0, 97, 98, 99, 0]);
  Promise.all([
    crypto.subtle.digest({ name: 'sHa-256' }, new DataView(digestBuffer.buffer, 1, 3)),
    crypto.subtle.digest('SHA-1', new Uint8Array([97, 98, 99]).buffer),
    crypto.subtle.digest('SHA-512', new Uint8Array(0)),
    crypto.subtle.digest('SHA-256', new Uint8Array(20_000)),
    crypto.subtle.digest('MD5', new Uint8Array(0)).then(() => 'missing-error', error => error.name),
  ]).then(([sha256, sha1, sha512, chunkedSha256, unsupported]) => {
    const toHex = buffer => Array.from(new Uint8Array(buffer), value => value.toString(16).padStart(2, '0')).join('');
    globalThis.cryptoDigestResult = [toHex(sha256), toHex(sha1), toHex(sha512), toHex(chunkedSha256), unsupported,
      Object.prototype.toString.call(crypto.subtle), [...digestBuffer].join(',')].join('|');
  });
`);
await new Promise(resolve => setImmediate(resolve));
assert.ok('cryptoDigestResult' in context,
  `guest SubtleCrypto digest script failed: ${JSON.stringify(runtimeErrors)}`);
const cryptoDigestResult = vm.runInContext('cryptoDigestResult', context).split('|');
assert.equal(cryptoDigestResult[0], 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'SubtleCrypto.digest supports algorithm objects and DataView byte offsets');
assert.equal(cryptoDigestResult[1], 'a9993e364706816aba3e25717850c26c9cd0d89d',
  'SubtleCrypto.digest supports ArrayBuffer input and SHA-1');
assert.equal(cryptoDigestResult[2], createHash('sha512').digest('hex'),
  'SubtleCrypto.digest supports SHA-512 and empty buffers');
assert.equal(cryptoDigestResult[3], createHash('sha256').update(Buffer.alloc(20_000)).digest('hex'),
  'SubtleCrypto digest transfer chunks larger BufferSource values without corrupting base64 boundaries');
assert.deepEqual(cryptoDigestResult.slice(4), ['NotSupportedError', '[object SubtleCrypto]', '0,97,98,99,0'],
  'SubtleCrypto rejects unsupported algorithms, identifies itself, and leaves input unchanged');
assert.deepEqual(cryptoDigestCalls.map(call => call.algorithm), ['SHA-256', 'SHA-1', 'SHA-512', 'SHA-256'],
  'SubtleCrypto sends only allowlisted digest algorithms to its secure platform provider');
runtime.evalScript(`(() => {
  const encoder = new TextEncoder();
  const encoded = encoder.encode('Aé😀' + String.fromCharCode(0xD800));
  const shortDestination = new Uint8Array(4);
  const shortWrite = encoder.encodeInto('A😀B', shortDestination);
  const exactDestination = new Uint8Array(5);
  const exactWrite = encoder.encodeInto('A😀B', exactDestination);
  const decoder = new TextDecoder('UTF8');
  const windowsDecoder = new TextDecoder('iso-8859-1');
  const utf16leDecoder = new TextDecoder('utf-16le');
  const utf16beDecoder = new TextDecoder('utf-16be');
  const decoderView = new DataView(new Uint8Array([0, 0xC3, 0xA9, 0]).buffer, 1, 2);
  const streamDecoder = new TextDecoder();
  const firstChunk = streamDecoder.decode(new Uint8Array([0xF0, 0x9F]), { stream: true });
  const secondChunk = streamDecoder.decode(new Uint8Array([0x98, 0x80]));
  const utf16StreamDecoder = new TextDecoder('utf-16le');
  const utf16FirstChunk = utf16StreamDecoder.decode(new Uint8Array([65]), { stream: true });
  const utf16SecondChunk = utf16StreamDecoder.decode(new Uint8Array([0]));
  const boundaryBytes = new Uint8Array(8193); boundaryBytes.fill(65); boundaryBytes.set([0xF0, 0x9F, 0x98, 0x80], 8189);
  const boundaryDecoded = new TextDecoder().decode(boundaryBytes);
  let fatalError = '', encoderDestinationError = '', decoderSourceError = '', unsupportedEncodingError = '', replacementEncodingError = '', decoderLimitError = '';
  try { new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xFF])); } catch (error) { fatalError = error.name; }
  try { encoder.encodeInto('text', new Uint8ClampedArray(4)); } catch (error) { encoderDestinationError = error.name; }
  try { decoder.decode('not bytes'); } catch (error) { decoderSourceError = error.name; }
  try { new TextDecoder('not-an-encoding'); } catch (error) { unsupportedEncodingError = error.name; }
  try { new TextDecoder('replacement'); } catch (error) { replacementEncodingError = error.name; }
  try { new TextDecoder().decode(new Uint8Array(524289)); } catch (error) { decoderLimitError = error.name; }
  globalThis.textEncodingResult = [encoder.encoding, Object.prototype.toString.call(encoder),
    [...encoded].join(','), shortWrite.read + ',' + shortWrite.written + ':' + [...shortDestination].join(','),
    exactWrite.read + ',' + exactWrite.written + ':' + [...exactDestination].join(','),
    decoder.encoding, decoder.fatal, decoder.ignoreBOM, Object.prototype.toString.call(decoder),
    decoder.decode(encoded.slice(0, 7)), decoder.decode(decoderView), firstChunk, secondChunk,
    new TextDecoder().decode(new Uint8Array([0xEF, 0xBB, 0xBF, 65])),
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array([0xEF, 0xBB, 0xBF, 65])),
    new TextDecoder().decode(new Uint8Array([0xE0, 0x80, 0x80])),
    fatalError, encoderDestinationError, decoderSourceError, unsupportedEncodingError, replacementEncodingError,
    windowsDecoder.encoding, windowsDecoder.decode(new Uint8Array([128])),
    utf16leDecoder.encoding + ':' + utf16leDecoder.decode(new Uint8Array([65, 0])),
    utf16beDecoder.encoding + ':' + utf16beDecoder.decode(new Uint8Array([0, 65])),
    utf16FirstChunk, utf16SecondChunk, boundaryDecoded.length + ':' + boundaryDecoded.endsWith('😀'), decoderLimitError].join('|');
})();`);
assert.ok('textEncodingResult' in context,
  `guest TextEncoder/TextDecoder script failed: ${JSON.stringify(runtimeErrors)}`);
assert.deepEqual(vm.runInContext('textEncodingResult', context).split('|'), [
  'utf-8', '[object TextEncoder]', '65,195,169,240,159,152,128,239,191,189', '1,1:65,0,0,0',
  '3,5:65,240,159,152,128', 'utf-8', 'false', 'false', '[object TextDecoder]', 'Aé😀', 'é', '', '😀', 'A',
  '\uFEFFA', '���', 'TypeError', 'TypeError', 'TypeError', 'RangeError', 'RangeError', 'windows-1252', '€',
  'utf-16le:A', 'utf-16be:A', '', 'A', '8191:true', 'TypeError',
], 'TextEncoder/TextDecoder support WHATWG encodings, bounded input, BOM policy, fatal errors and streamed chunks');
runtime.evalScript(`(() => {
  const file = new File(['hello'], 'résumé.txt', { type: 'text/plain', lastModified: 123 });
  const fields = new FormData(); fields.append('upload', file); fields.set('latest', file);
  const replacementName = new File([], String.fromCharCode(0xD800)).name;
  globalThis.fileApiResult = [file instanceof File, file instanceof Blob, Object.prototype.toString.call(file),
    file.name, file.type, file.size, file.lastModified, fields.get('upload') === file,
    fields.get('latest') === file, replacementName].join('|');
})();`);
assert.deepEqual(vm.runInContext('fileApiResult', context).split('|'), [
  'true', 'true', '[object File]', 'résumé.txt', 'text/plain', '5', '123', 'true', 'true', '�',
], 'File extends Blob with immutable metadata and USVString names accepted by FormData');
engine.currentUrl = 'http://example.invalid/page';
runtime.evalScript(`globalThis.insecureCryptoResult = [isSecureContext, typeof crypto.randomUUID, typeof crypto.subtle].join('|');`);
assert.equal(vm.runInContext('insecureCryptoResult', context), 'false|undefined|undefined',
  'secure-only Web Crypto methods are absent on ordinary HTTP origins');
const deniedInsecureDigest = JSON.parse(runtime.dispatchGuestRpc(JSON.stringify({
  op: 'crypto.digest.start', algorithm: 'SHA-256', length: 0,
})));
assert.equal(deniedInsecureDigest.__auroraErrorName, 'SecurityError',
  'the host bridge enforces Web Crypto secure-context restrictions even for direct guest RPC calls');
engine.currentUrl = 'http://127.0.0.1:4174/page';
runtime.evalScript(`globalThis.loopbackCryptoResult = [isSecureContext, typeof crypto.randomUUID].join('|');`);
assert.equal(vm.runInContext('loopbackCryptoResult', context), 'true|function',
  'HTTP loopback is treated as a secure context');
engine.currentUrl = 'https://aurora.test/page';

runtime.evalScript(`
  const card = document.createElement('section');
  card.id = 'card';
  card.classList.add('active');
  card.style.color = 'rgb(1, 2, 3)';
  card.textContent = 'Aurora guest';
  document.body.appendChild(card);
  document.querySelector('#card').setAttribute('data-ready', 'yes');
`);
const card = document.getElementById('card');
assert.ok(card, `guest DOM construction is reflected into Aurora (${JSON.stringify(runtimeErrors)})`);
assert.equal(card.textContent, 'Aurora guest');
assert.equal(card.getAttribute('data-ready'), 'yes');
assert.equal(card.classList.contains('active'), true);
assert.equal(card.style.getPropertyValue('color'), 'rgb(1, 2, 3)');
runtime.evalScript(`
  const computed = getComputedStyle(card);
  computed.color = 'black';
  globalThis.computedStyleApiResult = [computed.length > 0, computed.item(0), computed[0],
    computed.item(99999), computed.getPropertyPriority('color'), computed.color,
    computed['color'], Object.keys(computed).includes('display'),
    Object.prototype.toString.call(computed), computed.color].join('|');
`);
assert.equal(vm.runInContext('computedStyleApiResult', context),
  'true|display|display|||rgb(1, 2, 3)|rgb(1, 2, 3)|true|[object CSSStyleDeclaration]|rgb(1, 2, 3)',
  'getComputedStyle exposes Aurora property enumeration, indexed names, priority reads and read-only computed values');
card._computedStyle = {
  get(property) {
    if (property === 'width') return 'calc(40px + 60px)';
    if (property === 'font-stretch') return 'calc(75% + 12.5%)';
    return '';
  },
  boxSizing: 'content-box', fontSizePx: 16, rootFontSizeRef: 16,
  viewportRef: { width: 320, height: 600 }, queryContainerSizes: null,
};
card._primaryBox = {
  width: 100, height: 20, contentW: 100, contentH: 20,
  display: 'block', positioned: 'static', isAtomicInline: false,
};
const originalComputedInfoForSizing = engine.getComputedStyleInfo;
engine.getComputedStyleInfo = element => element === card
  ? { computed: { width: element._computedStyle.get('width') } }
  : originalComputedInfoForSizing(element);
runtime.evalScript(`globalThis.androidResolvedSizingResult = [getComputedStyle(card).width,
  getComputedStyle(card).getPropertyValue('width')].join('|');`);
assert.equal(vm.runInContext('androidResolvedSizingResult', context), '100px|100px',
  'Android guest computedStyle.get delegates sizing resolution to the CSS-owned boundary');
runtime.evalScript(`globalThis.androidResolvedFontStretch = [getComputedStyle(card).fontStretch,
  getComputedStyle(card).getPropertyValue('font-stretch')].join('|');`);
assert.equal(vm.runInContext('androidResolvedFontStretch', context), '87.5%|87.5%',
  'Android guest computedStyle delegates font-stretch calculation resolution to the shared CSS helper');
engine.getComputedStyleInfo = originalComputedInfoForSizing;
const originalStyleEngineForCustomProperty = engine.styleEngine;
engine.styleEngine = {
  getComputedCustomPropertyValue(style, property) {
    return property === '--android-registered' ? style.customProps.get(property) ?? '' : '';
  },
};
card._computedStyle.customProps = new Map([['--android-registered', '6px']]);
runtime.evalScript(`globalThis.androidRegisteredCustomProperty = getComputedStyle(card).getPropertyValue('--android-registered');`);
assert.equal(vm.runInContext('androidRegisteredCustomProperty', context), '6px',
  'Android guest custom-property CSSOM delegates to the CSS-owned registration resolver');
engine.styleEngine = originalStyleEngineForCustomProperty;
runtime.evalScript(`
  const sheets = document.styleSheets;
  const sheet = sheets.item(0);
  const rules = sheet.cssRules;
  const styleRule = rules.item(0);
  const keyframes = rules.item(1);
  const keyframe = keyframes.cssRules.item(0);
  globalThis.cssomResult = [sheets instanceof CSSStyleSheetList, sheets.length, sheets[0] === sheet,
    sheets.item(99), Object.prototype.toString.call(sheets), sheet instanceof CSSStyleSheet,
    sheet.href, sheet.ownerNode === document.querySelector('style'), sheet.title,
    sheet.ownerNode.sheet === sheet, 'sheet' in sheet.ownerNode,
    sheet.cssRules === rules, rules instanceof CSSRuleList, rules.length,
    styleRule instanceof CSSStyleRule, styleRule.type === CSSRule.STYLE_RULE, styleRule.selectorText,
    styleRule.style.length, styleRule.style.item(0), styleRule.style.getPropertyValue('color'),
    styleRule.style.getPropertyPriority('color'), styleRule.parentStyleSheet === sheet,
    keyframes instanceof CSSKeyframesRule, keyframes.name, keyframe instanceof CSSKeyframeRule,
    keyframe.keyText, keyframe.style.getPropertyValue('opacity'), styleRule.cssText].join('|');
`);
assert.equal(vm.runInContext('cssomResult', context),
  'true|1|true||[object StyleSheetList]|true|https://aurora.test/styles.css|true|Aurora fixture stylesheet|true|true|true|true|2|true|true|.card|2|color|teal|important|true|true|fade|true|0%|0|.card { color: teal !important; font-size: 18px; }',
  'document.styleSheets exposes live CSSStyleSheet/CSSRuleList wrappers, nested keyframes, CSSRule identity and declarations');
runtime.evalScript(`
  {
    const sheet = document.styleSheets.item(0);
    const originalKeyframes = sheet.cssRules.item(1);
    const insertedIndex = sheet.insertRule('.injected { color: purple; }', 1);
    const insertedRule = sheet.cssRules.item(insertedIndex);
    const initialColor = insertedRule.style.getPropertyValue('color');
    const lengthAfterInsert = sheet.cssRules.length;
    insertedRule.style.setProperty('background-color', 'red', 'important');
    const removedColor = insertedRule.style.removeProperty('color');
    insertedRule.style.borderTopWidth = '2px';
    const styleMutationResult = [removedColor, insertedRule.style.getPropertyValue('background-color'),
      insertedRule.style.getPropertyPriority('background-color'), insertedRule.style.borderTopWidth,
      insertedRule.style.length, insertedRule.style.item(0), insertedRule.style.item(1)].join(':');
    insertedRule.style.cssText = 'color: green; font-weight: 700;';
    const cssTextMutationResult = [insertedRule.style.cssText, insertedRule.style.length,
      insertedRule.style.color, insertedRule.style.fontWeight].join(':');
    let importError = '';
    let rangeError = '';
    let syntaxError = '';
    try { sheet.insertRule('@import url(\"https://aurora.test/extra.css\")', 0); } catch (error) { importError = error.name; }
    try { sheet.deleteRule(99); } catch (error) { rangeError = error.name; }
    try { sheet.insertRule('.first { color: red; } .second { color: blue; }', 0); } catch (error) { syntaxError = error.name; }
    sheet.deleteRule(insertedIndex);
    const keyframesIndex = sheet.insertRule('@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }', 0);
    const insertedKeyframes = sheet.cssRules.item(keyframesIndex);
    const insertedKeyframesResult = [insertedKeyframes instanceof CSSKeyframesRule, insertedKeyframes.name,
      insertedKeyframes.cssRules.length, insertedKeyframes.parentStyleSheet === sheet].join(':');
    sheet.deleteRule(keyframesIndex);
    globalThis.cssomMutationResult = [insertedIndex, insertedRule instanceof CSSStyleRule,
      insertedRule.selectorText, initialColor, lengthAfterInsert,
      sheet.cssRules.length, sheet.cssRules.item(1) === originalKeyframes, importError, rangeError,
      syntaxError, styleMutationResult, cssTextMutationResult, insertedKeyframesResult, sheet.cssRules.length].join('|');
  }
`);
assert.ok('cssomMutationResult' in context,
  `CSSStyleSheet mutation script failed: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('cssomMutationResult', context),
  '1|true|.injected|purple|3|2|true|NotSupportedError|IndexSizeError|SyntaxError|purple:red:important:2px:2:background-color:border-top-width|color: green; font-weight: 700;:2:green:700|true:pulse:2:true|2',
  'CSSStyleSheet.insertRule/deleteRule update Aurora rules, invalidate styles, and validate unsupported imports and indexes');
assert.equal(engine.lastInvalidation, 'style',
  'CSSStyleSheet rule edits invalidate Aurora style and layout state');
assert.equal(vm.runInContext('document.styleSheets.item(0).cssRules.item(1).name', context), 'fade',
  'deleting an inserted CSS rule restores the following live CSSRuleList entry');
runtime.evalScript(`
  {
    const rules = document.styleSheets.item(0).cssRules;
    const styleRule = rules.item(0);
    const keyframe = rules.item(1).cssRules.item(0);
    styleRule.selectorText = '.active-card';
    let selectorError = '';
    try { styleRule.selectorText = 'div['; } catch (error) { selectorError = error.name; }
    keyframe.keyText = '25%';
    let keyTextError = '';
    try { keyframe.keyText = '110%'; } catch (error) { keyTextError = error.name; }
    const result = [styleRule === rules.item(0), styleRule.selectorText, selectorError,
      keyframe.keyText, keyTextError].join('|');
    styleRule.selectorText = '.card';
    keyframe.keyText = '0%';
    globalThis.cssomRuleSetResult = result + '|' + styleRule.selectorText + '|' + keyframe.keyText;
  }
`);
assert.ok('cssomRuleSetResult' in context,
  `CSSRule property mutation script failed: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('cssomRuleSetResult', context),
  'true|.active-card|SyntaxError|25%|SyntaxError|.card|0%',
  'CSSStyleRule.selectorText and single-offset CSSKeyframeRule.keyText are writable and validated');
assert.equal(engine.lastInvalidation, 'style',
  'CSSRule selector/keyText changes invalidate Aurora styles and layout');
runtime.evalScript(`
  {
    const sheet = document.styleSheets.item(0);
    const initialDisabled = sheet.disabled;
    sheet.disabled = true;
    const disabledRead = sheet.disabled;
    sheet.disabled = false;
    globalThis.cssomDisabledResult = [initialDisabled, disabledRead, sheet.disabled].join('|');
  }
`);
assert.equal(vm.runInContext('cssomDisabledResult', context), 'false|true|false',
  'CSSStyleSheet.disabled reads and writes the live stylesheet state');
assert.equal(engine.lastDisabledStyleSheet, engine.styleSheets[0],
  'CSSStyleSheet.disabled routes through Aurora so rendering can skip the disabled stylesheet');
assert.equal(engine.lastInvalidation, 'style',
  'enabling or disabling a CSSStyleSheet invalidates styles and layout');
runtime.evalScript(`(() => {
  const sheet = document.styleSheets.item(0);
  const media = sheet.media;
  const sameMediaList = sheet.media === media;
  const emptyState = [media instanceof MediaList, Object.prototype.toString.call(media), media.length,
    media.item(0), 'media' in sheet].join('|');
  media.mediaText = '(min-width: 500px)';
  const sourceMedia = sheet.ownerNode.media;
  const minimumWidth = media.item(0);
  media.appendMedium('screen');
  const appended = [media.length, media[1], media.mediaText].join('|');
  let missingMedium = '';
  try { media.deleteMedium('print'); } catch (error) { missingMedium = error.name; }
  media.deleteMedium('(min-width: 500px)');
  const afterDelete = media.mediaText;
  media.mediaText = '';
  globalThis.cssomMediaResult = [sameMediaList, emptyState, sourceMedia, minimumWidth,
    appended, missingMedium, afterDelete, media.length, sheet.ownerNode.media].join('|');
})()`);
assert.equal(vm.runInContext('cssomMediaResult', context),
  'true|true|[object MediaList]|0||true|(min-width: 500px)|(min-width: 500px)|2|screen|(min-width: 500px), screen|NotFoundError|screen|0|',
  'CSSStyleSheet.media exposes a live MediaList with indexed media, source-element reflection, mutation and NotFoundError');
assert.equal(engine.lastMediaStyleSheet, engine.styleSheets[0],
  'MediaList mutation routes through Aurora to update stylesheet conditions');
assert.equal(engine.isStyleSheetActive(engine.styleSheets[0]), true,
  'clearing MediaList mediaText restores the stylesheet');
runtime.evalScript(`
  {
    const sheet = document.styleSheets.item(0);
    const index = sheet.insertRule('@keyframes editable { from { opacity: 0; } to { opacity: 1; } }', 0);
    const keyframes = sheet.cssRules.item(index);
    const initialLength = keyframes.cssRules.length;
    keyframes.appendRule('50% { opacity: 0.5; }');
    const found = keyframes.findRule('50%');
    const appended = keyframes.cssRules.item(2);
    const foundResult = [found === appended, found.keyText, found.style.opacity,
      found.parentRule === keyframes, keyframes.cssRules.length, 'appendRule' in keyframes,
      'findRule' in keyframes, 'deleteRule' in keyframes].join(':');
    let syntaxError = '';
    try { keyframes.appendRule('110% { opacity: 0.25; }'); } catch (error) { syntaxError = error.name; }
    let missingArgumentError = '';
    try { keyframes.appendRule(); } catch (error) { missingArgumentError = error.name; }
    keyframes.deleteRule('50%');
    const deleteResult = [keyframes.cssRules.length, keyframes.findRule('50%'),
      keyframes.findRule('bogus'), syntaxError, missingArgumentError].join(':');
    sheet.deleteRule(index);
    globalThis.cssomKeyframesResult = [initialLength, foundResult, deleteResult,
      sheet.cssRules.length].join('|');
  }
`);
assert.ok('cssomKeyframesResult' in context,
  `CSSKeyframesRule mutation script failed: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('cssomKeyframesResult', context),
  '2|true:50%:0.5:true:3:true:true:true|2:::SyntaxError:TypeError|2',
  'CSSKeyframesRule append/find/delete exposes stable CSSKeyframeRule objects and rejects invalid frame input');
runtime.evalScript(`
  const orderParent = document.createElement('div');
  const beforeNode = document.createElement('span');
  beforeNode.id = 'node-before';
  const afterNode = document.createElement('span');
  const nestedNode = document.createTextNode('nested');
  beforeNode.appendChild(nestedNode);
  orderParent.append(beforeNode, afterNode);
  const queryNodes = orderParent.querySelectorAll('span');
  const elementChildren = orderParent.children;
  const tagChildren = orderParent.getElementsByTagName('span');
  const childNodes = orderParent.childNodes;
  document.body.appendChild(orderParent);
  const detachedA = document.createElement('i');
  const detachedB = document.createElement('i');
  const svgNode = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const namespacedRoot = document.createElementNS('urn:aurora', 'scope:root');
  namespacedRoot.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:scope', 'urn:aurora');
  const namespacedChild = document.createElementNS('urn:aurora', 'scope:child');
  namespacedRoot.appendChild(namespacedChild);
  const defaultNamespaceNode = document.createElementNS('urn:default', 'item');
  const fragmentNode = document.createDocumentFragment();
  const commentNode = document.createComment('node interface');
  const deepClone = orderParent.cloneNode(true);
  globalThis.nodeInterfaceApiResult = [
    document instanceof Node, document instanceof Document, document instanceof HTMLDocument,
    card instanceof Node, card instanceof Element, card instanceof HTMLElement,
    svgNode instanceof Node, svgNode instanceof Element, svgNode instanceof SVGElement,
    !(svgNode instanceof HTMLElement), nestedNode instanceof Text,
    nestedNode instanceof CharacterData, commentNode instanceof Comment,
    commentNode instanceof CharacterData, fragmentNode instanceof DocumentFragment,
    Node.ELEMENT_NODE, Node.DOCUMENT_NODE, Node.DOCUMENT_POSITION_CONTAINED_BY,
    card.ELEMENT_NODE, document.ELEMENT_NODE, Node.prototype.isPrototypeOf(card),
    Object.prototype.toString.call(card), Object.prototype.toString.call(document),
    beforeNode.isSameNode(beforeNode), !beforeNode.isSameNode(afterNode),
    beforeNode.isEqualNode(beforeNode.cloneNode(true)), !beforeNode.isEqualNode(afterNode),
    beforeNode.compareDocumentPosition(afterNode), afterNode.compareDocumentPosition(beforeNode),
    orderParent.compareDocumentPosition(nestedNode), nestedNode.compareDocumentPosition(orderParent),
    detachedA.compareDocumentPosition(detachedB), deepClone.isEqualNode(orderParent),
    !deepClone.isSameNode(orderParent), namespacedRoot.nodeName, namespacedRoot.localName,
    namespacedRoot.prefix, namespacedRoot instanceof Element,
    !(namespacedRoot instanceof SVGElement), Object.prototype.toString.call(namespacedRoot),
    Object.prototype.toString.call(svgNode), queryNodes instanceof NodeList,
    !Array.isArray(queryNodes), !(queryNodes instanceof HTMLCollection),
    queryNodes.length, queryNodes[0] === beforeNode, queryNodes.item(1) === afterNode,
    Array.from(queryNodes).length, elementChildren instanceof HTMLCollection,
    !(elementChildren instanceof NodeList), elementChildren[0] === beforeNode,
    elementChildren.namedItem('node-before') === beforeNode,
    tagChildren instanceof HTMLCollection, tagChildren.length, childNodes instanceof NodeList,
    childNodes[0] === beforeNode, Object.prototype.toString.call(queryNodes),
    Object.prototype.toString.call(elementChildren), namespacedChild.lookupNamespaceURI('scope'),
    namespacedChild.lookupPrefix('urn:aurora'), namespacedChild.isDefaultNamespace(null),
    defaultNamespaceNode.lookupNamespaceURI(null), defaultNamespaceNode.isDefaultNamespace('urn:default'),
    namespacedChild.lookupNamespaceURI('xml')
  ].join('|');
`);
assert.deepEqual(runtimeErrors, [], `Aurora Node interfaces complete without bridge errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('nodeInterfaceApiResult', context),
  'true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|1|9|16|1|1|true|[object HTMLElement]|[object HTMLDocument]|true|true|true|true|4|2|20|10|37|true|true|scope:root|root|scope|true|true|[object Element]|[object SVGElement]|true|true|true|2|true|true|2|true|true|true|true|true|2|true|true|[object NodeList]|[object HTMLCollection]|urn:aurora|scope|true|urn:default|true|http://www.w3.org/XML/1998/namespace',
  'Android exposes Aurora Node interfaces, identity, equality, namespace lookup, constants and tree order through real wrapper prototypes');
assert.equal(vm.runInContext(`(() => {
  const form = document.createElement('form'); form.id = 'guest-form-owner';
  const input = document.createElement('input');
  const select = document.createElement('select');
  const option = document.createElement('option');
  const canvas = document.createElement('canvas');
  const anchor = document.createElement('a');
  const generic = document.createElement('main');
  return [form instanceof HTMLFormElement, input instanceof HTMLInputElement,
    select instanceof HTMLSelectElement, option instanceof HTMLOptionElement,
    canvas instanceof HTMLCanvasElement, anchor instanceof HTMLAnchorElement,
    input instanceof HTMLElement, select instanceof Element,
    !(select instanceof HTMLInputElement), generic instanceof HTMLElement,
    Object.prototype.toString.call(option), Object.prototype.toString.call(canvas),
    (() => { try { new HTMLInputElement(); return false; } catch (error) { return error instanceof TypeError; } })()
  ].join('|');
})()`, context),
  'true|true|true|true|true|true|true|true|true|true|[object HTMLOptionElement]|[object HTMLCanvasElement]|true',
  'Aurora HTML elements expose specialized Web IDL interfaces, prototype inheritance, and interface tags');
assert.equal(vm.runInContext(`(() => {
  const root = document.createElement('div');
  const liveChildren = root.children;
  const liveNodes = root.childNodes;
  const liveTags = root.getElementsByTagName('span');
  const staticQuery = root.querySelectorAll('span');
  const child = document.createElement('span');
  root.appendChild(child);
  return [liveChildren.length, liveChildren.item(0) === child,
    liveChildren.item(0.5) === child, liveChildren.item(-1) === null,
    liveNodes.length, liveTags.length, liveTags.item(0) === child,
    staticQuery.length, typeof staticQuery.forEach, typeof liveChildren.forEach,
    liveChildren instanceof HTMLCollection, staticQuery instanceof NodeList,
    liveChildren === root.children, liveTags === root.getElementsByTagName('span'),
    document.forms === document.forms].join('|');
})()`, context),
  '1|true|true|true|1|1|true|0|function|undefined|true|true|true|true|true',
  'Android DOM collections are stable live objects; querySelectorAll retains a static NodeList');
assert.equal(vm.runInContext(`(() => {
  const forms = document.forms;
  const formsBefore = forms.length;
  const form = document.createElement('form'); form.id = 'live-form';
  const controls = form.elements;
  const input = document.createElement('input'); form.appendChild(input);
  const radioA = document.createElement('input'); radioA.type = 'radio'; radioA.name = 'choice'; radioA.value = 'a'; form.appendChild(radioA);
  const radioB = document.createElement('input'); radioB.type = 'radio'; radioB.name = 'choice'; radioB.value = 'b'; radioB.checked = true; form.appendChild(radioB);
  const radioGroup = controls.namedItem('choice');
  const radioValues = Array.from(radioGroup, radio => radio.value);
  const initialRadioGroupValue = radioGroup.value;
  const extraRadio = document.createElement('input'); extraRadio.type = 'radio'; extraRadio.name = 'choice'; extraRadio.value = 'c'; form.appendChild(extraRadio);
  const radioGroupIsLive = radioGroup.length === 3;
  extraRadio.remove();
  radioGroup.value = 'a';
  const radioValueWorks = radioGroup.value === 'a' && radioA.checked && !radioB.checked;
  const singleNamed = document.createElement('input'); singleNamed.name = 'solo'; form.appendChild(singleNamed);
  const select = document.createElement('select');
  const options = select.options, selectedOptions = select.selectedOptions;
  const option = document.createElement('option'); option.value = 'picked'; option.selected = true;
  select.appendChild(option); form.appendChild(select);
  const images = document.images, links = document.links, anchors = document.anchors;
  const image = document.createElement('img');
  const anchor = document.createElement('a'); anchor.id = 'live-anchor'; anchor.setAttribute('href', '#target'); anchor.setAttribute('name', 'target');
  document.body.append(form, image, anchor);
  option.defaultSelected = true;
  select.selectedIndex = -1;
  const clearedByIndex = selectedOptions.length === 0;
  form.reset();
  const resetToDefault = selectedOptions.length === 1 && option.selected;
  const result = [forms.length === formsBefore + 1, forms.namedItem('live-form') === form,
    controls instanceof HTMLFormControlsCollection, controls.length, controls[0] === input,
    radioGroup instanceof RadioNodeList, radioGroup.length,
    radioValues.includes('a') && radioValues.includes('b'),
    initialRadioGroupValue === 'b', radioGroupIsLive, radioValueWorks,
    controls.namedItem('solo') === singleNamed, controls.namedItem('missing') === null,
    options.length, options[0] === option,
    selectedOptions.length, selectedOptions[0] === option, option.selected,
    select.selectedIndex, option.index, select.value, option.defaultSelected,
    images[images.length - 1] === image,
    links.namedItem('live-anchor') === anchor, anchors.namedItem('target') === anchor,
    clearedByIndex, resetToDefault].join('|');
  form.remove(); image.remove(); anchor.remove();
  return result;
})()`, context),
  'true|true|true|5|true|true|2|true|true|true|true|true|true|1|true|1|true|true|0|0|picked|true|true|true|true|true|true',
  'Android form controls expose live named radio groups and select/link collections');
assert.equal(vm.runInContext(`(() => {
  const form = document.createElement('form'); form.id = 'external-form-owner';
  const inside = document.createElement('input'); inside.name = 'inside'; form.appendChild(inside);
  const outside = document.createElement('input'); outside.name = 'outside'; outside.setAttribute('value', 'default'); outside.setAttribute('form', form.id);
  document.body.append(form, outside);
  const elements = form.elements;
  const ownerAndCollection = outside.form === form && elements.length === 2 && elements.namedItem('outside') === outside;
  outside.value = 'edited'; form.reset();
  const resetExternal = outside.value === 'default';
  form.remove(); outside.remove();
  return [ownerAndCollection, resetExternal].join('|');
})()`, context), 'true|true',
  'Android form ownership includes controls associated from outside the form subtree');
assert.equal(vm.runInContext(`(() => {
  const form = document.createElement('form');
  const select = document.createElement('select');
  const first = new Option('First', 'first', true, false);
  const second = new Option('Second', 'second');
  document.body.appendChild(form); form.appendChild(select);
  select.add(second);
  select.add(first, 0);
  first.label = 'First label';
  const beforeRemove = [select.length, select.type, first.text, first.label,
    first.defaultSelected, first.selected, first.form === form,
    select.form === form, first instanceof Option, first instanceof HTMLOptionElement];
  select.remove(0);
  const afterRemove = select.options.length === 1 && select.options[0] === second;
  select.length = 3;
  const lengthGrew = select.length === 3 && select.options[1] instanceof HTMLOptionElement;
  select.length = 1;
  const lengthShrank = select.length === 1;
  select.remove();
  const detachedSelect = select.parentElement === null;
  form.remove();
  return [...beforeRemove, afterRemove, lengthGrew, lengthShrank, detachedSelect].join('|');
})()`, context),
  '2|select-one|First|First label|true|false|true|true|true|true|true|true|true|true',
  'HTMLSelectElement.add/remove/length and the Option constructor manipulate Aurora option nodes');
assert.equal(vm.runInContext(`(() => {
  const select = document.createElement('select');
  const options = select.options;
  const first = new Option('First', 'first');
  const second = new Option('Second', 'second');
  options.add(first); options.add(second);
  options.selectedIndex = 1;
  const initial = [options instanceof HTMLOptionsCollection,
    options instanceof HTMLCollection, Object.prototype.toString.call(options),
    options.length, options.selectedIndex, second.selected];
  options.remove(0);
  const shifted = options.length === 1 && options[0] === second && options.selectedIndex === 0;
  options.selectedIndex = -1;
  return [...initial, shifted, options.selectedIndex, select.selectedIndex].join('|');
})()`, context),
  'true|true|[object HTMLOptionsCollection]|2|1|true|true|-1|-1',
  'select.options exposes a live HTMLOptionsCollection with indexed add/remove and selection state');
assert.equal(vm.runInContext(`(() => {
  const form = document.createElement('form');
  const input = document.createElement('input'); input.defaultValue = 'initial'; input.value = 'edited'; input.defaultValue = 'new default';
  const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.defaultChecked = true;
  checkbox.checked = false; checkbox.indeterminate = true;
  const textarea = document.createElement('textarea'); textarea.defaultValue = 'first'; textarea.value = 'edited area'; textarea.defaultValue = 'reset area';
  form.append(input, checkbox, textarea); document.body.appendChild(form);
  const beforeReset = [input.defaultValue, input.value, checkbox.defaultChecked,
    checkbox.checked, checkbox.indeterminate, textarea.defaultValue, textarea.value];
  form.reset();
  const afterReset = [input.value, checkbox.checked, checkbox.indeterminate, textarea.value];
  form.remove();
  return [...beforeReset, ...afterReset].join('|');
})()`, context),
  'new default|edited|true|false|true|reset area|edited area|new default|true|false|reset area',
  'input/textarea defaults remain separate from edited values, and form reset restores values and checkbox state');
assert.equal(vm.runInContext(`(() => {
  const element = document.createElement('div');
  element.setAttribute('data-first', 'one'); element.setAttribute('title', 'old');
  const attributes = element.attributes;
  const first = attributes.getNamedItem('data-first');
  first.value = 'updated';
  const initial = [attributes instanceof NamedNodeMap, Object.prototype.toString.call(attributes),
    attributes === element.attributes, attributes.length, attributes[0].name,
    first instanceof Attr, first.ownerElement === element, element.getAttribute('data-first')];
  element.removeAttribute('data-first');
  element.setAttribute('aria-label', 'label');
  return [...initial, attributes.length, attributes.item(0).name,
    attributes.getNamedItem('missing') === null].join('|');
})()`, context),
  'true|[object NamedNodeMap]|true|2|data-first|true|true|updated|2|title|true',
  'Element.attributes exposes a live, indexed NamedNodeMap with mutable Attr values');
card._primaryBox = { x: 20, y: 35, width: 50, height: 25, display: 'block', paddingBoxW: 44, paddingBoxH: 22, scroll: { x: 2, y: 3, contentW: 60, contentH: 40 }, positioned: 'relative' };
engine.rootScroll = { x: 5, y: 7 };
runtime.evalScript(`
  card.append(' ', document.createTextNode('DOM'));
  card.scrollBy(5, 4);
  const rect = card.getBoundingClientRect();
  const selectionField = document.createElement('input'); selectionField.value = 'abcd'; selectionField.setSelectionRange(1, 3);
  globalThis.domNodeApiResult = [card.innerText, rect.left, rect.top, rect.width, card.getClientRects().length,
    card.scrollTop, card.clientWidth, card.offsetHeight, 'append' in card, 'getClientRects' in card,
    selectionField.selectionStart, selectionField.selectionEnd].join('|');
`);
assert.equal(vm.runInContext('domNodeApiResult', context), 'Aurora guest DOM|15|28|50|1|7|44|25|true|true|1|3',
  'the Android DOM facade exposes Aurora text, geometry, scrolling and selection methods');
runtime.evalScript(`
  const collectionOwner = document.createElement('div');
  const firstText = document.createTextNode('Aurora');
  const emptyText = document.createTextNode('');
  const secondText = document.createTextNode('Engine');
  collectionOwner.append(firstText, emptyText, secondText);
  const collectionChild = document.createElement('span');
  collectionChild.className = 'api-probe visible';
  collectionOwner.appendChild(collectionChild);
  document.body.appendChild(collectionOwner);
  collectionOwner.normalize();
  globalThis.domCollectionParityResult = [collectionOwner.textContent,
    collectionOwner.childNodes.length, collectionOwner.firstChild.data,
    collectionOwner.getElementsByTagName('span').length,
    collectionOwner.getElementsByClassName('api-probe').item(0) === collectionChild,
    collectionOwner.getElementsByClassName('missing').length,
    ['tagName', 'namespaceURI', 'attributes', 'ownerDocument', 'dispatchEvent',
      'addEventListener', 'removeEventListener', 'getElementsByTagName'].every(name => name in collectionChild),
    'data' in collectionChild, 'wholeText' in collectionChild,
    'data' in collectionOwner.firstChild, 'wholeText' in collectionOwner.firstChild,
    'length' in collectionOwner.firstChild].join('|');
`);
assert.deepEqual(runtimeErrors, [], `Aurora DOM collection methods complete without bridge errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('domCollectionParityResult', context), 'AuroraEngine|2|AuroraEngine|1|true|0|true|false|false|true|true|true',
  'Android exposes Aurora Element queries, recursive Node.normalize, and DOM member reflection');
runtime.evalScript(`
  const characterHost = document.createElement('div');
  const characterText = document.createTextNode('Aurora');
  const characterComment = document.createComment('note');
  characterHost.append(characterText, characterComment);
  document.body.appendChild(characterHost);
  characterText.appendData('Browser');
  characterText.insertData(6, ' ');
  characterText.replaceData(7, 7, 'Engine');
  characterText.deleteData(6, 1);
  const methodsResult = characterText.data;
  const substringResult = characterText.substringData(0, 6);
  characterText.nodeValue = 'Aurora Browser';
  const splitText = characterText.splitText(7);
  const textClone = characterText.cloneNode();
  characterComment.replaceData(0, 4, 'memo');
  const commentClone = characterComment.cloneNode();
  const commentResult = [characterComment.data, characterComment.nodeValue,
    characterComment.textContent, characterComment.length].join('|');
  characterComment.appendData('!');
  globalThis.characterDataApiResult = [methodsResult, substringResult, characterText.data,
    characterText.wholeText, splitText.wholeText, characterText.length, splitText.data, splitText.length,
    characterText.nextSibling === splitText, characterHost.textContent,
    commentResult, characterComment.data, textClone.nodeType, textClone.nodeName,
    textClone.data, textClone.parentNode === null, textClone.ownerDocument === document,
    splitText.ownerDocument === document, commentClone.nodeType, commentClone.nodeName,
    commentClone.data, commentClone.ownerDocument === document].join('|');
`);
assert.deepEqual(runtimeErrors, [], `Aurora CharacterData APIs complete without bridge errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('characterDataApiResult', context),
  'AuroraEngine|Aurora|Aurora |Aurora Browser|Aurora Browser|7|Browser|7|true|Aurora Browser|memo|memo|memo|4|memo!|3|#text|Aurora |true|true|true|8|#comment|memo|true',
  'Android exposes CharacterData mutation APIs and contiguous Text.wholeText across split/cloned nodes');
runtime.evalScript(`
  globalThis.documentApiReflectionResult = ['fonts', 'documentElement', 'doctype',
    'createElement', 'createRange', 'createTreeWalker', 'createNodeIterator',
    'currentScript',
    'getElementsByName', 'dispatchEvent', 'addEventListener', 'appendChild',
    'insertBefore', 'removeChild', 'replaceChild', 'contains', 'hasChildNodes',
    'getRootNode', 'normalize', 'cloneNode', 'nodeValue', 'textContent'].every(name => name in document)
    && !('notAnAuroraDocumentMember' in document);
  const documentComment = document.createComment('document child');
  const documentNodeMethods = [
    document.appendChild(documentComment) === documentComment,
    document.hasChildNodes(), document.contains(documentComment),
    document.getRootNode() === document, document.lastChild === documentComment,
    document.removeChild(documentComment) === documentComment,
    document.contains(documentComment) === false,
  ];
  const documentClone = document.cloneNode(true);
  const documentCloneResult = [documentClone.nodeType, documentClone.nodeName,
    documentClone.childNodes.length, documentClone.firstChild.nodeName,
    documentClone.nodeValue === null, documentClone.textContent === null,
    documentClone.ownerDocument === null,
    documentClone.firstChild.ownerDocument === documentClone].join('|');
  documentClone.textContent = 'ignored';
  document.nodeValue = 'ignored'; document.textContent = 'ignored';
  globalThis.documentNodeMethodsResult = [document.nodeType, document.nodeName,
    document.nodeValue === null, document.textContent === null,
    documentCloneResult, document.ownerDocument === null, ...documentNodeMethods].join('|');
  let documentTargetMatches = false;
  document.addEventListener('aurora-document-dispatch', event => {
    documentTargetMatches = event.target === document;
    event.preventDefault();
  });
  const documentEventResult = document.dispatchEvent(
    new Event('aurora-document-dispatch', { cancelable: true }));
  let propertyEventCalls = 0;
  const propertyListener = () => { propertyEventCalls++; };
  document.onauroraDocumentProperty = propertyListener;
  document.dispatchEvent(new Event('auroraDocumentProperty'));
  globalThis.documentEventApiResult = [documentEventResult, documentTargetMatches,
    propertyEventCalls, document.onauroraDocumentProperty === propertyListener].join('|');
`);
assert.deepEqual(runtimeErrors, [], `Aurora Document API bridge reports no errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('documentApiReflectionResult', context), true,
  'the Android document proxy reflects Aurora-supported methods and properties');
assert.equal(vm.runInContext('documentNodeMethodsResult', context), '9|#document|true|true|9|#document|1|HTML|true|true|true|true|true|true|true|true|true|true|true|true',
  'Document inherits and dispatches the supported Node tree and traversal APIs');
assert.equal(vm.runInContext('documentEventApiResult', context), 'false|true|1|true',
  'document.dispatchEvent, cancellable events, and on-type handlers run through the Aurora document event target');
const currentScriptElement = document.createElement('script');
currentScriptElement.id = 'android-current-script';
document.body.appendChild(currentScriptElement);
engine.currentScript = currentScriptElement;
runtime.evalScript(`globalThis.currentScriptResult = [document.currentScript === document.getElementById('android-current-script'),
  document.currentScript === window.document.currentScript, document.currentScript.id].join('|');`);
assert.deepEqual(runtimeErrors, [], `Android document.currentScript resolves without bridge errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('currentScriptResult', context), 'true|true|android-current-script',
  'Android exposes the currently evaluated Aurora script node to the guest realm');
engine.currentScript = null;
runtime.evalScript(`globalThis.currentScriptAfterEvaluation = document.currentScript === null;`);
assert.equal(vm.runInContext('currentScriptAfterEvaluation', context), true,
  'Android document.currentScript is null outside classic script evaluation');
runtime.evalScript(`globalThis.visibilityChanges = [];
  document.addEventListener('visibilitychange', event => visibilityChanges.push(
    document.visibilityState + ':' + document.hidden + ':' + (event.target === document)));
  globalThis.visibilityInitialState = document.visibilityState + ':' + document.hidden;`);
assert.equal(vm.runInContext('visibilityInitialState', context), 'visible:false',
  'Android documents start in the visible state');
assert.equal(runtime.setVisibilityState('hidden'), true,
  'Android page runtime accepts a visibility transition to hidden');
assert.equal(vm.runInContext('document.visibilityState + ":" + document.hidden', context), 'hidden:true');
assert.equal(runtime.setVisibilityState('hidden'), false,
  'Android does not emit duplicate visibility transitions');
assert.equal(runtime.setVisibilityState('visible'), true,
  'Android page runtime restores the visible state');
assert.equal(vm.runInContext('visibilityChanges.join("|")', context),
  'hidden:true:true|visible:false:true',
  'document.visibilitychange fires once per state transition with updated state and target');
runtime.evalScript(`
  const inlineOwnerNode = document.createElement('div'); inlineOwnerNode.id = 'inline-owner';
  const inlineProbe = document.createElement('span'); inlineProbe.id = 'inline-probe';
  inlineProbe.textContent = 'wraps across lines'; inlineOwnerNode.appendChild(inlineProbe); document.body.appendChild(inlineOwnerNode);
`);
const inlineProbe = document.getElementById('inline-probe');
const inlineOwnerNode = document.getElementById('inline-owner');
const inlineOwner = {
  fragments: [
    { element: inlineProbe, lineIndex: 0, x: 30, y: 45, width: 36, style: {} },
    { element: inlineProbe, lineIndex: 1, x: 12, y: 65, width: 24, style: {} },
  ],
  lineInfos: [{ y: 37 }, { y: 57 }],
  children: [],
};
inlineProbe._primaryBox = { display: 'inline' };
inlineOwnerNode._primaryBox = { x: 0, y: 0, width: 100, height: 100,
  transformReferenceBox() { return { x: 0, y: 0, width: 100, height: 100 }; },
  children: [inlineOwner] };
runtime.evalScript(`
  globalThis.inlineRectResult = JSON.stringify(inlineProbe.getClientRects());
  const inlineUnion = inlineProbe.getBoundingClientRect();
  globalThis.inlineUnionResult = [inlineUnion.left, inlineUnion.top, inlineUnion.width, inlineUnion.height].join('|');
`);
assert.equal(vm.runInContext('inlineRectResult', context), '[{"left":25,"top":30,"width":36,"height":10,"right":61,"bottom":40,"x":25,"y":30},{"left":7,"top":50,"width":24,"height":10,"right":31,"bottom":60,"x":7,"y":50}]',
  'inline DOM client rects preserve the Aurora line fragments and viewport scroll offset');
assert.equal(vm.runInContext('inlineUnionResult', context), '7|30|54|30',
  'inline bounding rect unions the per-line client rects');
inlineOwnerNode._primaryBox.transform = { a: 1, b: 0, c: 0, d: 1, e: 10, f: -4 };
runtime.evalScript(`globalThis.transformedInlineRect = JSON.stringify(inlineProbe.getClientRects()[0]);`);
assert.equal(vm.runInContext('transformedInlineRect', context),
  '{"left":35,"top":26,"width":36,"height":10,"right":71,"bottom":36,"x":35,"y":26}',
  'inline client rects apply the Aurora transform chain before viewport scrolling');
runtime.evalScript(`card.classList.replace('active', 'ready'); card.classList.value += ' selected'; card.style.setProperty('--aurora-test', '7', 'important');`);
assert.equal(card.classList.contains('ready'), true);
assert.equal(card.classList.contains('selected'), true);
assert.equal(card.style.getPropertyPriority('--aurora-test'), 'important');
assert.equal(vm.runInContext(`['document', 'Node', 'NodeList', 'HTMLCollection', 'CSS', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'TextEncoderStream', 'TextDecoderStream', 'FormData', 'Headers', 'Request', 'Response', 'Blob', 'File', 'FileReader', 'ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamDefaultController', 'DOMParser', 'fetch', 'XMLHttpRequest', 'AbortSignal', 'AbortController', 'EventTarget', 'Event', 'ProgressEvent', 'UIEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'WheelEvent', 'CustomEvent', 'InputEvent', 'FocusEvent', 'SubmitEvent', 'FormDataEvent', 'ResizeEvent', 'MediaQueryListEvent', 'IdleDeadline', 'requestIdleCallback', 'cancelIdleCallback', 'MutationObserver', 'ResizeObserver', 'ResizeObserverEntry', 'ResizeObserverSize', 'IntersectionObserver', 'IntersectionObserverEntry', 'DOMMatrix', 'DOMPoint', 'Range', 'Selection', 'NodeFilter', 'NodeIterator', 'TreeWalker', 'CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D', 'CanvasGradient', 'CanvasPattern', 'OffscreenCanvas', 'ImageBitmap', 'createImageBitmap', 'history', 'localStorage', 'sessionStorage', 'matchMedia', 'requestAnimationFrame'].every(name => typeof globalThis[name] !== 'undefined')`, context), true,
  'the Aurora page runtime exposes the complete current core global API set');
runtime.evalScript(`localStorage.setItem('theme', 'aurora'); sessionStorage.setItem('temp', 'yes');`);
assert.equal(vm.runInContext("localStorage.getItem('theme')", context), 'aurora');
runtime.evalScript(Array.from({ length: 40 }, (_, index) => `localStorage.setItem('pagination-${index}', 'value-${index}')`).join(';'));
runtime.evalScript(`
  const url = new URL('/search?q=one', location.href);
  url.searchParams.append('q', 'two');
  globalThis.urlResult = url.origin + url.pathname + '|' + url.searchParams.getAll('q').join(',');
  const query = new URLSearchParams('a=1&a=2');
  query.set('b', 'three');
  globalThis.queryResult = query.toString();
  const tolerantQuery = new URLSearchParams('bad=%ZZ&utf8=%FF&space=one+two');
  globalThis.queryParsingResult = [tolerantQuery.size, tolerantQuery.get('bad'), tolerantQuery.get('utf8'),
    tolerantQuery.get('space'), Object.prototype.toString.call(tolerantQuery)].join('|');
  const form = document.createElement('form'); form.id = 'guest-form-owner';
  const field = document.createElement('input');
  field.name = 'q'; field.value = 'hello'; form.appendChild(field); document.body.appendChild(form);
  const submitter = document.createElement('button');
  submitter.type = 'submit'; submitter.name = 'commit'; submitter.value = 'send'; form.appendChild(submitter);
  const outsideField = document.createElement('input'); outsideField.name = 'outside'; outsideField.value = 'external';
  outsideField.setAttribute('form', form.id);
  const outsideSubmitter = document.createElement('button'); outsideSubmitter.type = 'submit';
  outsideSubmitter.name = 'externalCommit'; outsideSubmitter.value = 'yes'; outsideSubmitter.setAttribute('form', form.id);
  document.body.append(outsideField, outsideSubmitter);
  let formDataEventCount = 0;
  let lastFormDataEvent = null;
  form.addEventListener('formdata', event => {
    formDataEventCount++;
    lastFormDataEvent = event.formData;
    event.formData.append('from-event', 'yes');
  });
  const formData = new FormData(form);
  const submittedFormData = new FormData(form, submitter);
  const externalSubmitterData = new FormData(form, outsideSubmitter);
  let formDataSubmitterErrorName = '';
  try { new FormData(form, field); } catch (error) { formDataSubmitterErrorName = error.name; }
  globalThis.formDataResult = formData.get('q');
  globalThis.formDataApiResult = [formData.has('commit'), submittedFormData.get('commit'),
    submittedFormData.get('from-event'), formDataEventCount,
    lastFormDataEvent === externalSubmitterData, formDataSubmitterErrorName,
    formData.get('outside'), externalSubmitterData.get('externalCommit')];
  field.dataset.source = 'guest';
  globalThis.domCollectionResult = document.forms.length + '|' + form.elements.length + '|' + field.form.tagName + '|' + field.dataset.source + '|' + document.styleSheets.length;
`);
assert.deepEqual(runtimeErrors, [], `guest page script setup reports no errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('urlResult', context), 'https://aurora.test/search|one,two');
assert.equal(vm.runInContext('queryResult', context), 'a=1&a=2&b=three');
assert.equal(vm.runInContext('queryParsingResult', context), '3|%ZZ|�|one two|[object URLSearchParams]',
  'URLSearchParams.size counts duplicate pairs and forgivingly decodes malformed percent and UTF-8 input');
runtime.evalScript(`(() => {
  const parser = new DOMParser();
  const parsed = parser.parseFromString('<!doctype html><title>parsed title</title><body><main id="dom-parser-target" data-state="ready"><span>parsed text</span></main><input name="field"></body>', 'TEXT/HTML');
  const target = parsed.getElementById('dom-parser-target');
  const namedFields = parsed.getElementsByName('field');
  const created = parsed.createElement('aside'); created.textContent = 'created'; parsed.body.appendChild(created);
  const secondField = parsed.createElement('input'); secondField.name = 'field'; parsed.body.appendChild(secondField);
  globalThis.domParserResult = [parsed instanceof Document, parsed instanceof HTMLDocument, parsed instanceof Node,
    parsed.contentType, parsed.compatMode, parsed.URL, parsed.title, target.ownerDocument === parsed,
    target.dataset.state, target.querySelector('span').textContent, parsed.querySelectorAll('main, aside').length,
    namedFields.length, namedFields.item(1) === secondField, parsed.body.lastElementChild === secondField,
    Object.prototype.toString.call(parser)].join('|');
  globalThis.domParserChunkResult = new DOMParser().parseFromString(' '.repeat(20_000) + '<p id="chunked">ok</p>', 'text/html').getElementById('chunked').textContent;
  const escapedMarkup = String.fromCharCode(0).repeat(3_000) + '<p id="escaped-chunk">ok</p>';
  globalThis.domParserEscapedChunkResult = new DOMParser().parseFromString(escapedMarkup, 'text/html').getElementById('escaped-chunk').textContent;
  try { parser.parseFromString('<p>nope</p>', 'application/xml'); } catch (error) { globalThis.domParserMimeError = error.name; }
  try { parser.parseFromString('x'.repeat(262_145), 'text/html'); } catch (error) { globalThis.domParserSizeError = error.name; }
  try { parser.parseFromString('<i></i>'.repeat(4_100), 'text/html'); } catch (error) { globalThis.domParserNodeError = error.name; }
})()`);
assert.equal(vm.runInContext('domParserResult', context),
  'true|true|true|text/html|CSS1Compat|about:blank|parsed title|true|ready|parsed text|2|2|true|true|[object DOMParser]',
  'DOMParser returns a detached HTMLDocument with query, ownership, tree construction, and document metadata');
assert.equal(vm.runInContext('domParserChunkResult', context), 'ok',
  'DOMParser transfers bounded HTML in chunks larger than the single RPC limit');
assert.equal(vm.runInContext('domParserEscapedChunkResult', context), 'ok',
  'DOMParser adapts its chunks when JSON escaping would exceed the RPC request limit');
assert.equal(vm.runInContext('domParserMimeError + "|" + domParserSizeError + "|" + domParserNodeError', context), 'TypeError|RangeError|QuotaExceededError',
  'DOMParser rejects unsupported MIME types and caps input size and parsed node count');
assert.equal(scheduledTimers.size, 0, 'DOMParser leaves no pending scheduler tasks');
assert.equal(vm.runInContext('formDataResult', context), 'hello');
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('formDataApiResult', context))), [false, 'send', 'yes', 3, true, 'TypeError', 'external', 'yes'],
  'FormData includes externally associated controls and submitters and dispatches mutable formdata events');
assert.equal(vm.runInContext('domCollectionResult', context), '1|4|form|guest|1');
runtime.evalScript(`
  document.write('<span id="written">write</span>');
  document.writeln('<span id="written-line">line</span>');
  globalThis.writeSnapshot = document.body.innerHTML + '|' + document.body.childNodes.length;
  const dialog = document.createElement('dialog'); dialog.id = 'page-dialog'; document.body.appendChild(dialog);
  globalThis.dialogCloseEvent = false;
  dialog.addEventListener('close', () => { dialogCloseEvent = true; });
  dialog.returnValue = 'initial'; dialog.showModal(); const opened = dialog.open;
  dialog.close('confirmed');
  globalThis.domApiCompletionResult = [document.doctype === null, document.querySelector('#written').textContent,
    document.querySelector('#written-line').textContent, opened, dialog.open, dialog.returnValue].join('|');
  globalThis.windowEventResult = false;
  addEventListener('aurora-window-probe', event => { windowEventResult = event.target === globalThis; });
  globalThis.windowDispatchAccepted = window.dispatchEvent(new Event('aurora-window-probe'));
`);
assert.deepEqual(runtimeErrors, [], `DOM and window API bridge reports no errors: ${JSON.stringify(runtimeErrors)}; body=${document.body.innerHTML}; snapshot=${vm.runInContext('writeSnapshot', context)}`);
assert.equal(vm.runInContext('domApiCompletionResult', context), 'true|write|line|true|false|confirmed',
  'doctype, document.write/writeln, and HTMLDialogElement methods are bridged');
assert.equal(vm.runInContext('dialogCloseEvent', context), true, 'dialog.close dispatches its close event');
assert.equal(vm.runInContext('windowDispatchAccepted', context), true);
assert.equal(vm.runInContext('windowEventResult', context), true, 'window.dispatchEvent reaches window listeners');
runtime.evalScript(`
  const eventParent = document.createElement('div'); const eventChild = document.createElement('button');
  eventParent.appendChild(eventChild); document.body.appendChild(eventParent);
  const eventTrace = []; let onceCalls = 0;
  eventParent.addEventListener('aurora-sync-probe', event => eventTrace.push('capture:' + event.eventPhase), true);
  eventChild.addEventListener('aurora-sync-probe', event => { eventTrace.push('target:' + event.eventPhase); event.preventDefault(); });
  eventParent.addEventListener('aurora-sync-probe', event => eventTrace.push('bubble:' + event.eventPhase + ':' + event.defaultPrevented));
  eventChild.addEventListener('aurora-once-probe', () => onceCalls++, { once: true });
  const syncEvent = new Event('aurora-sync-probe', { bubbles: true, cancelable: true });
  const accepted = eventChild.dispatchEvent(syncEvent);
  eventChild.dispatchEvent(new Event('aurora-once-probe'));
  eventChild.dispatchEvent(new Event('aurora-once-probe'));
  globalThis.synchronousEventResult = [accepted, eventTrace.join(','), syncEvent.target === eventChild,
    syncEvent.currentTarget === null, syncEvent.eventPhase, onceCalls].join('|');
`);
assert.deepEqual(runtimeErrors, [], `synthetic event dispatch reports no errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('synchronousEventResult', context), 'false|capture:1,target:2,bubble:3:true|true|true|0|1',
  'synthetic dispatch synchronously applies capture, target, bubbling, cancellation, and once listeners');
runtime.evalScript(`
  globalThis.fetchResult = 'pending';
  fetch('/api').then(async response => { globalThis.fetchResult = response.status + ':' + await response.json().then(value => value.api) });
`);
assert.equal(scheduledTimers.size, 1, 'fetch starts through the native asynchronous resource bridge');
for (let poll = 0; poll < 2; poll++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('fetchResult', context), '200:ready', 'page fetch resolves a bounded response through the isolated guest API');
const beaconRequestsBefore = startedPageRequests.size;
runtime.evalScript(`globalThis.sendBeaconResult = [navigator.sendBeacon('/beacon', 'telemetry'),
  navigator.sendBeacon('/beacon', 'x'.repeat(65528)), navigator.sendBeacon('/beacon', 'x'.repeat(65537))].join('|');`);
assert.equal(vm.runInContext('sendBeaconResult', context), 'true|false|false',
  'navigator.sendBeacon accepts a bounded body and reports full/oversized queues');
let beaconRequest = [...startedPageRequests.values()].at(-1);
assert.equal(startedPageRequests.size, beaconRequestsBefore + 1);
assert.equal(beaconRequest.url, 'https://aurora.test/beacon');
assert.equal(beaconRequest.method, 'POST');
assert.equal(beaconRequest.options.headers['content-type'], 'text/plain;charset=UTF-8');
assert.equal(beaconRequest.options.bodyLength, 9);
assert.equal(Buffer.from(beaconRequest.options.bodyBase64, 'base64').toString(), 'telemetry');
const runBeaconPoll = async () => {
  const [timerId, callback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId); callback();
  await new Promise(resolve => setImmediate(resolve));
};
await runBeaconPoll(); await runBeaconPoll();
runtime.evalScript(`globalThis.sendBeaconReleased = navigator.sendBeacon('/beacon', 'done');`);
assert.equal(vm.runInContext('sendBeaconReleased', context), true, 'completed beacons release the bounded upload queue');
beaconRequest = [...startedPageRequests.values()].at(-1);
assert.equal(beaconRequest.options.bodyLength, 4);
await runBeaconPoll(); await runBeaconPoll();
runtime.evalScript(`
  globalThis.blobUrlFetchResult = 'pending';
  const localBlob = new Blob(['blob data 🌌'], { type: 'text/plain;charset=utf-8' });
  const objectUrl = URL.createObjectURL(localBlob), parsedObjectUrl = new URL(objectUrl);
  fetch(objectUrl).then(async response => {
    const text = await response.text(), head = await fetch(objectUrl, { method: 'HEAD' });
    const headBody = head.body === null && head.headers.get('content-length') === String(localBlob.size);
    URL.revokeObjectURL(objectUrl);
    const revokedRejected = await fetch(objectUrl).then(() => false, error => error instanceof TypeError);
    let invalidValueRejected = false;
    try { URL.createObjectURL({}); } catch (error) { invalidValueRejected = error instanceof TypeError; }
    URL.revokeObjectURL('not a URL');
    globalThis.blobUrlFetchResult = [parsedObjectUrl.protocol, parsedObjectUrl.origin,
      response.status, response.headers.get('content-type'), text, head.status, headBody,
      revokedRejected, invalidValueRejected].join('|');
  }).catch(error => { globalThis.blobUrlFetchResult = 'error:' + error.message; });
`);
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('blobUrlFetchResult', context),
  'blob:|null|200|text/plain;charset=utf-8|blob data 🌌|200|true|true|true',
  'URL object URLs fetch bounded Blob bytes, support HEAD, and release data on revoke');
runtime.evalScript(`
  globalThis.binaryFetchResult = 'pending';
  fetch('/binary').then(async response => {
    const clone = response.clone();
    const textClone = response.clone();
    const bytes = [...new Uint8Array(await response.arrayBuffer())].join(',');
    const bodyUsedRejected = await response.text().then(() => false, error => error instanceof TypeError);
    const responseText = [...await textClone.text()].map(character => character.codePointAt(0)).join(',');
    const blob = await clone.blob();
    const blobBytes = [...new Uint8Array(await blob.arrayBuffer())].join(',');
    const decodedText = [...await blob.text()].map(character => character.codePointAt(0)).join(',');
    globalThis.binaryFetchResult = [bytes, bodyUsedRejected, responseText, blobBytes, blob.size, blob.type, decodedText].join('|');
  });
`);
await new Promise(resolve => setImmediate(resolve));
for (let poll = 0; poll < 2; poll++) {
  if (!scheduledTimers.size) break;
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('binaryFetchResult', context),
  '0,255,65,195,169|true|0,65533,65,233|0,255,65,195,169|5|application/octet-stream|0,65533,65,233',
  'Fetch arrayBuffer and Blob preserve raw bytes, expose MIME type, decode UTF-8 text and enforce body consumption');
runtime.evalScript(`
  globalThis.fetchWriteResult = 'pending';
  fetch('/api', { method: 'POST', headers: { 'X-Aurora-Probe': 'guest' }, body: 'post-body' })
    .then(async response => { globalThis.fetchWriteResult = response.status + ':' + await response.text(); });
`);
for (let poll = 0; poll < 2; poll++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('fetchWriteResult', context), '200:created:post-body', 'same-origin page fetch sends bounded method, header and body metadata');
const postedRequest = [...startedPageRequests.values()].find(request => request.method === 'POST' && request.options.headers['x-aurora-probe'] === 'guest');
assert.equal(postedRequest.options.headers['x-aurora-probe'], 'guest');
assert.equal(postedRequest.options.bodyLength, Buffer.byteLength('post-body'));
assert.equal(Buffer.from(postedRequest.options.bodyBase64, 'base64').toString('utf8'), 'post-body');
runtime.evalScript(`globalThis.requestFetchResult = 'pending';
const requestObject = new Request('/api', { method: 'POST', body: 'request-object' });
fetch(requestObject).then(async response => {
  globalThis.requestFetchResult = [await response.text(), requestObject.bodyUsed].join('|');
});`);
for (let poll = 0; poll < 2; poll++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('requestFetchResult', context), 'created:request-object|true',
  'fetch consumes a Request body while sending its buffered bytes');
runtime.evalScript(`
  globalThis.largeFetchWriteResult = 'pending';
  const largeBody = 'z'.repeat(20000);
  fetch('/api', { method: 'POST', body: largeBody }).then(async response => {
    globalThis.largeFetchWriteResult = (await response.text()).length;
  });
`);
for (let poll = 0; poll < 2; poll++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('largeFetchWriteResult', context), 20008,
  'request bodies larger than one RPC message are chunked before reaching the native fetch bridge');
const postedLargeRequest = [...startedPageRequests.values()].find(request => request.options.bodyLength === 20000);
assert.equal(Buffer.from(postedLargeRequest.options.bodyBase64, 'base64').toString('utf8').length, 20000);
runtime.evalScript(`
  globalThis.binaryRequestResult = 'pending';
  const bytes = new Uint8Array([0, 255, 65, 195, 169]);
  const backing = new Uint8Array([9, 0, 255, 65, 195, 169, 9]);
  const view = backing.subarray(1, 6);
  Promise.all([
    fetch('/binary-echo', { method: 'POST', body: bytes.buffer }).then(response => response.arrayBuffer()),
    fetch('/binary-echo', { method: 'POST', body: view }).then(response => response.arrayBuffer()),
    fetch('/binary-echo', { method: 'POST', body: new Blob([bytes], { type: 'application/octet-stream' }) })
      .then(response => response.blob()),
  ]).then(async results => {
    const values = results.slice(0, 2).map(buffer => [...new Uint8Array(buffer)].join(','));
    const blob = results[2];
    values.push([...new Uint8Array(await blob.arrayBuffer())].join(','), blob.size, blob.type);
    globalThis.binaryRequestResult = values.join('|');
  });
`);
for (let round = 0; round < 10 && scheduledTimers.size; round++) {
  const pendingTimers = [...scheduledTimers.entries()];
  for (const [timerId, timerCallback] of pendingTimers) {
    scheduledTimers.delete(timerId);
    timerCallback();
  }
  await new Promise(resolve => setImmediate(resolve));
}
assert.equal(vm.runInContext('binaryRequestResult', context),
  '0,255,65,195,169|0,255,65,195,169|0,255,65,195,169|5|application/octet-stream',
  'Fetch preserves bytes from ArrayBuffer, a bounded TypedArray view and Blob request bodies');
const binaryRequests = [...startedPageRequests.values()].filter(request => request.url.includes('/binary-echo'));
assert.equal(binaryRequests.length, 3);
assert.deepEqual(binaryRequests.map(request => Buffer.from(request.options.bodyBase64, 'base64').toString('hex')),
  ['00ff41c3a9', '00ff41c3a9', '00ff41c3a9']);
assert.equal(binaryRequests[2].options.headers['content-type'], 'application/octet-stream',
  'Blob request MIME type becomes the Fetch Content-Type header');
runtime.evalScript(`
  globalThis.formDataFetchResult = 'pending';
  const fields = new FormData();
  fields.append('q', 'hello world');
  fields.append('upload', new File([new Uint8Array([0, 255, 65])], 'pixel.bin', { type: 'application/octet-stream' }));
  fetch('/api', { method: 'POST', body: fields }).then(response => response.text()).then(text => {
    globalThis.formDataFetchResult = text.includes('Content-Disposition: form-data; name="q"')
      && text.includes('hello world') && text.includes('filename="pixel.bin"') ? 'multipart-ok' : 'multipart-fail';
  });
`);
for (let poll = 0; poll < 3; poll++) {
  if (!scheduledTimers.size) break;
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
  await new Promise(resolve => setImmediate(resolve));
}
assert.equal(vm.runInContext('formDataFetchResult', context), 'multipart-ok',
  'Fetch encodes bounded FormData text and File fields with their default filename');
const formDataRequest = [...startedPageRequests.values()].find(request =>
  request.url.endsWith('/api') && request.options.headers['content-type']?.startsWith('multipart/form-data; boundary='));
assert.ok(formDataRequest, 'FormData request supplies its generated multipart boundary');
const multipartBytes = Buffer.from(formDataRequest.options.bodyBase64, 'base64');
assert.ok(multipartBytes.includes(Buffer.from('hello world')) && multipartBytes.includes(Buffer.from('filename="pixel.bin"')));
assert.ok(multipartBytes.includes(Buffer.from([0, 255, 65])), 'multipart Blob field keeps its raw bytes');
runtime.evalScript(`
  const formDataSetterFields = new FormData();
  formDataSetterFields.append('token', 'kept');
  try { formDataSetterFields.set('token', new Blob(['x']), 'f'.repeat(4097)); } catch {}
  globalThis.formDataSetValidationResult = formDataSetterFields.get('token');
`);
assert.equal(vm.runInContext('formDataSetValidationResult', context), 'kept',
  'a rejected FormData.set() leaves the prior entry intact');
assert.throws(() => vm.runInContext("new Blob(['x'.repeat(524289)])", context), /512 KiB/,
  'Blob allocations stop before a body exceeds the Android page limit');
runtime.evalScript(`
  globalThis.fetchBodyLimitResult = 'pending';
  fetch('/api', { method: 'POST', body: 'x'.repeat(524289) }).then(
    () => { globalThis.fetchBodyLimitResult = 'unexpected'; },
    error => { globalThis.fetchBodyLimitResult = error.message; });
`);
await new Promise(resolve => setImmediate(resolve));
assert.match(vm.runInContext('fetchBodyLimitResult', context), /512 KiB/,
  'oversized string request bodies fail before UTF-8 encoding allocates the byte buffer');
runtime.evalScript(`
  globalThis.formDataBodyLimitResult = 'pending';
  const tooLarge = new FormData();
  tooLarge.append('payload', 'x'.repeat(524200));
  fetch('/api', { method: 'POST', body: tooLarge }).then(
    () => { globalThis.formDataBodyLimitResult = 'unexpected'; },
    error => { globalThis.formDataBodyLimitResult = error.message; });
`);
await new Promise(resolve => setImmediate(resolve));
assert.match(vm.runInContext('formDataBodyLimitResult', context), /512 KiB/,
  'multipart body size is bounded before the combined byte buffer is allocated');
runtime.evalScript(`
  globalThis.fetchCorsResult = 'pending';
  fetch('https://cross-origin.invalid/data').then(() => { globalThis.fetchCorsResult = 'unexpected'; }, error => { globalThis.fetchCorsResult = error.message; });
`);
for (let poll = 0; poll < 2; poll++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('fetchCorsResult', context), 'Fetch failed its cross-origin response check', 'cross-origin page fetch requires an allow-origin response');
runtime.evalScript(`
  globalThis.xhrResult = 'pending';
  const request = new XMLHttpRequest();
  request.open('POST', '/api');
  request.setRequestHeader('X-Aurora-Xhr', 'guest');
  request.onload = () => { globalThis.xhrResult = request.status + ':' + request.responseText; };
  request.send('xhr-body');
`);
for (let poll = 0; poll < 2; poll++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('xhrResult', context), '200:created:xhr-body', 'XMLHttpRequest sends same-origin method, header and body through the async bridge');
runtime.evalScript(`
  globalThis.xhrFormDataResult = 'pending';
  const xhrFormDataFields = new FormData();
  xhrFormDataFields.append('aurora', 'xhr-multipart');
  xhrFormDataFields.append('file', new Blob([new Uint8Array([0, 255, 65])], { type: 'application/octet-stream' }), 'pixel.bin');
  const xhrFormDataRequest = new XMLHttpRequest();
  xhrFormDataRequest.open('POST', '/api');
  xhrFormDataRequest.onload = () => {
    const body = xhrFormDataRequest.responseText;
    globalThis.xhrFormDataResult = body.includes('name="aurora"') && body.includes('xhr-multipart')
      && body.includes('filename="pixel.bin"') ? 'multipart-ok' : 'multipart-fail';
  };
  xhrFormDataRequest.onerror = () => { globalThis.xhrFormDataResult = 'error'; };
  xhrFormDataRequest.send(xhrFormDataFields);
`);
for (let poll = 0; poll < 3; poll++) {
  if (!scheduledTimers.size) break;
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
  await new Promise(resolve => setImmediate(resolve));
}
assert.equal(vm.runInContext('xhrFormDataResult', context), 'multipart-ok',
  'XMLHttpRequest sends bounded FormData as a multipart request through Fetch');
runtime.evalScript(`
  globalThis.xhrBinaryResult = 'pending';
  const binaryXhr = new XMLHttpRequest();
  binaryXhr.responseType = 'arraybuffer';
  binaryXhr.open('POST', '/binary-echo');
  binaryXhr.onload = () => {
    let responseTextThrows = false;
    try { binaryXhr.responseText; } catch (error) { responseTextThrows = error.name === 'InvalidStateError'; }
    globalThis.xhrBinaryResult = [binaryXhr.status, [...new Uint8Array(binaryXhr.response)].join(','), responseTextThrows].join('|');
  };
  binaryXhr.onerror = () => { globalThis.xhrBinaryResult = 'error'; };
  binaryXhr.send(new Uint8Array([9, 0, 255, 65, 195, 169, 9]).subarray(1, 6));
`);
await new Promise(resolve => setImmediate(resolve));
for (let poll = 0; poll < 2; poll++) {
  if (!scheduledTimers.size) break;
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.notEqual(vm.runInContext('typeof xhrBinaryResult', context), 'undefined', JSON.stringify(runtimeErrors));
assert.equal(vm.runInContext('xhrBinaryResult', context), '200|0,255,65,195,169|true',
  'XMLHttpRequest arraybuffer responseType returns exact response bytes and hides responseText');
runtime.evalScript(`
  globalThis.xhrBlobResult = 'pending';
  const blobXhr = new XMLHttpRequest();
  blobXhr.responseType = 'blob';
  blobXhr.open('POST', '/binary-echo');
  blobXhr.onload = () => {
    let responseTextThrows = false;
    try { blobXhr.responseText; } catch (error) { responseTextThrows = error.name === 'InvalidStateError'; }
    blobXhr.response.arrayBuffer().then(buffer => {
      globalThis.xhrBlobResult = [blobXhr.status, [...new Uint8Array(buffer)].join(','), blobXhr.response.size,
        blobXhr.response.type, responseTextThrows].join('|');
    });
  };
  blobXhr.onerror = () => { globalThis.xhrBlobResult = 'error'; };
  blobXhr.send(new Uint8Array([9, 0, 255, 65, 195, 169, 9]).subarray(1, 6));
`);
await new Promise(resolve => setImmediate(resolve));
for (let poll = 0; poll < 2; poll++) {
  if (!scheduledTimers.size) break;
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('xhrBlobResult', context),
  '200|0,255,65,195,169|5|application/octet-stream|true',
  'XMLHttpRequest blob responseType returns exact bytes and MIME type and hides responseText');
runtime.evalScript(`
  const range = document.createRange();
  range.selectNodeContents(document.querySelector('#card'));
  const selection = getSelection();
  selection.removeAllRanges(); selection.addRange(range);
  const iterator = document.createNodeIterator(document.body, NodeFilter.SHOW_ELEMENT);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  const matrix = new DOMMatrix([1, 0, 0, 1, 3, 4]).translate(2, 3);
  globalThis.selectionApiResult = range.toString() + '|' + selection.toString() + '|' + selection.rangeCount;
  globalThis.traversalApiResult = iterator.nextNode().tagName + '|' + walker.firstChild().tagName;
  globalThis.geometryApiResult = matrix.e + ',' + matrix.f + '|' + new DOMPoint(2, 4).matrixTransform(matrix).x;
`);
assert.deepEqual(runtimeErrors, [], `guest API runtime reports no errors: ${JSON.stringify(runtimeErrors)}`);
assert.equal(vm.runInContext('selectionApiResult', context), 'Aurora guest DOM|Aurora guest DOM|1');
assert.equal(engine.selectionPaintRange.start, engine.selectionPaintRange.end - 'Aurora guest DOM'.length,
  'the guest Range API maps selection offsets into Aurora paint state');
assert.equal(vm.runInContext('traversalApiResult', context), 'body|section');
assert.equal(vm.runInContext('geometryApiResult', context), '5,7|7');
runtime.evalScript(`
  const canvas = document.createElement('canvas');
  canvas.width = 80; canvas.height = 40;
  const canvasContext = canvas.getContext('2d');
  globalThis.canvasApiResult = canvasContext.canvas === canvas && canvas.getContext('webgl') === null
    && canvasContext instanceof CanvasRenderingContext2D;
  canvasContext.font = '20px sans-serif'; canvasContext.letterSpacing = '2px';
  const canvasTextMetrics = canvasContext.measureText('Aurora');
  globalThis.canvasTextMetricsResult = [canvasTextMetrics.width, canvasTextMetrics.actualBoundingBoxAscent,
    canvasTextMetrics.actualBoundingBoxDescent, canvasTextMetrics.fontBoundingBoxAscent].join('|');
  canvasContext.fillStyle = '#e6007e';
  canvasContext.fillRect(2, 3, 11, 13);
  const canvasReadback = canvasContext.getImageData(0, 0, 1, 1);
  globalThis.canvasReadbackResult = [canvasReadback instanceof ImageData, canvasReadback.width,
    canvasReadback.height, ...Array.from(canvasReadback.data)].join('|');
  const gradient = canvasContext.createLinearGradient(0, 0, 80, 0);
  globalThis.canvasGradientInstance = gradient instanceof CanvasGradient;
  globalThis.canvasGradientStopReturn = gradient.addColorStop(0, '#000000'); gradient.addColorStop(1, '#ffffff');
  canvasContext.fillStyle = gradient;
  canvasContext.fillRect(20, 3, 30, 13);
  canvasContext.imageSmoothingQuality = 'high';
  globalThis.canvasSmoothingQualityResult = canvasContext.imageSmoothingQuality;
  canvasContext.miterLimit = 2.5;
  globalThis.canvasMiterLimitResult = canvasContext.miterLimit;
  canvasContext.filter = 'grayscale(100%)';
  canvasContext.shadowColor = '#123456'; canvasContext.shadowBlur = 6;
  canvasContext.shadowOffsetX = 2; canvasContext.shadowOffsetY = -1;
  canvasContext.fillRect(54, 3, 12, 13);
  const imageData = canvasContext.createImageData(2, 1);
  imageData.data.set([255, 0, 0, 255, 0, 0, 255, 255]);
  globalThis.canvasImageDataTag = Object.prototype.toString.call(imageData);
  globalThis.canvasPutImageDataReturn = canvasContext.putImageData(imageData, 6, 20);
  canvasContext.strokeStyle = '#0080ff'; canvasContext.lineWidth = 3;
  canvasContext.strokeText('OUTLINE', 2, 35, 38);
  const svgPath = new Path2D('M 2 22 H 14 V 34 H 2 Z');
  globalThis.canvasPath2DResult = [svgPath instanceof Path2D, Object.prototype.toString.call(svgPath)].join('|');
  canvasContext.translate(15, 0);
  const pathInside = canvasContext.isPointInPath(svgPath, 18, 27, 'evenodd');
  const pathOutside = canvasContext.isPointInPath(svgPath, 5, 27);
  const pathStroke = canvasContext.isPointInStroke(svgPath, 17, 27);
  canvasContext.fillStyle = '#00aa44';
  canvasContext.fill(svgPath, 'evenodd');
  const copiedPath = new Path2D(svgPath);
  const combinedPath = new Path2D();
  combinedPath.addPath(copiedPath, new DOMMatrix([1, 0, 0, 1, 20, 0]));
  canvasContext.fill(combinedPath);
  globalThis.canvasPathHits = [pathInside, pathOutside, pathStroke,
    canvasContext.isPointInPath(combinedPath, 38, 27)].join('|');
  const resetCanvas = document.createElement('canvas'); resetCanvas.width = 12; resetCanvas.height = 9;
  const resetContext = resetCanvas.getContext('2d'); resetContext.fillStyle = '#00ff00';
  resetContext.fillRect(0, 0, 2, 2); resetContext.reset();
  globalThis.canvasForBlob = resetCanvas;
  const zeroCanvas = document.createElement('canvas'); zeroCanvas.width = 0; zeroCanvas.height = 0;
  globalThis.zeroCanvasDataUrl = zeroCanvas.toDataURL();
  const oversizedCanvas = document.createElement('canvas'); oversizedCanvas.width = 91; oversizedCanvas.height = 91;
  try { oversizedCanvas.toDataURL(); globalThis.canvasDataUrlBoundsResult = 'no-error'; }
  catch (error) { globalThis.canvasDataUrlBoundsResult = error.name; }
  const taintedCanvas = document.createElement('canvas'); taintedCanvas.width = 1; taintedCanvas.height = 1;
  taintedCanvas.getContext('2d').drawImage({ __auroraAndroidImageId: 'f'.repeat(64), naturalWidth: 1, naturalHeight: 1 }, 0, 0);
  try { taintedCanvas.toBlob(() => {}); globalThis.canvasBlobSecurityResult = 'no-error'; }
  catch (error) { globalThis.canvasBlobSecurityResult = error.name; }
  globalThis.canvasResetResult = [resetContext.canvas.width, resetContext.canvas.height,
    resetContext.fillStyle, resetContext.getContextAttributes().colorSpace].join('|');
  document.body.appendChild(canvas);
  document.body.appendChild(resetCanvas);
`);
const pageCanvas = document.querySelector('canvas');
const resetCanvasNode = document.querySelectorAll('canvas')[1];
assert.equal(vm.runInContext('canvasApiResult', context), true, 'page canvas returns one stable 2D context and rejects unsupported context types');
assert.equal(vm.runInContext('canvasTextMetricsResult', context), '70|8|2|8',
  'page Canvas measureText uses Aurora platform font metrics and letter spacing');
assert.equal(vm.runInContext('canvasReadbackResult', context), 'true|1|1|255|0|0|255',
  'Canvas getImageData reconstructs a branded ImageData with native RGBA bytes');
assert.equal(canvasReadbackCalls.length, 1, 'Canvas readback is routed through the native callback');
assert.deepEqual(canvasReadbackCalls[0].slice(1), [0, 0, 1, 1, 80, 40],
  'page Canvas readback sends the requested region and backing dimensions');
assert.equal(vm.runInContext('canvasGradientInstance', context), true, 'CanvasGradient has the expected isolated realm brand');
assert.equal(vm.runInContext('canvasGradientStopReturn', context), undefined, 'CanvasGradient.addColorStop preserves its undefined return');
assert.equal(pageCanvas._androidCanvasRecorder.canvas.width, 80);
assert.equal(pageCanvas._androidCanvasRecorder.canvas.height, 40);
assert.equal(pageCanvas._androidCanvasRecorder.commands.length, 7);
assert.equal(engine.lastInvalidation, 'paint', 'page canvas drawing requests a repaint');
const pageCanvasSurface = new CanvasRecorder(320, 240);
pageCanvasSurface.context.drawImage(pageCanvas._androidCanvasRecorder.canvas, 10, 20, 80, 40);
const pageCanvasDisplayList = JSON.parse(pageCanvasSurface.toJSON());
assert.equal(pageCanvasDisplayList[0].commands[0].color, '#e6007e', 'Aurora display lists retain page canvas drawing commands');
assert.equal(pageCanvasDisplayList[0].commands[1].gradient.stops.length, 2, 'CanvasGradient stops cross the bounded RPC bridge');
assert.equal(pageCanvasDisplayList[0].commands[2].canvasFilter, 'grayscale(100%)', 'page Canvas filters cross the isolated RPC bridge');
assert.equal(vm.runInContext('canvasSmoothingQualityResult', context), 'high', 'Canvas smoothing quality accepts and reads all supported values');
assert.equal(vm.runInContext('canvasMiterLimitResult', context), 2.5, 'Canvas miterLimit accepts and reads the active join limit');
assert.equal(pageCanvasDisplayList[0].commands[4].textStroke, true, 'page strokeText remains a stroked glyph command');
assert.equal(pageCanvasDisplayList[0].commands[4].strokeWidth, 3, 'page strokeText carries the current line width');
assert.equal(pageCanvasDisplayList[0].commands[4].maxWidth, 38, 'page fillText/strokeText preserves maxWidth');
assert.equal(pageCanvasDisplayList[0].commands[2].shadowColor, '#123456', 'page Canvas shadow colors cross the isolated RPC bridge');
assert.equal(pageCanvasDisplayList[0].commands[2].shadowBlur, 6, 'page Canvas shadow bounds cross the isolated RPC bridge');
assert.equal(vm.runInContext('canvasImageDataTag', context), '[object ImageData]', 'Canvas ImageData has its expected realm brand');
assert.equal(vm.runInContext('canvasPutImageDataReturn', context), undefined, 'Canvas putImageData preserves its undefined return');
assert.equal(pageCanvasDisplayList[0].commands[3].op, 'pixelData', 'guest ImageData bytes are chunked through the bounded Android bridge');
assert.equal(pageCanvasDisplayList[0].commands[3].pixels, '/wAA/wAA//8=', 'guest ImageData RGBA bytes survive the RPC bridge');
assert.equal(vm.runInContext('canvasPath2DResult', context), 'true|[object Path2D]',
  'page Path2D strings use Aurora SVG path parsing and the isolated-realm brand');
assert.equal(vm.runInContext('canvasPathHits', context), 'true|false|true|true',
  'page Path2D copy/addPath and current-transform hit-testing reach Aurora Canvas');
assert.deepEqual(pageCanvasDisplayList[0].commands.slice(5).map(command => command.op), ['path', 'path']);
assert.equal(vm.runInContext('canvasResetResult', context), '12|9|#000000|srgb',
  'CanvasRenderingContext2D.reset clears content and restores its defaults');
assert.equal(resetCanvasNode._androidCanvasRecorder.commands.length, 0,
  'CanvasRenderingContext2D.reset clears the actual Android display list');
runtime.evalScript(`
  globalThis.offscreenImageBitmapResult = 'pending';
  globalThis.offscreenCanvasResult = (() => {
    const offscreen = new OffscreenCanvas(8, 6);
    globalThis.offscreenInstance = offscreen;
    const offscreenContext = offscreen.getContext('2d');
    offscreenContext.fillStyle = '#ff0000';
    offscreenContext.fillRect(0, 0, 8, 6);
    const dimensions = [offscreen instanceof OffscreenCanvas,
      Object.prototype.toString.call(offscreen), offscreenContext instanceof OffscreenCanvasRenderingContext2D,
      Object.prototype.toString.call(offscreenContext), offscreenContext.canvas === offscreen,
      offscreen.width, offscreen.height, offscreen.getContext('webgl') === null, !('_canvas' in offscreen)];
    offscreen.width = 10;
    offscreenContext.fillRect(1, 1, 2, 2);
    const destination = document.querySelector('canvas').getContext('2d');
    destination.drawImage(offscreen, 4, 5);
    const bitmap = offscreen.transferToImageBitmap();
    const bitmapValues = [bitmap instanceof ImageBitmap, Object.prototype.toString.call(bitmap),
      bitmap.width, bitmap.height, typeof bitmap.close === 'function'];
    createImageBitmap(offscreen).then(created => {
      globalThis.offscreenImageBitmapResult = [created instanceof ImageBitmap, created.width, created.height].join('|');
      created.close();
    }, error => { globalThis.offscreenImageBitmapResult = 'error:' + error.name; });
    offscreenContext.fillRect(3, 3, 1, 1);
    globalThis.offscreenPngBlobPromise = offscreen.convertToBlob();
    destination.drawImage(bitmap, 10, 11);
    let closedDrawError = '';
    const closeReturn = bitmap.close();
    try { destination.drawImage(bitmap, 12, 13); } catch (error) { closedDrawError = error.name; }
    return dimensions.concat(bitmapValues, closeReturn === undefined, closedDrawError).join('|');
  })();
`);
assert.equal(vm.runInContext('offscreenCanvasResult', context), 'true|[object OffscreenCanvas]|true|[object OffscreenCanvasRenderingContext2D]|true|8|6|true|true|true|[object ImageBitmap]|10|6|true|true|InvalidStateError',
  'OffscreenCanvas transfers a bounded snapshot into a closeable ImageBitmap');
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('offscreenImageBitmapResult', context), 'true|10|6',
  'createImageBitmap snapshots an OffscreenCanvas display list');
const offscreenBlob = await vm.runInContext('offscreenPngBlobPromise', context);
assert.equal(offscreenBlob.type, 'image/png', 'OffscreenCanvas.convertToBlob creates a PNG Blob');
assert.ok(offscreenBlob.size > 32, 'OffscreenCanvas PNG output contains encoded image data');
const offscreenPngBytes = new Uint8Array(await offscreenBlob.arrayBuffer());
assert.equal([...offscreenPngBytes.subarray(0, 8)].join(','), '137,80,78,71,13,10,26,10',
  'OffscreenCanvas PNG output has the PNG signature');
const offscreenPngData = [];
for (let offset = 8; offset + 12 <= offscreenPngBytes.length;) {
  const length = new DataView(offscreenPngBytes.buffer, offscreenPngBytes.byteOffset + offset, 4).getUint32(0, false);
  const type = String.fromCharCode(...offscreenPngBytes.subarray(offset + 4, offset + 8));
  if (type === 'IDAT') offscreenPngData.push(Buffer.from(offscreenPngBytes.subarray(offset + 8, offset + 8 + length)));
  offset += 12 + length;
  if (type === 'IEND') break;
}
const offscreenPngPixels = inflateSync(Buffer.concat(offscreenPngData));
assert.equal(offscreenPngPixels.length, (10 * 4 + 1) * 6, 'OffscreenCanvas PNG stores its requested dimensions');
assert.deepEqual([...offscreenPngPixels.subarray(0, 5)], [0, 255, 0, 0, 255],
  'OffscreenCanvas PNG data decodes to the native readback RGBA pixels');
const htmlCanvasBlobPromise = vm.runInContext('new Promise(resolve => canvasForBlob.toBlob(resolve, "image/jpeg"))', context);
let htmlCanvasBlobDone = false;
htmlCanvasBlobPromise.then(() => { htmlCanvasBlobDone = true; }, () => { htmlCanvasBlobDone = true; });
for (let attempt = 0; attempt < 20 && !htmlCanvasBlobDone; attempt++) {
  await new Promise(resolve => setImmediate(resolve));
  const nextTimer = scheduledTimers.entries().next().value;
  if (nextTimer) {
    scheduledTimers.delete(nextTimer[0]);
    nextTimer[1]();
  }
}
assert.equal(htmlCanvasBlobDone, true, 'HTMLCanvasElement.toBlob calls back asynchronously');
const htmlCanvasBlob = await htmlCanvasBlobPromise;
assert.equal(htmlCanvasBlob.type, 'image/png', 'unsupported HTML canvas MIME types fall back to PNG');
assert.ok(htmlCanvasBlob.size > 32, 'HTMLCanvasElement.toBlob returns encoded image bytes');
const htmlCanvasDataUrl = vm.runInContext('canvasForBlob.toDataURL("image/jpeg")', context);
assert.ok(htmlCanvasDataUrl.startsWith('data:image/png;base64,'), 'unsupported HTML canvas data URL MIME types fall back to PNG');
const htmlCanvasPng = Buffer.from(htmlCanvasDataUrl.slice('data:image/png;base64,'.length), 'base64');
assert.deepEqual([...htmlCanvasPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10],
  'HTMLCanvasElement.toDataURL returns a PNG signature');
assert.equal(vm.runInContext('zeroCanvasDataUrl', context), 'data:,', 'zero-sized HTML canvas data URLs use the empty data URL');
assert.equal(vm.runInContext('canvasBlobSecurityResult', context), 'SecurityError',
  'HTMLCanvasElement.toBlob throws synchronously when the canvas is not origin-clean');
const zeroCanvasBlobPromise = vm.runInContext('new Promise(resolve => { const canvas = document.createElement("canvas"); canvas.width = 0; canvas.toBlob(resolve); })', context);
let zeroCanvasBlobDone = false;
zeroCanvasBlobPromise.then(() => { zeroCanvasBlobDone = true; }, () => { zeroCanvasBlobDone = true; });
for (let attempt = 0; attempt < 20 && !zeroCanvasBlobDone; attempt++) {
  await new Promise(resolve => setImmediate(resolve));
  const nextTimer = scheduledTimers.entries().next().value;
  if (nextTimer) {
    scheduledTimers.delete(nextTimer[0]);
    nextTimer[1]();
  }
}
assert.equal(zeroCanvasBlobDone, true, 'zero-sized HTML canvas toBlob completes asynchronously');
assert.equal(await zeroCanvasBlobPromise, null, 'zero-sized HTML canvas toBlob reports null');
assert.equal(vm.runInContext('canvasDataUrlBoundsResult', context), 'RangeError',
  'HTMLCanvasElement.toDataURL enforces the PNG pixel budget');
const oversizedCanvasBlobPromise = vm.runInContext('new Promise(resolve => { const canvas = document.createElement("canvas"); canvas.width = 91; canvas.height = 91; canvas.toBlob(resolve); })', context);
let oversizedCanvasBlobDone = false;
oversizedCanvasBlobPromise.then(() => { oversizedCanvasBlobDone = true; }, () => { oversizedCanvasBlobDone = true; });
for (let attempt = 0; attempt < 20 && !oversizedCanvasBlobDone; attempt++) {
  await new Promise(resolve => setImmediate(resolve));
  const nextTimer = scheduledTimers.entries().next().value;
  if (nextTimer) {
    scheduledTimers.delete(nextTimer[0]);
    nextTimer[1]();
  }
}
assert.equal(oversizedCanvasBlobDone, true, 'oversized HTML canvas toBlob completes asynchronously');
assert.equal(await oversizedCanvasBlobPromise, null, 'oversized HTML canvas toBlob reports null within its pixel budget');
await assert.rejects(vm.runInContext('(() => { offscreenInstance.width=91; offscreenInstance.height=91; return offscreenInstance.convertToBlob(); })()', context),
  error => error.name === 'QuotaExceededError', 'OffscreenCanvas PNG conversion enforces its pixel budget');
await assert.rejects(vm.runInContext('(() => { offscreenInstance.width=0; return offscreenInstance.convertToBlob(); })()', context),
  error => error.name === 'IndexSizeError', 'OffscreenCanvas PNG conversion rejects zero dimensions');
const offscreenDraws = JSON.parse(pageCanvas._androidCanvasRecorder.toJSON()).filter(command => command.op === 'image' && command.commands);
assert.equal(offscreenDraws.length, 2, 'OffscreenCanvas and ImageBitmap display lists can be drawn into a page canvas');
assert.ok(offscreenDraws[0].commands.some(command => command.op === 'rect'),
  'drawImage snapshots a live offscreen display list');
assert.equal(offscreenDraws[1].commands[0].op, 'image',
  'ImageBitmap drawing retains the transfer-time canvas snapshot');
assert.ok(offscreenDraws[1].commands[0].commands.some(command => command.op === 'rect'),
  'ImageBitmap snapshot preserves the offscreen display list after the source resets');
runtime.evalScript(`
  globalThis.offscreenBoundsResult = (() => {
    let dimensionError = '';
    try { new OffscreenCanvas(4096, 4096); } catch (error) { dimensionError = error.name; }
    for (let index = 0; index < 7; index++) new OffscreenCanvas(1, 1);
    let objectLimitError = '';
    try { new OffscreenCanvas(1, 1); } catch (error) { objectLimitError = error.name; }
    return [dimensionError, objectLimitError].join('|');
  })();
`);
assert.equal(vm.runInContext('offscreenBoundsResult', context), 'RangeError|RangeError',
  'OffscreenCanvas enforces pixel-area and per-page object limits');
runtime.evalScript(`
  globalThis.fontApiResult = 'pending';
  globalThis.fontApiEvents = [];
  globalThis.fontReadyStatus = 'pending';
  document.fonts.addEventListener('loading', event => {
    globalThis.fontApiEvents.push([event.type, event instanceof FontFaceSetLoadEvent,
      Object.prototype.toString.call(event), event.target === document.fonts, event.fontfaces.length,
      document.fonts.status].join(':'));
    document.fonts.ready.then(() => { globalThis.fontReadyStatus = document.fonts.status; });
  }, { once: true });
  document.fonts.onloadingdone = event => globalThis.fontApiEvents.push([
    event.type, event instanceof FontFaceSetLoadEvent, event.target === document.fonts,
    event.fontfaces.length, Object.isFrozen(event.fontfaces), document.fonts.status].join(':'));
  const guestFont = new FontFace('Aurora Guest', 'local("sans-serif")', { weight: '500', style: 'italic' });
  document.fonts.add(guestFont);
  const addedWhileUnloaded = document.fonts.has(guestFont) && guestFont.status === 'unloaded';
  document.fonts.load('italic 500 16px "Aurora Guest"').then(faces => {
    const face = faces[0];
    const added = [addedWhileUnloaded, face === guestFont, face instanceof FontFace,
      Object.prototype.toString.call(face), face.status, document.fonts.size, document.fonts.has(face),
      document.fonts.check('italic 500 16px "Aurora Guest"')].join('|');
    document.fonts.delete(face);
    globalThis.fontApiResult = added + '|' + document.fonts.size;
  }).catch(error => { globalThis.fontApiResult = 'error:' + error.message; });
`);
for (let attempt = 0; attempt < 4 && vm.runInContext('fontApiResult', context) === 'pending'; attempt++) {
  await new Promise(resolve => setImmediate(resolve));
  const scheduled = [...scheduledTimers.entries()].at(-1);
  if (!scheduled) break;
  scheduledTimers.delete(scheduled[0]);
  scheduled[1]();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('fontApiResult', context), 'true|true|true|[object FontFace]|loaded|1|true|true|0',
  'isolated guest FontFace and document.fonts are backed by the Android bridge');
assert.equal([...fakeFontPollCounts.values()][0], 2,
  'guest FontFace.load keeps polling asynchronously while the native font request is pending');
assert.equal(synchronousFontLoads, 0,
  'document.fonts.add/load do not block on synchronous font networking');
assert.equal([...fakeFonts.values()].some(face => face.registered), false,
  'removing a guest FontFace releases the active registration');
assert.equal(vm.runInContext('fontApiEvents.join("|")', context),
  'loading:true:[object FontFaceSetLoadEvent]:true:0:loading|loadingdone:true:true:1:true:loaded',
  'document.fonts dispatches loading and loadingdone FontFaceSetLoadEvents with their font faces');
assert.equal(vm.runInContext('fontReadyStatus', context), 'loaded',
  'document.fonts.ready resolves after the pending face load completes');
runtime.evalScript(`
  globalThis.fontErrorEvents = [];
  globalThis.fontLoadRejected = false;
  const brokenFont = new FontFace('Broken Aurora', 'local("sans-serif")');
  document.fonts.add(brokenFont);
  document.fonts.addEventListener('loadingdone', event => globalThis.fontErrorEvents.push(
    [event.type, event.fontfaces.length].join(':')));
  document.fonts.addEventListener('loadingerror', event => globalThis.fontErrorEvents.push(
    [event.type, event instanceof FontFaceSetLoadEvent, event.fontfaces[0] === brokenFont].join(':')));
  document.fonts.load('16px "Broken Aurora"').catch(() => { globalThis.fontLoadRejected = true; });
`);
for (let attempt = 0; attempt < 4 && !vm.runInContext('fontLoadRejected', context); attempt++) {
  await new Promise(resolve => setImmediate(resolve));
  const scheduled = [...scheduledTimers.entries()].at(-1);
  if (!scheduled) break;
  scheduledTimers.delete(scheduled[0]);
  scheduled[1]();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('fontLoadRejected', context), true,
  'FontFaceSet.load rejects when its native font request fails');
assert.equal(vm.runInContext('fontErrorEvents.join("|")', context),
  'loadingdone:0|loadingerror:true:true',
  'document.fonts dispatches loadingerror with the failed FontFace');
assert.equal(vm.runInContext('document.fonts.status', context), 'loaded',
  'document.fonts returns to loaded status after a failed face settles');
runtime.evalScript(`
  globalThis.dynamicImageResult = 'pending';
  globalThis.dynamicImageDecodeResult = 'pending';
  const dynamicImage = new Image(12, 6);
  dynamicImage.onload = () => {
    globalThis.dynamicImageResult = [dynamicImage instanceof Image, dynamicImage.complete, dynamicImage.naturalWidth, dynamicImage.naturalHeight, dynamicImage.width, dynamicImage.currentSrc].join('|');
    const canvas = document.querySelector('canvas');
    const context = canvas.getContext('2d');
    const pattern = context.createPattern(dynamicImage, 'repeat');
    globalThis.canvasPatternInstance = pattern instanceof CanvasPattern;
    globalThis.canvasPatternTransformReturn = pattern.setTransform(new DOMMatrix([2, 0, 0, 2, 3, 4]));
    context.fillStyle = pattern;
    context.fillRect(52, 3, 18, 12);
    globalThis.canvasPatternTag = Object.prototype.toString.call(pattern);
  };
  dynamicImage.src = '/pixel.png';
  dynamicImage.decode().then(value => { globalThis.dynamicImageDecodeResult = [dynamicImage instanceof HTMLImageElement,
    dynamicImage.complete, dynamicImage.naturalWidth > 0, value === undefined].join('|'); },
    error => { globalThis.dynamicImageDecodeResult = 'error:' + error.name; });
  const emptyImage = new Image();
  emptyImage.decode().catch(error => { globalThis.emptyImageDecodeResult = error.name; });
  const brokenImage = new Image(); brokenImage.src = 'http://[';
  brokenImage.decode().catch(error => { globalThis.brokenImageDecodeResult = error.name; });
`);
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('dynamicImageResult', context), 'true|true|16|8|12|https://aurora.test/pixel.png', 'the Aurora image loader accepts page-created images and delivers their load event');
assert.equal(vm.runInContext('dynamicImageDecodeResult', context), 'true|true|true|true',
  'HTMLImageElement.decode resolves after a loaded image can be decoded');
assert.equal(vm.runInContext('emptyImageDecodeResult + "|" + brokenImageDecodeResult', context), 'EncodingError|EncodingError',
  'HTMLImageElement.decode rejects images with no source or a failed source');
assert.equal(engine.resources.lastImageUrl, 'https://aurora.test/pixel.png',
  'malformed HTTP image URLs fail before reaching the native image resource loader');
runtime.evalScript(`
  globalThis.imageBitmapCreationResult = 'pending';
  globalThis.imageBitmapInvalidResult = 'pending';
  Promise.all([
    createImageBitmap(dynamicImage),
    createImageBitmap(dynamicImage, 6, 1, -4, 3, { resizeWidth: 8 }),
  ]).then(async ([full, cropped]) => {
    const copy = await createImageBitmap(full);
    const context = document.querySelector('canvas').getContext('2d');
    context.drawImage(full, 1, 1); context.drawImage(cropped, 2, 2); context.drawImage(copy, 3, 3);
    const dimensions = [full.width, full.height, cropped.width, cropped.height, copy.width, copy.height].join('|');
    full.close(); let closedDrawError = ''; try { context.drawImage(full, 4, 4); } catch (error) { closedDrawError = error.name; }
    cropped.close(); copy.close();
    const canvasSource = document.querySelector('canvas'), canvasBitmap = await createImageBitmap(canvasSource);
    const canvasSourceOk = canvasBitmap.width === canvasSource.width && canvasBitmap.height === canvasSource.height;
    canvasBitmap.close();
    globalThis.imageBitmapCreationResult = [full instanceof ImageBitmap,
      Object.prototype.toString.call(cropped), dimensions, canvasSourceOk, closedDrawError].join('|');
  }).catch(error => { globalThis.imageBitmapCreationResult = 'error:' + error.name + ':' + error.message; });
  Promise.all([
    createImageBitmap({}).then(() => 'resolved', error => error.name),
    createImageBitmap(new Image()).then(() => 'resolved', error => error.name),
    createImageBitmap(dynamicImage, 0, 0, 0, 4).then(() => 'resolved', error => error.name),
    createImageBitmap(dynamicImage, { colorSpaceConversion: 'none' }).then(() => 'resolved', error => error.name),
    createImageBitmap(dynamicImage, { resizeWidth: 16384, resizeHeight: 16384 }).then(() => 'resolved', error => error.name),
  ]).then(values => { globalThis.imageBitmapInvalidResult = values.join('|'); });
`);
await new Promise(resolve => setImmediate(resolve));
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('imageBitmapCreationResult', context), 'true|[object ImageBitmap]|16|8|8|6|16|8|true|InvalidStateError',
  'createImageBitmap snapshots loaded images, canvas and bitmap sources, signed crops, bounded resizing and close');
assert.equal(vm.runInContext('imageBitmapInvalidResult', context), 'TypeError|InvalidStateError|RangeError|NotSupportedError|RangeError',
  'createImageBitmap rejects unsupported sources/options, unavailable images, empty crops and oversized output');
runtime.evalScript(`
  globalThis.blobImageBitmapPromise = createImageBitmap(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }))
    .then(bitmap => {
      document.querySelector('canvas').getContext('2d').drawImage(bitmap, 70, 10);
      const result = [bitmap instanceof ImageBitmap, bitmap.width, bitmap.height, Object.prototype.toString.call(bitmap)].join('|');
      bitmap.close(); return result;
    });
`);
await new Promise(resolve => setImmediate(resolve));
for (let round = 0; round < 3 && scheduledTimers.size; round++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
  await new Promise(resolve => setImmediate(resolve));
}
assert.equal(await vm.runInContext('blobImageBitmapPromise', context), 'true|16|8|[object ImageBitmap]',
  'createImageBitmap decodes Blob raster bytes asynchronously through Android and exposes an ImageBitmap');
assert.deepEqual(imageDecodeCalls[0], {
  url: 'blob:https://aurora.test/android-image-1', contentType: 'image/png',
  bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8,
}, 'Blob image decode transfers only bounded bytes and the MIME type to Android');
assert.ok(JSON.stringify(pageCanvas._androidCanvasRecorder.toJSON()).includes('d'.repeat(64)),
  'Blob-created ImageBitmap draws through its native raster image reference');
runtime.evalScript(`
  globalThis.blobElementResults = [];
  const blobImageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  globalThis.blobElementPromise = (async () => {
    const propertyImage = new Image();
    const propertyUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
    const propertyOk = await new Promise(resolve => {
      propertyImage.onload = () => {
        document.querySelector('canvas').getContext('2d').drawImage(propertyImage, 74, 10);
        blobElementResults.push(['property', propertyImage.complete, propertyImage.naturalWidth,
          propertyImage.naturalHeight, propertyImage.currentSrc === propertyUrl].join('|'));
        resolve(true);
      };
      propertyImage.onerror = () => { blobElementResults.push('property|error'); resolve(false); };
      propertyImage.src = propertyUrl;
      URL.revokeObjectURL(propertyUrl);
    });
    const attributeImage = document.createElement('img');
    const attributeUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
    const attributeOk = await new Promise(resolve => {
      attributeImage.onload = () => {
        blobElementResults.push(['attribute', attributeImage.complete, attributeImage.naturalWidth,
          attributeImage.currentSrc === attributeUrl].join('|'));
        resolve(true);
      };
      attributeImage.onerror = () => { blobElementResults.push('attribute|error'); resolve(false); };
      attributeImage.setAttribute('src', attributeUrl);
    });
    const markupContainer = document.createElement('div');
    const markupUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
    markupContainer.innerHTML = '<img src="' + markupUrl + '">';
    const markupImage = markupContainer.querySelector('img');
    const markupOk = await new Promise(resolve => {
      markupImage.onload = () => {
        blobElementResults.push(['markup', markupImage.complete, markupImage.naturalWidth,
          markupImage.currentSrc === markupUrl].join('|'));
        resolve(true);
      };
      markupImage.onerror = () => { blobElementResults.push('markup|error'); resolve(false); };
      URL.revokeObjectURL(markupUrl);
    });
    const adjacentContainer = document.createElement('div');
    const adjacentUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
    adjacentContainer.insertAdjacentHTML('beforeend', '<img src="' + adjacentUrl + '">');
    const adjacentImage = adjacentContainer.querySelector('img');
    const adjacentOk = await new Promise(resolve => {
      adjacentImage.onload = () => {
        blobElementResults.push(['adjacent', adjacentImage.complete, adjacentImage.naturalWidth,
          adjacentImage.currentSrc === adjacentUrl].join('|'));
        resolve(true);
      };
      adjacentImage.onerror = () => { blobElementResults.push('adjacent|error'); resolve(false); };
      URL.revokeObjectURL(adjacentUrl);
    });
    globalThis.cssBlobImageUrls = [];
    for (let index = 0; index < 3; index++) {
      const cssUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
      const cssTarget = document.createElement('div');
      cssTarget.style.backgroundImage = 'url("' + cssUrl + '")';
      cssBlobImageUrls.push(cssUrl);
      URL.revokeObjectURL(cssUrl);
    }
    const cssSheet = document.styleSheets.item(0);
    const insertedRuleUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
    cssSheet.insertRule('.blob-cssom { background-image: url("' + insertedRuleUrl + '"); }', cssSheet.cssRules.length);
    cssBlobImageUrls.push(insertedRuleUrl);
    URL.revokeObjectURL(insertedRuleUrl);
    const declarationUrl = URL.createObjectURL(new Blob([blobImageBytes], { type: 'image/png' }));
    cssSheet.cssRules.item(cssSheet.cssRules.length - 1).style.setProperty('background-image', 'url("' + declarationUrl + '")');
    cssBlobImageUrls.push(declarationUrl);
    URL.revokeObjectURL(declarationUrl);
    const emptyBlobImage = new Image();
    const emptyOk = await new Promise(resolve => {
      emptyBlobImage.onerror = () => { blobElementResults.push('empty|error'); resolve(true); };
      emptyBlobImage.onload = () => resolve(false);
      emptyBlobImage.src = URL.createObjectURL(new Blob([], { type: 'image/png' }));
    });
    return propertyOk && attributeOk && markupOk && adjacentOk && emptyOk;
  })();
`);
await new Promise(resolve => setImmediate(resolve));
for (let round = 0; round < 12 && scheduledTimers.size; round++) {
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
  await new Promise(resolve => setImmediate(resolve));
}
assert.equal(await vm.runInContext('blobElementPromise', context), true,
  'Blob object URL image load promises settle for supported, markup and invalid Blob sources');
assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(blobElementResults.slice().sort())', context)),
  ['adjacent|true|16|true', 'attribute|true|16|true', 'empty|error', 'markup|true|16|true', 'property|true|16|8|true'],
  'Blob object URLs load in HTMLImageElement.src, setAttribute, innerHTML and insertAdjacentHTML, preserve load/error events, and survive revocation after request start');
assert.deepEqual(imageDecodeCalls.slice(1, 10).map(call => ({ contentType: call.contentType, bytes: call.bytes, length: call.length })), [
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
  { contentType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), length: 8 },
], 'Blob-backed image elements and CSS transfer only registered Blob bytes to the native decoder');
const cssBlobImageUrls = vm.runInContext('cssBlobImageUrls', context);
assert.ok(cssBlobImageUrls.every(url => engine.resources.imageCache.get(url)?.__auroraAndroidImageId === 'd'.repeat(64)),
  'Blob URLs used by CSS url() values enter Aurora’s image resource cache after bounded native decoding');
assert.ok(engine.resources.imageSettledCount > 0,
  'Blob-backed CSS image completion notifies Aurora to repaint loaded image resources');
assert.ok(JSON.stringify(pageCanvas._androidCanvasRecorder.toJSON()).includes('d'.repeat(64)),
  'Blob-backed HTMLImageElement drawing retains its native bitmap reference');
runtime.evalScript(`
  globalThis.imageBitmapBudgetResult = 'pending';
  (async () => {
    const source = document.createElement('canvas'); source.width = 1; source.height = 1;
    const results = await Promise.all(Array.from({ length: 9 }, () =>
      createImageBitmap(source).then(bitmap => bitmap, error => error.name)));
    const active = results.filter(value => value instanceof ImageBitmap);
    const rejected = results.filter(value => typeof value === 'string').length;
    active.forEach(bitmap => bitmap.close());
    const replacement = await createImageBitmap(source); replacement.close();
    globalThis.imageBitmapBudgetResult = [active.length, rejected, true].join('|');
  })().catch(error => { globalThis.imageBitmapBudgetResult = 'error:' + error.name; });
`);
await new Promise(resolve => setImmediate(resolve));
await new Promise(resolve => setImmediate(resolve));
const bitmapBudget = vm.runInContext('imageBitmapBudgetResult', context).split('|');
assert.ok(Number(bitmapBudget[0]) > 0 && Number(bitmapBudget[0]) <= 8 && Number(bitmapBudget[1]) > 0 && bitmapBudget[2] === 'true',
  'ImageBitmap and canvas context limits bound live recorders and release capacity on close');
assert.equal(vm.runInContext('canvasPatternTag', context), '[object CanvasPattern]', 'CanvasPattern is branded in the isolated page runtime');
assert.equal(vm.runInContext('canvasPatternInstance', context), true, 'CanvasPattern supports instanceof in the guest realm');
assert.equal(vm.runInContext('canvasPatternTransformReturn', context), undefined, 'CanvasPattern.setTransform preserves its undefined return');
const dynamicPatternCommand = JSON.parse(pageCanvas._androidCanvasRecorder.toJSON()).find(command => command.pattern);
assert.equal(dynamicPatternCommand.pattern.imageId, 'c'.repeat(64), 'guest CanvasPattern state crosses the bounded RPC boundary');
assert.deepEqual(dynamicPatternCommand.pattern.transform, [2, 0, 0, 2, 3, 4], 'guest CanvasPattern.setTransform reaches the native recorder');
runtime.evalScript(`
  const media = matchMedia('(min-width: 500px)');
  globalThis.mediaInitial = media.matches;
  globalThis.mediaResult = false;
  media.addEventListener('change', event => {
    globalThis.mediaResult = event instanceof MediaQueryListEvent && event.matches && event.target === media;
  });
`);
assert.equal(vm.runInContext('mediaInitial', context), false);
engine.viewportWidth = 600;
runtime.fireMediaQueryChanges();
assert.equal(vm.runInContext('mediaResult', context), true, 'matchMedia changes reach the guest context after a viewport update');
runtime.evalScript(`history.pushState({ page: 2 }, '', '/next'); globalThis.historyResult = history.length + '|' + history.state.page + '|' + location.pathname;`);
assert.equal(vm.runInContext('historyResult', context), '2|2|/next');
runtime.evalScript(`location.assign('/script-navigation-target');`);
assert.equal(engine.lastNavigation, 'https://aurora.test/script-navigation-target',
  'location.assign hands script navigation to Aurora');
runtime.evalScript(`history.back();`);
assert.equal(engine.lastNavigation, 'https://aurora.test/page');

runtime.evalScript(`
  globalThis.mutationCount = 0;
  const observer = new MutationObserver(records => {
    globalThis.mutationCount += records.length;
    globalThis.lastMutationTarget = records[0].target.nodeName;
  });
  observer.observe(document.body, { childList: true });
  const observed = document.createElement('span');
  document.body.appendChild(observed);
`);
await new Promise(resolve => setImmediate(resolve));
assert.ok(vm.runInContext('mutationCount', context) > 0, 'Aurora mutation records are delivered to page observers');
assert.equal(vm.runInContext('lastMutationTarget', context), 'BODY');

const resizeTargetNative = engine.document.createElement('div');
resizeTargetNative.id = 'resize-target';
engine.document.body.appendChild(resizeTargetNative);
resizeTargetNative._primaryBox = { display: 'block', x: 12, y: 18, width: 20, height: 10,
  paddingBoxW: 18, paddingBoxH: 8, scroll: null, children: [], fragments: [] };
runtime.evalScript(`
  const resizeTarget = document.getElementById('resize-target');
  globalThis.resizeObserverCalls = 0;
  globalThis.resizeObserverResult = '';
  globalThis.resizeObserver = new ResizeObserver((entries, observer) => {
    resizeObserverCalls++;
    const entry = entries[0];
    resizeObserverResult = [entries.length, observer === resizeObserver, entry instanceof ResizeObserverEntry,
      entry.target === resizeTarget, Object.prototype.toString.call(entry), entry.contentRect.width,
      entry.contentBoxSize[0].inlineSize, entry.borderBoxSize[0].inlineSize,
      entry.devicePixelContentBoxSize[0].inlineSize].join('|');
  });
  resizeObserver.observe(resizeTarget, { box: 'border-box' });
`);
engine.emit('painted', { time: 101 });
assert.equal(vm.runInContext('resizeObserverResult', context), '1|true|true|true|[object ResizeObserverEntry]|18|18|20|18',
  'ResizeObserver reports initial Aurora box sizes after paint with branded entries');
resizeTargetNative._primaryBox.width = 22;
resizeTargetNative._primaryBox.height = 12;
resizeTargetNative._primaryBox.paddingBoxW = 20;
resizeTargetNative._primaryBox.paddingBoxH = 10;
engine.emit('painted', { time: 102 });
assert.equal(vm.runInContext('resizeObserverCalls + "|" + resizeObserverResult', context),
  '2|1|true|true|true|[object ResizeObserverEntry]|20|20|22|20',
  'ResizeObserver reports subsequent size changes when Aurora paints');
runtime.evalScript('resizeObserver.disconnect();');
engine.emit('painted', { time: 103 });
assert.equal(vm.runInContext('resizeObserverCalls', context), 2,
  'ResizeObserver.disconnect removes page callbacks from Aurora paint notifications');

const flushRuntimeTimers = () => {
  for (let round = 0; round < 64 && scheduledTimers.size; round++) {
    const [timerId, callback] = scheduledTimers.entries().next().value;
    scheduledTimers.delete(timerId);
    callback();
  }
};

const intersectionTargetNative = engine.document.createElement('div');
intersectionTargetNative.id = 'intersection-target';
engine.document.body.appendChild(intersectionTargetNative);
intersectionTargetNative._primaryBox = { display: 'block', x: 25, y: 35, width: 20, height: 10,
  paddingBoxW: 20, paddingBoxH: 10, scroll: null, children: [], fragments: [] };
runtime.evalScript(`
  const intersectionTarget = document.getElementById('intersection-target');
  globalThis.intersectionObserverCalls = 0;
  globalThis.intersectionObserverResult = '';
  globalThis.intersectionObserver = new IntersectionObserver((entries, observer) => {
    intersectionObserverCalls++;
    const entry = entries[0];
    intersectionObserverResult = [entries.length, observer === intersectionObserver,
      entry instanceof IntersectionObserverEntry, entry.target === intersectionTarget,
      Object.prototype.toString.call(entry), Object.prototype.toString.call(entry.boundingClientRect),
      entry.isIntersecting, entry.intersectionRatio, entry.boundingClientRect.left,
      entry.rootBounds.right, entry.intersectionRect.width].join('|');
  }, { threshold: [1, 0, 0.5, 0.5], rootMargin: '0px' });
  globalThis.intersectionObserverOptions = [intersectionObserver.thresholds.join(','), intersectionObserver.rootMargin,
    intersectionObserver.root, Object.prototype.toString.call(intersectionObserver)].join('|');
  intersectionObserver.observe(intersectionTarget);
`);
engine.emit('painted', { time: 104 });
flushRuntimeTimers();
assert.equal(vm.runInContext('intersectionObserverOptions', context), '0,0.5,1|0px 0px 0px 0px||[object IntersectionObserver]',
  'IntersectionObserver normalizes root margin and sorted unique thresholds');
assert.equal(vm.runInContext('intersectionObserverResult', context),
  '1|true|true|true|[object IntersectionObserverEntry]|[object DOMRectReadOnly]|true|1|20|320|20',
  `IntersectionObserver reports initial viewport intersection and branded geometry after paint: ${JSON.stringify(runtimeErrors)}`);
intersectionTargetNative._primaryBox.x = 320;
engine.emit('painted', { time: 105 });
flushRuntimeTimers();
assert.equal(vm.runInContext('intersectionObserverCalls + "|" + intersectionObserverResult', context),
  '2|1|true|true|true|[object IntersectionObserverEntry]|[object DOMRectReadOnly]|true|0.25|315|320|5',
  'IntersectionObserver reports a threshold crossing and computes partial visibility ratio');
intersectionTargetNative._primaryBox.x = 405;
engine.emit('painted', { time: 106 });
flushRuntimeTimers();
assert.equal(vm.runInContext('intersectionObserverCalls + "|" + intersectionObserverResult', context),
  '3|1|true|true|true|[object IntersectionObserverEntry]|[object DOMRectReadOnly]|false|0|400|320|0',
  'IntersectionObserver reports leaving the viewport');
engine.emit('painted', { time: 107 });
flushRuntimeTimers();
assert.equal(vm.runInContext('intersectionObserverCalls', context), 3,
  'IntersectionObserver does not redeliver unchanged intersection state');
runtime.evalScript('intersectionObserver.disconnect();');
intersectionTargetNative._primaryBox.x = 25;
engine.emit('painted', { time: 108 });
flushRuntimeTimers();
assert.equal(vm.runInContext('intersectionObserverCalls', context), 3,
  'IntersectionObserver.disconnect stops paint callbacks');
runtime.evalScript(`
  globalThis.takeRecordsCalls = 0;
  globalThis.takeRecordsObserver = new IntersectionObserver(() => { takeRecordsCalls++; });
  takeRecordsObserver.observe(intersectionTarget);
`);
engine.emit('painted', { time: 109 });
runtime.evalScript(`
  const pendingIntersectionRecords = takeRecordsObserver.takeRecords();
  globalThis.takeRecordsResult = [pendingIntersectionRecords.length,
    pendingIntersectionRecords[0] instanceof IntersectionObserverEntry,
    pendingIntersectionRecords[0]?.target === intersectionTarget,
    takeRecordsObserver.takeRecords().length].join('|');
`);
assert.equal(vm.runInContext('takeRecordsResult', context), '1|true|true|0',
  'IntersectionObserver.takeRecords returns and clears queued paint entries');
flushRuntimeTimers();
assert.equal(vm.runInContext('takeRecordsCalls', context), 0,
  'IntersectionObserver does not call back after takeRecords consumes pending entries');
runtime.evalScript('takeRecordsObserver.disconnect();');
runtime.evalScript(`
  globalThis.marginObserverResult = '';
  globalThis.marginObserver = new IntersectionObserver(entries => {
    const entry = entries[0]; marginObserverResult = [entry.isIntersecting, entry.intersectionRatio, entry.rootBounds.right].join('|');
  }, { rootMargin: '0px 10px' });
  marginObserver.observe(intersectionTarget);
`);
intersectionTargetNative._primaryBox.x = 335;
engine.emit('painted', { time: 109 });
flushRuntimeTimers();
assert.equal(vm.runInContext('marginObserverResult', context), 'true|0|330',
  'IntersectionObserver applies positive rootMargin beyond the viewport');
runtime.evalScript(`
  globalThis.intersectionOptionErrors = [];
  try { new IntersectionObserver(() => {}, { rootMargin: '1em' }); } catch (error) { intersectionOptionErrors.push(error.name); }
  try { new IntersectionObserver(() => {}, { threshold: 1.1 }); } catch (error) { intersectionOptionErrors.push(error.name); }
  globalThis.intersectionOptionErrors = intersectionOptionErrors.join('|');
  marginObserver.disconnect();
`);
assert.equal(vm.runInContext('intersectionOptionErrors', context), 'SyntaxError|RangeError',
  'IntersectionObserver validates root margin units and threshold bounds');
const intersectionRootNative = engine.document.createElement('div');
intersectionRootNative.id = 'intersection-root';
engine.document.body.appendChild(intersectionRootNative);
intersectionRootNative._primaryBox = { display: 'block', x: 105, y: 105, width: 50, height: 50,
  paddingBoxW: 50, paddingBoxH: 50, scroll: null, children: [], fragments: [] };
intersectionRootNative.appendChild(intersectionTargetNative);
const outsideRootTargetNative = engine.document.createElement('div');
outsideRootTargetNative.id = 'outside-intersection-root-target';
engine.document.body.appendChild(outsideRootTargetNative);
outsideRootTargetNative._primaryBox = { display: 'block', x: 155, y: 125, width: 10, height: 10,
  paddingBoxW: 10, paddingBoxH: 10, scroll: null, children: [], fragments: [] };
runtime.evalScript(`
  globalThis.elementRootObserverResult = '';
  globalThis.elementRootObserver = new IntersectionObserver(entries => {
    const entry = entries[0]; elementRootObserverResult = [entry.isIntersecting, entry.intersectionRatio,
      entry.rootBounds.right, elementRootObserver.root === document.getElementById('intersection-root')].join('|');
  }, { root: document.getElementById('intersection-root'), rootMargin: '10%', threshold: 0.5 });
  elementRootObserver.observe(intersectionTarget);
`);
intersectionTargetNative._primaryBox.x = 155;
intersectionTargetNative._primaryBox.y = 125;
intersectionTargetNative._primaryBox.width = 10;
intersectionTargetNative._primaryBox.paddingBoxW = 10;
engine.emit('painted', { time: 110 });
flushRuntimeTimers();
assert.equal(vm.runInContext('elementRootObserverResult', context), 'true|0.5|155|true',
  'IntersectionObserver supports element roots and percentage root margins');
runtime.evalScript('elementRootObserver.disconnect();');
runtime.evalScript(`
  globalThis.outsideRootResult = '';
  globalThis.outsideRootObserver = new IntersectionObserver(entries => {
    const entry = entries[0]; outsideRootResult = [entry.isIntersecting, entry.intersectionRatio,
      entry.rootBounds.right].join('|');
  }, { root: document.getElementById('intersection-root'), rootMargin: '10%' });
  outsideRootObserver.observe(document.getElementById('outside-intersection-root-target'));
`);
engine.emit('painted', { time: 111 });
flushRuntimeTimers();
assert.equal(vm.runInContext('outsideRootResult', context), 'false|0|155',
  'IntersectionObserver rejects a geometrically overlapping target outside the root subtree');
runtime.evalScript('outsideRootObserver.disconnect();');
const clippedAncestorNative = engine.document.createElement('div');
engine.document.body.appendChild(clippedAncestorNative);
clippedAncestorNative._primaryBox = { display: 'block', x: 100, y: 100, width: 20, height: 20,
  paddingBoxW: 20, paddingBoxH: 20, scroll: null, children: [], fragments: [] };
const clippedAncestorStyle = new Map([
  ['overflow-x', 'hidden'], ['overflow-y', 'visible'],
  ['border-left-width', '0px'], ['border-right-width', '0px'],
  ['border-top-width', '0px'], ['border-bottom-width', '0px'],
]);
const overflowStyleOverrides = new Map([[clippedAncestorNative, clippedAncestorStyle]]);
const originalGetComputedStyleInfo = engine.getComputedStyleInfo.bind(engine);
engine.getComputedStyleInfo = element => {
  const info = originalGetComputedStyleInfo(element);
  const style = overflowStyleOverrides.get(element);
  return style ? { ...info, computed: { ...info?.computed, ...Object.fromEntries(style) } } : info;
};
const clippedTargetNative = engine.document.createElement('div');
clippedTargetNative.id = 'overflow-clipped-target';
clippedAncestorNative.appendChild(clippedTargetNative);
clippedTargetNative._primaryBox = { display: 'block', x: 115, y: 104, width: 10, height: 10,
  paddingBoxW: 10, paddingBoxH: 10, scroll: null, children: [], fragments: [] };
runtime.evalScript(`
  globalThis.ancestorClipResults = [];
  globalThis.ancestorClipObserver = new IntersectionObserver(entries => {
    const entry = entries[0]; ancestorClipResults.push([entry.isIntersecting, entry.intersectionRatio,
      entry.intersectionRect.width].join('|'));
  }, { rootMargin: '50px' });
  const clippedTarget = document.getElementById('overflow-clipped-target'), clippedAncestor = clippedTarget.parentElement;
  globalThis.ancestorClipDiagnostics = [getComputedStyle(clippedAncestor).overflowX, getComputedStyle(clippedAncestor).overflowY,
    clippedAncestor.clientWidth, clippedAncestor.clientHeight, clippedAncestor.getBoundingClientRect().left,
    clippedAncestor.getBoundingClientRect().right, clippedTarget.getBoundingClientRect().left,
    clippedTarget.getBoundingClientRect().right].join('|');
  ancestorClipObserver.observe(clippedTarget);
`);
engine.emit('painted', { time: 112 });
flushRuntimeTimers();
assert.equal(vm.runInContext('ancestorClipResults.join(";")', context), 'true|0.5|5',
  `IntersectionObserver clips a partially visible target at its overflow ancestor despite rootMargin (${vm.runInContext('ancestorClipDiagnostics', context)})`);
clippedTargetNative._primaryBox.x = 125;
engine.emit('painted', { time: 113 });
flushRuntimeTimers();
assert.equal(vm.runInContext('ancestorClipResults.join(";")', context), 'true|0.5|5;false|0|0',
  'IntersectionObserver reports leaving an overflow scrollport');
clippedAncestorStyle.set('overflow-x', 'visible');
engine.emit('painted', { time: 114 });
flushRuntimeTimers();
assert.equal(vm.runInContext('ancestorClipResults.join(";")', context), 'true|0.5|5;false|0|0;true|1|10',
  'IntersectionObserver reports when an ancestor overflow clip is removed');
runtime.evalScript('ancestorClipObserver.disconnect();');
const clippedRootNative = engine.document.createElement('div');
clippedRootNative.id = 'overflow-clipped-root';
engine.document.body.appendChild(clippedRootNative);
clippedRootNative._primaryBox = { display: 'block', x: 100, y: 100, width: 20, height: 20,
  paddingBoxW: 20, paddingBoxH: 20, scroll: null, children: [], fragments: [] };
overflowStyleOverrides.set(clippedRootNative, new Map([
  ['overflow-x', 'hidden'], ['overflow-y', 'hidden'],
  ['border-left-width', '0px'], ['border-right-width', '0px'],
  ['border-top-width', '0px'], ['border-bottom-width', '0px'],
]));
const clippedRootTargetNative = engine.document.createElement('div');
clippedRootTargetNative.id = 'overflow-clipped-root-target';
clippedRootNative.appendChild(clippedRootTargetNative);
clippedRootTargetNative._primaryBox = { display: 'block', x: 140, y: 105, width: 10, height: 10,
  paddingBoxW: 10, paddingBoxH: 10, scroll: null, children: [], fragments: [] };
runtime.evalScript(`
  globalThis.rootClipResult = '';
  const clippedRootObserver = new IntersectionObserver(entries => {
    const entry = entries[0]; rootClipResult = [entry.isIntersecting, entry.intersectionRatio].join('|');
  }, { root: document.getElementById('overflow-clipped-root'), rootMargin: '50px' });
  clippedRootObserver.observe(document.getElementById('overflow-clipped-root-target'));
`);
engine.emit('painted', { time: 115 });
flushRuntimeTimers();
assert.equal(vm.runInContext('rootClipResult', context), 'true|1',
  'IntersectionObserver rootMargin expands the root without reapplying the root overflow clip');
runtime.evalScript('clippedRootObserver.disconnect();');
runtime.evalScript(`
  const observerPool = [];
  for (let index = 0; index < 64; index++) { const observer = new IntersectionObserver(() => {}); observer.observe(intersectionTarget); observerPool.push(observer); }
  let activeObserverLimit = '';
  try { new IntersectionObserver(() => {}).observe(intersectionTarget); } catch (error) { activeObserverLimit = error.name; }
  for (const observer of observerPool) observer.disconnect();
  const targetLimitObserver = new IntersectionObserver(() => {}), targetPool = [];
  for (let index = 0; index < 256; index++) { const target = document.createElement('div'); targetLimitObserver.observe(target); targetPool.push(target); }
  let targetLimit = '';
  try { targetLimitObserver.observe(document.createElement('div')); } catch (error) { targetLimit = error.name; }
  targetLimitObserver.disconnect(); globalThis.intersectionLimitResult = [activeObserverLimit, targetLimit].join('|');
`);
assert.equal(vm.runInContext('intersectionLimitResult', context), 'RangeError|RangeError',
  'IntersectionObserver enforces per-page active observer and target limits');

runtime.evalScript(`
  globalThis.eventResult = 'not-fired';
  globalThis.documentIdentity = false;
  document.addEventListener('click', event => { globalThis.documentIdentity = event.currentTarget === document; });
  document.querySelector('#card').addEventListener('click', event => {
    event.preventDefault();
    globalThis.eventResult = event.type + ':' + event.target.id;
    event.currentTarget.textContent = 'event handled';
  });
`);
const click = new EngineEvent('click', { bubbles: true, cancelable: true });
assert.equal(dispatchEvent(card, click), false, 'guest preventDefault updates the engine event synchronously');
assert.equal(card.textContent, 'event handled');
assert.equal(vm.runInContext('eventResult', context), 'click:card');
assert.equal(vm.runInContext('documentIdentity', context), true, 'document event currentTarget keeps document identity');
runtime.evalScript(`
  globalThis.customEventResult = '';
  document.addEventListener('aurora-probe', event => {
    globalThis.customEventResult = event instanceof Event ? event.detail.answer : 'wrong-event-class';
  });
  globalThis.syntheticEventAccepted = document.querySelector('#card').dispatchEvent(
    new CustomEvent('aurora-probe', { bubbles: true, detail: { answer: 42 } })
  );
`);
assert.equal(vm.runInContext('syntheticEventAccepted', context), true);
assert.equal(vm.runInContext('customEventResult', context), 42, `guest CustomEvent details cross the bounded bridge (${JSON.stringify(runtimeErrors)})`);
const secondEventTarget = document.createElement('aside');
document.body.appendChild(secondEventTarget);
runtime.evalScript(`
  globalThis.onceCount = 0; globalThis.sharedCount = 0;
  globalThis.onceHandler = () => { onceCount++; };
  globalThis.sharedHandler = () => { sharedCount++; };
  card.addEventListener('once-probe', onceHandler, { once: true });
  card.addEventListener('once-probe', onceHandler, { once: true });
  card.addEventListener('shared-probe', sharedHandler);
  document.querySelector('aside').addEventListener('shared-probe', sharedHandler);
  document.querySelector('aside').removeEventListener('shared-probe', sharedHandler);
`);
dispatchEvent(card, new EngineEvent('once-probe'));
dispatchEvent(card, new EngineEvent('once-probe'));
dispatchEvent(card, new EngineEvent('shared-probe'));
dispatchEvent(secondEventTarget, new EngineEvent('shared-probe'));
assert.equal(vm.runInContext('onceCount', context), 1, 'once listeners are deduplicated and removed from Aurora after firing');
assert.equal(vm.runInContext('sharedCount', context), 1, 'removing a listener on one node leaves that callback registered on another node');
runtime.evalScript(`
  const pointer = new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: 12, clientY: 34, ctrlKey: true });
  const keyboard = new KeyboardEvent('keydown', { key: 'A', code: 'KeyA', location: 1, keyCode: 65, ctrlKey: true });
  const input = new InputEvent('input', { data: 'x', inputType: 'insertText', isComposing: true });
  const oldMouse = document.createEvent('MouseEvents');
  oldMouse.initMouseEvent('click', true, true, window, 2, 1, 2, 3, 4, false, false, true, false, 1, null);
  globalThis.eventClassResult = [pointer instanceof MouseEvent, pointer instanceof UIEvent, pointer instanceof Event,
    pointer.pointerId, pointer.pointerType, pointer.isPrimary, keyboard.getModifierState('Control'), keyboard.location,
    keyboard.keyCode, input.isComposing, oldMouse instanceof MouseEvent, oldMouse.clientX, oldMouse.button].join('|');
  globalThis.pointerDispatchResult = '';
  document.querySelector('#card').addEventListener('pointerdown', event => {
    globalThis.pointerDispatchResult = [event instanceof PointerEvent, event.pointerId, event.pointerType, event.clientX, event.ctrlKey].join('|');
  });
  const touchTarget = document.querySelector('#card');
  const madeTouch = new Touch({ identifier: 17, target: touchTarget, clientX: 3, force: 0.25 });
  const madeTouchEvent = new TouchEvent('touchstart', { bubbles: true, touches: [madeTouch], targetTouches: [madeTouch], changedTouches: [madeTouch] });
  globalThis.touchConstructorResult = [madeTouch instanceof Touch, Object.prototype.toString.call(madeTouch),
    madeTouchEvent instanceof UIEvent, Object.prototype.toString.call(madeTouchEvent),
    Object.prototype.toString.call(madeTouchEvent.touches), madeTouchEvent.touches.item(0) === madeTouch].join('|');
  globalThis.touchDispatchResult = '';
  touchTarget.addEventListener('touchstart', event => {
    const changed = event.changedTouches.item(0);
    globalThis.touchDispatchResult = [event instanceof TouchEvent, event.touches instanceof TouchList,
      changed instanceof Touch, event.targetTouches.length, changed.identifier, changed.target === event.target,
      changed.clientX, changed.pageY, changed.force].join('|');
  });
  document.querySelector('#card').dispatchEvent(pointer);
`);
assert.equal(vm.runInContext('eventClassResult', context), 'true|true|true|9|touch|true|true|1|65|true|true|3|1',
  'Aurora event constructors expose UI, pointer, keyboard and legacy mouse event properties');
assert.equal(vm.runInContext('pointerDispatchResult', context), 'true|9|touch|12|true',
  'pointer event properties and class survive guest to engine dispatch');
const pointerCaptureHostState = { active: new Set([7]), targets: new Map() };
const originalInputMethods = engine.input;
engine.input = {
  ...originalInputMethods,
  setPointerCapture(target, pointerId) {
    if (!pointerCaptureHostState.active.has(Number(pointerId))) throw Object.assign(new Error('Inactive pointer'), { name: 'NotFoundError' });
    pointerCaptureHostState.targets.set(Number(pointerId), target);
  },
  releasePointerCapture(target, pointerId) {
    if (pointerCaptureHostState.targets.get(Number(pointerId)) === target) pointerCaptureHostState.targets.delete(Number(pointerId));
  },
  hasPointerCapture(target, pointerId) { return pointerCaptureHostState.targets.get(Number(pointerId)) === target; },
};
runtime.evalScript(`
  const captureApiTarget = document.querySelector('#card');
  const captureApiText = document.createTextNode('non-element');
  const captureBefore = captureApiTarget.hasPointerCapture(7);
  captureApiTarget.setPointerCapture(7);
  const captureAfter = captureApiTarget.hasPointerCapture(7);
  captureApiTarget.releasePointerCapture(7);
  globalThis.pointerCaptureApiResult = [captureBefore, captureAfter, captureApiTarget.hasPointerCapture(7),
    typeof captureApiText.setPointerCapture].join('|');
`);
assert.equal(vm.runInContext('pointerCaptureApiResult', context), 'false|true|false|undefined',
  'Element pointer-capture methods bridge to Aurora input and stay off non-element nodes');
assert.equal(pointerCaptureHostState.targets.size, 0, 'releasePointerCapture clears the host capture override');
assert.equal(vm.runInContext('touchConstructorResult', context), 'true|[object Touch]|true|[object TouchEvent]|[object TouchList]|true',
  'Touch, TouchList, and TouchEvent constructors expose their expected brands and list access');
const guestTouch = {
  identifier: 42, target: card, screenX: 11, screenY: 12, clientX: 14, clientY: 15,
  pageX: 51, pageY: 54, radiusX: 0.5, radiusY: 0.5, rotationAngle: 0, force: 0.75,
};
assert.equal(new EngineEvent('touchmove', {
  touches: Array.from({ length: 12 }, (_, identifier) => ({ identifier })),
}).touches.length, 10, 'shared Aurora touch event payloads remain bounded');
const sharedPointerEvent = new EngineEvent('pointerdown', {
  pointerId: 17, pointerType: 'touch', isPrimary: true, width: 6, height: 8,
  pressure: 0.75, tangentialPressure: 0.25, tiltX: 4, tiltY: -3, twist: 22,
});
assert.deepEqual([
  sharedPointerEvent.pointerId, sharedPointerEvent.pointerType, sharedPointerEvent.isPrimary,
  sharedPointerEvent.width, sharedPointerEvent.height, sharedPointerEvent.pressure,
  sharedPointerEvent.tangentialPressure, sharedPointerEvent.tiltX, sharedPointerEvent.tiltY,
  sharedPointerEvent.twist,
], [17, 'touch', true, 6, 8, 0.75, 0.25, 4, -3, 22],
  'shared Aurora EngineEvent preserves PointerEvent fields for native guest dispatch');
dispatchEvent(card, new EngineEvent('touchstart', {
  bubbles: true, cancelable: true, touches: [guestTouch], targetTouches: [guestTouch], changedTouches: [guestTouch],
}));
assert.equal(vm.runInContext('touchDispatchResult', context), 'true|true|true|1|42|true|14|54|0.75',
  'trusted Aurora touch events retain bounded Touch objects, lists, target identity and coordinates in the guest runtime');

runtime.evalScript(`
  globalThis.androidBridgeInput = [];
  document.addEventListener('pointerdown', event => androidBridgeInput.push(
    ['pointerdown', event instanceof PointerEvent, event.pointerId, event.pointerType,
      event.isPrimary, event.width, event.height, event.pressure].join('|')));
  document.addEventListener('pointermove', event => androidBridgeInput.push(
    ['pointermove', event instanceof PointerEvent, event.pointerId, event.pointerType,
      event.isPrimary, event.width, event.height, event.pressure].join('|')));
  document.addEventListener('pointerup', event => androidBridgeInput.push(
    ['pointerup', event instanceof PointerEvent, event.pointerId, event.pointerType,
      event.isPrimary, event.width, event.height, event.pressure].join('|')));
  document.addEventListener('touchstart', event => androidBridgeInput.push(
    ['touchstart', event instanceof TouchEvent, event.touches.length,
      event.changedTouches.item(0).identifier, event.changedTouches.item(0).target === event.target].join('|')));
  document.addEventListener('touchmove', event => androidBridgeInput.push(
    ['touchmove', event instanceof TouchEvent, event.touches.length,
      event.changedTouches.item(0).identifier, event.changedTouches.item(0).target === event.target].join('|')));
  document.addEventListener('touchend', event => androidBridgeInput.push(
    ['touchend', event instanceof TouchEvent, event.touches.length,
      event.changedTouches.item(0).identifier, event.changedTouches.item(0).target === event.target].join('|')));
`);
const androidInputSurface = new CanvasRecorder(320, 240);
const androidInputController = new InputController(androidInputSurface.canvas, engine);
androidInputController.hit = () => ({ element: card });
androidInputSurface.dispatchHostEvent('pointerdown', {
  clientX: 12, clientY: 14, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1, cancelable: true,
});
androidInputSurface.dispatchHostEvent('pointermove', {
  clientX: 18, clientY: 20, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
androidInputSurface.dispatchHostEvent('pointerup', {
  clientX: 18, clientY: 20, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0, cancelable: true,
});
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('androidBridgeInput', context))), [
  'pointerdown|true|1|touch|true|1|1|0.5',
  'touchstart|true|1|1|true',
  'pointermove|true|1|touch|true|1|1|0.5',
  'touchmove|true|1|1|true',
  'pointerup|true|1|touch|true|1|1|0',
  'touchend|true|0|1|true',
], 'native Canvas input traverses Aurora and reaches isolated Android page PointerEvent and TouchEvent listeners');
for (const [type, pointerId, clientX, isPrimary, pressure, buttons] of [
  ['pointerdown', 1, 12, true, 0.5, 1],
  ['pointerdown', 2, 40, false, 0.5, 1],
  ['pointermove', 1, 18, true, 0.5, 1],
  ['pointermove', 2, 46, false, 0.5, 1],
  ['pointerup', 2, 46, false, 0, 0],
  ['pointerup', 1, 18, true, 0, 0],
]) {
  androidInputSurface.dispatchHostEvent(type, {
    clientX, clientY: 20, pointerId, pointerType: 'touch', isPrimary,
    width: 1, height: 1, pressure, button: 0, buttons, cancelable: true,
  });
}
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('androidBridgeInput.slice(6)', context))), [
  'pointerdown|true|1|touch|true|1|1|0.5',
  'touchstart|true|1|1|true',
  'pointerdown|true|2|touch|false|1|1|0.5',
  'touchstart|true|2|2|true',
  'pointermove|true|1|touch|true|1|1|0.5',
  'touchmove|true|2|1|true',
  'pointermove|true|2|touch|false|1|1|0.5',
  'touchmove|true|2|2|true',
  'pointerup|true|2|touch|false|1|1|0',
  'touchend|true|1|2|true',
  'pointerup|true|1|touch|true|1|1|0',
  'touchend|true|0|1|true',
], 'Aurora preserves both active contacts, primary state, touch lists and per-pointer end events');
androidInputController.detach();

runtime.evalScript(`(() => {
  const form = document.createElement('form');
  const button = document.createElement('button');
  button.setAttribute('type', 'submit');
  form.appendChild(button);
  form.addEventListener('submit', event => { globalThis.androidRequestSubmitEventSubmitter = event.submitter; });
  document.body.appendChild(form);
  globalThis.androidRequestSubmitButton = button;
  globalThis.androidFormMethodResults = [form.requestSubmit(button), form.submit()];
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('androidFormMethodResults', context))), [null, null],
  'Android form requestSubmit() and submit() return undefined through the guest method proxies');
assert.equal(engine.lastRequestSubmit.form.tagName, 'form');
assert.equal(engine.lastRequestSubmit.submitter.tagName, 'button',
  'Android requestSubmit() preserves its submitter across the guest RPC');
assert.equal(vm.runInContext('androidRequestSubmitEventSubmitter?.__auroraNodeId', context), engine.lastRequestSubmit.submitter.uid,
  'Android SubmitEvent exposes the original requestSubmit() submitter to page script');
assert.equal(engine.lastDirectSubmit.tagName, 'form',
  'Android submit() forwards the form to Aurora’s non-interactive submission path');
runtime.evalScript(`(() => {
  const form = document.createElement('form');
  try { form.requestSubmit(document.createElement('input')); }
  catch (error) { globalThis.androidFormErrorName = error.name; }
})()`);
assert.equal(vm.runInContext('androidFormErrorName', context), 'InvalidStateError',
  'Android RPC preserves the requestSubmit InvalidStateError name');

runtime.evalScript(`setTimeout(() => { document.querySelector('#card').textContent = 'timer fired'; }, 10);`);
assert.equal(scheduledTimers.size, 1);
const [timerId, timerCallback] = scheduledTimers.entries().next().value;
timerCallback();
scheduledTimers.delete(timerId);
assert.equal(card.textContent, 'timer fired', 'guest timers call back into the isolated context');

runtime.evalScript(`(() => {
  const reader = new FileReader();
  const blob = new Blob(['Aurora 🚀'], { type: 'text/plain' });
  globalThis.fileReaderEvents = [];
  globalThis.fileReaderProbe = reader;
  globalThis.fileReaderBlob = blob;
  reader.addEventListener('loadstart', event => fileReaderEvents.push(
    'start:' + (event instanceof ProgressEvent) + ':' + (event.target === reader) + ':' + reader.readyState + ':' + event.loaded + ':' + event.total));
  reader.onprogress = event => fileReaderEvents.push('progress:' + reader.readyState + ':' + event.loaded + ':' + event.total);
  reader.addEventListener('load', event => fileReaderEvents.push(
    'load:' + reader.readyState + ':' + (event.target === reader) + ':' + reader.result));
  reader.addEventListener('loadend', event => fileReaderEvents.push('end:' + reader.readyState + ':' + (event instanceof ProgressEvent)));
  reader.readAsText(blob);
  globalThis.fileReaderWhileLoadingError = '';
  try { reader.readAsArrayBuffer(blob); } catch (error) { fileReaderWhileLoadingError = error.name; }
})()`);
assert.equal(vm.runInContext('fileReaderProbe instanceof EventTarget && fileReaderProbe instanceof FileReader', context), true,
  'FileReader inherits the page EventTarget interface');
assert.equal(vm.runInContext('fileReaderProbe.readyState', context), 1,
  'FileReader enters LOADING while its asynchronous read is pending');
assert.equal(vm.runInContext('fileReaderWhileLoadingError', context), 'InvalidStateError',
  'FileReader rejects concurrent reads with InvalidStateError');
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
assert.equal(vm.runInContext('fileReaderProbe.readyState', context), 2);
assert.equal(vm.runInContext('fileReaderProbe.result', context), 'Aurora 🚀');
assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(fileReaderEvents)', context)), [
  'start:true:true:1:0:11', 'progress:2:11:11', 'load:2:true:Aurora 🚀', 'end:2:true',
], 'FileReader dispatches ProgressEvent lifecycle callbacks with UTF-8 text and byte counts');
runtime.evalScript(`(() => {
  const reader = new FileReader();
  reader.onload = () => { globalThis.fileReaderUnknownEncodingResult = reader.result; };
  reader.readAsText(new Blob([new Uint8Array([0xE2, 0x82, 0xAC])]), 'not-a-real-encoding');
})()`);
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
assert.equal(vm.runInContext('fileReaderUnknownEncodingResult', context), '€',
  'FileReader falls back to UTF-8 when its encoding label is unsupported');

runtime.evalScript(`(() => {
  const reader = new FileReader();
  reader.onload = event => { const bytes = new Uint8Array(event.target.result); globalThis.fileReaderArrayBuffer = [...bytes].join(','); };
  reader.readAsArrayBuffer(new Blob([new Uint8Array([0, 255, 65])], { type: 'application/octet-stream' }));
  globalThis.fileReaderArrayReader = reader;
})()`);
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
assert.equal(vm.runInContext('fileReaderArrayBuffer', context), '0,255,65',
  'FileReader returns an exact ArrayBuffer for binary Blob bytes');

runtime.evalScript(`(() => {
  const reader = new FileReader();
  reader.onload = () => { globalThis.fileReaderDataUrl = reader.result; };
  reader.readAsDataURL(new Blob(['Aurora'], { type: 'text/plain' }));
})()`);
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
assert.equal(vm.runInContext('fileReaderDataUrl', context), 'data:text/plain;base64,QXVyb3Jh',
  'FileReader preserves the Blob MIME type and produces a base64 Data URL');

runtime.evalScript(`(() => {
  const reader = new FileReader();
  reader.onload = () => { globalThis.fileReaderBinaryString = [...reader.result].map(character => character.charCodeAt(0)).join(','); };
  reader.readAsBinaryString(new Blob([new Uint8Array([0, 255, 65])]));
})()`);
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
assert.equal(vm.runInContext('fileReaderBinaryString', context), '0,255,65',
  'FileReader binary strings preserve byte values from 0 through 255');

runtime.evalScript(`(() => {
  const reader = new FileReader(); const events = [];
  reader.addEventListener('loadstart', () => { events.push('start'); reader.abort(); });
  reader.addEventListener('abort', () => events.push('abort:' + reader.readyState));
  reader.addEventListener('loadend', () => events.push('end:' + reader.readyState));
  reader.onload = () => events.push('load');
  reader.readAsText(fileReaderBlob);
  globalThis.fileReaderAbortEvents = events.join('|');
  globalThis.fileReaderAbortedState = reader.readyState;
})()`);
assert.equal(vm.runInContext('fileReaderAbortEvents', context), 'start|abort:2|end:2',
  'FileReader abort from loadstart emits abort and loadend without scheduling a read');
assert.equal(vm.runInContext('fileReaderAbortedState', context), 2);

runtime.evalScript(`(() => {
  const reader = new FileReader(); const events = [];
  reader.addEventListener('abort', () => events.push('abort'));
  reader.addEventListener('loadend', () => events.push('end'));
  reader.readAsText(fileReaderBlob); reader.abort();
  globalThis.fileReaderScheduledAbort = events.join('|') + ':' + reader.readyState + ':' + (reader.result === null);
})()`);
assert.equal(vm.runInContext('fileReaderScheduledAbort', context), 'abort|end:2:true',
  'FileReader abort cancels a scheduled task and clears the result');
assert.equal(scheduledTimers.size, 0, 'FileReader abort removes its pending Android scheduler timer');

runtime.evalScript(`globalThis.blobReadableStreamPromise = (async () => {
  const bytes = new Uint8Array(65_538); bytes[0] = 7; bytes[65_536] = 9;
  const stream = new Blob([bytes]).stream();
  const reader = stream.getReader();
  const first = await reader.read(), second = await reader.read(), done = await reader.read();
  const lockedBeforeRelease = stream.locked;
  reader.releaseLock();
  const fromReader = ReadableStream.from([1, 2]).getReader();
  const values = [await fromReader.read(), await fromReader.read(), await fromReader.read()];
  fromReader.releaseLock();
  const closingStream = new ReadableStream({ start(controller) { controller.enqueue('queued'); controller.close(); } });
  const closingReader = closingStream.getReader(); let closedSettled = false;
  closingReader.closed.then(() => { closedSettled = true; }); await Promise.resolve();
  const closedWaitsForQueue = !closedSettled, queuedValue = await closingReader.read();
  await closingReader.closed; closingReader.releaseLock();
  const byteBlob = new Blob([new Uint8Array([4, 5])]), copiedBytes = await byteBlob.bytes();
  copiedBytes[0] = 8;
  return [first.value.length, second.value.length, first.value[0], second.value[0], done.done,
    lockedBeforeRelease, stream.locked, values.map(item => item.done ? 'done' : item.value).join(','),
    closedWaitsForQueue, queuedValue.value, closedSettled, copiedBytes.join(','), (await byteBlob.bytes()).join(',')].join('|');
})();
globalThis.responseBodyStreamPromise = (async () => {
  const response = new Response(new Uint8Array([65, 66]));
  const body = response.body;
  const reader = body.getReader();
  const first = await reader.read(), done = await reader.read();
  const usedAfterRead = response.bodyUsed;
  reader.releaseLock();
  const cloneError = (() => { try { response.clone(); return ''; } catch (error) { return error.name; } })();
  const bytesResponse = new Response(new Uint8Array([67, 68]));
  const responseBytes = await bytesResponse.bytes();
  return [body instanceof ReadableStream, [...first.value].join(','), done.done, usedAfterRead, cloneError,
    responseBytes.join(','), bytesResponse.bodyUsed].join('|');
})();`);
assert.equal(await vm.runInContext('blobReadableStreamPromise', context), '65536|2|7|9|true|true|false|1,2,done|true|queued|true|8,5|4,5',
  'Blob stream chunks, queued close state, bytes() copies and ReadableStream.from consume bounded data');
assert.equal(await vm.runInContext('responseBodyStreamPromise', context), 'true|65,66|true|true|TypeError|67,68|true',
  'Response.body streams bytes and bytes() consumes the body for bodyUsed and clone');
runtime.evalScript(`globalThis.teeStreamPromise = (async () => {
  const source = ReadableStream.from([new Uint8Array([65, 66]), new Uint8Array([67])]);
  const [left, right] = source.tee(), leftReader = left.getReader(), rightReader = right.getReader();
  const leftFirst = await leftReader.read(), rightFirst = await rightReader.read();
  const leftSecond = await leftReader.read(), rightSecond = await rightReader.read();
  const leftDone = await leftReader.read(), rightDone = await rightReader.read();
  leftReader.releaseLock(); rightReader.releaseLock();
  return [leftFirst.value.join(','), rightFirst.value.join(','), leftFirst.value === rightFirst.value,
    leftSecond.value.join(','), rightSecond.value.join(','), leftDone.done, rightDone.done, source.locked].join('|');
})();
globalThis.teeCancelPromise = (async () => {
  let cancelReason = '';
  const source = new ReadableStream({ pull(controller) { controller.enqueue('item'); }, cancel(reason) { cancelReason = reason.join(','); } });
  const [left, right] = source.tee(), leftReader = left.getReader();
  const rightCancel = right.cancel('right'), item = await leftReader.read(), leftCancel = leftReader.cancel('left');
  await Promise.all([leftCancel, rightCancel]); leftReader.releaseLock();
  return [item.value, cancelReason, source.locked].join('|');
})();
globalThis.teeLimitPromise = (async () => {
  const source = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(524289)); } });
  const [fast] = source.tee(), reader = fast.getReader();
  const first = await reader.read(); let errorName = '';
  try { await reader.read(); } catch (error) { errorName = error.name; }
  return [first.value.length, errorName].join('|');
})().catch(error => 'outer:' + error.name);`);
runtime.evalScript(`globalThis.byteTeePromise = (async () => {
  const source = new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([9, 8])); controller.close(); } });
  const [left, right] = source.tee(), leftReader = left.getReader(), rightReader = right.getReader();
  const leftValue = await leftReader.read(), rightValue = await rightReader.read();
  leftReader.releaseLock(); rightReader.releaseLock();
  return [leftValue.value.join(','), rightValue.value.join(','), leftValue.value !== rightValue.value].join('|');
})();`);
runtime.evalScript(`globalThis.teeErrorPromise = (async () => {
  const source = new ReadableStream({ pull(controller) { controller.error(new TypeError('source failed')); } });
  const [left, right] = source.tee(), leftReader = left.getReader(), rightReader = right.getReader();
  const results = await Promise.all([leftReader.read().then(() => '', error => error.name), rightReader.read().then(() => '', error => error.name)]);
  leftReader.releaseLock(); rightReader.releaseLock();
  return [results.join(','), source.locked].join('|');
})();`);
assert.equal(await vm.runInContext('teeStreamPromise', context), '65,66|65,66|true|67|67|true|true|false',
  'ReadableStream.tee duplicates chunks, propagates close, locks the source, then releases it');
assert.equal(await vm.runInContext('teeCancelPromise', context), 'item|left,right|false',
  'ReadableStream.tee waits for both branch cancellations before cancelling the source');
assert.equal(await vm.runInContext('teeLimitPromise', context), '524289|RangeError',
  'ReadableStream.tee allows a pending consumer and errors when a slow branch would buffer over 512 KiB');
assert.equal(await vm.runInContext('byteTeePromise', context), '9,8|9,8|true',
  'ReadableStream.tee copies Uint8Array chunks for byte streams');
assert.equal(await vm.runInContext('teeErrorPromise', context), 'TypeError,TypeError|false',
  'ReadableStream.tee propagates source errors to both branches and releases the source');
runtime.evalScript(`globalThis.writableStreamPromise = (async () => {
  const events = [], stream = new WritableStream({
    start() { events.push('start'); }, write(chunk) { events.push('write:' + chunk); }, close() { events.push('close'); },
  });
  const writer = stream.getWriter(); await writer.ready;
  const initialSize = writer.desiredSize, write = writer.write('chunk'), backpressured = writer.desiredSize === 0;
  await write; await writer.ready; const readySize = writer.desiredSize;
  await writer.close(); const closed = await writer.closed.then(() => true);
  writer.releaseLock();
  return [events.join(','), initialSize, backpressured, readySize, closed, stream.locked, writer.desiredSize === null].join('|');
})();
globalThis.writableLimitPromise = (async () => {
  const writer = new WritableStream().getWriter();
  const result = await writer.write(new Uint8Array(524289)).then(() => '', error => error.name);
  return [result, writer.desiredSize === null].join('|');
})();`);
runtime.evalScript(`globalThis.writableAbortPromise = (async () => {
  let signal, abortReason = '';
  const writer = new WritableStream({ start(controller) { signal = controller.signal; }, abort(reason) { abortReason = reason; } }).getWriter();
  const closed = writer.closed.then(() => '', error => error);
  const aborted = await writer.abort('stop').then(() => true);
  const rejected = await closed;
  writer.releaseLock();
  return [aborted, signal.aborted, signal.reason, abortReason, rejected, writer.desiredSize === null].join('|');
})();`);
assert.equal(await vm.runInContext('writableStreamPromise', context), 'start,write:chunk,close|1|true|1|true|false|true',
  'WritableStream processes ordered writes and close, reports backpressure, and releases its writer');
assert.equal(await vm.runInContext('writableLimitPromise', context), 'RangeError|true',
  'WritableStream rejects bodies larger than the Android 512 KiB queue limit');
assert.equal(await vm.runInContext('writableAbortPromise', context), 'true|true|stop|stop|stop|true',
  'WritableStream abort rejects closed, signals its controller, calls sink.abort and releases the writer');
runtime.evalScript(`globalThis.pipeToPromise = (async () => {
  const values = [], source = ReadableStream.from([new Uint8Array([1]), new Uint8Array([2])]);
  const destination = new WritableStream({ write(chunk) { values.push(chunk[0]); }, close() { values.push('closed'); } });
  await source.pipeTo(destination);
  return [values.join(','), source.locked, destination.locked].join('|');
})();
globalThis.pipePreventClosePromise = (async () => {
  const values = [], source = ReadableStream.from(['open']);
  const destination = new WritableStream({ write(value) { values.push(value); }, close() { values.push('closed'); } });
  await source.pipeTo(destination, { preventClose: true });
  const writer = destination.getWriter(), remainedWritable = writer.desiredSize === 1;
  await writer.close(); writer.releaseLock();
  return [values.join(','), remainedWritable].join('|');
})();
globalThis.pipeThroughPromise = (async () => {
  let outputController;
  const readable = new ReadableStream({ start(controller) { outputController = controller; } });
  const writable = new WritableStream({ write(value) { outputController.enqueue(value.toUpperCase()); }, close() { outputController.close(); } });
  const output = ReadableStream.from(['a', 'b']).pipeThrough({ readable, writable }), reader = output.getReader();
  const first = await reader.read(), second = await reader.read(), done = await reader.read(); reader.releaseLock();
  return [first.value, second.value, done.done].join('|');
})();`);
runtime.evalScript(`globalThis.transformStreamPromise = (async () => {
  const transform = new TransformStream({
    start(controller) { controller.enqueue('start'); },
    transform(value, controller) { controller.enqueue(value.toUpperCase()); },
    flush(controller) { controller.enqueue('end'); },
  });
  const output = ReadableStream.from(['a']).pipeThrough(transform), reader = output.getReader();
  const first = await reader.read(), second = await reader.read(), third = await reader.read(), done = await reader.read();
  reader.releaseLock();
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  return [first.value, second.value, third.value, done.done, transform.readable.locked, transform.writable.locked].join('|');
})();`);
assert.equal(await vm.runInContext('pipeToPromise', context), '1,2,closed|false|false',
  'ReadableStream.pipeTo writes in order, closes the destination and releases both locks');
assert.equal(await vm.runInContext('pipePreventClosePromise', context), 'open,closed|true',
  'ReadableStream.pipeTo honors preventClose and leaves its destination writable');
assert.equal(await vm.runInContext('pipeThroughPromise', context), 'A|B|true',
  'ReadableStream.pipeThrough returns and fills the transform readable while piping into its writable');
assert.equal(await vm.runInContext('transformStreamPromise', context), 'start|A|end|true|false|false',
  'TransformStream runs start/transform/flush and connects readable and writable sides');
runtime.evalScript(`globalThis.textEncodingStreamsPromise = (async () => {
  const encoder = new TextEncoderStream(), encodedChunks = [];
  const encodingDone = encoder.readable.pipeTo(new WritableStream({ write(chunk) { encodedChunks.push([...chunk].join(',')); } }));
  const encoderWriter = encoder.writable.getWriter(); await encoderWriter.write('A'); await encoderWriter.write('😀');
  await encoderWriter.close(); encoderWriter.releaseLock(); await encodingDone;
  const decoder = new TextDecoderStream('utf-8', { fatal: true }), decodedChunks = [];
  const decodingDone = decoder.readable.pipeTo(new WritableStream({ write(value) { decodedChunks.push(value); } }));
  const decoderWriter = decoder.writable.getWriter(); await decoderWriter.write(new Uint8Array([240, 159]));
  await decoderWriter.write(new Uint8Array([152, 128])); await decoderWriter.close();
  decoderWriter.releaseLock(); await decodingDone;
  return [encoder instanceof TextEncoderStream, Object.prototype.toString.call(encoder), encoder.encoding,
    encodedChunks.join('|'), decoder instanceof TextDecoderStream, Object.prototype.toString.call(decoder),
    decoder.encoding, decoder.fatal, decoder.ignoreBOM, decodedChunks.join('|')].join('|');
})();`);
assert.equal(await vm.runInContext('textEncodingStreamsPromise', context),
  'true|[object TextEncoderStream]|utf-8|65|240,159,152,128|true|[object TextDecoderStream]|utf-8|true|false|😀',
  'TextEncoderStream encodes chunks and TextDecoderStream preserves UTF-8 sequences split across chunks');
runtime.evalScript(`globalThis.requestBodyPromise = (async () => {
  const request = new Request('/upload', { method: 'POST', body: 'request body' });
  const clone = request.clone(), reader = request.body.getReader();
  const first = await reader.read(), end = await reader.read(); reader.releaseLock();
  const usedAfterRead = request.bodyUsed, cloneText = await clone.text(), cloneUsed = clone.bodyUsed;
  const cloneError = (() => { try { clone.clone(); return ''; } catch (error) { return error.name; } })();
  const locked = new Request('/locked', { method: 'POST', body: 'locked' }), lockedReader = locked.body.getReader();
  let lockedConsumeError = '';
  try { await locked.text(); } catch (error) { lockedConsumeError = error.name; }
  lockedReader.releaseLock();
  return [request.body instanceof ReadableStream, first.value.length, end.done, usedAfterRead,
    cloneText, cloneUsed, cloneError, lockedConsumeError, locked.bodyUsed, locked.body !== null].join('|');
})();`);
assert.equal(await vm.runInContext('requestBodyPromise', context), 'true|12|true|true|request body|true|TypeError|TypeError|false|true',
  'Request exposes a bounded body stream and body consumers honor locking, cloning and bodyUsed');
runtime.evalScript(`globalThis.formDataBodyPromise = (async () => {
  const input = new FormData(); input.append('q', 'hello world'); input.append('dup', 'one'); input.append('dup', 'two');
  input.append('upload', new File([new Uint8Array([0, 255, 65])], 'pixel.bin', { type: 'application/octet-stream' }));
  const request = new Request('/multipart', { method: 'POST', body: input }), requestForm = await request.formData();
  const file = requestForm.get('upload'), fileBytes = [...new Uint8Array(await file.arrayBuffer())].join(',');
  const boundary = 'aurora-form-fixture', crlf = String.fromCharCode(13, 10);
  const multipart = '--' + boundary + crlf + 'Content-Disposition: form-data; name="field"' + crlf + crlf
    + 'hello' + crlf + '--' + boundary + '--' + crlf;
  const response = new Response(multipart, { headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } });
  const responseForm = await response.formData();
  const urlFormResponse = new Response('q=one+two&q=three', { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const urlForm = await urlFormResponse.formData(), invalidResponse = new Response('not form data');
  const invalidType = await invalidResponse.formData().then(() => '', error => error.name);
  return [requestForm.get('q'), requestForm.getAll('dup').join(','), file instanceof File, file.name,
    file.type, fileBytes, request.bodyUsed, responseForm.get('field'), response.bodyUsed,
    urlForm.getAll('q').join(','), urlFormResponse.bodyUsed, invalidType, invalidResponse.bodyUsed].join('|');
})();`);
assert.equal(await vm.runInContext('formDataBodyPromise', context),
  'hello world|one,two|true|pixel.bin|application/octet-stream|0,255,65|true|hello|true|one two,three|true|TypeError|true',
  'Request and Response formData parse bounded multipart, URL-encoded fields and binary files while consuming their bodies');

runtime.evalScript(`(() => {
  const controller = new AbortController(); const reason = new DOMException('cancelled', 'AbortError'); const events = [];
  controller.signal.addEventListener('abort', event => events.push(
    (event instanceof Event) + ':' + (event.target === controller.signal) + ':' + controller.signal.aborted));
  controller.signal.onabort = event => events.push('handler:' + (event.target === controller.signal));
  controller.abort(reason); controller.abort(new Error('ignored'));
  let thrownReason = null; try { controller.signal.throwIfAborted(); } catch (error) { thrownReason = error; }
  const left = new AbortController(), right = new AbortController(); const combined = AbortSignal.any([left.signal, right.signal]);
  let combinedEvents = 0; combined.addEventListener('abort', () => combinedEvents++);
  right.abort(reason); left.abort();
  const alreadyAborted = AbortSignal.abort('done');
  let invalidIterableError = ''; try { AbortSignal.any([{}]); } catch (error) { invalidIterableError = error.name; }
  let illegalConstructorError = ''; try { new AbortSignal(); } catch (error) { illegalConstructorError = error.name; }
  globalThis.abortSignalResult = [controller.signal instanceof EventTarget, controller.signal.reason === reason,
    thrownReason === reason, events.join('|'), combined.aborted, combined.reason === reason, combinedEvents,
    alreadyAborted.aborted, alreadyAborted.reason, invalidIterableError, illegalConstructorError,
    Object.prototype.toString.call(controller.signal)].join(':');
  globalThis.abortTimeoutSignal = AbortSignal.timeout(7);
})()`);
assert.equal(vm.runInContext('abortSignalResult', context),
  'true:true:true:handler:true|true:true:true:true:true:1:true:done:TypeError:TypeError:[object AbortSignal]',
  'AbortSignal is an EventTarget and supports abort reasons, any(), and illegal-constructor checks');
assert.equal(vm.runInContext('abortTimeoutSignal.aborted', context), false);
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
assert.equal(vm.runInContext('abortTimeoutSignal.aborted + ":" + abortTimeoutSignal.reason.name', context), 'true:TimeoutError',
  'AbortSignal.timeout dispatches a bounded TimeoutError through the Android scheduler');
assert.equal(scheduledTimers.size, 0);

runtime.evalScript(`location.href = '/next?x=1';`);
assert.equal(engine.lastNavigation, 'https://aurora.test/next?x=1');
assert.equal(vm.runInContext('typeof AuroraAndroid', context), 'undefined', 'guest cannot see the privileged browser bridge');
assert.equal(vm.runInContext('typeof __auroraNativeGuestEval', context), 'undefined', 'guest cannot see the host native evaluator');

runtime.evalScript(`(() => {
  const sheet = document.styleSheets.item(0);
  let missingArgument = '';
  try { sheet.replaceSync(); } catch (error) { missingArgument = error.name; }
  let syncImportError = '';
  try { sheet.replaceSync('@import url("https://aurora.test/ignored.css"); .sync-replacement { color: purple; }'); }
  catch (error) { syncImportError = error.name; }
  const syncReturn = sheet.replaceSync('.sync-replacement { color: purple; }');
  const syncResult = [syncReturn, missingArgument, sheet.cssRules.length,
    sheet.cssRules.item(0).selectorText, sheet.cssRules.item(0).style.color,
    sheet.cssRules.item(0).parentStyleSheet === sheet, syncImportError].join('|');
  const pending = sheet.replace('@import url("replacement.css");');
  const beforeAsync = sheet.cssRules.item(0).selectorText;
  globalThis.cssomReplaceSyncResult = syncResult;
  globalThis.cssomReplacePendingResult = [pending instanceof Promise, beforeAsync].join('|');
  pending.then(replacedSheet => {
    globalThis.cssomReplaceAsyncResult = [replacedSheet === sheet, sheet.cssRules.length,
      sheet.cssRules.item(0).selectorText, sheet.cssRules.item(0).style.color,
      sheet.cssRules.item(0).parentStyleSheet === sheet].join('|');
  }, error => { globalThis.cssomReplaceAsyncError = error.name + ':' + error.message; });
})()`);
assert.equal(vm.runInContext('cssomReplaceSyncResult', context),
  '|TypeError|1|.sync-replacement|purple|true|NotSupportedError',
  'CSSStyleSheet.replaceSync rejects imports explicitly and replaces the live rule list');
assert.equal(vm.runInContext('cssomReplacePendingResult', context), 'true|.sync-replacement',
  'CSSStyleSheet.replace returns a promise and applies the replacement asynchronously');
await new Promise(resolve => setImmediate(resolve));
assert.equal(scheduledTimers.size, 1, 'CSSStyleSheet.replace polls its bounded native stylesheet task');
assert.deepEqual(runtime.stylesheetReplacementDiagnostics(), [
  {
    state: 'fulfilled', stage: 'fulfilled', loaderCalls: 1,
    loaderResults: [{
      nullResult: false,
      length: engine.lastAsyncStylesheetText.length,
      containsImport: false,
    }],
  },
], 'CSSStyleSheet.replace enters the injected loader and settles its host promise');
{
  const [timerId, timerCallback] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(timerId);
  timerCallback();
}
await new Promise(resolve => setImmediate(resolve));
assert.equal(vm.runInContext('cssomReplaceAsyncResult', context),
  'true|1|.cssom-mock-import|blue|true',
  'CSSStyleSheet.replace waits for imported rules and resolves with the same sheet');
assert.equal(engine.lastAsyncReplacedStyleSheet, engine.styleSheets[0],
  'CSSStyleSheet.replace routes to Aurora asynchronous stylesheet replacement');
assert.equal(engine.lastStylesheetTextRequest.url, 'https://aurora.test/replacement.css');
assert.equal(engine.lastStylesheetTextRequest.initiatorUrl, engine.styleSheets[0].url,
  'CSSStyleSheet.replace resolves imports relative to and identifies the source sheet');
assert.equal(engine.lastInvalidation, 'style',
  'CSSStyleSheet replacement invalidates Aurora styles and layout');

runtime.evalScript(`
  globalThis.idleDeadlineResult = 'pending';
  let cancelledIdleRan = false;
  const cancelledIdle = requestIdleCallback(() => { cancelledIdleRan = true; });
  cancelIdleCallback(cancelledIdle);
  requestIdleCallback(deadline => {
    let illegalConstructorRejected = false;
    try { new IdleDeadline(); } catch (error) { illegalConstructorRejected = error instanceof TypeError; }
    globalThis.idleDeadlineResult = [deadline instanceof IdleDeadline, Object.prototype.toString.call(deadline),
      deadline.didTimeout, Math.round(deadline.timeRemaining()), typeof deadline.timeRemaining,
      cancelledIdleRan, illegalConstructorRejected].join('|');
  }, { timeout: 250 });
`);
const idleFrameId = [...scheduledFrames.keys()].at(-1);
assert.notEqual(idleFrameId, undefined, 'requestIdleCallback queues a frame-bounded idle callback');
const idleFrame = scheduledFrames.get(idleFrameId);
scheduledFrames.delete(idleFrameId);
idleFrame(100);
assert.equal(vm.runInContext('idleDeadlineResult', context),
  'true|[object IdleDeadline]|false|50|function|false|true',
  'requestIdleCallback supplies a branded deadline, cancellation and idle budget');

const rejectedPrivateRead = JSON.parse(runtime.dispatchGuestRpc(JSON.stringify({ op: 'node.get', id: card.uid, key: '_engine' })));
assert.match(rejectedPrivateRead.__auroraError, /Unsupported Aurora node property/);
const rejectedNetwork = JSON.parse(runtime.dispatchGuestRpc(JSON.stringify({ op: 'network.request', url: 'https://attacker.test' })));
assert.equal(rejectedNetwork.__auroraError, 'Unsupported Android guest API operation');

runtime.evalScript(`globalThis.pendingFetchOnDispose = fetch('/api');`);
const pendingGuestFetchId = [...runtime.fetchRequests.keys()].at(-1);
const pendingNativeFetchId = [...startedPageRequests.keys()].at(-1);
assert.notEqual(pendingGuestFetchId, pendingNativeFetchId,
  'guest and native Fetch request IDs use distinct namespaces');
const cancelledBeforeDispose = cancelledFetches.length;
runtime.dispose();
assert.deepEqual(cancelledFetches.slice(cancelledBeforeDispose), [pendingNativeFetchId],
  'disposing a page cancels in-flight requests by their native bridge IDs');
assert.equal(disposedNativeRuntime, true);
assert.equal(fakeFonts.size, 0, 'disposing a guest page releases all its native FontFace records');
assert.equal(scheduledTimers.size, 0);
assert.equal(scheduledFrames.size, 0);
const secondContext = vm.createContext({});
let secondRuntime;
secondContext.__auroraGuestRpc = request => secondRuntime.dispatchGuestRpc(request);
secondRuntime = new AndroidGuestScriptRuntime(engine, (source, filename) => vm.runInContext(source, secondContext, { filename, timeout: 1000 }), () => {}, scheduler,
  undefined, undefined, undefined, undefined, undefined, undefined, undefined, storageBridge);
secondRuntime.evalScript(`globalThis.localValue = localStorage.getItem('theme'); globalThis.paginationValue = localStorage.getItem('pagination-39'); globalThis.sessionValue = sessionStorage.getItem('temp');`);
assert.equal(vm.runInContext('localValue', secondContext), 'aurora', 'local storage is scoped to and retained for the same origin');
assert.equal(vm.runInContext('paginationValue', secondContext), 'value-39', 'local storage hydration reads successive bounded pages');
assert.equal(vm.runInContext('sessionValue', secondContext), 'yes', 'session storage survives page runtime recreation within the browsing session');
secondRuntime.dispose();
const errorContext = vm.createContext({});
let errorResultRuntime;
const guestOutcomeErrors = [];
errorContext.__auroraGuestRpc = request => errorResultRuntime.dispatchGuestRpc(request);
errorResultRuntime = new AndroidGuestScriptRuntime(engine, (source, filename) => {
  const result = vm.runInContext(source, errorContext, { filename, timeout: 1000 });
  return filename === 'native-error.js'
    ? { __auroraGuestError: 'Android guest script threw an exception' }
    : result;
}, () => {}, scheduler);
errorResultRuntime.onError = (error, filename) => guestOutcomeErrors.push(`${filename}:${error.message}`);
errorResultRuntime.evalScript('void 0', 'native-error.js');
assert.deepEqual(guestOutcomeErrors, ['native-error.js:Android guest script threw an exception'],
  'native guest failures become host errors only after crossing the native runtime boundary');
errorResultRuntime.dispose();
const bootstrapErrorRuntime = new AndroidGuestScriptRuntime(engine, (_source, filename) => {
  return filename === '<aurora-android-bootstrap>'
    ? { __auroraGuestError: 'Android guest script threw an exception (ReferenceError: document is not defined)' }
    : undefined;
}, () => {}, scheduler);
assert.ok(engine.logEntries.some(entry => entry.level === 'error'
  && entry.message === '[android-guest-bootstrap] Android guest script threw an exception (ReferenceError: document is not defined)'),
'guest bootstrap failures are retained in the engine error log before page callbacks are installed');
bootstrapErrorRuntime.dispose();
console.log('Android isolated guest DOM, event, timer, navigation and RPC boundary checks passed');
